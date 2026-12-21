import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, createWriteStream, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";
import type { TunaBotUpdateState } from "@openbot/contracts/ipc-jobs";
import { isDynamicRecord, isNumber, isString, isValueArray } from "@openbot/contracts/runtime-values";

const DEFAULT_GITHUB_REPO = "Benfic4rthur/tunabot";
const TRUSTED_GITHUB_REPOS = ["Benfic4rthur/react-bot", "Benfic4rthur/tunabot"];
const TUNABOT_FIRST_VERSION = "0.92.0";
const STARTUP_CHECK_DELAY_MS = 10_000;
const PERIODIC_CHECK_INTERVAL_MS = 30 * 60 * 1_000;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000];

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

interface GitHubLatestRelease {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

function optionalText(value: unknown): string | undefined {
  return isString(value) ? value : undefined;
}

function parseGitHubReleaseAssets(value: unknown): GitHubReleaseAsset[] {
  if (!isValueArray(value)) return [];
  const assets: GitHubReleaseAsset[] = [];
  for (const item of value) {
    if (!isDynamicRecord(item)) continue;
    const name = optionalText(item.name);
    const url = optionalText(item.browser_download_url);
    if (!name || !url) continue;
    assets.push({ name, browser_download_url: url, size: isNumber(item.size) ? item.size : undefined });
  }
  return assets;
}

function parseGitHubLatestRelease(value: unknown): GitHubLatestRelease {
  if (!isDynamicRecord(value)) throw new Error("Resposta inválida do GitHub ao consultar atualizações.");
  return {
    tag_name: optionalText(value.tag_name),
    name: optionalText(value.name),
    body: optionalText(value.body),
    html_url: optionalText(value.html_url),
    assets: parseGitHubReleaseAssets(value.assets),
  };
}

interface DownloadedUpdate {
  version: string;
  updateDir: string;
  filePath: string;
  assetKind: "zip" | "installer";
}

export interface TunaBotUpdaterOptions {
  currentVersion: string;
  enabled: boolean;
  isPackaged: boolean;
  execPath: string;
  autoDownload?: boolean;
  repo?: string;
  fetchImpl?: typeof fetch;
  requestQuit?: () => void;
  now?: () => string;
  logFile?: string;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/iu, "");
}

export function compareVersions(leftRaw: string, rightRaw: string): number {
  const left = normalizeVersion(leftRaw).split("-")[0] ?? "";
  const right = normalizeVersion(rightRaw).split("-")[0] ?? "";
  const leftParts = left.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const rightParts = right.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const maxLen = Math.max(leftParts.length, rightParts.length, 3);
  for (let i = 0; i < maxLen; i += 1) {
    const a = leftParts[i] ?? 0;
    const b = rightParts[i] ?? 0;
    if (a !== b) return a > b ? 1 : -1;
  }
  return 0;
}

export function isVersionNewer(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}

export function isTrustedGitHubDownloadUrl(rawUrl: string, repo: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "github.com") {
      const path = parsed.pathname.toLowerCase();
      return [repo, ...TRUSTED_GITHUB_REPOS].some((candidate) =>
        path.startsWith(`/${candidate.toLowerCase()}/releases/`),
      );
    }
    return host === "objects.githubusercontent.com" || host === "release-assets.githubusercontent.com";
  } catch {
    return false;
  }
}

function machineInstallation(exePath: string): boolean {
  const path = win32.normalize(exePath).toLowerCase();
  return [
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
    process.env.ProgramW6432,
    "C:\\Program Files",
  ].some((root) => root && path.startsWith(win32.join(root, "/").toLowerCase()));
}

export function pickWindowsReleaseAsset(
  assets: readonly GitHubReleaseAsset[],
  repo: string,
  exePath = "",
): { asset: GitHubReleaseAsset; kind: "zip" | "installer" } | null {
  const safeAssets = assets.filter((item) => isTrustedGitHubDownloadUrl(item.browser_download_url, repo));
  const zip = safeAssets.find((item) => /(?:tunabot|reactbot).*x64.*\.zip$/iu.test(item.name));
  if (zip && !machineInstallation(exePath)) return { asset: zip, kind: "zip" };
  const installer = safeAssets.find((item) => /(?:tunabot|reactbot)-setup.*x64.*\.exe$/iu.test(item.name));
  if (installer) return { asset: installer, kind: "installer" };
  return null;
}

export class TunaBotUpdater {
  readonly #currentVersion: string;
  readonly #enabled: boolean;
  readonly #isPackaged: boolean;
  readonly #execPath: string;
  readonly #autoDownload: boolean;
  readonly #repo: string;
  readonly #fetch: typeof fetch;
  readonly #requestQuit: () => void;
  readonly #now: () => string;
  readonly #listeners = new Set<(state: TunaBotUpdateState) => void>();
  #state: TunaBotUpdateState;
  #pendingDownloadUrl: string | null = null;
  #pendingAssetName: string | null = null;
  #pendingAssetKind: "zip" | "installer" | null = null;
  #downloaded: DownloadedUpdate | null = null;
  #startupTimer: ReturnType<typeof setTimeout> | null = null;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #lastCheckMs = 0;
  readonly #logFile: string | null;
  #periodicTimer: ReturnType<typeof setInterval> | null = null;
  #checkInFlight: Promise<TunaBotUpdateState> | null = null;
  #downloadInFlight: Promise<DownloadedUpdate | null> | null = null;
  #installInFlight = false;

  constructor(options: TunaBotUpdaterOptions) {
    this.#currentVersion = normalizeVersion(options.currentVersion);
    this.#enabled = options.enabled;
    this.#isPackaged = options.isPackaged;
    this.#execPath = options.execPath;
    this.#autoDownload = options.autoDownload ?? false;
    this.#repo = options.repo ?? DEFAULT_GITHUB_REPO;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#requestQuit = options.requestQuit ?? (() => undefined);
    this.#now = options.now ?? (() => new Date().toISOString());
    this.#logFile = options.logFile ?? null;
    this.#state = {
      phase: "idle",
      currentVersion: this.#currentVersion,
      latestVersion: null,
      releaseTitle: null,
      releaseNotes: null,
      releaseUrl: null,
      downloadPercent: null,
      assetKind: null,
      checkedAt: null,
      error: null,
    };
  }

  getState(): TunaBotUpdateState {
    return { ...this.#state };
  }

  subscribe(listener: (state: TunaBotUpdateState) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  start(): void {
    if (!this.#enabled) return;
    if (this.#startupTimer || this.#periodicTimer) return;
    const failure = join(tmpdir(), "tunabot-updates", "install-error.txt");
    try {
      const message = readFileSync(failure, "utf8").trim();
      this.#setState({ phase: "error", error: message });
      unlinkSync(failure);
    } catch {
      // Most launches have no failed installation to report.
    }
    this.#startupTimer = setTimeout(() => {
      this.#startupTimer = null;
      this.#automaticCheck(0);
    }, STARTUP_CHECK_DELAY_MS);
    this.#periodicTimer = setInterval(() => this.#automaticCheck(0), PERIODIC_CHECK_INTERVAL_MS);
  }

  checkIfStale(maxAgeMs: number): void {
    if (!this.#enabled || this.#startupTimer) return;
    if (Date.now() - this.#lastCheckMs < maxAgeMs) return;
    this.#automaticCheck(0);
  }

  #automaticCheck(attempt: number): void {
    if (this.#retryTimer) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
    void this.checkForUpdates()
      .then((state) => {
        const delay = RETRY_DELAYS_MS[attempt];
        if (state.phase === "error" && delay !== undefined) {
          this.#retryTimer = setTimeout(() => {
            this.#retryTimer = null;
            this.#automaticCheck(attempt + 1);
          }, delay);
        }
      })
      .catch(() => undefined);
  }

  #log(state: TunaBotUpdateState): void {
    if (!this.#logFile) return;
    try {
      mkdirSync(dirname(this.#logFile), { recursive: true });
      appendFileSync(
        this.#logFile,
        `${JSON.stringify({ at: new Date().toISOString(), phase: state.phase, current: state.currentVersion, latest: state.latestVersion, error: state.error })}\n`,
      );
    } catch {
      return;
    }
  }

  dispose(): void {
    if (this.#startupTimer) {
      clearTimeout(this.#startupTimer);
      this.#startupTimer = null;
    }
    if (this.#periodicTimer) {
      clearInterval(this.#periodicTimer);
      this.#periodicTimer = null;
    }
    if (this.#retryTimer) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
  }

  #setState(patch: Partial<TunaBotUpdateState>): TunaBotUpdateState {
    this.#state = { ...this.#state, ...patch };
    const snapshot = this.getState();
    for (const listener of this.#listeners) {
      try {
        listener(snapshot);
      } catch {}
    }
    return snapshot;
  }

  async checkForUpdates(): Promise<TunaBotUpdateState> {
    if (this.#installInFlight || this.#downloadInFlight) return this.getState();
    if (this.#checkInFlight) return this.#checkInFlight;

    this.#lastCheckMs = Date.now();
    const work = this.#runCheck()
      .then((state) => {
        this.#log(state);
        return state;
      })
      .finally(() => {
        this.#checkInFlight = null;
      });
    this.#checkInFlight = work;
    return work;
  }

  async #fetchLatestRelease(): Promise<GitHubLatestRelease> {
    const response = await this.#fetch(`https://api.github.com/repos/${this.#repo}/releases/latest`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `TunaBot/${this.#currentVersion}`,
      },
    });
    if (response.ok) return parseGitHubLatestRelease(await response.json());
    if (response.status === 403 || response.status === 429) return this.#fetchLatestReleaseFromWebPage();
    throw new Error(`Falha ao consultar atualizações no GitHub (HTTP ${response.status}).`);
  }

  async #fetchLatestReleaseFromWebPage(): Promise<GitHubLatestRelease> {
    const response = await this.#fetch(`https://github.com/${this.#repo}/releases/latest`, {
      method: "HEAD",
      redirect: "follow",
      headers: { "User-Agent": `TunaBot/${this.#currentVersion}` },
    });
    const tag = /\/releases\/tag\/([^/?#]+)$/u.exec(response.url)?.[1];
    if (!response.ok || !tag) {
      throw new Error(`Falha ao consultar atualizações no GitHub (HTTP ${response.status}).`);
    }
    const version = normalizeVersion(decodeURIComponent(tag));
    const base = `https://github.com/${this.#repo}/releases/download/${tag}`;
    const product = compareVersions(version, TUNABOT_FIRST_VERSION) >= 0 ? "TunaBot" : "ReactBot";
    return {
      tag_name: tag,
      name: `TunaBot v${version}`,
      html_url: `https://github.com/${this.#repo}/releases/tag/${tag}`,
      assets: [
        {
          name: `${product}-Update-${version}-x64.zip`,
          browser_download_url: `${base}/${product}-Update-${version}-x64.zip`,
        },
        {
          name: `${product}-Setup-${version}-x64.exe`,
          browser_download_url: `${base}/${product}-Setup-${version}-x64.exe`,
        },
      ],
    };
  }

  installPendingUpdateOnQuit(): void {
    const ready = this.#downloaded;
    if (!ready || this.#installInFlight || process.platform !== "win32" || !this.#isPackaged) return;
    this.#installInFlight = true;
    try {
      this.#launchUpdate(ready, false);
    } catch {
      this.#installInFlight = false;
    }
  }

  async #runCheck(): Promise<TunaBotUpdateState> {
    this.#setState({ phase: "checking", error: null });
    try {
      const release = await this.#fetchLatestRelease();
      const latestTag = release.tag_name?.trim();
      if (!latestTag) {
        return this.#setState({
          phase: "up-to-date",
          latestVersion: this.#currentVersion,
          checkedAt: this.#now(),
          error: null,
        });
      }
      const latestVersion = normalizeVersion(latestTag);
      const checkedAt = this.#now();
      if (!isVersionNewer(latestVersion, this.#currentVersion)) {
        this.#pendingDownloadUrl = null;
        this.#pendingAssetName = null;
        this.#pendingAssetKind = null;
        return this.#setState({
          phase: "up-to-date",
          latestVersion,
          releaseTitle: release.name ?? latestTag,
          releaseNotes: release.body ?? null,
          releaseUrl: release.html_url ?? `https://github.com/${this.#repo}/releases/latest`,
          assetKind: null,
          downloadPercent: null,
          checkedAt,
          error: null,
        });
      }

      const chosen = pickWindowsReleaseAsset(release.assets ?? [], this.#repo, this.#execPath);
      if (!chosen && machineInstallation(this.#execPath)) {
        throw new Error(
          "Esta instalação exige o instalador do TunaBot para Windows x64. Ele não está disponível nesta versão.",
        );
      }
      if (!chosen) {
        throw new Error(`A versão v${latestVersion} foi encontrada, mas não há pacote Windows (.zip ou .exe) anexado.`);
      }

      this.#pendingDownloadUrl = chosen.asset.browser_download_url;
      this.#pendingAssetName = chosen.asset.name;
      this.#pendingAssetKind = chosen.kind;

      if (this.#downloaded && this.#downloaded.version === latestVersion) {
        const exists = await stat(this.#downloaded.filePath).catch(() => null);
        if (exists && exists.size >= 1024) {
          return this.#setState({
            phase: "ready-to-install",
            latestVersion,
            releaseTitle: release.name ?? `TunaBot v${latestVersion}`,
            releaseNotes: release.body ?? null,
            releaseUrl: release.html_url ?? `https://github.com/${this.#repo}/releases/tag/${latestTag}`,
            downloadPercent: 100,
            assetKind: this.#downloaded.assetKind,
            checkedAt,
            error: null,
          });
        }
        this.#downloaded = null;
      }

      const nextState = this.#setState({
        phase: "available",
        latestVersion,
        releaseTitle: release.name ?? `TunaBot v${latestVersion}`,
        releaseNotes: release.body ?? null,
        releaseUrl: release.html_url ?? `https://github.com/${this.#repo}/releases/tag/${latestTag}`,
        downloadPercent: null,
        assetKind: chosen.kind,
        checkedAt,
        error: null,
      });

      if (this.#autoDownload && this.#isPackaged && process.platform === "win32") {
        void this.downloadInBackground().catch(() => undefined);
      }

      return nextState;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.#setState({
        phase: "error",
        checkedAt: this.#now(),
        error: message,
      });
    }
  }

  async downloadInBackground(): Promise<DownloadedUpdate | null> {
    if (this.#downloadInFlight) return this.#downloadInFlight;
    const latestVersion = this.#state.latestVersion;
    if (this.#downloaded && latestVersion && this.#downloaded.version === latestVersion) {
      const exists = await stat(this.#downloaded.filePath).catch(() => null);
      if (exists && exists.size >= 1024) {
        this.#setState({ phase: "ready-to-install", downloadPercent: 100, error: null });
        return this.#downloaded;
      }
      this.#downloaded = null;
    }
    if (!this.#pendingDownloadUrl || !this.#pendingAssetName || !this.#pendingAssetKind || !latestVersion) {
      return null;
    }

    const downloadUrl = this.#pendingDownloadUrl;
    const assetName = this.#pendingAssetName;
    const assetKind = this.#pendingAssetKind;

    const task = (async (): Promise<DownloadedUpdate | null> => {
      try {
        this.#setState({ phase: "downloading", downloadPercent: 0, error: null });
        if (!/^\d+\.\d+\.\d+$/u.test(latestVersion)) throw new Error("Versão de atualização inválida.");
        const updateDir = join(tmpdir(), "tunabot-updates", `${latestVersion}-${Date.now()}`);
        await mkdir(updateDir, { recursive: true });
        const filePath = join(updateDir, assetName.replace(/[^A-Za-z0-9._-]/gu, "_"));

        await this.#downloadFile(downloadUrl, filePath);
        const info = await stat(filePath);
        if (info.size < 1024) {
          throw new Error("O arquivo baixado da atualização está incompleto.");
        }

        const ready: DownloadedUpdate = {
          version: latestVersion,
          updateDir,
          filePath,
          assetKind,
        };
        this.#downloaded = ready;
        this.#setState({ phase: "ready-to-install", downloadPercent: 100, error: null });
        return ready;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.#setState({ phase: "error", downloadPercent: null, error: message });
        return null;
      }
    })().finally(() => {
      this.#downloadInFlight = null;
    });

    this.#downloadInFlight = task;
    return task;
  }

  async downloadAndInstallUpdate(): Promise<TunaBotUpdateState> {
    if (this.#installInFlight) return this.getState();

    if (process.platform !== "win32") {
      return this.#setState({
        phase: "error",
        error: "Instalação automática suportada apenas no Windows.",
      });
    }
    if (!this.#isPackaged) {
      return this.#setState({
        phase: "error",
        error: "A atualização automática só aplica no aplicativo Windows instalado.",
      });
    }

    if (!this.#downloaded && !this.#downloadInFlight) {
      if (!this.#pendingDownloadUrl || !this.#pendingAssetName || !this.#pendingAssetKind) {
        const refreshed = await this.checkForUpdates();
        if (
          refreshed.phase !== "available" &&
          refreshed.phase !== "downloading" &&
          refreshed.phase !== "ready-to-install"
        ) {
          return refreshed;
        }
      }
    }

    const ready = await this.downloadInBackground();
    if (!ready) return this.getState();

    this.#installInFlight = true;
    try {
      this.#setState({ phase: "installing", downloadPercent: 100, error: null });
      this.#launchUpdate(ready, true);

      setTimeout(() => {
        this.#requestQuit();
      }, 400);

      return this.getState();
    } catch (error) {
      this.#installInFlight = false;
      const message = error instanceof Error ? error.message : String(error);
      return this.#setState({
        phase: "error",
        downloadPercent: null,
        error: message,
      });
    }
  }

  async #downloadFile(url: string, destinationPath: string): Promise<void> {
    const response = await this.#fetch(url, {
      redirect: "follow",
      headers: { "User-Agent": `TunaBot/${this.#currentVersion}` },
    });
    if (!response.ok || !response.body) {
      throw new Error(`Falha ao baixar atualização (HTTP ${response.status}).`);
    }
    if (response.url && !isTrustedGitHubDownloadUrl(response.url, this.#repo)) {
      throw new Error("Origem de download não confiável recusada.");
    }

    const totalBytes = Number(response.headers.get("content-length") ?? "0") || 0;
    let receivedBytes = 0;
    let lastReportedPct = -1;

    const writer = createWriteStream(destinationPath);
    const reader = response.body.getReader();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          receivedBytes += value.byteLength;
          await new Promise<void>((resolveWrite, rejectWrite) => {
            writer.write(Buffer.from(value), (err) => (err ? rejectWrite(err) : resolveWrite()));
          });
          if (totalBytes > 0) {
            const pct = Math.min(99, Math.floor((receivedBytes / totalBytes) * 100));
            if (pct !== lastReportedPct) {
              lastReportedPct = pct;
              this.#setState({ phase: "downloading", downloadPercent: pct });
            }
          }
        }
      }
      await new Promise<void>((resolveEnd, rejectEnd) => {
        writer.end((err?: Error | null) => (err ? rejectEnd(err) : resolveEnd()));
      });
    } catch (error) {
      writer.destroy();
      await rm(destinationPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  #launchUpdate(ready: DownloadedUpdate, relaunch: boolean): void {
    const worker = join(ready.updateDir, "TunaBotUpdate.exe");
    copyFileSync(join(dirname(this.#execPath), "resources", "TunaBotUpdate.exe"), worker);
    const result = spawnSync(
      worker,
      [
        "--launch",
        String(process.pid),
        this.#execPath,
        ready.filePath,
        ready.version,
        machineInstallation(this.#execPath) ? "machine" : "user",
        relaunch ? "restart" : "quit",
      ],
      { windowsHide: true, timeout: 15000, cwd: ready.updateDir },
    );
    if (result.error || result.status !== 0) {
      throw new Error("Falha ao iniciar o atualizador. O TunaBot continuará aberto.");
    }
  }
}
