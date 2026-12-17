import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProviderId } from "@openbot/contracts/ipc";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LocalSandboxStageExecutor } from "../../backend/jobs/job-executor";
import { JobService } from "../../backend/jobs/job-service";
import { App } from "./App";
import type { JobsApi } from "./lib/jobs-api";
import type { ProvidersBridgeApi } from "./lib/providers-api";

const tempDirs: string[] = [];

function createTestApi(
  folderQueue: string[],
  options?: { unavailableProviders?: readonly AgentProviderId[] },
): { api: JobsApi; providersApi: ProvidersBridgeApi; service: JobService } {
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

  return { api, providersApi, service };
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
    const { api, providersApi, service } = createTestApi([glintSample, natContSample]);

    try {
      render(<App api={api} providersApi={providersApi} />);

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
    const { api, providersApi, service } = createTestApi([sample], {
      unavailableProviders: ["antigravity"],
    });

    try {
      render(<App api={api} providersApi={providersApi} />);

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
});
