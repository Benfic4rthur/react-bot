import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AccountUsage,
  type AgentProviderId,
  type AgentStatus,
  DISCONNECTED_GITHUB_CONNECTOR,
  type GitHubConnectorRepository,
  type GitHubConnectorStatus,
} from "@openbot/contracts/ipc";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocalSandboxStageExecutor } from "../../backend/jobs/job-executor";
import { JobService } from "../../backend/jobs/job-service";
import { App } from "./App";
import type { GitHubBridgeApi } from "./lib/github-api";
import type { JobsApi } from "./lib/jobs-api";
import type { ProvidersBridgeApi, ProvidersLiveUpdate } from "./lib/providers-api";

const tempDirs: string[] = [];

function createTestApi(
  folderQueue: string[],
  options?: {
    unavailableProviders?: readonly AgentProviderId[];
    githubStatus?: GitHubConnectorStatus;
    githubRepositories?: GitHubConnectorRepository[];
  },
): { api: JobsApi; providersApi: ProvidersBridgeApi; githubApi: GitHubBridgeApi; service: JobService } {
  const root = mkdtempSync(join(tmpdir(), "reactbot-ui-test-"));
  tempDirs.push(root);
  const service = new JobService({
    dbPath: join(root, "data", "reactbot-jobs.db"),
    protectedRoots: [join(root, "data")],
    sandboxExecutor: new LocalSandboxStageExecutor({
      stepDelayMs: 5,
      unavailableProviders: options?.unavailableProviders,
    }),
  });

  const api: JobsApi = {
    getWorkspace: async () => service.getWorkspace(),
    listJobs: async (input) => service.listJobs(input),
    getJob: async (jobId) => service.getJob(jobId),
    createJob: async (input) => service.createJob(input),
    sendMessage: async (input) => service.sendMessage(input),
    pickProjectFolder: async ({ jobId }) => {
      const nextFolder = folderQueue.shift();
      if (!nextFolder) {
        return { outcome: "cancelled", folderPath: null, detail: service.getJob(jobId) };
      }
      const detail = await service.setJobFolder({ jobId, folderPath: nextFolder });
      return { outcome: "selected", folderPath: detail.job.draftFolderPath, detail };
    },
    setJobFolder: async (input) => service.setJobFolder(input),
    confirmJobStart: async (input) => service.confirmJobStart(input),
    resumeJob: async (jobId) => service.resumeJob(jobId),
    decideApproval: async (input) => service.decideApproval(input),
    setExecutionMode: async (input) => service.setExecutionMode(input),
    getDefaultRoleAssignments: async () => service.getDefaultRoleAssignments(),
    setDefaultRoleAssignments: async (assignments) => service.setDefaultRoleAssignments(assignments),
    setJobRoleAssignments: async (input) => service.setJobRoleAssignments(input),
    setProjectGitHubRepo: async (input) => service.setProjectGitHubRepo(input),
    setJobGitHubRepo: async (input) => service.setJobGitHubRepo(input),
    getProviderAvailability: async () => service.getProviderAvailability(),
    deleteJob: async (jobId) => service.deleteJob(jobId),
    onEvent: (listener) => service.subscribe(listener),
  };

  const providersApi: ProvidersBridgeApi = {
    getStatus: async () => null,
    getUsage: async () => null,
    refreshProviders: async () => null,
    connectProvider: async () => null,
    setProviderOn: async () => null,
    signOutProvider: async () => null,
    downloadRuntime: async () => null,
    subscribe: () => () => undefined,
  };

  const initialGitHubStatus = options?.githubStatus ?? DISCONNECTED_GITHUB_CONNECTOR;
  const initialGitHubRepos = options?.githubRepositories ?? [];

  const githubApi: GitHubBridgeApi = {
    status: async () => initialGitHubStatus,
    connect: async () => initialGitHubStatus,
    cancel: async () => initialGitHubStatus,
    disconnect: async () => DISCONNECTED_GITHUB_CONNECTOR,
    repositories: async () => ({ repositories: initialGitHubRepos, total: initialGitHubRepos.length }),
    openVerification: async () => undefined,
    openInstall: async () => undefined,
    subscribe: () => () => undefined,
  };

  return { api, providersApi, githubApi, service };
}

function createSampleFolder(name: string): string {
  const root = mkdtempSync(join(tmpdir(), "reactbot-sample-"));
  tempDirs.push(root);
  const dir = join(root, name);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "index.ts"), `export const project = "${name}";\n`);
  return dir;
}

afterEach(() => {
  cleanup();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("ReactBot UI — projetos, configuração dos agentes, bloqueio de indisponível e aprovação", () => {
  it("exige tarefa + pasta + confirmação, permite trocar os agentes por etapa e exibe rótulos por função", async () => {
    const glintSample = createSampleFolder("sample-glint");
    const natContSample = createSampleFolder("sample-natcont");
    const { api, providersApi, githubApi, service } = createTestApi([glintSample, natContSample]);

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      expect(screen.queryByTestId("header-providers-button")).not.toBeInTheDocument();

      const newJobBtn = await screen.findByTestId("new-job-button");
      fireEvent.click(newJobBtn);

      const confirmBtn = await screen.findByTestId("confirm-start-button");
      expect(confirmBtn).toBeDisabled();

      fireEvent.change(screen.getByTestId("job-role-select-plan"), { target: { value: "claude" } });
      fireEvent.change(screen.getByTestId("job-role-select-implement"), { target: { value: "codex" } });
      await waitFor(() => {
        expect(screen.getByTestId("stage-pill-gpt_plan")).toHaveTextContent("Planejamento");
        expect(screen.getByTestId("stage-pill-gpt_plan")).toHaveTextContent("Claude");
        expect(screen.getByTestId("stage-pill-claude_implement")).toHaveTextContent("Implementação");
        expect(screen.getByTestId("stage-pill-claude_implement")).toHaveTextContent("GPT (Codex)");
      });

      const taskInput = screen.getByTestId("intake-task-input");
      fireEvent.change(taskInput, { target: { value: "Criar relatório consolidado do Glint" } });
      expect(confirmBtn).toBeDisabled();

      fireEvent.click(screen.getByTestId("pick-folder-button"));
      await waitFor(() => {
        expect(screen.getByTestId("selected-folder-path").textContent).toContain("sample-glint");
      });
      expect(confirmBtn).toBeEnabled();

      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(screen.getByTestId("final-approval-panel")).toBeInTheDocument();
      });

      expect(screen.getAllByTestId("timeline-event-files_changed").length).toBeGreaterThan(0);
      expect(screen.getAllByTestId("timeline-event-test_result").length).toBeGreaterThan(0);
      expect(screen.getAllByTestId("timeline-event-review_report").length).toBeGreaterThan(0);
      expect(screen.getAllByTestId("timeline-event-approval_request").length).toBeGreaterThan(0);

      fireEvent.change(screen.getByTestId("approval-note-input"), {
        target: { value: "Tudo conferido, aprovado!" },
      });
      fireEvent.click(screen.getByTestId("approve-final-button"));

      await waitFor(() => {
        expect(screen.getByTestId("job-status-badge")).toHaveTextContent("Aprovado");
      });

      fireEvent.click(screen.getByTestId("back-to-home-button"));
      await waitFor(() => {
        expect(screen.getByTestId("project-card-sample-glint")).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId("new-job-button"));
      await screen.findByTestId("pick-folder-button");
      fireEvent.click(screen.getByTestId("pick-folder-button"));
      await waitFor(() => {
        expect(screen.getByTestId("selected-folder-path").textContent).toContain("sample-natcont");
      });
      fireEvent.click(screen.getByTestId("back-to-home-button"));

      await waitFor(() => {
        expect(screen.getByTestId("project-card-sample-glint")).toBeInTheDocument();
        expect(screen.getByTestId("project-card-sample-natcont")).toBeInTheDocument();
      });
    } finally {
      await service.dispose();
    }
  });

  it("mostra aviso e bloqueia início quando um provedor escolhido está indisponível até trocar de agente", async () => {
    const sample = createSampleFolder("sample-blocked");
    const { api, providersApi, githubApi, service } = createTestApi([sample], {
      unavailableProviders: ["antigravity"],
    });

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      fireEvent.click(await screen.findByTestId("new-job-button"));
      await screen.findByTestId("intake-confirmation-panel");

      fireEvent.change(screen.getByTestId("intake-task-input"), { target: { value: "Validar bloqueio na UI" } });
      fireEvent.click(screen.getByTestId("pick-folder-button"));
      await waitFor(() => {
        expect(screen.getByTestId("selected-folder-path").textContent).toContain("sample-blocked");
      });

      expect(screen.getByTestId("unavailable-provider-warning")).toBeInTheDocument();
      expect(screen.getByTestId("confirm-start-button")).toBeDisabled();

      fireEvent.change(screen.getByTestId("job-role-select-review"), { target: { value: "claude" } });
      await waitFor(() => {
        expect(screen.queryByTestId("unavailable-provider-warning")).not.toBeInTheDocument();
        expect(screen.getByTestId("confirm-start-button")).toBeEnabled();
      });
    } finally {
      await service.dispose();
    }
  });

  it("exibe franquias de 5h e semanal no GPT e Claude e atualiza Antigravity ao vivo quando sai de Verificando", async () => {
    const { api, githubApi, service } = createTestApi([]);
    const listeners = new Set<(update: ProvidersLiveUpdate) => void>();
    const future5h = Date.now() + 2 * 60 * 60 * 1000;
    const future7d = Date.now() + 3 * 24 * 60 * 60 * 1000;

    let currentStatus: AgentStatus = {
      phase: "starting",
      providers: [
        { id: "codex", state: "available", version: "0.1.0" },
        { id: "claude", state: "available", version: "1.0.0" },
        { id: "antigravity", state: "checking" },
      ],
    };
    let currentUsage: AccountUsage = {
      limits: [
        {
          id: "codex",
          primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: future5h },
          secondary: { usedPercent: 32, windowDurationMins: 10080, resetsAt: future7d },
          tertiary: null,
        },
        {
          id: "claude",
          primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: future5h },
          secondary: { usedPercent: 53, windowDurationMins: 10080, resetsAt: future7d },
          tertiary: null,
        },
      ],
      credits: null,
    };

    let usageCalls = 0;
    const liveProvidersApi: ProvidersBridgeApi = {
      getStatus: async () => currentStatus,
      getUsage: async () => {
        usageCalls += 1;
        return currentUsage;
      },
      refreshProviders: async () => currentStatus,
      connectProvider: async () => currentStatus,
      setProviderOn: async () => currentStatus,
      signOutProvider: async () => currentStatus,
      downloadRuntime: async () => null,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };

    try {
      render(<App api={api} providersApi={liveProvidersApi} githubApi={githubApi} />);

      const gptCard = await screen.findByTestId("home-provider-card-codex");
      const claudeCard = await screen.findByTestId("home-provider-card-claude");
      const agCard = await screen.findByTestId("home-provider-card-antigravity");

      await waitFor(() => {
        expect(gptCard).toHaveTextContent("5h");
        expect(gptCard).toHaveTextContent("0%");
        expect(gptCard).toHaveTextContent("Semanal");
        expect(gptCard).toHaveTextContent("68%");

        expect(claudeCard).toHaveTextContent("5h");
        expect(claudeCard).toHaveTextContent("75%");
        expect(claudeCard).toHaveTextContent("Semanal");
        expect(claudeCard).toHaveTextContent("47%");

        expect(agCard).toHaveTextContent("Verificando");
      });

      currentStatus = {
        phase: "ready",
        providers: [
          { id: "codex", state: "available", version: "0.1.0" },
          { id: "claude", state: "available", version: "1.0.0" },
          { id: "antigravity", state: "available", version: "1.6.0" },
        ],
      };
      const antigravityLimit = {
        id: "antigravity",
        primary: null,
        secondary: null,
        tertiary: null,
        groups: [
          {
            name: "Gemini",
            primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: future5h },
            secondary: null,
          },
          {
            name: "Claude / GPT",
            primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: future5h },
            secondary: null,
          },
        ],
      };
      currentUsage = {
        limits: [...currentUsage.limits, antigravityLimit],
        credits: null,
      };

      await act(async () => {
        for (const listener of listeners) {
          listener({ status: currentStatus, reloadUsage: true });
        }
      });

      const callsAfterStatus = usageCalls;
      await act(async () => {
        for (const listener of listeners) {
          listener({ usage: { limits: [antigravityLimit], credits: null } });
        }
      });

      await waitFor(() => {
        expect(agCard).not.toHaveTextContent("Verificando");
        expect(agCard).toHaveTextContent("Gemini");
        expect(agCard).toHaveTextContent("90%");
        expect(agCard).toHaveTextContent("Claude / GPT");
        expect(agCard).toHaveTextContent("60%");
        expect(gptCard).toHaveTextContent("Semanal");
        expect(claudeCard).toHaveTextContent("Semanal");
      });
      expect(usageCalls).toBe(callsAfterStatus);
    } finally {
      await service.dispose();
    }
  });

  it("permite escolher repositório privado do GitHub no trabalho e publicar após aprovação final", async () => {
    const sample = createSampleFolder("sample-github");
    const { api, providersApi, githubApi, service } = createTestApi([sample], {
      githubStatus: {
        available: true,
        state: "connected",
        login: "Benfic4rthur",
        avatarUrl: null,
        userCode: null,
        verificationUri: null,
        error: null,
        accounts: [{ login: "Benfic4rthur", avatarUrl: null, state: "connected" }],
      },
      githubRepositories: [
        { fullName: "Benfic4rthur/glint-privado", private: true },
        { fullName: "Benfic4rthur/react-bot", private: false },
      ],
    });

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      fireEvent.click(await screen.findByTestId("new-job-button"));
      await screen.findByTestId("intake-confirmation-panel");

      fireEvent.click(screen.getByTestId("job-intake-github-picker"));
      const privateOption = await screen.findByTestId("job-intake-github-picker-option-Benfic4rthur/glint-privado");
      expect(privateOption).toHaveTextContent("Privado");
      fireEvent.click(privateOption);

      await waitFor(() => {
        expect(screen.getByTestId("job-github-badge")).toHaveTextContent("Benfic4rthur/glint-privado");
        expect(screen.getByTestId("pick-folder-button")).toBeEnabled();
      });

      fireEvent.change(screen.getByTestId("intake-task-input"), {
        target: { value: "Subir entrega pro repo privado" },
      });
      fireEvent.click(screen.getByTestId("pick-folder-button"));
      await waitFor(() => {
        expect(screen.getByTestId("selected-folder-path").textContent).toContain("sample-github");
      });

      fireEvent.click(screen.getByTestId("confirm-start-button"));
      await screen.findByTestId("final-approval-panel");

      const publishBtn = await screen.findByTestId("approve-and-publish-button");
      fireEvent.click(publishBtn);

      await waitFor(() => {
        expect(screen.getByTestId("job-github-published-badge")).toHaveTextContent("Publicado no GitHub");
      });
    } finally {
      await service.dispose();
    }
  });

  it("exibe rascunho na barra lateral, abre configurações dentro do trabalho e exclui com botão direito e confirmação", async () => {
    const { api, providersApi, githubApi, service } = createTestApi([]);

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      fireEvent.click(await screen.findByTestId("new-job-button"));
      await screen.findByTestId("intake-confirmation-panel");

      fireEvent.click(screen.getByTestId("job-header-settings-button"));
      await screen.findByTestId("providers-panel");
      expect(screen.getByTestId("return-to-job-button")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("return-to-job-button"));
      await screen.findByTestId("intake-confirmation-panel");

      fireEvent.click(screen.getByTestId("back-to-home-button"));
      const sidebarList = await screen.findByTestId("sidebar-jobs-list");
      expect(sidebarList).toHaveTextContent("Novo trabalho");

      const createdJobId = service.listJobs()[0]!.id;
      const card = await screen.findByTestId(`job-card-${createdJobId}`);
      fireEvent.contextMenu(card);

      const deleteOption = await screen.findByTestId("context-menu-delete-job");
      fireEvent.click(deleteOption);

      await screen.findByTestId("delete-job-confirm-dialog");
      fireEvent.click(screen.getByTestId("confirm-delete-job-button"));

      await waitFor(() => {
        expect(screen.queryByTestId(`job-card-${createdJobId}`)).not.toBeInTheDocument();
        expect(screen.queryByTestId("sidebar-jobs-list")).not.toBeInTheDocument();
      });
    } finally {
      await service.dispose();
    }
  });

  it("mostra banner de nova versão disponível e dispara download e instalação ao confirmar", async () => {
    const { api, providersApi, githubApi, service } = createTestApi([]);
    let installTriggered = false;
    api.getUpdateState = async () => ({
      phase: "available",
      currentVersion: "0.91.1",
      latestVersion: "0.91.2",
      releaseTitle: "ReactBot v0.91.2",
      releaseNotes: "Novidades",
      releaseUrl: "https://github.com/Benfic4rthur/react-bot/releases/tag/v0.91.2",
      downloadPercent: null,
      assetKind: "zip",
      checkedAt: new Date().toISOString(),
      error: null,
    });
    api.downloadAndInstallUpdate = async () => {
      installTriggered = true;
      return {
        phase: "downloading",
        currentVersion: "0.91.1",
        latestVersion: "0.91.2",
        releaseTitle: "ReactBot v0.91.2",
        releaseNotes: "Novidades",
        releaseUrl: "https://github.com/Benfic4rthur/react-bot/releases/tag/v0.91.2",
        downloadPercent: 45,
        assetKind: "zip",
        checkedAt: new Date().toISOString(),
        error: null,
      };
    };

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      const banner = await screen.findByTestId("update-available-banner");
      expect(banner).toHaveTextContent("v0.91.2");
      expect(screen.getByTestId("app-version-badge")).toHaveTextContent("(v0.91.1)");

      fireEvent.click(screen.getByTestId("install-update-now-button"));
      await waitFor(() => {
        expect(installTriggered).toBe(true);
        expect(screen.getByTestId("header-update-downloading")).toHaveTextContent("45%");
      });
    } finally {
      await service.dispose();
    }
  });
});
