import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { splitJobMessageAttachments } from "@openbot/contracts/ipc-jobs";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type JobStageExecutor, LocalSandboxStageExecutor } from "../../backend/jobs/job-executor";
import { JobService } from "../../backend/jobs/job-service";
import { App } from "./App";
import type { GitHubBridgeApi } from "./lib/github-api";
import type { JobsApi } from "./lib/jobs-api";
import { buildProviderQuotaSummaries, type ProvidersBridgeApi, type ProvidersLiveUpdate } from "./lib/providers-api";

const tempDirs: string[] = [];

function createTestApi(
  folderQueue: string[],
  options?: {
    unavailableProviders?: readonly AgentProviderId[];
    extraProviders?: readonly AgentProviderId[];
    githubStatus?: GitHubConnectorStatus;
    githubRepositories?: GitHubConnectorRepository[];
  },
): { api: JobsApi; providersApi: ProvidersBridgeApi; githubApi: GitHubBridgeApi; service: JobService } {
  const root = mkdtempSync(join(tmpdir(), "tunabot-ui-test-"));
  tempDirs.push(root);
  const service = new JobService({
    dbPath: join(root, "data", "reactbot-jobs.db"),
    protectedRoots: [join(root, "data")],
    sandboxExecutor: new LocalSandboxStageExecutor({
      stepDelayMs: 5,
      unavailableProviders: options?.unavailableProviders,
      extraProviders: options?.extraProviders,
    }),
  });

  const api: JobsApi = {
    getWorkspace: async () => service.getWorkspace(),
    setArchived: async (input) => service.setArchived(input),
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
    approveJobPlan: async (input) => service.approveJobPlan(input),
    dismissJobPlan: async (jobId) => service.dismissJobPlan(jobId),
    resumeJob: async (jobId) => service.resumeJob(jobId),
    requestSafePause: async (jobId) => service.requestSafePause(jobId),
    cancelSafePause: async (jobId) => service.cancelSafePause(jobId),
    cancelQuotaWait: async (jobId) => service.cancelQuotaWait(jobId),
    decideApproval: async (input) => service.decideApproval(input),
    setExecutionMode: async (input) => service.setExecutionMode(input),
    getDefaultRoleAssignments: async () => service.getDefaultRoleAssignments(),
    setDefaultRoleAssignments: async (assignments) => service.setDefaultRoleAssignments(assignments),
    setJobRoleAssignments: async (input) => service.setJobRoleAssignments(input),
    getDefaultRoleModelConfigs: async () => service.getDefaultRoleModelConfigs(),
    setDefaultRoleModelConfigs: async (configs) => service.setDefaultRoleModelConfigs(configs),
    setJobRoleModelConfigs: async (input) => service.setJobRoleModelConfigs(input),
    setProjectAgentConfig: async (input) => service.setProjectAgentConfig(input),
    setProjectGitHubRepo: async (input) => service.setProjectGitHubRepo(input),
    setJobGitHubRepo: async (input) => service.setJobGitHubRepo(input),
    getProviderAvailability: async () => service.getProviderAvailability(),
    renameJob: async (input) => service.renameJob(input),
    deleteJob: async (jobId) => service.deleteJob(jobId),
    deleteProject: async (projectId) => service.deleteProject(projectId),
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
  const root = mkdtempSync(join(tmpdir(), "tunabot-sample-"));
  tempDirs.push(root);
  const dir = join(root, name);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "index.ts"), `export const project = "${name}";\n`);
  return dir;
}

async function findNewJobButton() {
  const [headerButton] = await within(await screen.findByRole("main")).findAllByRole("button", {
    name: "Novo trabalho",
  });
  if (!headerButton) throw new Error("Botão Novo trabalho não encontrado");
  return headerButton;
}

function pickFolderButton() {
  return screen.getByRole("button", { name: /pasta do sistema/ });
}

function confirmStartButton() {
  return screen.getByRole("button", { name: "Confirmar tarefa e pasta para iniciar" });
}

function taskInput() {
  return screen.getByLabelText(/O que você precisa fazer neste trabalho/);
}

function selectedFolderText(folderName: string) {
  return screen.findAllByText(
    (text) => text.endsWith(`\\${folderName}`) || text.endsWith(`/${folderName}`),
    {},
    { timeout: 4000 },
  );
}

function intakeHeading() {
  return screen.findByRole("heading", { name: "Confirme tarefa, pasta e agentes antes de iniciar" });
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("TunaBot UI — projetos, configuração dos agentes, bloqueio de indisponível e aprovação", () => {
  it("exige tarefa + pasta + confirmação, permite trocar os agentes por etapa e exibe rótulos por função", async () => {
    const glintSample = createSampleFolder("sample-glint");
    const natContSample = createSampleFolder("sample-natcont");
    const { api, providersApi, githubApi, service } = createTestApi([glintSample, natContSample], {
      extraProviders: ["grok", "cursor", "opencode"],
    });

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      const newJobBtn = await findNewJobButton();
      fireEvent.click(newJobBtn);

      await intakeHeading();
      expect(screen.getByRole("complementary", { name: "Detalhes do trabalho" })).toBeInTheDocument();
      const confirmBtn = confirmStartButton();
      expect(confirmBtn).toBeDisabled();

      const planSelect = screen.getByLabelText("Coordenação e planejamento");
      expect(
        within(planSelect)
          .getAllByRole("option")
          .map((option) => option.textContent),
      ).toEqual(["GPT (Codex)", "Claude Code", "Antigravity"]);
      fireEvent.change(planSelect, { target: { value: "claude" } });
      fireEvent.change(screen.getByLabelText("Implementação e testes"), { target: { value: "codex" } });
      await waitFor(() => {
        const stages = screen.getByRole("navigation", { name: "Etapas do trabalho" });
        expect(within(stages).getByTitle(/Planejamento · Claude Code/u)).toBeInTheDocument();
        expect(within(stages).getByTitle(/Implementação · GPT \(Codex\)/u)).toBeInTheDocument();
      });

      fireEvent.change(taskInput(), { target: { value: "Criar relatório consolidado do Glint" } });
      expect(confirmBtn).toBeDisabled();

      fireEvent.click(pickFolderButton());
      expect((await selectedFolderText("sample-glint")).length).toBeGreaterThan(0);
      expect(confirmBtn).toBeEnabled();

      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Aprovação do plano" })).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole("button", { name: "Aprovar plano e enviar para implementação" }));

      await waitFor(() => {
        expect(screen.getByRole("region", { name: "Aprovação final" })).toBeInTheDocument();
      });

      expect(screen.queryByRole("article", { name: "Arquivos alterados" })).toBeNull();
      expect(screen.getByRole("region", { name: "Conversa" })).toHaveTextContent(
        "Criar relatório consolidado do Glint",
      );
      const conversation = screen.getByRole("region", { name: "Conversa" });
      expect(conversation).toHaveTextContent("Plano de investigação e implementação");
      expect(conversation).toHaveTextContent("Implementação concluída");
      expect(conversation).toHaveTextContent("Revisão concluída");
      expect(conversation).toHaveTextContent("Avaliação concluída");
      fireEvent.click(screen.getByRole("button", { name: "Ver registro" }));
      expect(screen.getAllByRole("article", { name: "Arquivos alterados" }).length).toBeGreaterThan(0);
      expect(screen.getAllByRole("article", { name: "Resultado dos testes" }).length).toBeGreaterThan(0);
      expect(screen.getAllByRole("article", { name: "Relatório da revisão" }).length).toBeGreaterThan(0);
      expect(screen.getAllByRole("article", { name: "Pedido de aprovação" }).length).toBeGreaterThan(0);

      fireEvent.change(screen.getByPlaceholderText("Observação opcional ou ajuste desejado"), {
        target: { value: "Tudo conferido, aprovado!" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Aprovar resultado" }));

      await waitFor(() => {
        expect(screen.getByRole("status", { name: "Status do trabalho" })).toHaveTextContent("Aprovado");
      });
      fireEvent.click(screen.getByRole("button", { name: "Voltar à conversa" }));
      expect(screen.getByRole("region", { name: "Resumo de consumo e tempo" })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Trabalho de criação encerrado" })).toBeInTheDocument();
      expect(screen.queryByPlaceholderText(/Pedir mais alguma coisa/)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Abrir trabalho de manutenção" }));
      await screen.findByRole("heading", { name: "Manutenção sample-glint" });

      fireEvent.change(screen.getByPlaceholderText(/Converse com o Orquestrador/), {
        target: { value: "Adicionar testes" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
      await screen.findByRole("region", { name: "Aprovação do plano" });
      fireEvent.click(screen.getByRole("button", { name: "Aprovar plano e enviar para implementação" }));
      expect(await screen.findByRole("region", { name: "Aprovação final" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Projetos" }));
      await waitFor(() => {
        expect(screen.getByRole("region", { name: "sample-glint" })).toBeInTheDocument();
      });

      fireEvent.click(await findNewJobButton());
      await intakeHeading();
      fireEvent.click(pickFolderButton());
      expect((await selectedFolderText("sample-natcont")).length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("button", { name: "Projetos" }));

      await waitFor(() => {
        expect(screen.getByRole("region", { name: "sample-glint" })).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "sample-natcont" })).toBeInTheDocument();
      });
    } finally {
      await service.dispose();
    }
  });

  it("recebe tarefa e anexos em um só campo antes de iniciar e guarda o texto ao sair da tela", async () => {
    const sample = createSampleFolder("sample-intake");
    const { api, providersApi, githubApi, service } = createTestApi([sample]);

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);
      fireEvent.click(await findNewJobButton());
      await intakeHeading();
      expect(screen.queryByRole("textbox", { name: "Mensagem" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Enviar mensagem" })).toBeNull();

      fireEvent.change(taskInput(), { target: { value: "Ler a planilha de vendas" } });
      fireEvent.click(pickFolderButton());
      await selectedFolderText("sample-intake");
      expect(taskInput()).toHaveValue("Ler a planilha de vendas");

      const jobId = service.listJobs()[0]?.id ?? "";
      fireEvent.click(screen.getByRole("button", { name: "Projetos" }));
      const [savedJob] = await screen.findAllByText(service.getJob(jobId).job.title);
      if (!savedJob) throw new Error("Trabalho não encontrado");
      fireEvent.click(savedJob);
      await intakeHeading();
      expect(taskInput()).toHaveValue("Ler a planilha de vendas");

      fireEvent.change(screen.getByLabelText("Escolher arquivos para anexar"), {
        target: { files: [new File(["a;b"], "vendas.csv", { type: "text/csv" })] },
      });
      await screen.findByText("vendas.csv");
      fireEvent.click(confirmStartButton());
      await screen.findByRole("region", { name: "Aprovação do plano" });

      const { job } = service.getJob(jobId);
      expect(job.title).toBe("Ler a planilha de vendas");
      const [path] = splitJobMessageAttachments(job.taskDescription).attachmentPaths;
      expect(readFileSync(path ?? "", "utf8")).toBe("a;b");
      expect(screen.getByRole("textbox", { name: "Mensagem" })).toHaveValue("");

      service.deleteJob(jobId);
      expect(existsSync(path ?? "")).toBe(false);
    } finally {
      await service.dispose();
    }
  });

  it("mostra as etapas do projeto e leva para a próxima quando a atual é aprovada", async () => {
    const sample = createSampleFolder("sample-etapas");
    const { api, providersApi, githubApi, service } = createTestApi([]);
    api.continueRoadmap = (jobId) => service.continueRoadmap(jobId);
    api.stopRoadmap = async (jobId) => service.stopRoadmap(jobId);
    try {
      const jobId = service.createJob({}).job.id;
      await service.setJobFolder({ jobId, folderPath: sample });
      await service.confirmJobStart({
        jobId,
        title: "Simulador",
        taskDescription:
          "Simulador\n\nETAPAS DO PROJETO\n1. [AGORA] Fundação — base\n2. [DEPOIS] Motor 3D — galáxia\n3. [DEPOIS] Vida — células",
      });
      await service.waitForIdle(jobId);
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);
      const [entry] = await screen.findAllByText("Simulador");
      if (!entry) throw new Error("Trabalho não encontrado");
      fireEvent.click(entry);
      const card = await screen.findByRole("region", { name: "Etapas do projeto" });
      expect(card).toHaveTextContent("Etapa 1 de 3: Fundação");
      expect(within(card).queryByRole("button", { name: /Continuar para/ })).toBeNull();

      act(() => void service.approveJobPlan({ jobId }));
      fireEvent.click(await screen.findByRole("button", { name: "Aprovar resultado" }));
      const ask = await screen.findByRole("button", { name: "Solicitar alterações" });
      const question = "O que você quer melhorar antes da etapa 2? Escreva aqui...";
      expect(screen.queryByPlaceholderText(question)).toBeNull();
      fireEvent.click(ask);
      const extra = screen.getByPlaceholderText(question);
      expect(extra).toHaveFocus();
      fireEvent.click(screen.getByRole("button", { name: "Fechar o pedido de alterações" }));
      expect(screen.queryByPlaceholderText(question)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Solicitar alterações" }));
      expect(screen.getByRole("button", { name: "Continuar para a etapa 2" })).toBeEnabled();
      fireEvent.change(screen.getByPlaceholderText(question), { target: { value: "Melhore a base" } });
      fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
      await screen.findByRole("region", { name: "Aprovação do plano" });
      expect(screen.queryByRole("button", { name: "Continuar para a etapa 2" })).toBeNull();
      act(() => void service.approveJobPlan({ jobId }));
      expect(await screen.findByText(/Esta melhoria não conta como etapa/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Aprovar resultado" }));
      await screen.findByRole("button", { name: "Solicitar alterações" });
      expect(screen.queryByPlaceholderText(question)).toBeNull();
      expect(service.getJob(jobId).work?.roadmap?.stages.map((stage) => stage.done)).toEqual([true, false, false]);
      fireEvent.click(await screen.findByRole("button", { name: "Continuar para a etapa 2" }));
      await waitFor(() =>
        expect(screen.getByRole("region", { name: "Etapas do projeto" })).toHaveTextContent("Etapa 2 de 3: Motor 3D"),
      );
      expect(service.listJobs().map((job) => job.id)).toEqual([jobId]);
      await act(() => service.waitForIdle(jobId));

      act(() => void service.dismissJobPlan(jobId));
      expect((await screen.findAllByText("Falta a etapa 2 de 3")).length).toBeGreaterThan(0);
      const talk = screen.getByRole("region", { name: "Etapas do projeto" }).closest(".overflow-y-auto");
      if (!talk) throw new Error("Conversa não encontrada");
      const rect = (top: number, height: number) => new DOMRect(0, top, 700, height);
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        return this === talk ? rect(100, 400) : rect(450, 300);
      });
      talk.scrollTop = 1_000;
      fireEvent.click(screen.getByRole("button", { name: "Ver todas as etapas" }));
      expect(talk.scrollTop).toBe(1_258);
      vi.mocked(Element.prototype.getBoundingClientRect).mockRestore();
      fireEvent.click(screen.getByRole("button", { name: "Parar de acompanhar as etapas" }));
      fireEvent.click(screen.getByRole("button", { name: "Encerrar lista" }));
      await waitFor(() => expect(screen.queryByRole("region", { name: "Etapas do projeto" })).toBeNull());
    } finally {
      await service.dispose();
    }
  });

  it("sobe a etapa aprovada, avisa se o envio falhou e só começa a próxima quando o usuário manda", async () => {
    const sample = createSampleFolder("sample-envio");
    const { api, providersApi, githubApi, service } = createTestApi([]);
    api.retryTaskPublish = async (jobId) => service.retryTaskPublish(jobId);
    api.continueRoadmap = (jobId) => service.continueRoadmap(jobId);
    try {
      const jobId = service.createJob({}).job.id;
      await service.setJobFolder({ jobId, folderPath: sample });
      service.setJobGitHubRepo({ jobId, repoFullName: "dono/envio", repoPrivate: true });
      await service.confirmJobStart({
        jobId,
        title: "Envio",
        taskDescription: "Envio\n\nETAPAS DO PROJETO\n1. [AGORA] Fundação — base\n2. [DEPOIS] Motor 3D — galáxia",
      });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);
      const [entry] = await screen.findAllByText("Envio");
      if (!entry) throw new Error("Trabalho não encontrado");
      fireEvent.click(entry);
      const approve = await screen.findByRole("button", { name: "Aprovar e subir no GitHub" });
      expect(screen.queryByRole("button", { name: "Aprovar apenas localmente" })).toBeNull();
      vi.spyOn(LocalSandboxStageExecutor.prototype, "runGitHubPublish").mockRejectedValueOnce(
        new Error("Sem internet."),
      );
      fireEvent.click(approve);
      const card = await screen.findByText("A etapa 1 foi aprovada, mas ainda não subiu para o GitHub");
      expect(card).toBeInTheDocument();
      expect(screen.getAllByText("Não subiu para o GitHub").length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("button", { name: "Enviar de novo" }));
      await act(() => service.waitForIdle(jobId));
      expect(service.getJob(jobId).job.status).toBe("approved");
      const next = await screen.findByRole("button", { name: "Continuar para a etapa 2" });
      await waitFor(() => expect(next).toBeEnabled());
      fireEvent.click(next);
      await waitFor(() =>
        expect(screen.getByRole("region", { name: "Etapas do projeto" })).toHaveTextContent("Etapa 2 de 2: Motor 3D"),
      );
    } finally {
      vi.restoreAllMocks();
      await service.dispose();
    }
  });

  it("libera Retomar sozinho quando o agente termina de carregar com o trabalho já aberto", async () => {
    const sample = createSampleFolder("sample-retomar");
    const { api, providersApi, githubApi, service } = createTestApi([]);
    let ready = false;
    let tell: Parameters<typeof providersApi.subscribe>[0] = () => {};
    const status = (): AgentStatus => ({
      phase: "ready",
      cliVersion: null,
      auth: { kind: "signed-out" },
      capabilities: { chat: "ready", browser: "unavailable", computerUse: "unavailable" },
      message: null,
      fullAccess: true,
      providers: (["codex", "claude", "antigravity"] as const).map((id) => ({
        id,
        displayName: id,
        state: id === "antigravity" && !ready ? "checking" : "available",
        version: null,
        message: null,
      })),
    });
    providersApi.getStatus = async () => status();
    providersApi.subscribe = (listener) => {
      tell = listener;
      return () => undefined;
    };
    api.getJob = async (id) => {
      const detail = service.getJob(id);
      return {
        ...detail,
        providerStatus: detail.providerStatus.map((entry) =>
          entry.providerId === "antigravity" ? { ...entry, available: ready, reason: "Verificando" } : entry,
        ),
      };
    };
    try {
      const jobId = service.createJob({}).job.id;
      await service.setJobFolder({ jobId, folderPath: sample });
      await service.confirmJobStart({ jobId, title: "Retomada", taskDescription: "Retomada" });
      await service.waitForIdle(jobId);
      service.db.updateJob(jobId, {
        status: "paused_interrupted",
        currentStage: "claude_implement",
        interruptedStage: "claude_implement",
        updatedAt: new Date().toISOString(),
      });
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);
      const [entry] = await screen.findAllByText("Retomada");
      if (!entry) throw new Error("Trabalho não encontrado");
      fireEvent.click(entry);
      const resume = await screen.findByRole("button", { name: "Retomar trabalho" });
      expect(resume).toBeDisabled();
      expect(screen.getByText(/Antigravity ainda não está pronto. O botão libera sozinho/)).toBeInTheDocument();
      ready = true;
      act(() => tell({ status: status(), reloadUsage: true }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Retomar trabalho" })).toBeEnabled());
      expect(screen.getByRole("button", { name: "Retomar de onde parou" })).toBeEnabled();
      expect(screen.queryByText(/O botão libera sozinho/)).toBeNull();
    } finally {
      await service.dispose();
    }
  });

  it("responde na conversa enquanto o agente trabalha e mantém o andamento na tela", async () => {
    const sample = createSampleFolder("sample-pergunta");
    const { api, providersApi, githubApi, service } = createTestApi([]);
    let finishWork = () => {};
    let finishAnswer = () => {};
    const original = LocalSandboxStageExecutor.prototype.runClaudeImplement;
    vi.spyOn(LocalSandboxStageExecutor.prototype, "runClaudeImplement").mockImplementation(async function (
      this: LocalSandboxStageExecutor,
      ctx,
    ) {
      await new Promise<void>((done) => {
        finishWork = done;
      });
      return original.call(this, ctx);
    });
    vi.spyOn(LocalSandboxStageExecutor.prototype, "answerQuestion").mockImplementation(async () => {
      await new Promise<void>((done) => {
        finishAnswer = done;
      });
      return "Eram janelas de teste.";
    });
    try {
      const jobId = service.createJob({}).job.id;
      await service.setJobFolder({ jobId, folderPath: sample });
      await service.confirmJobStart({ jobId, title: "Pergunta", taskDescription: "Criar o aplicativo" });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);
      const [entry] = await screen.findAllByText("Pergunta");
      if (!entry) throw new Error("Trabalho não encontrado");
      fireEvent.click(entry);
      const box = await screen.findByPlaceholderText("Pergunte algo, sem parar o trabalho...");
      fireEvent.change(box, { target: { value: "Posso fechar as janelas?" } });
      fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
      expect(await screen.findByText("Respondendo sua mensagem. O trabalho continua.")).toBeInTheDocument();
      expect(screen.getByText("Posso fechar as janelas?")).toBeInTheDocument();
      await waitFor(() => expect(service.getJob(jobId).answeringMessages).toBe(1));
      finishAnswer();
      expect(await screen.findByText("Eram janelas de teste.")).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByText("Respondendo sua mensagem. O trabalho continua.")).toBeNull());
      expect(screen.getByText(/está trabalhando em implementação/u)).toBeInTheDocument();
      expect(service.getJob(jobId).job).toMatchObject({ status: "running", currentStage: "claude_implement" });
      fireEvent.click(screen.getByRole("button", { name: "Solicitar alteração" }));
      fireEvent.change(await screen.findByPlaceholderText("Descreva a alteração para Claude..."), {
        target: { value: "Use azul." },
      });
      fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
      expect(await screen.findByText(/Claude recebeu sua mensagem em/u)).toBeInTheDocument();
      expect(service.getJob(jobId).answeringMessages).toBe(0);
      expect(await screen.findByPlaceholderText("Pergunte algo, sem parar o trabalho...")).toBeInTheDocument();
    } finally {
      finishWork();
      finishAnswer();
      await service.dispose();
      vi.restoreAllMocks();
    }
  });

  it("exclui só o projeto vazio e mantém a pasta do computador", async () => {
    const sample = createSampleFolder("sample-vazio");
    const { api, providersApi, githubApi, service } = createTestApi([]);

    try {
      const jobId = service.createJob({}).job.id;
      await service.setJobFolder({ jobId, folderPath: sample });
      await service.confirmJobStart({ jobId, jobKind: "maintenance", taskDescription: "" });
      const projectId = service.getJob(jobId).job.projectId ?? "";
      expect(() => service.deleteProject(projectId)).toThrow(/tem trabalhos/u);

      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);
      const project = await screen.findByRole("region", { name: "sample-vazio" });
      expect(within(project).queryByRole("button", { name: /Excluir projeto/ })).toBeNull();

      act(() => service.deleteJob(jobId));
      fireEvent.click(await within(project).findByRole("button", { name: "Excluir projeto sample-vazio" }));
      fireEvent.click(
        within(screen.getByRole("dialog", { name: /Excluir o projeto/ })).getByRole("button", {
          name: "Excluir projeto",
        }),
      );
      await waitFor(() => expect(screen.queryByRole("region", { name: "sample-vazio" })).toBeNull());
      expect(service.getWorkspace().projects).toEqual([]);
      expect(existsSync(join(sample, "src", "index.ts"))).toBe(true);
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

      fireEvent.click(await findNewJobButton());
      await intakeHeading();

      fireEvent.change(taskInput(), { target: { value: "Validar bloqueio na UI" } });
      fireEvent.click(pickFolderButton());
      expect((await selectedFolderText("sample-blocked")).length).toBeGreaterThan(0);

      expect(screen.getByText(/Início bloqueado/)).toBeInTheDocument();
      expect(confirmStartButton()).toBeDisabled();

      fireEvent.change(screen.getByLabelText("Revisão e busca de regressões"), { target: { value: "claude" } });
      await waitFor(() => {
        expect(screen.queryByText(/Início bloqueado/)).not.toBeInTheDocument();
        expect(confirmStartButton()).toBeEnabled();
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

      fireEvent.click(await screen.findByRole("button", { name: "Franquias" }));
      const providerCards = await screen.findByRole("region", { name: "Provedores e franquias" });

      const gptCard = await within(providerCards).findByRole("button", { name: /^GPT/ });
      const claudeCard = await within(providerCards).findByRole("button", { name: /^Claude/ });
      const agCard = await within(providerCards).findByRole("button", { name: /^Antigravity/ });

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
      const ring = buildProviderQuotaSummaries(null, {
        credits: null,
        limits: [
          {
            ...antigravityLimit,
            groups: antigravityLimit.groups
              .slice()
              .reverse()
              .map((group) =>
                group.name === "Gemini"
                  ? { ...group, secondary: { usedPercent: 15, windowDurationMins: 10080, resetsAt: future7d } }
                  : group,
              ),
          },
        ],
      }).find((entry) => entry.id === "antigravity");
      expect(ring?.ringWindows.map((entry) => entry.remainingPercent)).toEqual([90, 85]);
      expect(ring?.remainingPercent).toBe(85);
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
        expect(agCard).not.toHaveTextContent("Claude / GPT");
        expect(agCard).not.toHaveTextContent("60%");
        expect(gptCard).toHaveTextContent("Semanal");
        expect(claudeCard).toHaveTextContent("Semanal");
      });
      const nav = screen.getByRole("navigation", { name: "Navegação principal" });
      const agTooltip = within(nav).getByRole("tooltip", { name: /Antigravity/i, hidden: true });
      expect(agTooltip).toHaveTextContent("Gemini");
      expect(agTooltip).toHaveTextContent("90% livre");
      expect(agTooltip).not.toHaveTextContent("Claude / GPT");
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
        { fullName: "Benfic4rthur/tunabot", private: false },
      ],
    });

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      fireEvent.click(await findNewJobButton());
      await intakeHeading();

      fireEvent.click(screen.getByRole("button", { name: /Selecionar repositório GitHub/ }));
      const privateOption = await screen.findByRole("button", { name: /Benfic4rthur\/glint-privado/ });
      expect(privateOption).toHaveTextContent("Privado");
      fireEvent.click(privateOption);

      await waitFor(() => {
        expect(screen.getAllByText("Benfic4rthur/glint-privado").length).toBeGreaterThan(0);
        expect(pickFolderButton()).toBeEnabled();
      });

      fireEvent.change(taskInput(), {
        target: { value: "Subir entrega pro repo privado" },
      });
      fireEvent.click(pickFolderButton());
      expect((await selectedFolderText("sample-github")).length).toBeGreaterThan(0);

      fireEvent.click(confirmStartButton());
      await screen.findByRole("region", { name: "Aprovação do plano" });

      for (const [from, to] of [
        ["Benfic4rthur/glint-privado", "Benfic4rthur/tunabot"],
        ["Benfic4rthur/tunabot", "Benfic4rthur/glint-privado"],
      ] as const) {
        const header = within(screen.getByRole("banner"));
        fireEvent.click(header.getByRole("button", { name: new RegExp(from) }));
        fireEvent.click(await header.findByRole("button", { name: new RegExp(to) }));
        await waitFor(() => {
          const workspace = service.getWorkspace();
          expect(workspace.jobs[0]?.githubRepoFullName).toBe(to);
          expect(workspace.projects[0]?.githubRepoFullName).toBe(to);
          expect(header.getByRole("button", { name: new RegExp(to) })).toBeEnabled();
        });
      }

      fireEvent.click(screen.getByRole("button", { name: "Aprovar plano e enviar para implementação" }));
      await screen.findByRole("region", { name: "Aprovação final" });

      const publishBtn = await screen.findByRole("button", { name: "Aprovar e subir no GitHub" });
      fireEvent.click(publishBtn);

      await waitFor(() => {
        expect(screen.getByText("Publicado no GitHub")).toBeInTheDocument();
      });
    } finally {
      await service.dispose();
    }
  });

  it("exibe rascunho na barra lateral, abre configurações dentro do trabalho e exclui com botão direito e confirmação", async () => {
    const { api, providersApi, githubApi, service } = createTestApi([]);

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      fireEvent.click(await findNewJobButton());
      await intakeHeading();

      fireEvent.click(screen.getByRole("button", { name: /^Configurações/ }));
      await screen.findByRole("heading", { name: "Configuração dos agentes e franquias" });
      expect(screen.getByRole("button", { name: "Voltar ao trabalho" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Voltar ao trabalho" }));
      await intakeHeading();

      fireEvent.click(screen.getByRole("button", { name: "Projetos" }));
      expect(await screen.findByRole("region", { name: "Sem projeto" })).toBeInTheDocument();

      const main = await screen.findByRole("main");
      const cardHeading = await within(main).findByRole("heading", { name: "Novo trabalho" });
      fireEvent.contextMenu(cardHeading);

      const deleteOption = await screen.findByRole("menuitem", { name: "Excluir trabalho" });
      fireEvent.click(deleteOption);

      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Excluir" }));

      await waitFor(() => {
        expect(screen.queryByTitle("Clique para abrir · Botão direito para excluir ou editar")).not.toBeInTheDocument();
        expect(screen.queryByText(/^Trabalhos \(\d+\)$/)).not.toBeInTheDocument();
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
      releaseTitle: "TunaBot v0.91.2",
      releaseNotes: "Novidades",
      releaseUrl: "https://github.com/Benfic4rthur/tunabot/releases/tag/v0.91.2",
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
        releaseTitle: "TunaBot v0.91.2",
        releaseNotes: "Novidades",
        releaseUrl: "https://github.com/Benfic4rthur/tunabot/releases/tag/v0.91.2",
        downloadPercent: 45,
        assetKind: "zip",
        checkedAt: new Date().toISOString(),
        error: null,
      };
    };

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      const banner = await screen.findByRole("region", { name: "Atualização do TunaBot" });
      expect(banner).toHaveTextContent("v0.91.2");
      expect(screen.getByText("(v0.91.1)")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Baixar e instalar" }));
      await waitFor(() => {
        expect(installTriggered).toBe(true);
        expect(screen.getByTitle(/Baixando TunaBot/)).toHaveTextContent("45%");
      });
    } finally {
      await service.dispose();
    }
  });

  it("permite abrir projeto de manutenção sem tarefa inicial e alterar esforço do agente nos detalhes", async () => {
    const sample = createSampleFolder("sample-maint");
    const { api, providersApi, githubApi, service } = createTestApi([sample]);

    try {
      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      fireEvent.click(await findNewJobButton());
      await intakeHeading();

      const maintBtn = screen.getByRole("button", { name: "Projeto de manutenção" });
      await waitFor(() => expect(maintBtn).toBeEnabled());
      fireEvent.click(maintBtn);

      const titleInput = await screen.findByLabelText(/Nome do projeto de manutenção/);
      expect(titleInput).toHaveValue("");

      const openMaintBtn = screen.getByRole("button", { name: "Abrir projeto de manutenção" });
      expect(openMaintBtn).toBeDisabled();

      fireEvent.click(pickFolderButton());
      expect((await selectedFolderText("sample-maint")).length).toBeGreaterThan(0);
      await waitFor(() => {
        expect(titleInput).toHaveValue("Manutenção sample-maint");
      });
      expect(openMaintBtn).toBeEnabled();

      fireEvent.click(openMaintBtn);

      await waitFor(() => {
        expect(screen.getByRole("heading", { name: "Manutenção sample-maint" })).toBeInTheDocument();
        expect(screen.getByText(/Projeto de manutenção pronto/)).toBeInTheDocument();
      });

      const agentsToggle = screen.getByRole("button", { name: /Agentes, modelo e esforço/i });
      expect(agentsToggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByLabelText("Esforço de Coordenação e planejamento")).not.toBeInTheDocument();

      fireEvent.click(agentsToggle);
      expect(agentsToggle).toHaveAttribute("aria-expanded", "true");
      const effortSelect = screen.getByLabelText("Esforço de Coordenação e planejamento");
      expect(effortSelect).toHaveValue("medium");
      fireEvent.change(effortSelect, { target: { value: "low" } });
      await waitFor(() => {
        expect(effortSelect).toHaveValue("low");
      });

      fireEvent.click(screen.getByRole("button", { name: "Ocultar detalhes" }));
      expect(screen.queryByRole("complementary", { name: "Detalhes do trabalho" })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Projetos" }));
      const card = await screen.findByRole("heading", { name: "Manutenção sample-maint" });
      fireEvent.click(card);
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Detalhes" })).toHaveAttribute("aria-pressed", "false");
      });
      expect(screen.queryByRole("complementary", { name: "Detalhes do trabalho" })).not.toBeInTheDocument();
    } finally {
      await service.dispose();
    }
  });

  it("permite dispensar plano com Não fazer nada agora e mostra Reenviar apenas na mensagem que falhou", async () => {
    const sample = createSampleFolder("sample-resend");
    const root = mkdtempSync(join(tmpdir(), "tunabot-ui-resend-"));
    tempDirs.push(root);
    let shouldFail = true;
    const baseExecutor = new LocalSandboxStageExecutor({ stepDelayMs: 5 });
    const failingExecutor: JobStageExecutor = {
      getProviderAvailability: () => baseExecutor.getProviderAvailability(),
      runGptPlan: async (ctx) => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error(
            "Sem franquia disponível em GPT (Codex) no momento (janela de 5h esgotada; renova em 10 min).",
          );
        }
        return baseExecutor.runGptPlan(ctx);
      },
      runClaudeImplement: (ctx) => baseExecutor.runClaudeImplement(ctx),
      runAntigravityReview: (ctx) => baseExecutor.runAntigravityReview(ctx),
      runGptEvaluate: (ctx) => baseExecutor.runGptEvaluate(ctx),
      runGitHubPublish: (ctx) => baseExecutor.runGitHubPublish(ctx),
    };
    const service = new JobService({
      dbPath: join(root, "data", "reactbot-jobs.db"),
      protectedRoots: [join(root, "data")],
      sandboxExecutor: failingExecutor,
    });
    const base = createTestApi([sample]);
    await base.service.dispose();
    const api: JobsApi = {
      ...base.api,
      getWorkspace: async () => service.getWorkspace(),
      listJobs: async (input) => service.listJobs(input),
      getJob: async (jobId) => service.getJob(jobId),
      createJob: async (input) => service.createJob(input),
      sendMessage: async (input) => service.sendMessage(input),
      pickProjectFolder: async ({ jobId }) => {
        const detail = await service.setJobFolder({ jobId, folderPath: sample });
        return { outcome: "selected", folderPath: detail.job.draftFolderPath, detail };
      },
      setJobFolder: async (input) => service.setJobFolder(input),
      confirmJobStart: async (input) => service.confirmJobStart(input),
      approveJobPlan: async (input) => service.approveJobPlan(input),
      dismissJobPlan: async (jobId) => service.dismissJobPlan(jobId),
      resumeJob: async (jobId) => service.resumeJob(jobId),
      requestSafePause: async (jobId) => service.requestSafePause(jobId),
      cancelSafePause: async (jobId) => service.cancelSafePause(jobId),
      cancelQuotaWait: async (jobId) => service.cancelQuotaWait(jobId),
      decideApproval: async (input) => service.decideApproval(input),
      setExecutionMode: async (input) => service.setExecutionMode(input),
      getDefaultRoleAssignments: async () => service.getDefaultRoleAssignments(),
      setDefaultRoleAssignments: async (assignments) => service.setDefaultRoleAssignments(assignments),
      setJobRoleAssignments: async (input) => service.setJobRoleAssignments(input),
      getDefaultRoleModelConfigs: async () => service.getDefaultRoleModelConfigs(),
      setDefaultRoleModelConfigs: async (configs) => service.setDefaultRoleModelConfigs(configs),
      setJobRoleModelConfigs: async (input) => service.setJobRoleModelConfigs(input),
      setProjectAgentConfig: async (input) => service.setProjectAgentConfig(input),
      setProjectGitHubRepo: async (input) => service.setProjectGitHubRepo(input),
      setJobGitHubRepo: async (input) => service.setJobGitHubRepo(input),
      getProviderAvailability: async () => service.getProviderAvailability(),
      deleteJob: async (jobId) => service.deleteJob(jobId),
      deleteProject: async (projectId) => service.deleteProject(projectId),
      onEvent: (listener) => service.subscribe(listener),
    };

    try {
      render(<App api={api} providersApi={base.providersApi} githubApi={base.githubApi} />);
      fireEvent.click(await findNewJobButton());
      await intakeHeading();

      fireEvent.change(taskInput(), { target: { value: "Ajustar README se precisar" } });
      fireEvent.click(pickFolderButton());
      expect((await selectedFolderText("sample-resend")).length).toBeGreaterThan(0);
      await waitFor(() => {
        expect(confirmStartButton()).toBeEnabled();
      });
      fireEvent.click(confirmStartButton());

      await waitFor(() => {
        expect(screen.getByText(/Sem franquia disponível em GPT/)).toBeInTheDocument();
      });
      expect(screen.getByText(/Sem franquia, esperando para continuar/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Tentar agora" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Não retomar sozinho" }));
      expect(await screen.findByRole("button", { name: "Retomar trabalho" })).toBeEnabled();
      expect(screen.queryByText(/Sem franquia, esperando para continuar/)).not.toBeInTheDocument();
      const resendBtn = screen.getByRole("button", { name: "Reenviar mensagem" });
      expect(resendBtn).toBeEnabled();

      fireEvent.click(resendBtn);
      await waitFor(() => {
        expect(screen.getByText("Plano pronto para sua revisão")).toBeInTheDocument();
      });
      expect(screen.queryByRole("button", { name: "Reenviar mensagem" })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Não fazer nada agora" }));
      await waitFor(() => {
        expect(screen.queryByText("Plano pronto para sua revisão")).not.toBeInTheDocument();
        expect(screen.getByText(/Nenhuma alteração será feita agora/)).toBeInTheDocument();
      });
    } finally {
      await service.dispose();
    }
  });

  it("persiste a sanfona recolhida de um projeto na barra lateral ao navegar entre trabalhos e ao reabrir o app", async () => {
    const glintSample = createSampleFolder("sample-glint");
    const buscaSample = createSampleFolder("sample-busca-vagas");
    const { api, providersApi, githubApi, service } = createTestApi([]);

    try {
      const glintJob = service.createJob();
      await service.confirmJobStart({
        jobId: glintJob.job.id,
        jobKind: "maintenance",
        title: "Manutenção Glint",
        folderPath: glintSample,
        taskDescription: "",
      });
      const buscaJob = service.createJob();
      await service.confirmJobStart({
        jobId: buscaJob.job.id,
        jobKind: "maintenance",
        title: "Manutenção Busca-vagas",
        folderPath: buscaSample,
        taskDescription: "",
      });

      const firstRender = render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      const glintToggle = await screen.findByRole("button", { name: "Recolher sample-glint" });
      expect(glintToggle).toHaveAttribute("aria-expanded", "true");
      const glintSection = screen.getByRole("region", { name: "sample-glint" });
      expect(within(glintSection).getByText("Manutenção Glint")).toBeInTheDocument();

      fireEvent.click(glintToggle);
      expect(screen.getByRole("button", { name: "Expandir sample-glint" })).toHaveAttribute("aria-expanded", "false");
      expect(within(glintSection).queryByText("Manutenção Glint")).not.toBeInTheDocument();

      const buscaSection = screen.getByRole("region", { name: "sample-busca-vagas" });
      fireEvent.click(within(buscaSection).getByText("Manutenção Busca-vagas"));
      await screen.findByRole("heading", { name: "Manutenção Busca-vagas" });

      fireEvent.click(screen.getByRole("button", { name: "Projetos" }));
      const glintCollapsedAfterBack = await screen.findByRole("button", { name: "Expandir sample-glint" });
      expect(glintCollapsedAfterBack).toHaveAttribute("aria-expanded", "false");
      expect(within(screen.getByRole("region", { name: "sample-glint" })).queryByText("Manutenção Glint")).toBeNull();
      expect(screen.getByRole("button", { name: "Recolher sample-busca-vagas" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );

      firstRender.unmount();

      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);
      const glintCollapsedAfterReopen = await screen.findByRole("button", { name: "Expandir sample-glint" });
      expect(glintCollapsedAfterReopen).toHaveAttribute("aria-expanded", "false");

      fireEvent.click(glintCollapsedAfterReopen);
      expect(screen.getByRole("button", { name: "Recolher sample-glint" })).toHaveAttribute("aria-expanded", "true");
      expect(
        within(screen.getByRole("region", { name: "sample-glint" })).getByText("Manutenção Glint"),
      ).toBeInTheDocument();

      fireEvent.contextMenu(within(screen.getByRole("region", { name: "sample-glint" })).getByText("Manutenção Glint"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Renomear trabalho" }));
      const modalInput = await screen.findByLabelText("Novo nome");
      expect(modalInput).toHaveValue("Manutenção Glint");
      fireEvent.change(modalInput, { target: { value: "Glint Principal" } });
      fireEvent.click(screen.getByRole("button", { name: "Salvar nome" }));

      await waitFor(() => {
        expect(
          within(screen.getByRole("region", { name: "sample-glint" })).getByText("Glint Principal"),
        ).toBeInTheDocument();
      });

      fireEvent.click(within(screen.getByRole("region", { name: "sample-glint" })).getByText("Glint Principal"));
      await screen.findByRole("heading", { name: "Glint Principal" });

      const detailsTitleInput = screen.getByLabelText("Nome do trabalho");
      expect(detailsTitleInput).toHaveValue("Glint Principal");
      fireEvent.change(detailsTitleInput, { target: { value: "Glint Atualizado" } });
      expect(detailsTitleInput).toHaveValue("Glint Atualizado");
      const saveDetailsTitleButton = screen.getByRole("button", { name: "Salvar" });
      expect(saveDetailsTitleButton).toBeEnabled();
      fireEvent.click(saveDetailsTitleButton);

      await waitFor(() => {
        expect(screen.getByRole("heading", { name: "Glint Atualizado" })).toBeInTheDocument();
      });
    } finally {
      await service.dispose();
    }
  });

  it("destaca Manutenção e Criação e permite arquivar trabalhos e projetos com regras de restauração", async () => {
    const glintSample = createSampleFolder("sample-glint");
    const buscaSample = createSampleFolder("sample-busca-vagas");
    const { api, providersApi, githubApi, service } = createTestApi([]);

    try {
      const maintJob = service.createJob();
      await service.confirmJobStart({
        jobId: maintJob.job.id,
        jobKind: "maintenance",
        title: "Manutenção Glint",
        folderPath: glintSample,
        taskDescription: "",
      });
      const createJob = service.createJob();
      await service.confirmJobStart({
        jobId: createJob.job.id,
        jobKind: "task",
        title: "Criar app Busca-vagas",
        folderPath: buscaSample,
        taskDescription: "Criar app inicial",
      });
      await service.waitForIdle(createJob.job.id);

      render(<App api={api} providersApi={providersApi} githubApi={githubApi} />);

      const main = await screen.findByRole("main");
      expect(await within(main).findByText("Manutenção Glint")).toBeInTheDocument();
      expect(within(main).getByText("Criar app Busca-vagas")).toBeInTheDocument();
      expect(within(main).getByText("Manutenção")).toBeInTheDocument();
      expect(within(main).getByText("Criação")).toBeInTheDocument();

      fireEvent.click(within(screen.getByRole("region", { name: "sample-glint" })).getByText("sample-glint"));
      expect(within(main).queryByText("Criar app Busca-vagas")).toBeNull();
      fireEvent.click(screen.getByTitle("TunaBot — Projetos e Trabalhos"));
      expect(within(main).getByText("Criar app Busca-vagas")).toBeInTheDocument();

      fireEvent.contextMenu(within(main).getByText("Manutenção Glint"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Arquivar trabalho" }));

      expect(within(main).queryByText("Manutenção Glint")).toBeNull();
      // Com o filtro Todos ativo, trabalhos arquivados não aparecem na barra lateral dos projetos.
      expect(within(screen.getByRole("region", { name: "sample-glint" })).queryByText("Manutenção Glint")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Arquivados" }));
      expect(
        within(screen.getByRole("region", { name: "sample-glint" })).getByText("Manutenção Glint"),
      ).toBeInTheDocument();
      expect(within(main).getByText("Manutenção Glint")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Todos" }));
      fireEvent.click(screen.getByRole("tab", { name: /Trabalhos arquivados \(1\)/ }));
      expect(within(main).getByText("Manutenção Glint")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("tab", { name: /Trabalhos recentes \(1\)/ }));
      fireEvent.contextMenu(
        within(screen.getByRole("region", { name: "sample-busca-vagas" })).getByText("sample-busca-vagas"),
      );
      fireEvent.click(await screen.findByRole("menuitem", { name: "Arquivar projeto" }));

      expect(screen.queryByRole("region", { name: "sample-busca-vagas" })).toBeNull();
      expect(within(main).queryByText("Criar app Busca-vagas")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Arquivados" }));
      const archivedProjectRegion = await screen.findByRole("region", { name: "sample-busca-vagas" });
      fireEvent.contextMenu(within(archivedProjectRegion).getByText("sample-busca-vagas"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Desarquivar projeto" }));

      fireEvent.click(screen.getByRole("button", { name: "Todos" }));
      expect(await screen.findByRole("region", { name: "sample-busca-vagas" })).toBeInTheDocument();
      expect(within(main).queryByText("Criar app Busca-vagas")).toBeNull();

      fireEvent.click(screen.getByRole("tab", { name: /Trabalhos arquivados \(2\)/ }));
      expect(within(main).getByText("Criar app Busca-vagas")).toBeInTheDocument();
      fireEvent.contextMenu(within(main).getByText("Criar app Busca-vagas"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Desarquivar trabalho" }));

      fireEvent.click(screen.getByRole("tab", { name: /Trabalhos recentes \(1\)/ }));
      expect(within(main).getByText("Criar app Busca-vagas")).toBeInTheDocument();
    } finally {
      await service.dispose();
    }
  });
});
