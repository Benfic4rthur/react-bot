import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, parse, resolve } from "node:path";
import { isPathInside } from "./path-containment";
import type { SpawnTarget } from "./process-confinement";
import { clearPath, removeFolder } from "./safe-removal";
import { SECRET_FILE_NAMES } from "./secret-files";
import { prepareWindowsConfinedTempDir } from "./windows-confined-homes";
import { type ConfinedTools, confinedTools, gitForWindows } from "./windows-confined-tools";
import {
  confinedTaskFolders,
  confinementCertificates,
  confinementFolder,
  confinementVaults,
  isAnalysisCopy,
  lowIntegrityContainers,
} from "./windows-confinement-folders";

const CONFINE_HELPER_NAME = "TunaBotConfine.exe";
const UNUSED_TOOL_HOME_MS = 7 * 24 * 60 * 60_000;
const DRIVE_CHECK_TIMEOUT_MS = 15_000;

const PERSONAL_USER_FOLDERS = [
  "Desktop",
  "Documents",
  "Downloads",
  "Pictures",
  "Videos",
  "Music",
  "OneDrive",
  ".ssh",
  ".gnupg",
  ".aws",
  ".kube",
  ".gemini",
  ".claude",
  ".codex",
  ".cursor",
  ".config",
] as const;

export function resolveWindowsConfineHelper(env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env.TUNABOT_CONFINE_HELPER?.trim();
  if (override !== undefined && override.length > 0) {
    return existsSync(override) ? override : null;
  }
  const candidates: string[] = [];
  if (typeof process.resourcesPath === "string" && process.resourcesPath.length > 0) {
    candidates.push(join(process.resourcesPath, CONFINE_HELPER_NAME));
  }
  candidates.push(join(process.cwd(), "out-react", CONFINE_HELPER_NAME));
  candidates.push(join(process.cwd(), "app", "out-react", CONFINE_HELPER_NAME));
  candidates.push(resolve(__dirname, "..", "..", "out-react", CONFINE_HELPER_NAME));
  candidates.push(resolve(__dirname, "..", "..", "..", "out-react", CONFINE_HELPER_NAME));
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

export function canConfineWindowsProcesses(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return platform === "win32" && resolveWindowsConfineHelper(env) !== null;
}

function normalizeWinPath(input: string): string {
  const resolved = resolve(input.trim());
  const root = parse(resolved).root;
  if (resolved.toLowerCase() === root.toLowerCase()) return resolved;
  return resolved.replace(/[\\/]+$/u, "");
}

export function isForbiddenWindowsWritableRoot(
  targetPath: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): boolean {
  const norm = normalizeWinPath(targetPath);
  const lower = norm.toLowerCase();
  const root = parse(norm).root.toLowerCase();
  if (!norm || lower === root) return true;

  const forbidden = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value?.trim()) return;
    forbidden.add(normalizeWinPath(value).toLowerCase());
  };

  add(home);
  add(dirname(home));
  for (const folder of PERSONAL_USER_FOLDERS) add(join(home, folder));
  add(env.SystemRoot ?? "C:\\Windows");
  add(env.ProgramFiles);
  add(env["ProgramFiles(x86)"]);
  add(env.ProgramData);
  add(env.APPDATA);
  add(env.LOCALAPPDATA);
  if (env.LOCALAPPDATA?.trim()) add(join(env.LOCALAPPDATA, "Temp"));
  add(join(env.SystemRoot ?? "C:\\Windows", "Temp"));
  add(env.TEMP);
  add(env.TMP);
  add(tmpdir());

  if (forbidden.has(lower)) return true;
  const winDir = normalizeWinPath(env.SystemRoot ?? "C:\\Windows").toLowerCase();
  return lower.startsWith(`${winDir}\\`);
}

export interface WindowsConfineTargetOptions {
  readonly writableRoots: readonly string[];
  readonly readOnlyRoots?: readonly string[] | undefined;
  readonly protectedPaths: readonly string[];
  readonly denyAllPaths?: readonly string[] | undefined;
  readonly taskFolder?: string | undefined;
  readonly ownHome?: boolean | undefined;
  readonly temporaryFolder?: string | undefined;
  readonly cwd?: string | undefined;
}

function uniqueWindowsPaths(paths: readonly string[]): string[] {
  const found = new Map<string, string>();
  for (const path of paths) {
    if (!path.trim()) continue;
    const normal = normalizeWinPath(path);
    if (!found.has(normal.toLowerCase())) found.set(normal.toLowerCase(), normal);
  }
  return [...found.values()];
}

function allowedFolders(paths: readonly string[], action: "escrita" | "leitura", env: NodeJS.ProcessEnv): string[] {
  const folders = uniqueWindowsPaths(paths);
  const forbidden = folders.find((folder) => isForbiddenWindowsWritableRoot(folder, env));
  if (forbidden) {
    throw new Error(
      `Isolamento bloqueado: não é permitido liberar ${action} em pasta pessoal ou do sistema (${forbidden}).`,
    );
  }
  return folders;
}

function executableFolders(command: string, env: NodeJS.ProcessEnv): string[] {
  if (!command.trim() || !existsSync(command)) return [];
  const executable = normalizeWinPath(command);
  const folder = dirname(executable);
  const runtime = dirname(folder);
  const managed = basename(folder).toLowerCase() === "bin" && runtime.toLowerCase().includes("\\provider-runtimes\\");
  if (managed && !isForbiddenWindowsWritableRoot(runtime, env)) return [runtime];
  return isForbiddenWindowsWritableRoot(executable, env) ? [] : [executable];
}

function runHelper(helper: string, args: readonly string[]): Promise<void> {
  return new Promise((done) => {
    execFile(helper, [...args], { windowsHide: true }, () => done());
  });
}

function recoverFolderPermissions(helper: string): Promise<void> {
  const tasks = confinedTaskFolders();
  return runHelper(helper, ["--sweep", ...(tasks ? [tasks] : [])]);
}

let agentStarted = false;

function writeRequest(
  target: SpawnTarget,
  options: WindowsConfineTargetOptions,
  tools: ConfinedTools,
  temporaryFolder: string,
  env: NodeJS.ProcessEnv,
): string {
  const folders = allowedFolders([...options.writableRoots, ...tools.writable, temporaryFolder], "escrita", env);
  const writableRoots = folders.filter((folder) => !isAnalysisCopy(folder));
  for (const folder of writableRoots) mkdirSync(folder, { recursive: true, mode: 0o700 });
  const readOnlyRoots = allowedFolders(
    [...(options.readOnlyRoots ?? []), ...folders.filter(isAnalysisCopy), ...executableFolders(target.command, env)],
    "leitura",
    env,
  );
  const request = join(confinementFolder("pedidos"), `pedido-${randomUUID()}.json`);
  const payload = {
    command: target.command,
    args: target.args,
    verbatimArguments: target.windowsVerbatimArguments,
    ...(options.cwd ? { cwd: normalizeWinPath(options.cwd) } : {}),
    writableRoots,
    readOnlyRoots: uniqueWindowsPaths([...readOnlyRoots, ...tools.readable, ...confinementCertificates()]),
    protectedPaths: uniqueWindowsPaths(options.protectedPaths).filter((path) =>
      writableRoots.some((root) => isPathInside(root, path)),
    ),
    denyAllPaths: uniqueWindowsPaths(options.denyAllPaths ?? []),
    vaults: uniqueWindowsPaths([...tools.vaults, ...confinementVaults()]),
    privateRoots: [normalizeWinPath(homedir())],
    lowContainers: lowIntegrityContainers(),
    environment: { ...tools.environment, TEMP: temporaryFolder, TMP: temporaryFolder, TMPDIR: temporaryFolder },
    secretNames: SECRET_FILE_NAMES,
    ...tools.git,
    closeDriveFolders: true,
    deleteConfigAfterRead: true,
  };
  writeFileSync(request, JSON.stringify(payload), { encoding: "utf8", mode: 0o600 });
  return request;
}

export function buildWindowsConfineSpawnTarget(
  target: SpawnTarget,
  options: WindowsConfineTargetOptions,
  env: NodeJS.ProcessEnv = process.env,
): SpawnTarget {
  const helper = resolveWindowsConfineHelper(env);
  if (!helper) {
    throw new Error(
      "O isolador nativo do Windows (TunaBotConfine.exe) não foi encontrado. Recompile ou reinstale o TunaBot para executar agentes com isolamento seguro.",
    );
  }
  const taskFolder = options.taskFolder ?? options.writableRoots[0];
  if (!taskFolder) throw new Error("Isolamento bloqueado: nenhuma pasta foi autorizada para o agente.");
  allowedFolders(options.writableRoots, "escrita", env);
  const temporary = options.temporaryFolder ? null : prepareWindowsConfinedTempDir();
  try {
    const tools = confinedTools({ taskFolder, ownHome: options.ownHome === true, env, home: homedir() });
    const temporaryFolder = options.temporaryFolder ?? temporary?.path ?? tmpdir();
    const request = writeRequest(target, options, tools, temporaryFolder, env);
    agentStarted = true;
    return {
      command: helper,
      args: ["--config", request],
      windowsVerbatimArguments: false,
      cleanup: () => {
        clearPath(request);
        temporary?.cleanup();
        void recoverFolderPermissions(helper);
      },
    };
  } catch (error) {
    temporary?.cleanup();
    throw error;
  }
}

function leftoversOfThisApp(): string[] {
  const inside = (...names: string[]) => {
    const folder = confinementFolder(...names);
    return readdirSync(folder).map((name) => join(folder, name));
  };
  const gitCopy = gitForWindows(process.env)?.gitCopy;
  const unusedSince = Date.now() - UNUSED_TOOL_HOME_MS;
  return [
    ...inside("pedidos"),
    ...inside("aberto", "estado"),
    ...inside("aberto", "temp"),
    ...inside("aberto", "casa").filter((folder) => statSync(folder).mtimeMs < unusedSince),
    ...inside().filter((folder) => basename(folder).startsWith("git-") && folder !== gitCopy),
  ];
}

export async function recoverWindowsConfinement(oldFolders: readonly string[]): Promise<void> {
  const helper = resolveWindowsConfineHelper();
  if (process.platform !== "win32" || !helper) return;
  const leftovers = leftoversOfThisApp();
  await recoverFolderPermissions(helper);
  for (const folder of leftovers) await removeFolder(folder);
  await runHelper(helper, ["--forget-containers", ...oldFolders]);
}

export async function releaseWindowsConfinement(): Promise<void> {
  const helper = resolveWindowsConfineHelper();
  if (agentStarted && helper) await recoverFolderPermissions(helper);
}

export function unprotectedDrives(): Promise<string[]> {
  const helper = resolveWindowsConfineHelper();
  if (process.platform !== "win32" || !helper) return Promise.resolve([]);
  return new Promise((done) => {
    execFile(helper, ["--open-drives"], { windowsHide: true, timeout: DRIVE_CHECK_TIMEOUT_MS }, (error, stdout) =>
      done(error ? [] : stdout.split(/\r?\n/u).flatMap((line) => line.trim().replace(/\\$/u, "") || [])),
    );
  });
}
