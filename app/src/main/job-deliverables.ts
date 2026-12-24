import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type {
  JobDeliverableAction,
  JobDeliverableStatus,
  JobDetail,
  LaunchJobDeliverableResult,
} from "@openbot/contracts/ipc-jobs";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { findAppRelease, isNewer } from "../backend/jobs/job-app-release";

interface DeliverablePackageJson {
  name?: string;
  productName?: string;
  homepage?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  build?: { productName?: string };
}

interface RunningDevServer {
  process: ChildProcess;
  url: string;
}

const runningDevServers = new Map<string, RunningDevServer>();

const LOCAL_URL_PATTERN = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{2,5}(?:\/[^\s)\]>"'`]*)?/iu;
const PAGES_URL_PATTERN = /https:\/\/[a-z0-9-]+\.github\.io\/[^\s)\]>"'`]*/iu;
const INSTALLER_DIRS = ["release", "dist", "dist-electron", "dist-tunabot", "out", "build"];
const UNPACKED_SUBDIRS = ["win-unpacked", "win-ia32-unpacked", "win-arm64-unpacked"];
const WEB_DEPS = ["vite", "next", "astro", "react-scripts", "nuxt", "gatsby", "svelte", "@sveltejs/kit", "parcel"];
const DESKTOP_DEPS = ["electron", "electron-builder", "@tauri-apps/cli", "@tauri-apps/api"];

function normalizeAppName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "");
}

function readStringMap(value: unknown): Record<string, string> | undefined {
  if (!isDynamicRecord(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") out[key] = entry;
  }
  return out;
}

function readJsonFile(filePath: string): DeliverablePackageJson | null {
  try {
    if (!existsSync(filePath)) return null;
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!isDynamicRecord(parsed)) return null;
    const buildRecord = isDynamicRecord(parsed.build) ? parsed.build : null;
    return {
      ...(typeof parsed.name === "string" ? { name: parsed.name } : {}),
      ...(typeof parsed.productName === "string" ? { productName: parsed.productName } : {}),
      ...(typeof parsed.homepage === "string" ? { homepage: parsed.homepage } : {}),
      ...(readStringMap(parsed.scripts) ? { scripts: readStringMap(parsed.scripts) } : {}),
      ...(readStringMap(parsed.dependencies) ? { dependencies: readStringMap(parsed.dependencies) } : {}),
      ...(readStringMap(parsed.devDependencies) ? { devDependencies: readStringMap(parsed.devDependencies) } : {}),
      ...(buildRecord && typeof buildRecord.productName === "string"
        ? { build: { productName: buildRecord.productName } }
        : {}),
    };
  } catch {
    return null;
  }
}

function readProductNameFromBuilderConfig(projectDir: string): string | null {
  const candidates = [
    "electron-builder.yml",
    "electron-builder.yaml",
    "electron-builder.tunabot.yml",
    "electron-builder.json",
  ];
  for (const name of candidates) {
    const filePath = join(projectDir, name);
    if (!existsSync(filePath)) continue;
    try {
      const content = readFileSync(filePath, "utf8");
      const match = /^\s*productName\s*:\s*["']?([^"'\r\n]+)["']?/mu.exec(content);
      if (match?.[1]?.trim()) return match[1].trim();
    } catch {}
  }
  return null;
}

function resolveProjectRoot(folderPath: string): string {
  if (existsSync(join(folderPath, "package.json"))) return folderPath;
  const appSubdir = join(folderPath, "app");
  if (existsSync(join(appSubdir, "package.json"))) return appSubdir;
  return folderPath;
}

function isIgnoredExecutable(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    !lower.endsWith(".exe") ||
    lower.includes("uninstall") ||
    lower.includes("elevate") ||
    lower.includes("squirrel") ||
    lower.includes("update")
  );
}

function findNewestInstaller(roots: readonly string[]): string | null {
  let bestPath: string | null = null;
  let bestMtime = 0;

  for (const root of roots) {
    for (const dirName of INSTALLER_DIRS) {
      const dirPath = join(root, dirName);
      if (!existsSync(dirPath)) continue;
      let entries: string[] = [];
      try {
        entries = readdirSync(dirPath);
      } catch {
        continue;
      }
      for (const entry of entries) {
        const lower = entry.toLowerCase();
        if (!lower.endsWith(".exe")) continue;
        if (lower.includes("uninstall") || lower.includes("elevate")) continue;
        if (!lower.includes("setup") && !lower.includes("install") && !lower.includes("portable")) continue;
        const fullPath = join(dirPath, entry);
        try {
          const st = statSync(fullPath);
          if (st.isFile() && st.mtimeMs >= bestMtime) {
            bestMtime = st.mtimeMs;
            bestPath = fullPath;
          }
        } catch {}
      }
    }
  }
  return bestPath;
}

function newerInstallerVersion(installerPath: string | null, installedPath: string | null): string | null {
  if (!installerPath || !installedPath) return null;
  const offered = /(?<![\d.])\d+\.\d+\.\d+(?![\d.]*\d)/u.exec(basename(installerPath))?.[0];
  if (!offered) return null;
  try {
    const pkg: { version?: string } = JSON.parse(
      readFileSync(join(dirname(installedPath), "resources", "app.asar", "package.json"), "utf8"),
    );
    return typeof pkg.version === "string" && isNewer(offered, pkg.version) ? offered : null;
  } catch {
    return null;
  }
}

function findUnpackedExecutable(roots: readonly string[], normalizedNames: ReadonlySet<string>): string | null {
  let fallback: string | null = null;
  for (const root of roots) {
    for (const dirName of INSTALLER_DIRS) {
      for (const unpacked of UNPACKED_SUBDIRS) {
        const dirPath = join(root, dirName, unpacked);
        if (!existsSync(dirPath)) continue;
        let entries: string[] = [];
        try {
          entries = readdirSync(dirPath);
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (isIgnoredExecutable(entry)) continue;
          const fullPath = join(dirPath, entry);
          const stem = normalizeAppName(entry.replace(/\.exe$/iu, ""));
          if (normalizedNames.has(stem)) return fullPath;
          if (!fallback) fallback = fullPath;
        }
      }
    }
  }
  return fallback;
}

function findInstalledExecutable(normalizedNames: ReadonlySet<string>, searchRoots?: readonly string[]): string | null {
  const roots =
    searchRoots ??
    [
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Programs") : null,
      process.env.ProgramFiles ?? null,
      process.env["ProgramFiles(x86)"] ?? null,
    ].filter((entry): entry is string => Boolean(entry));

  for (const baseDir of roots) {
    if (!existsSync(baseDir)) continue;
    let folders: string[] = [];
    try {
      folders = readdirSync(baseDir);
    } catch {
      continue;
    }
    for (const folder of folders) {
      const folderNorm = normalizeAppName(folder);
      const folderMatches = normalizedNames.has(folderNorm);
      const folderPath = join(baseDir, folder);
      if (!folderMatches) continue;
      let files: string[] = [];
      try {
        files = readdirSync(folderPath);
      } catch {
        continue;
      }
      let firstExe: string | null = null;
      for (const file of files) {
        if (isIgnoredExecutable(file)) continue;
        const fullPath = join(folderPath, file);
        const stem = normalizeAppName(file.replace(/\.exe$/iu, ""));
        if (normalizedNames.has(stem)) return fullPath;
        if (!firstExe) firstExe = fullPath;
      }
      if (firstExe) return firstExe;
    }
  }
  return null;
}

function extractUrlsFromDetail(detail: JobDetail): { localUrl: string | null; pagesUrl: string | null } {
  let localUrl: string | null = null;
  let pagesUrl: string | null = null;
  for (const event of [...detail.timeline].reverse()) {
    if (!pagesUrl) {
      const pageMatch = PAGES_URL_PATTERN.exec(event.body);
      if (pageMatch?.[0]) pagesUrl = pageMatch[0].replace(/[.,;:!?]+$/u, "");
    }
    if (!localUrl) {
      const localMatch = LOCAL_URL_PATTERN.exec(event.body);
      if (localMatch?.[0]) localUrl = localMatch[0].replace(/[.,;:!?]+$/u, "");
    }
    if (localUrl && pagesUrl) break;
  }
  return { localUrl, pagesUrl };
}

function hasGitHubPagesWorkflow(folderPath: string): boolean {
  const workflowsDir = join(folderPath, ".github", "workflows");
  if (!existsSync(workflowsDir)) return false;
  try {
    return readdirSync(workflowsDir).some((name) => /pages|deploy/iu.test(name));
  } catch {
    return false;
  }
}

function detectStaticHtml(roots: readonly string[]): string | null {
  for (const root of roots) {
    for (const candidate of [
      join(root, "dist", "index.html"),
      join(root, "build", "index.html"),
      join(root, "index.html"),
    ]) {
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function pickDevScript(
  pkg: DeliverablePackageJson | null,
  projectRoot: string,
): { script: string; label: string } | null {
  const scripts = pkg?.scripts ?? {};
  const runner =
    existsSync(join(projectRoot, "bun.lock")) || existsSync(join(projectRoot, "bun.lockb")) ? "bun" : "npm";
  for (const key of ["dev", "preview", "start"]) {
    if (typeof scripts[key] === "string" && scripts[key].trim().length > 0) {
      return { script: key, label: `${runner} run ${key}` };
    }
  }
  return null;
}

export function inspectJobDeliverable(
  detail: JobDetail,
  options?: { installSearchRoots?: readonly string[] },
): JobDeliverableStatus {
  const folderPath = detail.job.projectPath ?? detail.job.draftFolderPath;
  const fallbackName = detail.job.projectName ?? detail.job.title;
  if (!folderPath || !existsSync(folderPath)) {
    return {
      kind: "unknown",
      name: fallbackName,
      installed: false,
      installedExecutablePath: null,
      installerPath: null,
      unpackedExecutablePath: null,
      webUrl: null,
      githubPagesUrl: null,
      canStartLocalDev: false,
      devCommandLabel: null,
      publishesUpdates: false,
      privateUpdatesRepo: null,
      updateVersion: null,
      summary: "Pasta do projeto não encontrada no computador.",
    };
  }

  const projectRoot = resolveProjectRoot(folderPath);
  const searchRoots = projectRoot === folderPath ? [folderPath] : [projectRoot, folderPath];
  const pkg = readJsonFile(join(projectRoot, "package.json"));
  const builderProductName = readProductNameFromBuilderConfig(projectRoot);
  const displayName =
    builderProductName ||
    pkg?.build?.productName ||
    pkg?.productName ||
    detail.job.projectName ||
    pkg?.name ||
    basename(folderPath);

  const normalizedNames = new Set(
    [
      displayName,
      pkg?.name ?? "",
      pkg?.productName ?? "",
      pkg?.build?.productName ?? "",
      detail.job.projectName ?? "",
      basename(folderPath),
    ]
      .map(normalizeAppName)
      .filter((entry) => entry.length >= 2),
  );

  const allDeps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  const hasDesktopDep = DESKTOP_DEPS.some((dep) => dep in allDeps);
  const hasWebDep = WEB_DEPS.some((dep) => dep in allDeps);
  const installerPath = findNewestInstaller(searchRoots);
  const unpackedExecutablePath = findUnpackedExecutable(searchRoots, normalizedNames);
  const installedExecutablePath = findInstalledExecutable(normalizedNames, options?.installSearchRoots);
  const isDesktop =
    hasDesktopDep ||
    Boolean(builderProductName) ||
    Boolean(installerPath) ||
    Boolean(unpackedExecutablePath) ||
    Boolean(installedExecutablePath);

  const { localUrl, pagesUrl: timelinePagesUrl } = extractUrlsFromDetail(detail);
  const homepageUrl = typeof pkg?.homepage === "string" && /^https?:\/\//iu.test(pkg.homepage) ? pkg.homepage : null;
  let githubPagesUrl = timelinePagesUrl ?? (homepageUrl?.includes("github.io") ? homepageUrl : null);
  if (!githubPagesUrl && detail.job.githubRepoFullName && hasGitHubPagesWorkflow(folderPath)) {
    const [owner, repo] = detail.job.githubRepoFullName.split("/");
    if (owner && repo) {
      githubPagesUrl = `https://${owner.toLowerCase()}.github.io/${repo}/`;
    }
  }
  const activeDev = runningDevServers.get(projectRoot);
  const webUrl = activeDev?.url ?? localUrl ?? (homepageUrl && !homepageUrl.includes("github.io") ? homepageUrl : null);
  const staticHtml = detectStaticHtml(searchRoots);
  const devScript = pickDevScript(pkg, projectRoot);
  const isWeb = !isDesktop && (hasWebDep || Boolean(staticHtml) || Boolean(githubPagesUrl) || Boolean(webUrl));

  if (isDesktop) {
    const installed = Boolean(installedExecutablePath);
    const summary = installed
      ? `Instalado no Windows (${basename(installedExecutablePath ?? "")}).`
      : installerPath
        ? `Instalador pronto (${basename(installerPath)}), ainda não instalado no Windows.`
        : unpackedExecutablePath
          ? "Versão compilada pronta na pasta do projeto, ainda não instalada no Windows."
          : "Aplicativo desktop identificado, ainda sem executável gerado.";
    const { githubRepoFullName, githubRepoPrivate } = detail.job;
    const strategy = detail.work?.policy?.strategy ?? "current_branch";
    const release = githubRepoFullName ? findAppRelease(folderPath, githubRepoFullName) : null;
    const publishesUpdates = Boolean(
      githubRepoFullName && strategy === "current_branch" && release && (githubRepoPrivate !== true || release.feedUrl),
    );
    return {
      kind: "desktop_app",
      name: displayName,
      installed,
      installedExecutablePath,
      installerPath,
      unpackedExecutablePath,
      webUrl: null,
      githubPagesUrl: null,
      canStartLocalDev: false,
      devCommandLabel: null,
      publishesUpdates,
      privateUpdatesRepo:
        githubRepoFullName && strategy === "current_branch" && githubRepoPrivate === true && release && !release.feedUrl
          ? githubRepoFullName
          : null,
      updateVersion: newerInstallerVersion(installerPath, installedExecutablePath),
      summary,
    };
  }

  if (isWeb) {
    const canStartLocalDev = Boolean(devScript || staticHtml);
    const summary = githubPagesUrl
      ? "Site web com publicação no GitHub Pages configurada."
      : webUrl
        ? `Prévia local disponível em ${webUrl}.`
        : devScript
          ? `Site/app web pronto para iniciar prévia local (${devScript.label}).`
          : "Site estático pronto na pasta do projeto.";
    return {
      kind: "web_app",
      name: displayName,
      installed: Boolean(githubPagesUrl || webUrl || staticHtml),
      installedExecutablePath: null,
      installerPath: null,
      unpackedExecutablePath: null,
      webUrl,
      githubPagesUrl,
      canStartLocalDev,
      devCommandLabel: devScript?.label ?? (staticHtml ? "index.html" : null),
      publishesUpdates: false,
      privateUpdatesRepo: null,
      updateVersion: null,
      summary,
    };
  }

  return {
    kind: "unknown",
    name: displayName,
    installed: false,
    installedExecutablePath: null,
    installerPath: null,
    unpackedExecutablePath: null,
    webUrl: null,
    githubPagesUrl: null,
    canStartLocalDev: false,
    devCommandLabel: null,
    publishesUpdates: false,
    privateUpdatesRepo: null,
    updateVersion: null,
    summary: "Tipo de entrega não identificado automaticamente como aplicativo instalado ou site.",
  };
}

function startLocalWebServer(projectRoot: string, script: string): Promise<string | null> {
  const existing = runningDevServers.get(projectRoot);
  if (existing && existing.process.exitCode === null && !existing.process.killed) {
    return Promise.resolve(existing.url);
  }
  const useBun = existsSync(join(projectRoot, "bun.lock")) || existsSync(join(projectRoot, "bun.lockb"));
  const command = useBun ? "bun" : process.platform === "win32" ? "npm.cmd" : "npm";
  const args = ["run", script];

  return new Promise((resolve) => {
    let settled = false;
    const child = spawn(command, args, {
      cwd: projectRoot,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const finish = (url: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (url) {
        runningDevServers.set(projectRoot, { process: child, url });
      }
      resolve(url);
    };
    const timer = setTimeout(() => finish(null), 12_000);
    const onChunk = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      const match = LOCAL_URL_PATTERN.exec(text);
      if (match?.[0]) {
        finish(match[0].replace("0.0.0.0", "localhost"));
      }
    };
    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);
    child.on("error", () => finish(null));
    child.on("exit", () => {
      const tracked = runningDevServers.get(projectRoot);
      if (tracked?.process === child) runningDevServers.delete(projectRoot);
      finish(null);
    });
  });
}

function wasApproved(detail: JobDetail, installerPath: string): boolean {
  if (detail.job.status !== "approved" && detail.job.status !== "completed") return false;
  const approvedAt = Math.max(
    0,
    ...detail.approvals
      .filter((entry) => entry.status === "approved" && entry.resolvedAt)
      .map((entry) => Date.parse(entry.resolvedAt ?? "")),
  );
  return statSync(installerPath).mtimeMs <= approvedAt;
}

async function approvedCopy(installerPath: string): Promise<string> {
  const folder = join(tmpdir(), "tunabot-instalador");
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  const copy = join(folder, basename(installerPath));
  await copyFile(installerPath, copy);
  return copy;
}

export async function launchJobDeliverable(
  detail: JobDetail,
  action: JobDeliverableAction,
  deps: {
    openExternal: (url: string) => Promise<void>;
    openPath: (targetPath: string) => Promise<string>;
    installSearchRoots?: readonly string[];
  },
): Promise<LaunchJobDeliverableResult> {
  const status = inspectJobDeliverable(detail, { installSearchRoots: deps.installSearchRoots });
  const folderPath = detail.job.projectPath ?? detail.job.draftFolderPath;

  if (action === "open_installed") {
    if (!status.installedExecutablePath || !existsSync(status.installedExecutablePath)) {
      return { outcome: "missing", message: "Aplicativo ainda não está instalado no Windows.", url: null };
    }
    try {
      const child = spawn(status.installedExecutablePath, [], {
        cwd: dirname(status.installedExecutablePath),
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return { outcome: "opened", message: `Abrindo ${status.name}.`, url: null };
    } catch (error) {
      return {
        outcome: "failed",
        message: error instanceof Error ? error.message : "Não foi possível abrir o aplicativo instalado.",
        url: null,
      };
    }
  }

  if (action === "run_installer") {
    if (!status.installerPath || !existsSync(status.installerPath)) {
      return { outcome: "missing", message: "Instalador .exe não encontrado na pasta do projeto.", url: null };
    }
    const { installerPath } = status;
    const target = wasApproved(detail, installerPath)
      ? await approvedCopy(installerPath).catch(() => installerPath)
      : installerPath;
    const err = await deps.openPath(target);
    if (err) return { outcome: "failed", message: err, url: null };
    return { outcome: "opened", message: `Executando instalador ${basename(status.installerPath)}.`, url: null };
  }

  if (action === "open_unpacked") {
    if (!status.unpackedExecutablePath || !existsSync(status.unpackedExecutablePath)) {
      return { outcome: "missing", message: "Executável compilado não encontrado.", url: null };
    }
    try {
      const child = spawn(status.unpackedExecutablePath, [], {
        cwd: dirname(status.unpackedExecutablePath),
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return { outcome: "opened", message: `Abrindo versão compilada de ${status.name}.`, url: null };
    } catch (error) {
      return {
        outcome: "failed",
        message: error instanceof Error ? error.message : "Não foi possível abrir a versão compilada.",
        url: null,
      };
    }
  }

  if (action === "open_web") {
    const targetUrl = status.githubPagesUrl ?? status.webUrl;
    if (!targetUrl) {
      return { outcome: "missing", message: "Nenhum endereço web encontrado para este projeto.", url: null };
    }
    await deps.openExternal(targetUrl);
    return { outcome: "opened", message: `Abrindo ${targetUrl}.`, url: targetUrl };
  }

  if (action === "start_local_web") {
    if (!folderPath || !existsSync(folderPath)) {
      return { outcome: "missing", message: "Pasta do projeto não encontrada.", url: null };
    }
    const projectRoot = resolveProjectRoot(folderPath);
    const pkg = readJsonFile(join(projectRoot, "package.json"));
    const devScript = pickDevScript(pkg, projectRoot);
    if (devScript) {
      const url = await startLocalWebServer(projectRoot, devScript.script);
      if (url) {
        return { outcome: "started", message: `Prévia local iniciada em ${url}.`, url };
      }
      return {
        outcome: "failed",
        message: `Não foi possível detectar o endereço local ao rodar ${devScript.label}.`,
        url: null,
      };
    }
    const searchRoots = projectRoot === folderPath ? [folderPath] : [projectRoot, folderPath];
    const staticHtml = detectStaticHtml(searchRoots);
    if (staticHtml) {
      const err = await deps.openPath(staticHtml);
      if (err) return { outcome: "failed", message: err, url: null };
      return { outcome: "opened", message: "Abrindo site local no navegador.", url: null };
    }
    return { outcome: "missing", message: "Nenhum comando de prévia local ou index.html encontrado.", url: null };
  }

  return { outcome: "failed", message: "Ação não suportada.", url: null };
}

export function stopTrackedDeliverableServers(): void {
  for (const [, server] of runningDevServers) {
    try {
      server.process.kill();
    } catch {}
  }
  runningDevServers.clear();
}
