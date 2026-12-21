import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import type { ProviderStatePaths, SpawnTarget } from "./process-confinement";

const CONFINE_HELPER_NAME = "TunaBotConfine.exe";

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
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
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
  if (lower.startsWith(`${winDir}\\`)) return true;
  return false;
}

export interface WindowsConfineTargetOptions {
  readonly writableRoots: readonly string[];
  readonly readOnlyRoots?: readonly string[] | undefined;
  readonly protectedPaths: readonly string[];
  readonly denyAllPaths?: readonly string[] | undefined;
  readonly cwd?: string | undefined;
  readonly configDir?: string | undefined;
}

function inferExecutableReadOnlyRoots(command: string, env: NodeJS.ProcessEnv): string[] {
  const trimmed = command.trim();
  if (!trimmed || !existsSync(trimmed)) return [];
  const normExe = normalizeWinPath(trimmed);
  const exeDir = dirname(normExe);
  const parentDir = dirname(exeDir);
  // Managed provider runtimes live under .../provider-runtimes/<provider>/<arch>/<version>/bin/<exe>
  if (exeDir.toLowerCase().endsWith("\\bin") && parentDir.toLowerCase().includes("\\provider-runtimes\\")) {
    return isForbiddenWindowsWritableRoot(parentDir, env) ? [normExe] : [parentDir];
  }
  if (!isForbiddenWindowsWritableRoot(normExe, env)) return [normExe];
  return [];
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

  const writableRoots: string[] = [];
  for (const rawRoot of options.writableRoots) {
    const trimmed = rawRoot.trim();
    if (!trimmed) continue;
    const normalized = normalizeWinPath(trimmed);
    if (isForbiddenWindowsWritableRoot(normalized, env)) {
      throw new Error(
        `Isolamento bloqueado: não é permitido liberar escrita em pasta pessoal ou do sistema (${normalized}).`,
      );
    }
    if (!existsSync(normalized)) {
      mkdirSync(normalized, { recursive: true, mode: 0o700 });
    }
    if (!writableRoots.some((item) => item.toLowerCase() === normalized.toLowerCase())) {
      writableRoots.push(normalized);
    }
  }

  const readOnlyRoots: string[] = [];
  for (const rawRo of [...(options.readOnlyRoots ?? []), ...inferExecutableReadOnlyRoots(target.command, env)]) {
    const trimmed = rawRo?.trim();
    if (!trimmed) continue;
    const normalized = normalizeWinPath(trimmed);
    if (isForbiddenWindowsWritableRoot(normalized, env)) {
      throw new Error(
        `Isolamento bloqueado: não é permitido liberar leitura em pasta pessoal ou do sistema (${normalized}).`,
      );
    }
    if (!readOnlyRoots.some((item) => item.toLowerCase() === normalized.toLowerCase())) {
      readOnlyRoots.push(normalized);
    }
  }

  const protectedPaths = [...new Set(options.protectedPaths.map((entry) => normalizeWinPath(entry)).filter(Boolean))];
  const denyAllPaths = [
    ...new Set((options.denyAllPaths ?? []).map((entry) => normalizeWinPath(entry)).filter(Boolean)),
  ];

  const configBase = options.configDir ?? join(tmpdir(), "tunabot-confine-configs");
  mkdirSync(configBase, { recursive: true, mode: 0o700 });
  const configPath = join(configBase, `confine-${randomUUID()}.json`);
  const payload = {
    command: target.command,
    args: [...target.args],
    ...(options.cwd ? { cwd: normalizeWinPath(options.cwd) } : {}),
    writableRoots,
    readOnlyRoots,
    protectedPaths,
    denyAllPaths,
    deleteConfigAfterRead: true,
  };
  writeFileSync(configPath, JSON.stringify(payload), { encoding: "utf8", mode: 0o600 });

  return {
    command: helper,
    args: ["--config", configPath],
    windowsVerbatimArguments: false,
  };
}

export interface IsolatedProviderHome {
  readonly root: string;
  readonly statePaths: ProviderStatePaths;
  readonly cleanup: () => void;
}

function copyIfExists(source: string, destination: string): void {
  if (!existsSync(source)) return;
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  copyFileSync(source, destination);
}

/**
 * Creates a disposable, TunaBot-owned Gemini/Antigravity state directory so the
 * Windows Low-Integrity process never needs write access or ACL changes on the
 * user's real ~/.gemini directory.
 */
export function prepareWindowsConfinedAntigravityHome(
  sourceGeminiHome: string,
  baseTempDir: string = join(tmpdir(), "tunabot-confined-state"),
): IsolatedProviderHome {
  mkdirSync(baseTempDir, { recursive: true, mode: 0o700 });
  const root = join(baseTempDir, `antigravity-${randomUUID()}`);
  const acp = join(root, "antigravity-acp");
  const artifacts = join(root, "artifacts");
  const projects = join(root, "config", "projects");
  mkdirSync(acp, { recursive: true, mode: 0o700 });
  mkdirSync(artifacts, { recursive: true, mode: 0o700 });
  mkdirSync(projects, { recursive: true, mode: 0o700 });

  copyIfExists(join(sourceGeminiHome, "oauth_creds.json"), join(root, "oauth_creds.json"));
  copyIfExists(join(sourceGeminiHome, "google_accounts.json"), join(root, "google_accounts.json"));
  const sourceAcp = join(sourceGeminiHome, "antigravity-acp");
  copyIfExists(join(sourceAcp, "antigravity-oauth-token"), join(acp, "antigravity-oauth-token"));
  copyIfExists(join(sourceAcp, "acp_token.json"), join(acp, "acp_token.json"));
  copyIfExists(join(sourceAcp, "cache", "acp-auth-state.json"), join(acp, "cache", "acp-auth-state.json"));
  copyIfExists(join(sourceAcp, "settings.json"), join(acp, "settings.json"));
  copyIfExists(join(sourceAcp, "trusted_workspaces.json"), join(acp, "trusted_workspaces.json"));

  return {
    root,
    statePaths: {
      writable: [acp, artifacts, projects],
      protected: [join(acp, "settings.json"), join(acp, "trusted_workspaces.json")],
    },
    cleanup: () => {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {}
    },
  };
}

/**
 * Creates a disposable, TunaBot-owned Claude config directory so Claude Code
 * running under Windows Low Integrity never needs ACL changes on ~/.claude.
 */
export function prepareWindowsConfinedClaudeConfig(
  sourceClaudeDir: string,
  baseTempDir: string = join(tmpdir(), "tunabot-confined-state"),
  persistentKey?: string,
): IsolatedProviderHome {
  mkdirSync(baseTempDir, { recursive: true, mode: 0o700 });
  const safeKey = persistentKey?.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, 80);
  const root = join(baseTempDir, safeKey ? `claude-thread-${safeKey}` : `claude-${randomUUID()}`);
  mkdirSync(root, { recursive: true, mode: 0o700 });

  copyIfExists(join(sourceClaudeDir, ".credentials.json"), join(root, ".credentials.json"));
  copyIfExists(join(sourceClaudeDir, "settings.json"), join(root, "settings.json"));
  if (existsSync(join(sourceClaudeDir, ".claude.json"))) {
    copyIfExists(join(sourceClaudeDir, ".claude.json"), join(root, ".claude.json"));
  } else {
    copyIfExists(join(homedir(), ".claude.json"), join(root, ".claude.json"));
  }

  return {
    root,
    statePaths: {
      writable: [root],
      protected: [join(root, "settings.json")],
    },
    cleanup: () => {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {}
    },
  };
}

export function prepareWindowsConfinedCodexHome(
  sourceCodexDir: string,
  baseTempDir: string = join(tmpdir(), "tunabot-confined-state"),
): IsolatedProviderHome {
  mkdirSync(baseTempDir, { recursive: true, mode: 0o700 });
  const root = join(baseTempDir, `codex-${randomUUID()}`);
  mkdirSync(root, { recursive: true, mode: 0o700 });

  copyIfExists(join(sourceCodexDir, "auth.json"), join(root, "auth.json"));
  copyIfExists(join(sourceCodexDir, "config.toml"), join(root, "config.toml"));

  return {
    root,
    statePaths: {
      writable: [root],
      protected: [join(root, "config.toml")],
    },
    cleanup: () => {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {}
    },
  };
}

/**
 * Creates a disposable private temp directory dedicated to a single confined
 * Windows process so the global %TEMP% folder is never modified.
 */
export function prepareWindowsConfinedTempDir(baseTempDir: string = join(tmpdir(), "tunabot-confined-temp")): {
  path: string;
  cleanup: () => void;
} {
  mkdirSync(baseTempDir, { recursive: true, mode: 0o700 });
  const dir = join(baseTempDir, `tmp-${randomUUID()}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return {
    path: dir,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    },
  };
}
