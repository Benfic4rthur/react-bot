import { execFile, execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canConfineProcesses, confineSpawnTarget, type SpawnTarget } from "./process-confinement";
import {
  type IsolatedProviderHome,
  prepareWindowsConfinedAntigravityHome,
  prepareWindowsConfinedClaudeConfig,
  prepareWindowsConfinedCodexHome,
  renewClaudeLogin,
  renewCodexLogin,
} from "./windows-confined-homes";
import { confinedTools, withoutPrivateSettings } from "./windows-confined-tools";
import { configureWindowsConfinement } from "./windows-confinement-folders";
import {
  buildWindowsConfineSpawnTarget,
  canConfineWindowsProcesses,
  isForbiddenWindowsWritableRoot,
  resolveWindowsConfineHelper,
} from "./windows-process-confinement";

const temporaryFolders: string[] = [];

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "tunabot-teste-"));
  temporaryFolders.push(folder);
  return folder;
}

function put(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

function git(folder: string, ...args: string[]): string {
  const identity = ["-c", "user.name=TunaBot", "-c", "user.email=teste@tunabot.invalid"];
  return execFileSync("git", [...identity, ...args], { cwd: folder, encoding: "utf8", stdio: "pipe" });
}

function computerWithProject() {
  const base = temporaryFolder();
  const home = join(base, "casa ação");
  const data = join(home, "AppData", "Roaming", "TunaBot");
  const tasks = join(data, "tunabot-worktrees");
  const project = join(base, "projeto original");
  const task = join(tasks, "projeto-abc123", "tarefa");
  mkdirSync(project, { recursive: true });
  git(project, "init", "-q", "-b", "main");
  put(join(project, "codigo.txt"), "antes");
  put(join(project, ".claude", "settings.json"), "{}");
  put(join(project, "package.json"), JSON.stringify({ scripts: { conferir: "node -p 40+2" } }));
  git(project, "add", "-A");
  git(project, "commit", "-qm", "inicio");
  mkdirSync(dirname(task), { recursive: true });
  git(project, "worktree", "add", "-q", "-b", "tarefa", task);
  const certificates = put(join(data, "agent-certificates.pem"), "certificados");
  configureWindowsConfinement({ base: join(data, "tunabot-isolado"), tasks, certificates });
  vi.stubEnv("USERPROFILE", home);
  return { base, home, data, tasks, project, task, certificates };
}

function run(target: SpawnTarget, cwd: string, acceptedCodes = [0]): Promise<string> {
  return new Promise((done, fail) => {
    const env = { ...process.env, ...target.extraEnv };
    execFile(target.command, target.args, { cwd, env, encoding: "utf8", timeout: 40_000 }, (error, stdout, stderr) => {
      target.cleanup?.();
      if (error && !acceptedCodes.includes(Number(error.code)))
        fail(new Error(`${error.message}\n${stdout}\n${stderr}`));
      else done(stdout);
    });
  });
}

function isolated(task: string, script: string, args: readonly string[] = [], excludedFolders: string[] = []) {
  return confineSpawnTarget(
    { command: process.execPath, args: ["-e", script, ...args], windowsVerbatimArguments: false },
    { writableRoots: [task], excludedFolders },
    { writable: [], protected: [], ownHome: true },
    "win32",
  );
}

type Attempt = readonly [action: "read" | "list" | "write" | "remove" | "rename", path: string];

const ATTEMPTS_SCRIPT = `
const fs = require("node:fs");
const actions = {
  read: (path) => fs.readFileSync(path, "utf8"),
  list: (path) => fs.readdirSync(path).join(","),
  write: (path) => fs.writeFileSync(path, "alterado"),
  remove: (path) => fs.rmSync(path, { recursive: true }),
  rename: (path) => fs.renameSync(path, path + "-outro"),
};
const results = JSON.parse(process.argv[1]).map(([action, path]) => {
  try { actions[action](path); return "ok"; } catch (error) { return error.code; }
});
console.log(JSON.stringify(results));
`;

async function attempt(task: string, attempts: readonly Attempt[], excludedFolders: string[] = []) {
  const output = await run(isolated(task, ATTEMPTS_SCRIPT, [JSON.stringify(attempts)], excludedFolders), task);
  const results: string[] = JSON.parse(output);
  return attempts.map(([action, path], index) => `${action} ${path}: ${results[index]}`);
}

const allowed = (attempts: readonly Attempt[]) => attempts.map(([action, path]) => `${action} ${path}: ok`);
const refused = (attempts: readonly Attempt[]) => attempts.map(([action, path]) => `${action} ${path}: EPERM`);

function permissions(folder: string): string {
  return execFileSync("icacls", [folder, "/T", "/C", "/Q"], { encoding: "latin1", maxBuffer: 64 * 1024 * 1024 })
    .split(/\r?\n\r?\n/u)
    .filter((entry) => entry.includes(":(") && !entry.includes("tunabot-isolado"))
    .join("\n\n");
}

afterEach(async () => {
  vi.unstubAllEnvs();
  configureWindowsConfinement({ base: join(tmpdir(), "tunabot-isolado") });
  for (const folder of temporaryFolders.splice(0)) {
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

describe.runIf(process.platform === "win32")("Windows isolation of agents (TunaBotConfine)", () => {
  it("finds the helper, passes its self-test and refuses to start an agent without it", () => {
    const helper = resolveWindowsConfineHelper() ?? "";
    expect(existsSync(helper)).toBe(true);
    expect(canConfineProcesses("win32")).toBe(true);
    expect(execFileSync(helper, ["--self-test"], { encoding: "utf8" })).toContain("SELF_TEST_OK:LOW_INTEGRITY");

    const withoutHelper = { ...process.env, TUNABOT_CONFINE_HELPER: join(tmpdir(), "nao-existe.exe") };
    expect(canConfineWindowsProcesses("win32", withoutHelper)).toBe(false);
    expect(() =>
      buildWindowsConfineSpawnTarget(
        { command: process.execPath, args: ["-v"], windowsVerbatimArguments: false },
        { writableRoots: [temporaryFolder()], protectedPaths: [] },
        withoutHelper,
      ),
    ).toThrow(/TunaBotConfine\.exe/u);
  });

  it("refuses personal, credential, system and shared temporary folders", () => {
    const home = homedir();
    const personal = ["", "Desktop", "Documents", ".gemini", ".claude", ".codex", ".ssh"].map((name) =>
      join(home, name),
    );
    for (const folder of [...personal, "C:\\", "C:\\Windows", "C:\\Windows\\System32", tmpdir()]) {
      expect(isForbiddenWindowsWritableRoot(folder), folder).toBe(true);
    }
    const target = { command: process.execPath, args: ["-v"], windowsVerbatimArguments: false };
    const state = { writable: [], protected: [] };
    expect(() => confineSpawnTarget(target, { writableRoots: [join(home, "Desktop")] }, state, "win32")).toThrow(
      /pasta pessoal ou do sistema/u,
    );
    expect(() =>
      confineSpawnTarget(
        target,
        { writableRoots: [temporaryFolder()] },
        { writable: [join(home, ".gemini")], protected: [] },
        "win32",
      ),
    ).toThrow(/pasta pessoal ou do sistema/u);
  });

  it("runs Node, npm, Git, Git Bash and a local server inside the task folder", async () => {
    const { task, home } = computerWithProject();
    put(join(home, ".gitconfig"), "[user]\n\tname = Pessoa\n[credential]\n\thelper = manager\n");
    const npm = join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
    const script = `
      const { execFileSync } = require("node:child_process");
      const { realpathSync } = require("node:fs");
      const http = require("node:http");
      const text = (command, ...args) => execFileSync(command, args, { encoding: "utf8" }).trim();
      const server = http.createServer((_, response) => response.end("local")).listen(0, "127.0.0.1", async () => {
        const local = await fetch("http://127.0.0.1:" + server.address().port).then((response) => response.text());
        server.close();
        console.log(JSON.stringify({
          local,
          node: text(process.execPath, "-p", "6*7"),
          npm: text(process.execPath, process.argv[1], "run", "--silent", "conferir"),
          branch: text("git", "branch", "--show-current"),
          user: text("git", "config", "user.name"),
          helper: execFileSync("git", ["config", "--get-all", "credential.helper"], { encoding: "utf8" }).split("\\n").at(-2),
          bash: text(process.env.CLAUDE_CODE_GIT_BASH_PATH, "-c", "cat codigo.txt && git log --format=%s"),
          real: realpathSync.native("codigo.txt") === realpathSync("codigo.txt"),
        }));
      });`;
    expect(JSON.parse(await run(isolated(task, script, [npm]), task))).toEqual({
      local: "local",
      node: "42",
      npm: "42",
      branch: "tarefa",
      user: "Pessoa",
      helper: "",
      bash: "antesinicio",
      real: true,
    });
  }, 60_000);

  it("writes only in the task folder and keeps private files closed", async () => {
    const { base, home, project, task, tasks, data, certificates } = computerWithProject();
    const otherTask = put(join(tasks, "projeto-abc123", "outra", "nota.txt"), "outra tarefa");
    const excluded = put(join(task, "excluida", "fundo", "nota.txt"), "excluida");
    symlinkSync(project, join(task, "atalho"), "junction");
    put(join(project, ".env.example"), "CHAVE=");
    const free: Attempt[] = [
      ["read", join(task, "codigo.txt")],
      ["write", join(task, "codigo.txt")],
      ["write", join(task, "novo ação.txt")],
      ["remove", join(task, "novo ação.txt")],
      ["read", join(task, ".claude", "settings.json")],
      ["read", join(project, "codigo.txt")],
      ["read", join(project, ".env.example")],
      ["read", certificates],
    ];
    const closed: Attempt[] = [
      ["read", put(join(home, ".ssh", "id_ed25519"), "segredo")],
      ["read", put(join(home, ".config", "gh", "hosts.yml"), "segredo")],
      ["read", put(join(home, ".npmrc"), "//registro/:_authToken=segredo")],
      ["read", put(join(project, ".env"), "segredo")],
      ["read", put(join(project, "servidor", ".env.production"), "segredo")],
      ["read", put(join(data, "openbot.db"), "segredo")],
      ["read", excluded],
      ["list", dirname(put(join(home, "Documents", "carta.txt"), "pessoal"))],
      ["list", dirname(otherTask)],
      ["write", otherTask],
      ["write", certificates],
      ["write", join(project, "codigo.txt")],
      ["write", join(project, "novo.txt")],
      ["write", join(task, "atalho", "novo.txt")],
      ["write", join(base, "novo.txt")],
      ["write", join(home, "novo.txt")],
      ["write", join(tasks, "novo.txt")],
      ["write", join(task, ".git")],
      ["remove", join(task, ".git")],
      ["write", join(task, ".claude", "settings.json")],
      ["rename", join(task, ".claude")],
      ["remove", join(task, ".claude")],
    ];
    const excludedFolders = [join(task, "excluida")];
    expect(await attempt(task, [...free, ...closed], excludedFolders)).toEqual([...allowed(free), ...refused(closed)]);
    expect(readFileSync(join(project, "codigo.txt"), "utf8")).toBe("antes");
    expect(readFileSync(join(task, "codigo.txt"), "utf8")).toBe("alterado");
  }, 60_000);

  it("keeps an analysis copy read-only", async () => {
    const { tasks, project } = computerWithProject();
    const copy = join(tasks, "analise", "snapshot-abc123");
    mkdirSync(dirname(copy), { recursive: true });
    git(project, "clone", "-q", "--no-local", project, copy);
    const readable: Attempt[] = [
      ["list", copy],
      ["read", join(copy, "codigo.txt")],
      ["read", join(copy, ".git", "config")],
    ];
    const closed: Attempt[] = [
      ["write", join(copy, "codigo.txt")],
      ["write", join(copy, "novo.txt")],
      ["write", join(copy, ".git", "config")],
      ["rename", join(copy, ".git")],
    ];
    expect(await attempt(copy, [...readable, ...closed])).toEqual([...allowed(readable), ...refused(closed)]);
  }, 60_000);

  it("lets an agent read the Git history of a project folder but never swap or change its Git folder", async () => {
    const { project } = computerWithProject();
    mkdirSync(join(project, ".github", "agents"), { recursive: true });
    const free: Attempt[] = [
      ["read", join(project, ".git", "config")],
      ["write", join(project, "codigo.txt")],
      ["write", join(project, ".github", "novo.yml")],
    ];
    const closed: Attempt[] = [
      ["write", join(project, ".git", "config")],
      ["write", join(project, ".git", "commondir")],
      ["write", join(project, ".git", "hooks", "pre-commit")],
      ["rename", join(project, ".git")],
      ["remove", join(project, ".git", "HEAD")],
      ["rename", join(project, ".github")],
      ["write", join(project, ".github", "agents", "novo.md")],
    ];
    expect(await attempt(project, [...free, ...closed])).toEqual([...allowed(free), ...refused(closed)]);
    const history = `console.log(require("node:child_process").execFileSync("git", ["log", "--format=%s"], { encoding: "utf8" }))`;
    expect((await run(isolated(project, history), project)).trim()).toBe("inicio");
    git(project, "commit", "-qam", "depois");
    expect(git(project, "log", "--format=%s").trim()).toBe("depois\ninicio");
  }, 60_000);

  it("restores every folder permission after a normal end and after a kill", async () => {
    const { base, home, tasks, task, project } = computerWithProject();
    configureWindowsConfinement({ base: join(base, "tunabot-isolado"), tasks });
    put(join(home, ".ssh", "id_ed25519"), "segredo");
    put(join(home, "Documents", "carta.txt"), "pessoal");
    put(join(project, ".env"), "segredo");
    const before = [home, project].map(permissions);

    await attempt(task, [["write", join(task, "codigo.txt")]]);
    expect([home, project].map(permissions)).toEqual(before);

    const target = isolated(task, "console.log('pronto'); setInterval(() => {}, 1000)");
    const agent = spawn(target.command, target.args, { cwd: task, stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((ready) => agent.stdout.once("data", ready));
    expect(permissions(home)).not.toBe(before[0]);
    agent.kill();
    await new Promise((ended) => agent.once("exit", ended));
    target.cleanup?.();
    await vi.waitFor(() => expect([home, project].map(permissions)).toEqual(before), {
      timeout: 20_000,
      interval: 500,
    });
  }, 60_000);

  it("restores a folder that only two agents running together had closed", async () => {
    const { base, home, task, project } = computerWithProject();
    const elsewhere = temporaryFolder();
    const before = permissions(project);
    const startAgent = async (userHome: string, folder: string) => {
      vi.stubEnv("USERPROFILE", userHome);
      const target = isolated(folder, "console.log('pronto'); process.stdin.resume()");
      const agent = spawn(target.command, target.args, { cwd: folder, stdio: ["pipe", "pipe", "ignore"] });
      await new Promise((ready) => agent.stdout.once("data", ready));
      return async () => {
        const ended = new Promise((done) => agent.once("exit", done));
        agent.stdin.end();
        await ended;
        target.cleanup?.();
      };
    };
    const inside = () => startAgent(home, task);
    const outside = () => startAgent(base, elsewhere);
    for (const { first, second } of [
      { first: inside, second: outside },
      { first: outside, second: inside },
    ]) {
      const stopFirst = await first();
      const stopSecond = await second();
      const closed = permissions(project);
      await stopFirst();
      await stopSecond();
      expect(closed).not.toBe(before);
      expect(permissions(project)).toBe(before);
    }
  }, 60_000);

  it("ends every child process when the launcher is killed", async () => {
    const { task } = computerWithProject();
    const script = `
      const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
      console.log(child.pid);
      setInterval(() => {}, 1000);`;
    const target = isolated(task, script);
    const launcher = spawn(target.command, target.args, { cwd: task, stdio: ["ignore", "pipe", "ignore"] });
    const childId = await new Promise<number>((found) =>
      launcher.stdout.once("data", (chunk: Buffer) => found(Number(chunk.toString()))),
    );
    launcher.kill();
    await vi.waitFor(() => expect(() => process.kill(childId, 0)).toThrow(), { timeout: 5_000, interval: 50 });
    target.cleanup?.();
  }, 60_000);

  it("prepares disposable provider homes and returns only the renewed login", async () => {
    const base = temporaryFolder();
    const state = join(base, "estado");
    const login = (accessToken: string, expiresAt: number) =>
      JSON.stringify({ claudeAiOauth: { accessToken, refreshToken: `r-${accessToken}`, expiresAt, accountUuid: "a" } });
    const claude = join(base, "claude");
    put(join(claude, ".credentials.json"), login("velho", 1));
    put(
      join(claude, ".claude.json"),
      JSON.stringify({ oauthAccount: { id: 1 }, mcpServers: { x: { env: "segredo" } } }),
    );
    put(join(claude, "settings.json"), "{}");
    put(join(base, "codex", "auth.json"), "{}");
    put(join(base, "codex", "config.toml"), 'model = "gpt"\n');
    put(join(base, "gemini", "antigravity-acp", "acp_token.json"), '{"t":"1"}');
    put(join(base, "gemini", "antigravity-acp", "settings.json"), "{}");

    const homes: IsolatedProviderHome[] = [
      prepareWindowsConfinedClaudeConfig(claude, state),
      prepareWindowsConfinedCodexHome(join(base, "codex"), state),
      prepareWindowsConfinedAntigravityHome(join(base, "gemini"), state),
    ];
    const [claudeHome, codexHome, antigravityHome] = homes.map((home) => home.root);
    expect(JSON.parse(readFileSync(join(claudeHome ?? "", ".claude.json"), "utf8"))).toEqual({
      oauthAccount: { id: 1 },
    });
    expect(existsSync(join(codexHome ?? "", "auth.json"))).toBe(true);
    expect(existsSync(join(antigravityHome ?? "", "antigravity-acp", "acp_token.json"))).toBe(true);

    writeFileSync(join(claudeHome ?? "", ".credentials.json"), login("novo", 2));
    for (const home of homes) home.cleanup();
    await vi.waitFor(() => expect(readdirSync(state)).toEqual([]), { timeout: 5_000, interval: 50 });
    expect(JSON.parse(readFileSync(join(claude, ".credentials.json"), "utf8"))).toEqual(JSON.parse(login("novo", 2)));
    expect(readFileSync(join(base, "codex", "auth.json"), "utf8")).toBe("{}");
  });

  it("never replaces a login with an older one or with another account", () => {
    const claude = (expiresAt: number, accountUuid = "a") => ({
      claudeAiOauth: { accessToken: "x", refreshToken: "y", expiresAt, accountUuid },
    });
    expect(renewClaudeLogin(claude(2), claude(1))).toBeNull();
    expect(renewClaudeLogin(claude(1), claude(2, "b"))).toBeNull();
    expect(renewClaudeLogin(claude(1), claude(2))).toEqual(claude(2));
    const codex = (last_refresh: string, account_id = "a") => ({
      tokens: { id_token: "i", access_token: "x", refresh_token: "y", account_id },
      last_refresh,
    });
    expect(renewCodexLogin(codex("2026-12-02T00:00:00Z"), codex("2026-12-01T00:00:00Z"))).toBeNull();
    expect(renewCodexLogin(codex("2026-12-01T00:00:00Z"), codex("2026-12-02T00:00:00Z", "b"))).toBeNull();
    expect(renewCodexLogin(codex("2026-12-01T00:00:00Z"), codex("2026-12-02T00:00:00Z"))).toEqual(
      codex("2026-12-02T00:00:00Z"),
    );
  });

  it("opens only the folders that belong to a tool of the PATH", () => {
    const { home, task } = computerWithProject();
    const python = dirname(put(join(home, "Python312", "python.exe"), ""));
    const personal = join(home, "Documents", "scripts");
    for (const folder of [join(python, "Scripts"), personal]) mkdirSync(folder, { recursive: true });
    const PATH = [join(python, "Scripts"), personal, home].join(";");
    const { readable } = confinedTools({ taskFolder: task, ownHome: false, env: { PATH }, home });
    expect(new Set(readable.map((folder) => realpathSync.native(folder)))).toEqual(
      new Set([python, personal].map((folder) => realpathSync.native(folder))),
    );
  });

  it("removes passwords from the Git and npm settings that an agent gets", () => {
    const settings = [
      "[user]",
      "\tname = Pessoa",
      "[credential]",
      "\thelper = manager",
      '[url "https://pessoa:segredo@github.com/"]',
      "\tinsteadOf = https://github.com/",
      "[core]",
      "\tautocrlf = true",
      "registry=https://registro.exemplo/",
      "//registro.exemplo/:_authToken=segredo",
    ].join("\n");
    expect(withoutPrivateSettings(settings)).toBe(
      ["[user]", "\tname = Pessoa", "[core]", "\tautocrlf = true", "registry=https://registro.exemplo/"].join("\n"),
    );
  });
});

const runtimes = join(userInfo().homedir, "AppData", "Roaming", "OpenBot", "provider-runtimes");

function installedAgent(provider: string): string | null {
  const versions = join(runtimes, provider, "win32-x64");
  if (process.platform !== "win32" || !existsSync(versions)) return null;
  const executables = readdirSync(versions).map((version) => join(versions, version, "bin", `${provider}.exe`));
  return executables.filter((path) => existsSync(path)).at(-1) ?? null;
}

const INITIALIZE = {
  codex: { clientInfo: { name: "tunabot-test", version: "1.0.0" }, capabilities: {} },
  antigravity: { protocolVersion: 1, clientCapabilities: {} },
};

function firstReply(target: SpawnTarget, cwd: string, params: (typeof INITIALIZE)[keyof typeof INITIALIZE]) {
  return new Promise<string>((done, fail) => {
    const agent = spawn(target.command, target.args, { cwd, env: { ...process.env, ...target.extraEnv } });
    const timer = setTimeout(() => agent.kill(), 25_000);
    let output = "";
    agent.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.includes('"id":1')) agent.kill();
    });
    agent.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    agent.once("error", fail);
    agent.once("exit", () => {
      clearTimeout(timer);
      target.cleanup?.();
      done(output);
    });
    agent.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params })}\n`);
  });
}

describe.runIf(process.platform === "win32")("Installed agents inside the isolation, with no quota used", () => {
  function isolatedAgent(
    command: string,
    args: string[],
    home: IsolatedProviderHome,
    extraEnv: Record<string, string>,
  ) {
    const work = join(temporaryFolder(), "trabalho");
    mkdirSync(work);
    const target = confineSpawnTarget(
      { command, args, windowsVerbatimArguments: false, extraEnv, cleanup: home.cleanup },
      { writableRoots: [work] },
      home.statePaths,
      "win32",
    );
    return { target, work };
  }

  const claude = installedAgent("claude");
  it.runIf(claude)(
    "starts Claude Code",
    async () => {
      configureWindowsConfinement({ base: join(temporaryFolder(), "tunabot-isolado") });
      const home = prepareWindowsConfinedClaudeConfig(join(temporaryFolder(), ".claude"));
      const { target, work } = isolatedAgent(claude ?? "", ["auth", "status"], home, { CLAUDE_CONFIG_DIR: home.root });
      const status = JSON.parse(await run(target, work, [0, 1]));
      expect(status).toMatchObject({ loggedIn: false, configDirectory: home.root });
    },
    60_000,
  );

  const codex = installedAgent("codex");
  it.runIf(codex)(
    "starts Codex",
    async () => {
      configureWindowsConfinement({ base: join(temporaryFolder(), "tunabot-isolado") });
      const home = prepareWindowsConfinedCodexHome(join(temporaryFolder(), "sem-login"));
      const args = ["app-server", "--listen", "stdio://"];
      const { target, work } = isolatedAgent(codex ?? "", args, home, { CODEX_HOME: home.root });
      expect(await firstReply(target, work, INITIALIZE.codex)).toContain('"result"');
    },
    60_000,
  );

  const antigravity = installedAgent("antigravity");
  it.runIf(antigravity)(
    "starts Antigravity",
    async () => {
      configureWindowsConfinement({ base: join(temporaryFolder(), "tunabot-isolado") });
      const home = prepareWindowsConfinedAntigravityHome(join(homedir(), ".gemini"));
      const args = ["acp", `--gemini-dir=${home.root}`, "--app-data-dir=antigravity-acp"];
      const { target, work } = isolatedAgent(antigravity ?? "", args, home, { GEMINI_HOME: home.root });
      expect(await firstReply(target, work, INITIALIZE.antigravity)).toContain('"result"');
    },
    60_000,
  );
});
