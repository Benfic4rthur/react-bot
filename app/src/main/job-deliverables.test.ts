import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobDetail } from "@openbot/contracts/ipc-jobs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectJobDeliverable, launchJobDeliverable } from "./job-deliverables";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeArchive(content: string): Buffer {
  const before = "outro arquivo";
  const json = JSON.stringify({
    files: {
      "a.txt": { size: before.length, offset: "0" },
      "package.json": { size: content.length, offset: String(before.length) },
    },
  });
  const padded = Math.ceil(json.length / 4) * 4;
  const header = Buffer.alloc(16 + padded);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(padded + 8, 4);
  header.writeUInt32LE(padded + 4, 8);
  header.writeUInt32LE(json.length, 12);
  header.write(json, 16);
  return Buffer.concat([header, Buffer.from(before + content)]);
}

function makeDetail(projectPath: string, overrides?: Partial<JobDetail["job"]>): JobDetail {
  return {
    job: {
      id: "job_deliv_1",
      projectId: "proj_1",
      projectName: "Busca-vagas",
      projectPath,
      title: "Busca Vagas",
      jobKind: "task",
      taskDescription: "Criar app",
      draftTask: "",
      draftFolderPath: null,
      status: "approved",
      currentStage: "user_approval",
      interruptedStage: null,
      executionMode: "openbot_live",
      roleAssignments: { plan: "codex", implement: "claude", review: "antigravity", evaluate: "codex" },
      roleModelConfigs: {
        plan: { model: null, reasoningEffort: "medium" },
        implement: { model: null, reasoningEffort: "medium" },
        review: { model: null, reasoningEffort: "medium" },
        evaluate: { model: null, reasoningEffort: "medium" },
      },
      githubRepoFullName: null,
      githubRepoPrivate: null,
      githubPublishStatus: "idle",
      githubPublishSummary: null,
      revisionRound: 1,
      maxRevisionRounds: 3,
      createdAt: "2026-12-19T13:00:00.000Z",
      updatedAt: "2026-12-19T14:00:00.000Z",
      confirmedAt: "2026-12-19T13:00:00.000Z",
      completedAt: "2026-12-19T14:00:00.000Z",
      lastEventPreview: null,
      pendingApprovalId: null,
      ...overrides,
    },
    project: null,
    stageRuns: [],
    timeline: [],
    changedFiles: [],
    testResults: [],
    reviews: [],
    approvals: [],
    providerStatus: [],
    defaultRoleAssignments: { plan: "codex", implement: "claude", review: "antigravity", evaluate: "codex" },
    defaultRoleModelConfigs: {
      plan: { model: null, reasoningEffort: "medium" },
      implement: { model: null, reasoningEffort: "medium" },
      review: { model: null, reasoningEffort: "medium" },
      evaluate: { model: null, reasoningEffort: "medium" },
    },
    stageUsage: [],
    liveUsage: null,
    liveActivity: null,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("job-deliverables", () => {
  it("detecta aplicativo desktop instalado no Windows e instalador .exe na pasta", async () => {
    const projectDir = makeTempDir("rb-deliv-app-");
    const programsRoot = makeTempDir("rb-deliv-prog-");
    writeFileSync(
      join(projectDir, "package.json"),
      JSON.stringify({
        name: "busca-vagas",
        devDependencies: { electron: "^34.0.0", "electron-builder": "^26.0.0" },
        build: { productName: "Busca Vagas" },
      }),
    );
    mkdirSync(join(projectDir, "release"), { recursive: true });
    const setupPath = join(projectDir, "release", "Busca-Vagas-Setup-1.0.0-x64.exe");
    writeFileSync(setupPath, "setup");

    const notInstalled = inspectJobDeliverable(makeDetail(projectDir), { installSearchRoots: [programsRoot] });
    expect(notInstalled.kind).toBe("desktop_app");
    expect(notInstalled.installed).toBe(false);
    expect(notInstalled.installerPath).toBe(setupPath);

    const installedDir = join(programsRoot, "Busca Vagas");
    mkdirSync(installedDir, { recursive: true });
    const installedExe = join(installedDir, "Busca Vagas.exe");
    writeFileSync(installedExe, "exe");

    const installed = inspectJobDeliverable(makeDetail(projectDir), { installSearchRoots: [programsRoot] });
    expect(installed.kind).toBe("desktop_app");
    expect(installed.installed).toBe(true);
    expect(installed.installedExecutablePath).toBe(installedExe);

    const openPath = vi.fn(async () => "");
    const launchInstaller = await launchJobDeliverable(makeDetail(projectDir), "run_installer", {
      openExternal: vi.fn(async () => undefined),
      openPath,
      installSearchRoots: [programsRoot],
    });
    expect(launchInstaller.outcome).toBe("opened");
    expect(openPath).toHaveBeenCalledWith(setupPath);
  });

  it("detecta site web com GitHub Pages e prévia local e abre URL externa", async () => {
    const projectDir = makeTempDir("rb-deliv-web-");
    writeFileSync(
      join(projectDir, "package.json"),
      JSON.stringify({
        name: "meu-site",
        scripts: { dev: "vite" },
        devDependencies: { vite: "^6.0.0" },
      }),
    );
    mkdirSync(join(projectDir, ".github", "workflows"), { recursive: true });
    writeFileSync(join(projectDir, ".github", "workflows", "deploy-pages.yml"), "name: Pages");

    const detail = makeDetail(projectDir, {
      projectName: "MeuSite",
      githubRepoFullName: "Benfic4rthur/meu-site",
    });

    const status = inspectJobDeliverable(detail, { installSearchRoots: [] });
    expect(status.kind).toBe("web_app");
    expect(status.githubPagesUrl).toBe("https://benfic4rthur.github.io/meu-site/");
    expect(status.canStartLocalDev).toBe(true);

    const openExternal = vi.fn(async () => undefined);
    const result = await launchJobDeliverable(detail, "open_web", {
      openExternal,
      openPath: vi.fn(async () => ""),
      installSearchRoots: [],
    });
    expect(result.outcome).toBe("opened");
    expect(openExternal).toHaveBeenCalledWith("https://benfic4rthur.github.io/meu-site/");
  });

  it("avisa só quando o repositório privado impede o programa de se atualizar", () => {
    const project = makeTempDir("tunabot-privado-");
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({ name: "jogo", dependencies: { "electron-updater": "6" }, devDependencies: { electron: "1" } }),
    );
    const blocked = (publish: string, githubRepoPrivate: boolean) => {
      writeFileSync(join(project, "electron-builder.yml"), `directories:\n  output: dist\npublish:\n${publish}`);
      const detail = makeDetail(project, { githubRepoFullName: "dono/jogo", githubRepoPrivate });
      return inspectJobDeliverable(detail, { installSearchRoots: [] }).privateUpdatesRepo;
    };
    expect(blocked("  provider: github\n", true)).toBe("dono/jogo");
    expect(blocked("  provider: github\n", false)).toBeNull();
    expect(blocked("  provider: generic\n  url: https://a.workers.dev/x/dono/jogo\n", true)).toBeNull();
  });

  it("abre uma cópia do instalador só depois que a versão foi aprovada", async () => {
    const project = makeTempDir("deliv-aprovado-");
    mkdirSync(join(project, "dist"));
    const installer = join(project, "dist", "Jogo-Setup-1.0.0.exe");
    writeFileSync(installer, "x");
    const opened: string[] = [];
    const run = (status: JobDetail["job"]["status"], resolvedAt: string) =>
      launchJobDeliverable(
        {
          ...makeDetail(project, { status }),
          approvals: [
            {
              id: "a",
              jobId: "job_deliv_1",
              title: "Entrega",
              summary: "",
              status: "approved",
              kind: "final_result",
              requestedBy: "codex",
              decisionNote: null,
              createdAt: resolvedAt,
              resolvedAt,
            },
          ],
        },
        "run_installer",
        {
          openExternal: async () => undefined,
          openPath: async (path) => {
            opened.push(path);
            return "";
          },
          installSearchRoots: [],
        },
      );
    await run("running", "2099-01-01T00:00:00.000Z");
    await run("approved", "2020-01-01T00:00:00.000Z");
    await run("approved", "2099-01-01T00:00:00.000Z");
    expect(opened).toEqual([installer, installer, join(tmpdir(), "tunabot-instalador", "Jogo-Setup-1.0.0.exe")]);
    tempDirs.push(join(tmpdir(), "tunabot-instalador"));
  });

  it("oferece atualizar só quando o instalador é mais novo que o programa instalado", () => {
    const project = makeTempDir("tunabot-atualizar-");
    const programs = makeTempDir("tunabot-programas-");
    writeFileSync(join(project, "package.json"), JSON.stringify({ name: "jogo", devDependencies: { electron: "1" } }));
    mkdirSync(join(project, "dist"));
    writeFileSync(join(project, "dist", "Jogo-Setup-0.10.0.exe"), "x");
    const resources = join(programs, "Jogo", "resources");
    mkdirSync(resources, { recursive: true });
    writeFileSync(join(programs, "Jogo", "Jogo.exe"), "x");
    const offered = (installed: string) => {
      writeFileSync(join(resources, "app.asar"), makeArchive(JSON.stringify({ version: installed })));
      return inspectJobDeliverable(makeDetail(project), { installSearchRoots: [programs] }).updateVersion;
    };
    expect(offered("0.9.0")).toBe("0.10.0");
    expect(offered("0.10.0")).toBeNull();
    expect(offered("0.11.0")).toBeNull();
  });
});
