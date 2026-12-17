import { spawnSync } from "node:child_process";
import { createWriteStream, writeFileSync } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ReactBotUpdateState } from "@openbot/contracts/ipc-jobs";
import { isDynamicRecord, isNumber, isString, isValueArray } from "@openbot/contracts/runtime-values";

const DEFAULT_GITHUB_REPO = "Benfic4rthur/react-bot";
const STARTUP_CHECK_DELAY_MS = 10_000;
const PERIODIC_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1_000;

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

export interface ReactBotUpdaterOptions {
  currentVersion: string;
  enabled: boolean;
  isPackaged: boolean;
  execPath: string;
  autoDownload?: boolean;
  repo?: string;
  fetchImpl?: typeof fetch;
  requestQuit?: () => void;
  now?: () => string;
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
      return parsed.pathname.toLowerCase().startsWith(`/${repo.toLowerCase()}/releases/`);
    }
    return host === "objects.githubusercontent.com" || host === "release-assets.githubusercontent.com";
  } catch {
    return false;
  }
}

export function pickWindowsReleaseAsset(
  assets: readonly GitHubReleaseAsset[],
  repo: string,
): { asset: GitHubReleaseAsset; kind: "zip" | "installer" } | null {
  const safeAssets = assets.filter((item) => isTrustedGitHubDownloadUrl(item.browser_download_url, repo));
  const zip = safeAssets.find((item) => /reactbot.*x64.*\.zip$/iu.test(item.name));
  if (zip) return { asset: zip, kind: "zip" };
  const installer = safeAssets.find((item) => /reactbot-setup.*x64.*\.exe$/iu.test(item.name));
  if (installer) return { asset: installer, kind: "installer" };
  return null;
}

export class ReactBotUpdater {
  readonly #currentVersion: string;
  readonly #enabled: boolean;
  readonly #isPackaged: boolean;
  readonly #execPath: string;
  readonly #autoDownload: boolean;
  readonly #repo: string;
  readonly #fetch: typeof fetch;
  readonly #requestQuit: () => void;
  readonly #now: () => string;
  readonly #listeners = new Set<(state: ReactBotUpdateState) => void>();
  #state: ReactBotUpdateState;
  #pendingDownloadUrl: string | null = null;
  #pendingAssetName: string | null = null;
  #pendingAssetKind: "zip" | "installer" | null = null;
  #downloaded: DownloadedUpdate | null = null;
  #startupTimer: ReturnType<typeof setTimeout> | null = null;
  #periodicTimer: ReturnType<typeof setInterval> | null = null;
  #checkInFlight: Promise<ReactBotUpdateState> | null = null;
  #downloadInFlight: Promise<DownloadedUpdate | null> | null = null;
  #installInFlight = false;

  constructor(options: ReactBotUpdaterOptions) {
    this.#currentVersion = normalizeVersion(options.currentVersion);
    this.#enabled = options.enabled;
    this.#isPackaged = options.isPackaged;
    this.#execPath = options.execPath;
    this.#autoDownload = options.autoDownload ?? false;
    this.#repo = options.repo ?? DEFAULT_GITHUB_REPO;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#requestQuit = options.requestQuit ?? (() => undefined);
    this.#now = options.now ?? (() => new Date().toISOString());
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

  getState(): ReactBotUpdateState {
    return { ...this.#state };
  }

  subscribe(listener: (state: ReactBotUpdateState) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  start(): void {
    if (!this.#enabled) return;
    if (this.#startupTimer || this.#periodicTimer) return;
    this.#startupTimer = setTimeout(() => {
      this.#startupTimer = null;
      void this.checkForUpdates().catch(() => undefined);
    }, STARTUP_CHECK_DELAY_MS);
    this.#periodicTimer = setInterval(() => {
      void this.checkForUpdates().catch(() => undefined);
    }, PERIODIC_CHECK_INTERVAL_MS);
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
  }

  #setState(patch: Partial<ReactBotUpdateState>): ReactBotUpdateState {
    this.#state = { ...this.#state, ...patch };
    const snapshot = this.getState();
    for (const listener of this.#listeners) {
      try {
        listener(snapshot);
      } catch {}
    }
    return snapshot;
  }

  async checkForUpdates(): Promise<ReactBotUpdateState> {
    if (this.#installInFlight || this.#downloadInFlight) return this.getState();
    if (this.#checkInFlight) return this.#checkInFlight;

    const work = this.#runCheck().finally(() => {
      this.#checkInFlight = null;
    });
    this.#checkInFlight = work;
    return work;
  }

  async #fetchLatestRelease(): Promise<GitHubLatestRelease> {
    const response = await this.#fetch(`https://api.github.com/repos/${this.#repo}/releases/latest`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `ReactBot/${this.#currentVersion}`,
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
      headers: { "User-Agent": `ReactBot/${this.#currentVersion}` },
    });
    const tag = /\/releases\/tag\/([^/?#]+)$/u.exec(response.url)?.[1];
    if (!response.ok || !tag) {
      throw new Error(`Falha ao consultar atualizações no GitHub (HTTP ${response.status}).`);
    }
    const version = normalizeVersion(decodeURIComponent(tag));
    const base = `https://github.com/${this.#repo}/releases/download/${tag}`;
    return {
      tag_name: tag,
      name: `ReactBot v${version}`,
      html_url: `https://github.com/${this.#repo}/releases/tag/${tag}`,
      assets: [
        {
          name: `ReactBot-Update-${version}-x64.zip`,
          browser_download_url: `${base}/ReactBot-Update-${version}-x64.zip`,
        },
        {
          name: `ReactBot-Setup-${version}-x64.exe`,
          browser_download_url: `${base}/ReactBot-Setup-${version}-x64.exe`,
        },
      ],
    };
  }

  installPendingUpdateOnQuit(): void {
    const ready = this.#downloaded;
    if (!ready || this.#installInFlight || process.platform !== "win32" || !this.#isPackaged) return;
    this.#installInFlight = true;
    try {
      this.#spawnWindowsUpdaterScript({
        updateDir: ready.updateDir,
        downloadedFilePath: ready.filePath,
        assetKind: ready.assetKind,
        installDir: dirname(this.#execPath),
        exePath: this.#execPath,
        parentPid: process.pid,
        relaunch: false,
      });
    } catch {
      this.#installInFlight = false;
    }
  }

  async #runCheck(): Promise<ReactBotUpdateState> {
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

      const chosen = pickWindowsReleaseAsset(release.assets ?? [], this.#repo);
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
            releaseTitle: release.name ?? `ReactBot v${latestVersion}`,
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
        releaseTitle: release.name ?? `ReactBot v${latestVersion}`,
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
        const updateDir = join(tmpdir(), "reactbot-updates", `${latestVersion}-${Date.now()}`);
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

  async downloadAndInstallUpdate(): Promise<ReactBotUpdateState> {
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
      this.#spawnWindowsUpdaterScript({
        updateDir: ready.updateDir,
        downloadedFilePath: ready.filePath,
        assetKind: ready.assetKind,
        installDir: dirname(this.#execPath),
        exePath: this.#execPath,
        parentPid: process.pid,
        relaunch: true,
      });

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
      headers: { "User-Agent": `ReactBot/${this.#currentVersion}` },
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

  #spawnWindowsUpdaterScript(input: {
    updateDir: string;
    downloadedFilePath: string;
    assetKind: "zip" | "installer";
    installDir: string;
    exePath: string;
    parentPid: number;
    relaunch: boolean;
  }): void {
    const scriptPath = join(input.updateDir, "apply-update.ps1");
    const esc = (value: string) => value.replace(/'/gu, "''");
    const lines =
      input.assetKind === "zip"
        ? [
            "$ErrorActionPreference = 'Stop'",
            `$parentPid = ${input.parentPid}`,
            `for ($i = 0; $i -lt 60; $i++) { if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 500 }`,
            "Get-Process -Name 'ReactBot' -ErrorAction SilentlyContinue | Stop-Process -Force",
            "Start-Sleep -Milliseconds 600",
            `$extractDir = '${esc(join(input.updateDir, "extracted"))}'`,
            `Expand-Archive -Path '${esc(input.downloadedFilePath)}' -DestinationPath $extractDir -Force`,
            `robocopy $extractDir '${esc(input.installDir)}' /E /NFL /NDL /NJH /NJS /NC /NS | Out-Null`,
            ...(input.relaunch ? [`Start-Process -FilePath '${esc(input.exePath)}'`] : []),
            "Start-Sleep -Seconds 2",
            `Remove-Item -Path '${esc(input.updateDir)}' -Recurse -Force -ErrorAction SilentlyContinue`,
          ]
        : [
            "$ErrorActionPreference = 'Stop'",
            `$parentPid = ${input.parentPid}`,
            `for ($i = 0; $i -lt 60; $i++) { if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 500 }`,
            "Get-Process -Name 'ReactBot' -ErrorAction SilentlyContinue | Stop-Process -Force",
            "Start-Sleep -Milliseconds 600",
            `Start-Process -FilePath '${esc(input.downloadedFilePath)}' -ArgumentList '/S' -Wait`,
            ...(input.relaunch ? [`Start-Process -FilePath '${esc(input.exePath)}'`] : []),
            "Start-Sleep -Seconds 2",
            `Remove-Item -Path '${esc(input.updateDir)}' -Recurse -Force -ErrorAction SilentlyContinue`,
          ];

    const logPath = join(dirname(input.updateDir), "last-update.log");
    const scriptLines = [
      `Start-Transcript -Path '${esc(logPath)}' -Force | Out-Null`,
      ...lines,
      "Stop-Transcript | Out-Null",
    ];
    writeFileSync(scriptPath, `${scriptLines.join("\r\n")}\r\n`, "utf8");
    const commandLine = `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${scriptPath}"`;
    spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-WindowStyle",
        "Hidden",
        "-Command",
        `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${esc(commandLine)}' } | Out-Null`,
      ],
      {
        stdio: "ignore",
        timeout: 15_000,
        windowsHide: true,
      },
    );
  }
}
