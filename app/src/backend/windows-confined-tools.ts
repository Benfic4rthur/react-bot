import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join, parse, resolve } from "node:path";
import { isPathInside } from "./path-containment";
import { clearPath } from "./safe-removal";
import { confinementFolder, toolHomeOwner } from "./windows-confinement-folders";

const PRIVATE_HOME_FOLDERS = [
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".config",
  ".claude",
  ".codex",
  ".gemini",
  ".cursor",
  ".copilot",
  ".grok",
  ".hermes",
  ".cline",
  ".kimi",
  ".kimi-code",
  ".vibe",
  ".pi",
  ".devin",
  ".local\\share",
  ".cargo\\credentials",
  ".cargo\\credentials.toml",
  ".m2\\settings.xml",
  ".m2\\settings-security.xml",
  ".gradle\\gradle.properties",
  "AppData\\Roaming\\GitHub CLI",
  "AppData\\Roaming\\gcloud",
  "AppData\\Roaming\\NuGet",
  "AppData\\Roaming\\Claude",
  "AppData\\Roaming\\Cursor\\User\\globalStorage",
  "AppData\\Roaming\\Code\\User\\globalStorage",
];

const TOOL_VARIABLES = [
  "NVM_HOME",
  "NVM_SYMLINK",
  "VOLTA_HOME",
  "FNM_DIR",
  "JAVA_HOME",
  "ANDROID_HOME",
  "ANDROID_SDK_ROOT",
  "RUSTUP_HOME",
  "GOROOT",
  "PYENV",
  "PYENV_ROOT",
  "PNPM_HOME",
  "BUN_INSTALL",
  "DOTNET_ROOT",
  "FLUTTER_ROOT",
  "CONDA_PREFIX",
  "VIRTUAL_ENV",
  "GRADLE_HOME",
  "M2_HOME",
  "MAVEN_HOME",
  "SCOOP",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "REQUESTS_CA_BUNDLE",
  "GIT_SSL_CAINFO",
];

const INSTALLED_TOOLCHAINS: ReadonlyArray<readonly [variable: string, folder: string]> = [
  ["RUSTUP_HOME", ".rustup"],
  ["ANDROID_HOME", "AppData\\Local\\Android\\Sdk"],
];

const OTHER_SERVICE_TOKENS = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
  "GITLAB_TOKEN",
  "NPM_TOKEN",
  "NODE_AUTH_TOKEN",
  "CARGO_REGISTRY_TOKEN",
];

const TOOL_LAYOUTS = new Map<string, readonly string[]>([
  ["bin", ["lib", "lib64", "libexec", "share", "include", "jre", "conf", "usr", "packages"]],
  ["cmd", ["usr", "mingw64", "ucrt64"]],
  ["condabin", ["conda-meta"]],
  ["scripts", ["python.exe", "conda-meta"]],
  ["shims", ["apps", "versions"]],
]);
const SYSTEM_FOLDERS = new Set(["windows", "program files", "program files (x86)", "programdata", "users"]);
const TOOL_DEPTH_ON_DRIVE = 3;
const SHARED_PARENTS = new Set(["appdata", "local", "roaming", "programs", "microsoft"]);
const PRIVATE_TEXT = /token|passw|secret|_auth|extraheader|:\/\/[^/\s"]*@/iu;

export interface ConfinedTools {
  readonly environment: Readonly<Record<string, string>>;
  readonly writable: readonly string[];
  readonly readable: readonly string[];
  readonly vaults: readonly string[];
  readonly git: { readonly gitRoot: string; readonly gitCopy: string } | null;
}

export interface ConfinedToolsRequest {
  readonly taskFolder: string;
  readonly ownHome: boolean;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
}

function pathEntries(env: NodeJS.ProcessEnv): string[] {
  return (env.PATH ?? env.Path ?? "")
    .split(";")
    .map((entry) => entry.trim().replace(/^"|"$/gu, ""))
    .filter((entry) => parse(entry).root.length >= 3)
    .map((entry) => resolve(entry));
}

function wholeToolFolder(entry: string, home: string): string {
  const parent = dirname(entry);
  const owner = basename(parent).toLowerCase();
  if (parent === home || owner.startsWith(".") || SHARED_PARENTS.has(owner)) return entry;
  const layout = TOOL_LAYOUTS.get(basename(entry).toLowerCase()) ?? [];
  return layout.some((name) => existsSync(join(parent, name))) ? parent : entry;
}

function closedByTheIsolator(folder: string, home: string): boolean {
  if (isPathInside(home, folder)) return folder !== home;
  if (!/^[a-z]:\\/iu.test(folder)) return false;
  const [top = "", ...inside] = folder.slice(3).toLowerCase().split("\\");
  return top !== "" && !SYSTEM_FOLDERS.has(top) && inside.length < TOOL_DEPTH_ON_DRIVE;
}

function realPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

function toolFolders(home: string, env: NodeJS.ProcessEnv): string[] {
  const found = new Set<string>();
  const add = (path: string, pick: (path: string) => string) => {
    if (!existsSync(path)) return;
    for (const candidate of [path, realPath(path)]) {
      const folder = pick(candidate);
      if (closedByTheIsolator(folder, home)) found.add(folder);
    }
  };
  for (const entry of pathEntries(env)) add(entry, (path) => wholeToolFolder(path, home));
  for (const name of TOOL_VARIABLES) {
    const value = env[name]?.trim();
    if (value && !SHARED_PARENTS.has(basename(value).toLowerCase())) add(resolve(value), (path) => path);
  }
  return [...found];
}

export function gitForWindows(env: NodeJS.ProcessEnv): ConfinedTools["git"] {
  const candidates = [
    ...pathEntries(env).flatMap((entry) => [dirname(entry), dirname(dirname(entry))]),
    join(env.ProgramFiles ?? "C:\\Program Files", "Git"),
    ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Programs", "Git")] : []),
  ];
  const runtime = (root: string) => join(root, "usr", "bin", "msys-2.0.dll");
  const gitRoot = candidates.find((root) => existsSync(join(root, "bin", "bash.exe")) && existsSync(runtime(root)));
  if (!gitRoot) return null;
  const { mtimeMs, size } = statSync(runtime(gitRoot));
  const version = createHash("sha256").update([gitRoot.toLowerCase(), mtimeMs, size].join("|")).digest("hex");
  return { gitRoot, gitCopy: join(confinementFolder(), `git-${version.slice(0, 12)}`) };
}

export function withoutPrivateSettings(text: string): string {
  let hiddenSection = false;
  return text
    .split(/\r?\n/u)
    .filter((line) => {
      if (/^\s*\[/u.test(line)) {
        hiddenSection = /^\s*\[(credential|include|includeif)\b/iu.test(line) || PRIVATE_TEXT.test(line);
      }
      return !hiddenSection && !PRIVATE_TEXT.test(line);
    })
    .join("\n");
}

function copyPublicSettings(source: string, target: string): void {
  clearPath(target);
  if (existsSync(source)) writeFileSync(target, withoutPrivateSettings(readFileSync(source, "utf8")), { flag: "wx" });
}

function prepareToolHome(taskFolder: string, home: string): string {
  const owner = createHash("sha256").update(toolHomeOwner(taskFolder).toLowerCase()).digest("hex").slice(0, 16);
  const toolHome = confinementFolder("aberto", "casa", owner);
  for (const name of ["Roaming", "Local"]) mkdirSync(join(toolHome, "AppData", name), { recursive: true });
  for (const name of [".gitconfig", ".npmrc"]) copyPublicSettings(join(home, name), join(toolHome, name));
  const now = new Date();
  utimesSync(toolHome, now, now);
  return toolHome;
}

function gitWithoutSavedLogin(env: NodeJS.ProcessEnv): Record<string, string> {
  const index = Number.parseInt(env.GIT_CONFIG_COUNT ?? "0", 10) || 0;
  return {
    GIT_CONFIG_COUNT: String(index + 1),
    [`GIT_CONFIG_KEY_${index}`]: "credential.helper",
    [`GIT_CONFIG_VALUE_${index}`]: "",
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "never",
  };
}

function toolHomeEnvironment(toolHome: string, home: string, env: NodeJS.ProcessEnv): Record<string, string> {
  const drive = parse(toolHome).root.slice(0, 2);
  const toolchains = INSTALLED_TOOLCHAINS.map(([name, folder]) => [name, join(home, folder)] as const).filter(
    ([name, folder]) => !env[name]?.trim() && existsSync(folder),
  );
  return {
    ...Object.fromEntries(OTHER_SERVICE_TOKENS.map((name) => [name, ""])),
    ...Object.fromEntries(toolchains),
    USERPROFILE: toolHome,
    HOME: toolHome,
    HOMEDRIVE: drive,
    HOMEPATH: toolHome.slice(drive.length),
    APPDATA: join(toolHome, "AppData", "Roaming"),
    LOCALAPPDATA: join(toolHome, "AppData", "Local"),
    GRADLE_USER_HOME: join(toolHome, ".gradle"),
  };
}

export function confinedTools({ taskFolder, ownHome, env, home }: ConfinedToolsRequest): ConfinedTools {
  const toolHome = ownHome ? prepareToolHome(taskFolder, home) : null;
  const homeEnvironment = toolHome ? toolHomeEnvironment(toolHome, home, env) : {};
  return {
    environment: { ...gitWithoutSavedLogin(env), ...homeEnvironment },
    writable: toolHome ? [toolHome] : [],
    readable: toolFolders(home, { ...env, ...homeEnvironment }),
    vaults: PRIVATE_HOME_FOLDERS.map((name) => join(home, name)),
    git: gitForWindows(env),
  };
}
