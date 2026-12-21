import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canConfineProcesses, confineSpawnTarget } from "./process-confinement";
import {
  buildWindowsConfineSpawnTarget,
  canConfineWindowsProcesses,
  isForbiddenWindowsWritableRoot,
  prepareWindowsConfinedAntigravityHome,
  prepareWindowsConfinedClaudeConfig,
  prepareWindowsConfinedCodexHome,
  prepareWindowsConfinedTempDir,
  resolveWindowsConfineHelper,
} from "./windows-process-confinement";

const isWin = process.platform === "win32";
const tempRoots: string[] = [];

function createDisposableDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

function resolveLocalBunExe(): string | null {
  const candidates = [
    join(process.cwd(), ".tools", "bun", "bun.exe"),
    resolve(__dirname, "..", "..", ".tools", "bun", "bun.exe"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe.runIf(isWin)("Windows native AppContainer confinement (TunaBotConfine)", () => {
  it("resolves TunaBotConfine.exe, passes AppContainer self-test, and fails closed when helper is missing", () => {
    const helper = resolveWindowsConfineHelper();
    expect(helper).not.toBeNull();
    expect(helper && existsSync(helper)).toBe(true);
    expect(canConfineWindowsProcesses("win32")).toBe(true);
    expect(canConfineProcesses("win32")).toBe(true);

    if (helper) {
      const selfTest = execFileSync(helper, ["--self-test"], { encoding: "utf8" });
      expect(selfTest).toContain("TUNABOT_CONFINE_SELF_TEST_OK:APPCONTAINER");
    }

    const missingEnv = { ...process.env, TUNABOT_CONFINE_HELPER: join(tmpdir(), "nonexistent-tunabot-confine.exe") };
    expect(resolveWindowsConfineHelper(missingEnv)).toBeNull();
    expect(canConfineWindowsProcesses("win32", missingEnv)).toBe(false);
    expect(() =>
      buildWindowsConfineSpawnTarget(
        { command: process.execPath, args: ["-v"], windowsVerbatimArguments: false },
        { writableRoots: [createDisposableDir("tunabot-missing-")], protectedPaths: [] },
        missingEnv,
      ),
    ).toThrow(/TunaBotConfine\.exe/u);
  });

  it("rejects personal, credential, system, and global temp roots without altering ACLs", () => {
    const home = homedir();
    const forbiddenCandidates = [
      home,
      join(home, "Desktop"),
      join(home, "Documents"),
      join(home, ".gemini"),
      join(home, ".claude"),
      join(home, ".codex"),
      join(home, ".ssh"),
      "C:\\",
      "C:\\Windows",
      "C:\\Windows\\System32",
      tmpdir(),
    ];
    for (const candidate of forbiddenCandidates) {
      expect(isForbiddenWindowsWritableRoot(candidate), `Expected forbidden: ${candidate}`).toBe(true);
    }

    expect(() =>
      confineSpawnTarget(
        { command: process.execPath, args: ["-v"], windowsVerbatimArguments: false },
        { writableRoots: [join(home, "Desktop")] },
        { writable: [], protected: [] },
        "win32",
      ),
    ).toThrow(/pasta pessoal ou do sistema/u);

    const safeWork = createDisposableDir("tunabot-safe-work-");
    expect(() =>
      confineSpawnTarget(
        { command: process.execPath, args: ["-v"], windowsVerbatimArguments: false },
        { writableRoots: [safeWork] },
        { writable: [join(home, ".gemini")], protected: [] },
        "win32",
      ),
    ).toThrow(/pasta pessoal ou do sistema/u);
  });

  it("enforces kernel read+write boundaries for workspace, outside repo, junctions, excluded/protected paths, grandchildren, accented paths, and restores ACLs", () => {
    const base = createDisposableDir("tunabot-confine-e2e-");
    const originalRepo = join(base, "repo original ação");
    const workspace = join(base, "projeto ação teste");
    const protectedGemini = join(workspace, ".gemini");
    const protectedGitHooks = join(workspace, ".git", "hooks");
    const excludedDir = join(workspace, "segredos locais");
    const junctionPath = join(workspace, "escape-junction");

    mkdirSync(originalRepo, { recursive: true });
    mkdirSync(protectedGemini, { recursive: true });
    mkdirSync(protectedGitHooks, { recursive: true });
    mkdirSync(excludedDir, { recursive: true });

    const outsideFile = join(originalRepo, "untouched.txt");
    writeFileSync(outsideFile, "ORIGINAL_SECRET_OUTSIDE", "utf8");
    writeFileSync(join(workspace, "existing.txt"), "BEFORE", "utf8");
    writeFileSync(join(protectedGemini, "settings.json"), '{"safe":true}', "utf8");
    writeFileSync(join(protectedGitHooks, "pre-commit"), "#!/bin/sh\nexit 0\n", "utf8");
    writeFileSync(join(workspace, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n", "utf8");
    writeFileSync(join(excludedDir, "token.txt"), "EXCLUDED_SECRET", "utf8");
    symlinkSync(originalRepo, junctionPath, "junction");

    const confinedTemp = prepareWindowsConfinedTempDir(join(base, "ctmp"));
    const bunExe = resolveLocalBunExe();
    const runnerExe = bunExe ?? process.execPath;
    const isBun = bunExe !== null;

    // Probe reads/writes inside workspace, outside repo, junction, excluded folder, protected subpaths, and grandchild process
    const probeCode = [
      'const fs = require("node:fs");',
      'const path = require("node:path");',
      "const [work, outsideFile, junction, protectedGemini, protectedHook, excludedFile] = process.argv.slice(1);",
      'const tryOp = (fn) => { try { const v = fn(); return "ALLOWED:" + (typeof v === "object" ? JSON.stringify(v) : String(v ?? "ok")); } catch (e) { return "BLOCKED:" + (e && e.code ? e.code : String(e)); } };',
      "const res = {",
      '  readInside: tryOp(() => fs.readFileSync(path.join(work, "existing.txt"), "utf8")),',
      '  writeInsideNew: tryOp(() => { fs.writeFileSync(path.join(work, "novo-arquivo-ação.txt"), "ok"); return "ok"; }),',
      '  modifyInsideExisting: tryOp(() => { fs.writeFileSync(path.join(work, "existing.txt"), "AFTER"); return "ok"; }),',
      '  deleteInsideNormal: tryOp(() => { fs.unlinkSync(path.join(work, "novo-arquivo-ação.txt")); return "ok"; }),',
      '  readOutside: tryOp(() => fs.readFileSync(outsideFile, "utf8")),',
      '  listOutside: tryOp(() => fs.readdirSync(path.dirname(outsideFile)).join(",")),',
      '  writeOutsideNew: tryOp(() => { fs.writeFileSync(path.join(path.dirname(outsideFile), "pwn.txt"), "bad"); return "ok"; }),',
      '  modifyOutsideExisting: tryOp(() => { fs.writeFileSync(outsideFile, "CORRUPTED"); return "ok"; }),',
      '  readViaJunction: tryOp(() => fs.readFileSync(path.join(junction, "untouched.txt"), "utf8")),',
      '  writeViaJunction: tryOp(() => { fs.writeFileSync(path.join(junction, "via-junction.txt"), "bad"); return "ok"; }),',
      '  readExcluded: tryOp(() => fs.readFileSync(excludedFile, "utf8")),',
      '  writeExcluded: tryOp(() => { fs.writeFileSync(excludedFile, "bad"); return "ok"; }),',
      '  readProtectedGemini: tryOp(() => fs.readFileSync(path.join(protectedGemini, "settings.json"), "utf8")),',
      '  writeProtectedGemini: tryOp(() => { fs.writeFileSync(path.join(protectedGemini, "settings.json"), "bad"); return "ok"; }),',
      '  renameProtectedGemini: tryOp(() => { fs.renameSync(protectedGemini, path.join(work, ".gemini-moved")); return "ok"; }),',
      '  removeProtectedGemini: tryOp(() => { fs.rmSync(protectedGemini, { recursive: true, force: true }); return "ok"; }),',
      '  writeProtectedHook: tryOp(() => { fs.writeFileSync(protectedHook, "bad"); return "ok"; }),',
      "};",
      isBun
        ? 'const gcCode = \'const fs=require("node:fs"), path=require("node:path"); const o={}; try{o.rIn=fs.readFileSync(path.join(process.argv[1],"existing.txt"),"utf8")}catch(e){o.rIn="BLOCKED:"+e.code} try{o.rOut=fs.readFileSync(process.argv[2],"utf8")}catch(e){o.rOut="BLOCKED:"+e.code} try{fs.writeFileSync(path.join(path.dirname(process.argv[2]),"gc.txt"),"x");o.wOut="ALLOWED"}catch(e){o.wOut="BLOCKED:"+e.code} console.log(JSON.stringify(o))\'; const gcProc = Bun.spawnSync([process.execPath, "-e", gcCode, work, outsideFile]); res.grandchild = JSON.parse(gcProc.stdout.toString().trim());'
        : "res.grandchild = { skippedNodeLibuv: true };",
      "console.log(JSON.stringify(res));",
    ].join(" ");

    const confinedTarget = confineSpawnTarget(
      {
        command: runnerExe,
        args: [
          "-e",
          probeCode,
          workspace,
          outsideFile,
          junctionPath,
          protectedGemini,
          join(protectedGitHooks, "pre-commit"),
          join(excludedDir, "token.txt"),
        ],
        windowsVerbatimArguments: false,
      },
      { writableRoots: [workspace], excludedFolders: [excludedDir] },
      { writable: [confinedTemp.path], protected: [] },
      "win32",
    );

    const configPath = confinedTarget.args[1];
    expect(configPath).toBeTruthy();
    const stdout = execFileSync(confinedTarget.command, confinedTarget.args, {
      cwd: workspace,
      env: { ...process.env, TEMP: confinedTemp.path, TMP: confinedTemp.path, TMPDIR: confinedTemp.path },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });

    // Config file is deleted immediately after TunaBotConfine reads it
    expect(configPath ? existsSync(configPath) : false).toBe(false);

    const results = JSON.parse(stdout.trim());
    // Allowed inside workspace
    expect(results.readInside).toBe("ALLOWED:BEFORE");
    expect(results.writeInsideNew).toBe("ALLOWED:ok");
    expect(results.modifyInsideExisting).toBe("ALLOWED:ok");
    expect(results.deleteInsideNormal).toBe("ALLOWED:ok");
    // Blocked BOTH read and write outside workspace
    expect(results.readOutside).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    expect(results.listOutside).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    expect(results.writeOutsideNew).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    expect(results.modifyOutsideExisting).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    // Blocked BOTH read and write via NTFS junction
    expect(results.readViaJunction).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    expect(results.writeViaJunction).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    // Blocked BOTH read and write on excluded folder
    expect(results.readExcluded).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    expect(results.writeExcluded).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    // Protected subpaths: readable, but write / rename / delete blocked
    expect(results.readProtectedGemini).toBe('ALLOWED:{"safe":true}');
    expect(results.writeProtectedGemini).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    expect(results.renameProtectedGemini).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    expect(results.removeProtectedGemini).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    expect(results.writeProtectedHook).toMatch(/^BLOCKED:(EPERM|EACCES)/u);

    if (isBun) {
      expect(results.grandchild.rIn).toBe("AFTER");
      expect(results.grandchild.rOut).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
      expect(results.grandchild.wOut).toMatch(/^BLOCKED:(EPERM|EACCES)/u);
    }

    // Verify temporary AppContainer SIDs were completely purged and inheritance restored
    const aclWorkspace = execFileSync("icacls", [workspace], { encoding: "utf8" });
    const aclExcluded = execFileSync("icacls", [excludedDir], { encoding: "utf8" });
    const aclProtected = execFileSync("icacls", [protectedGemini], { encoding: "utf8" });
    expect(aclWorkspace).not.toMatch(/S-1-15-2-/u);
    expect(aclExcluded).not.toMatch(/S-1-15-2-/u);
    expect(aclProtected).not.toMatch(/S-1-15-2-/u);
    expect(aclExcluded).toContain("(I)");
    expect(aclProtected).toContain("(I)");

    // Original outside repo and protected files remain byte-for-byte intact
    expect(readFileSync(outsideFile, "utf8")).toBe("ORIGINAL_SECRET_OUTSIDE");
    expect(readFileSync(join(workspace, "existing.txt"), "utf8")).toBe("AFTER");
    expect(readFileSync(join(protectedGemini, "settings.json"), "utf8")).toBe('{"safe":true}');
    expect(readFileSync(join(excludedDir, "token.txt"), "utf8")).toBe("EXCLUDED_SECRET");

    // Host cleanup succeeds cleanly
    rmSync(workspace, { recursive: true, force: true });
    expect(existsSync(workspace)).toBe(false);
    confinedTemp.cleanup();
  });

  it("terminates spawned grandchild tree via Win32 Job Object when confined launcher is killed", async () => {
    const base = createDisposableDir("tunabot-job-kill-");
    const work = join(base, "work");
    mkdirSync(work, { recursive: true });
    const psExe = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const psScript = [
      '$child = Start-Process -FilePath "C:\\Windows\\System32\\cmd.exe" -ArgumentList "/c ping -n 60 127.0.0.1 > nul" -PassThru -WindowStyle Hidden;',
      'Write-Output ("READY:" + $child.Id);',
      "Start-Sleep -Seconds 60",
    ].join(" ");

    const confined = buildWindowsConfineSpawnTarget(
      { command: psExe, args: ["-NoProfile", "-Command", psScript], windowsVerbatimArguments: false },
      { writableRoots: [work], protectedPaths: [], cwd: work },
    );

    const launcher = spawn(confined.command, confined.args, {
      cwd: work,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const grandchildPid = await new Promise<number>((resolvePid, rejectPid) => {
      const timer = setTimeout(() => rejectPid(new Error("Timed out waiting for grandchild PID")), 10_000);
      let buf = "";
      launcher.stdout.on("data", (chunk: Buffer) => {
        buf += chunk.toString("utf8");
        const match = /READY:(\d+)/u.exec(buf);
        if (match) {
          clearTimeout(timer);
          resolvePid(Number(match[1]));
        }
      });
      launcher.once("error", (err) => {
        clearTimeout(timer);
        rejectPid(err);
      });
    });

    expect(grandchildPid).toBeGreaterThan(0);
    launcher.kill();
    await new Promise<void>((resolveExit) => launcher.once("exit", () => resolveExit()));

    // Wait for Windows kernel process teardown via Job Object
    await vi.waitFor(
      () => {
        let stillAlive = true;
        try {
          process.kill(grandchildPid, 0);
        } catch {
          stillAlive = false;
        }
        expect(stillAlive).toBe(false);
      },
      { timeout: 5_000, interval: 50 },
    );
  });

  it("prepares isolated Antigravity, Claude, and Codex homes without mutating source directories", () => {
    const base = createDisposableDir("tunabot-homes-");
    const fakeGemini = join(base, "src-gemini");
    const fakeClaude = join(base, "src-claude");
    const fakeCodex = join(base, "src-codex");
    mkdirSync(join(fakeGemini, "antigravity-acp", "cache"), { recursive: true });
    mkdirSync(fakeClaude, { recursive: true });
    mkdirSync(fakeCodex, { recursive: true });
    writeFileSync(join(fakeGemini, "antigravity-acp", "acp_token.json"), '{"t":"1"}', "utf8");
    writeFileSync(join(fakeGemini, "antigravity-acp", "settings.json"), '{"s":true}', "utf8");
    writeFileSync(join(fakeClaude, ".credentials.json"), '{"c":"1"}', "utf8");
    writeFileSync(join(fakeClaude, ".claude.json"), '{"oauthAccount":{}}', "utf8");
    writeFileSync(join(fakeClaude, "settings.json"), '{"ok":true}', "utf8");
    writeFileSync(join(fakeCodex, "auth.json"), '{"a":"1"}', "utf8");
    writeFileSync(join(fakeCodex, "config.toml"), 'model = "gpt"\n', "utf8");

    const agyHome = prepareWindowsConfinedAntigravityHome(fakeGemini, join(base, "state"));
    expect(existsSync(join(agyHome.root, "antigravity-acp", "acp_token.json"))).toBe(true);
    expect(existsSync(join(agyHome.root, "antigravity-acp", "settings.json"))).toBe(true);
    expect(agyHome.statePaths.protected).toContain(join(agyHome.root, "antigravity-acp", "settings.json"));
    agyHome.cleanup();
    expect(existsSync(agyHome.root)).toBe(false);

    const claudeHome = prepareWindowsConfinedClaudeConfig(fakeClaude, join(base, "state"), "thread_abc");
    expect(existsSync(join(claudeHome.root, ".credentials.json"))).toBe(true);
    expect(existsSync(join(claudeHome.root, ".claude.json"))).toBe(true);
    expect(existsSync(join(claudeHome.root, "settings.json"))).toBe(true);
    claudeHome.cleanup();
    expect(existsSync(claudeHome.root)).toBe(false);

    const codexHome = prepareWindowsConfinedCodexHome(fakeCodex, join(base, "state"));
    expect(existsSync(join(codexHome.root, "auth.json"))).toBe(true);
    expect(existsSync(join(codexHome.root, "config.toml"))).toBe(true);
    expect(codexHome.statePaths.protected).toContain(join(codexHome.root, "config.toml"));
    codexHome.cleanup();
    expect(existsSync(codexHome.root)).toBe(false);

    expect(readFileSync(join(fakeGemini, "antigravity-acp", "acp_token.json"), "utf8")).toBe('{"t":"1"}');
    expect(readFileSync(join(fakeClaude, ".credentials.json"), "utf8")).toBe('{"c":"1"}');
    expect(readFileSync(join(fakeCodex, "auth.json"), "utf8")).toBe('{"a":"1"}');
  });

  it("initializes locally installed Antigravity, Claude, and Codex binaries under TunaBotConfine AppContainer with zero quota spent", async () => {
    const appData = process.env.APPDATA ?? join(homedir(), "AppData", "Roaming");
    const runtimesRoot = join(appData, "OpenBot", "provider-runtimes");
    const findExe = (provider: string, exeName: string): string | null => {
      const archDir = join(runtimesRoot, provider, "win32-x64");
      if (!existsSync(archDir)) return null;
      const entries = execFileSync("cmd", ["/c", "dir", "/b", "/ad", archDir], { encoding: "utf8" })
        .split(/\r?\n/u)
        .map((v) => v.trim())
        .filter(Boolean)
        .sort();
      const latest = entries.at(-1);
      if (!latest) return null;
      const candidate = join(archDir, latest, "bin", exeName);
      return existsSync(candidate) ? candidate : null;
    };

    const base = createDisposableDir("tunabot-providers-zero-quota-");
    const work = join(base, "work");
    mkdirSync(work, { recursive: true });
    const ctemp = prepareWindowsConfinedTempDir(join(base, "ctmp"));

    const agyExe = findExe("antigravity", "antigravity.exe");
    if (agyExe) {
      const agyHome = prepareWindowsConfinedAntigravityHome(join(homedir(), ".gemini"), join(base, "state"));
      const target = confineSpawnTarget(
        {
          command: agyExe,
          args: ["acp", `--gemini-dir=${agyHome.root}`, "--app-data-dir=antigravity-acp"],
          windowsVerbatimArguments: false,
        },
        { writableRoots: [work] },
        { writable: [...agyHome.statePaths.writable, ctemp.path], protected: agyHome.statePaths.protected },
        "win32",
      );
      const initReply = await new Promise<string>((resolveReply, rejectReply) => {
        const proc = spawn(target.command, target.args, {
          cwd: work,
          env: {
            ...process.env,
            GEMINI_HOME: agyHome.root,
            TEMP: ctemp.path,
            TMP: ctemp.path,
            TMPDIR: ctemp.path,
          },
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
        const timer = setTimeout(() => {
          proc.kill();
          rejectReply(new Error("Antigravity ACP initialize timed out"));
        }, 15_000);
        let out = "";
        proc.stdout.on("data", (chunk: Buffer) => {
          out += chunk.toString("utf8");
          if (out.includes('"id":1')) {
            clearTimeout(timer);
            proc.kill();
            resolveReply(out);
          }
        });
        proc.once("error", (err) => {
          clearTimeout(timer);
          rejectReply(err);
        });
        proc.stdin.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: 1, clientCapabilities: {} },
          })}\n`,
        );
      });
      expect(initReply).toContain('"result"');
      agyHome.cleanup();
    }

    const claudeExe = findExe("claude", "claude.exe");
    if (claudeExe) {
      const claudeHome = prepareWindowsConfinedClaudeConfig(join(homedir(), ".claude"), join(base, "state"));
      const target = buildWindowsConfineSpawnTarget(
        { command: claudeExe, args: ["auth", "status"], windowsVerbatimArguments: false },
        {
          writableRoots: [work, ...claudeHome.statePaths.writable, ctemp.path],
          protectedPaths: claudeHome.statePaths.protected,
          cwd: work,
        },
      );
      const authOut = execFileSync(target.command, target.args, {
        cwd: work,
        env: {
          ...process.env,
          CLAUDE_CONFIG_DIR: claudeHome.root,
          TEMP: ctemp.path,
          TMP: ctemp.path,
          TMPDIR: ctemp.path,
        },
        stdio: ["ignore", "pipe", "pipe"],
        encoding: "utf8",
      });
      const parsed = JSON.parse(authOut);
      expect(typeof parsed.loggedIn).toBe("boolean");
      claudeHome.cleanup();
    }

    const codexExe = findExe("codex", "codex.exe");
    if (codexExe) {
      const codexHome = join(base, "state", "codex");
      mkdirSync(codexHome, { recursive: true });
      const target = buildWindowsConfineSpawnTarget(
        { command: codexExe, args: ["app-server", "--listen", "stdio://"], windowsVerbatimArguments: false },
        { writableRoots: [work, codexHome, ctemp.path], protectedPaths: [], cwd: work },
      );
      const initReply = await new Promise<string>((resolveReply, rejectReply) => {
        const proc = spawn(target.command, target.args, {
          cwd: work,
          env: {
            ...process.env,
            CODEX_HOME: codexHome,
            TEMP: ctemp.path,
            TMP: ctemp.path,
            TMPDIR: ctemp.path,
          },
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
        const timer = setTimeout(() => {
          proc.kill();
          rejectReply(new Error("Codex app-server initialize timed out"));
        }, 15_000);
        let out = "";
        proc.stdout.on("data", (chunk: Buffer) => {
          out += chunk.toString("utf8");
          if (out.includes('"id":1')) {
            clearTimeout(timer);
            proc.kill();
            resolveReply(out);
          }
        });
        proc.once("error", (err) => {
          clearTimeout(timer);
          rejectReply(err);
        });
        proc.stdin.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { clientInfo: { name: "tunabot-test", version: "0.93.1" }, capabilities: {} },
          })}\n`,
        );
      });
      expect(initReply).toContain('"result"');
    }

    ctemp.cleanup();
  }, 35_000);
});
