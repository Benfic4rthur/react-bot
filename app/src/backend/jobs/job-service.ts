import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, parse, resolve } from "node:path";
import { promisify } from "node:util";
import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { type AgentReasoningEffort, folderInside } from "@openbot/contracts/ipc";
import {
  type ApproveJobPlanInput,
  addTurnUsage,
  type ConfirmJobStartInput,
  type CreateJobInput,
  cloneRoleModelConfigs,
  DEFAULT_JOB_REASONING_EFFORT,
  type DecideJobApprovalInput,
  JOB_WORKFLOW_ROLES,
  type JobDetail,
  type JobExecutionMode,
  type JobKind,
  type JobLiveActivity,
  type JobLiveTask,
  type JobLiveUsage,
  type JobProjectSummary,
  type JobProviderAvailability,
  type JobPushEvent,
  type JobQuotaHandoff,
  type JobRoleAssignments,
  type JobRoleModelConfigs,
  type JobStageId,
  type JobSummary,
  type JobTimelineEvent,
  type JobTurnUsage,
  type JobWorkflowRole,
  type JobWorkspaceOverview,
  jobProviderDisplayName,
  type ListJobsInput,
  nextSupportedReasoningEffort,
  normalizeRoleAssignments,
  normalizeRoleModelConfigs,
  parseQuotaHandoff,
  pickLatestProviderModel,
  type RenameJobInput,
  type ReviewEffortEscalationRecord,
  roleForStage,
  type SendJobMessageInput,
  type SetJobExecutionModeInput,
  type SetJobFolderInput,
  type SetJobGitHubRepoInput,
  type SetJobRoleAssignmentsInput,
  type SetJobRoleModelConfigsInput,
  type SetProjectAgentConfigInput,
  type SetProjectGitHubRepoInput,
  splitJobMessageAttachments,
} from "@openbot/contracts/ipc-jobs";
import {
  deleteAttachmentFolder,
  deleteJobAttachments,
  saveAttachmentsIn,
  saveJobAttachments,
  withAttachmentList,
} from "./job-attachments";
import { resolveJobAttachmentsFolder } from "./job-data-files";
import { JobDatabase } from "./job-database";
import { type JobStageContext, type JobStageExecutor, LocalSandboxStageExecutor } from "./job-executor";
import { JobProgressStore, type SavedJobProgress } from "./job-progress-store";
import { JobUsageStore } from "./job-usage-store";

const execFileAsync = promisify(execFile);

export interface JobServiceOptions {
  dbPath: string;
  protectedRoots?: readonly string[];
  defaultExecutionMode?: JobExecutionMode;
  sandboxExecutor?: JobStageExecutor;
  liveExecutor?: JobStageExecutor;
  maxRevisionRounds?: number;
  now?: () => string;
}

const DEFAULT_MAX_REVISION_ROUNDS = 3;

export const WORKFLOW_ROLE_LABELS: Record<JobWorkflowRole, string> = {
  plan: "Coordenação e planejamento",
  implement: "Implementação e testes",
  review: "Revisão e busca de regressões",
  evaluate: "Avaliação da revisão",
};

export class JobService {
  readonly db: JobDatabase;
  readonly #protectedRoots: string[];
  readonly #defaultExecutionMode: JobExecutionMode;
  readonly #sandboxExecutor: JobStageExecutor;
  readonly #liveExecutor: JobStageExecutor | null;
  readonly #maxRevisionRounds: number;
  readonly #now: () => string;
  readonly #attachmentRoot: string;
  readonly #listeners = new Set<(event: JobPushEvent) => void>();
  readonly #activeRuns = new Map<string, { abort: AbortController; promise: Promise<void> }>();
  #disposed = false;
  readonly #usage: JobUsageStore;
  readonly #liveUsage = new Map<string, JobLiveUsage>();
  readonly #liveActivity = new Map<string, JobLiveActivity>();
  readonly #lastActivity = new Map<string, JobLiveActivity>();
  readonly #exhaustedProviders = new Map<string, Set<AgentProviderId>>();
  readonly #announcedTasks = new Map<string, Set<string>>();
  readonly #safePause = new Set<string>();
  readonly #progress: JobProgressStore;
  readonly #networkWaits = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: JobServiceOptions) {
    this.db = new JobDatabase(options.dbPath);
    this.#progress = new JobProgressStore(
      join(options.dbPath === ":memory:" ? tmpdir() : dirname(options.dbPath), "tunabot-progresso"),
    );
    this.#attachmentRoot = resolveJobAttachmentsFolder(dirname(resolve(options.dbPath)));
    this.#usage = new JobUsageStore(this.db.db);
    this.#protectedRoots = (options.protectedRoots ?? []).map((entry) => resolve(entry));
    this.#defaultExecutionMode = options.defaultExecutionMode ?? "local_sandbox";
    this.#sandboxExecutor = options.sandboxExecutor ?? new LocalSandboxStageExecutor();
    this.#liveExecutor = options.liveExecutor ?? null;
    this.#maxRevisionRounds = options.maxRevisionRounds ?? DEFAULT_MAX_REVISION_ROUNDS;
    this.#now = options.now ?? (() => new Date().toISOString());
  }

  attachmentFolderFor(jobId: string): string {
    return join(this.#attachmentRoot, jobId);
  }

  subscribe(listener: (event: JobPushEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #emit(event: JobPushEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch {}
    }
  }

  #executorFor(mode: JobExecutionMode): JobStageExecutor {
    if (mode === "openbot_live" && this.#liveExecutor) return this.#liveExecutor;
    return this.#sandboxExecutor;
  }

  getProviderAvailability(mode?: JobExecutionMode): JobProviderAvailability[] {
    if (mode) {
      const list = this.#executorFor(mode).getProviderAvailability();
      if (mode === "local_sandbox" && this.#liveExecutor) {
        const liveById = new Map(
          this.#liveExecutor.getProviderAvailability().map((entry) => [entry.providerId, entry]),
        );
        return list.map((entry) => {
          const liveModels = liveById.get(entry.providerId)?.models;
          return liveModels && liveModels.length > 0 ? { ...entry, models: liveModels } : entry;
        });
      }
      return list;
    }
    if (this.#liveExecutor) return this.#liveExecutor.getProviderAvailability();
    return this.#sandboxExecutor.getProviderAvailability();
  }

  getDefaultRoleAssignments(): JobRoleAssignments {
    return this.db.getDefaultRoleAssignments();
  }

  setDefaultRoleAssignments(assignments: JobRoleAssignments): JobRoleAssignments {
    const previous = this.db.getDefaultRoleAssignments();
    const saved = this.db.setDefaultRoleAssignments(assignments, this.#now());
    const currentModels = this.db.getDefaultRoleModelConfigs();
    let modelsChanged = false;
    const nextModels = cloneRoleModelConfigs(currentModels);
    for (const role of JOB_WORKFLOW_ROLES) {
      if (previous[role] !== saved[role] && nextModels[role].model !== null) {
        nextModels[role] = { ...nextModels[role], model: null };
        modelsChanged = true;
      }
    }
    if (modelsChanged) {
      this.db.setDefaultRoleModelConfigs(nextModels, this.#now());
    }
    this.#emit({ type: "workspace-updated" });
    return saved;
  }

  getDefaultRoleModelConfigs(): JobRoleModelConfigs {
    return this.db.getDefaultRoleModelConfigs();
  }

  setDefaultRoleModelConfigs(configs: JobRoleModelConfigs): JobRoleModelConfigs {
    const saved = this.db.setDefaultRoleModelConfigs(configs, this.#now());
    this.#emit({ type: "workspace-updated" });
    return saved;
  }

  getAutoEscalateReviewEffort(): boolean {
    return this.db.getAutoEscalateReviewEffort();
  }

  setAutoEscalateReviewEffort(enabled: boolean): boolean {
    const saved = this.db.setAutoEscalateReviewEffort(enabled, this.#now());
    this.#emit({ type: "workspace-updated" });
    return saved;
  }

  setProjectAgentConfig(input: SetProjectAgentConfigInput): JobProjectSummary {
    const existing = this.db.getProjectById(input.projectId);
    if (!existing) throw new Error(`Projeto não encontrado: ${input.projectId}`);
    let nextModels = input.roleModelConfigs;
    if (input.roleAssignments && input.roleModelConfigs) {
      const prevRoles = existing.roleAssignments ?? this.db.getDefaultRoleAssignments();
      const cleaned = cloneRoleModelConfigs(input.roleModelConfigs);
      for (const role of JOB_WORKFLOW_ROLES) {
        if (prevRoles[role] !== input.roleAssignments[role] && cleaned[role].model !== null) {
          cleaned[role] = { ...cleaned[role], model: null };
        }
      }
      nextModels = cleaned;
    }
    const now = this.#now();
    const updated = this.db.setProjectAgentConfig(input.projectId, input.roleAssignments, nextModels, now);
    if (!updated) throw new Error(`Projeto não encontrado: ${input.projectId}`);
    this.#emit({ type: "workspace-updated" });
    return updated;
  }

  #findUnavailableRoles(
    roleAssignments: JobRoleAssignments,
    executionMode: JobExecutionMode,
  ): Array<{ role: JobWorkflowRole; providerId: JobRoleAssignments[JobWorkflowRole]; label: string; reason: string }> {
    const availability = this.#executorFor(executionMode).getProviderAvailability();
    const problems: Array<{
      role: JobWorkflowRole;
      providerId: JobRoleAssignments[JobWorkflowRole];
      label: string;
      reason: string;
    }> = [];
    for (const role of JOB_WORKFLOW_ROLES) {
      const providerId = roleAssignments[role];
      const status = availability.find((entry) => entry.providerId === providerId);
      if (!status?.available) {
        problems.push({
          role,
          providerId,
          label: status?.label ?? jobProviderDisplayName(providerId),
          reason: status?.reason ?? "Provedor não disponível no ambiente atual.",
        });
      }
    }
    return problems;
  }

  recoverOnBoot(): JobSummary[] {
    const running = this.db.listRunningJobs();
    const recovered: JobSummary[] = [];
    const now = this.#now();
    for (const job of running) {
      const stageToResume: JobStageId = job.currentStage ?? "gpt_plan";
      this.#markInterrupted(
        job,
        now,
        `Execução interrompida na etapa ${stageDisplayName(stageToResume)}`,
        "O aplicativo foi fechado enquanto esta etapa estava em andamento. O progresso do agente ficou salvo: clique em Retomar trabalho para continuar de onde parou, sem refazer o que já foi feito.",
      );
      const updated = this.db.getJobSummary(job.id);
      if (updated) recovered.push(updated);
    }
    if (recovered.length > 0) this.#emit({ type: "workspace-updated" });
    return recovered;
  }

  getWorkspace(): JobWorkspaceOverview {
    return {
      projects: this.db.listProjects(),
      jobs: this.db.listJobs(),
      providerStatus: this.getProviderAvailability(),
      defaultRoleAssignments: this.db.getDefaultRoleAssignments(),
      defaultRoleModelConfigs: this.db.getDefaultRoleModelConfigs(),
      autoEscalateReviewEffort: this.db.getAutoEscalateReviewEffort(),
    };
  }

  listProjects(): JobProjectSummary[] {
    return this.db.listProjects();
  }

  listJobs(input?: ListJobsInput): JobSummary[] {
    return this.db.listJobs(input?.projectId);
  }

  getJob(jobId: string): JobDetail {
    const job = this.db.getJobSummary(jobId);
    if (!job) throw new Error(`Trabalho não encontrado: ${jobId}`);
    const project = job.projectId ? this.db.getProjectById(job.projectId) : null;
    return {
      job,
      project,
      stageRuns: this.db.listStageRuns(jobId),
      timeline: this.db.listTimelineEvents(jobId),
      changedFiles: this.db.listChangedFiles(jobId),
      testResults: this.db.listTestResults(jobId),
      reviews: this.db.listReviewReports(jobId),
      approvals: this.db.listApprovals(jobId),
      providerStatus: this.getProviderAvailability(job.executionMode),
      defaultRoleAssignments: this.db.getDefaultRoleAssignments(),
      defaultRoleModelConfigs: this.db.getDefaultRoleModelConfigs(),
      autoEscalateReviewEffort: this.db.getAutoEscalateReviewEffort(),
      stageUsage: this.#usage.list(jobId),
      liveUsage: job.status === "running" ? (this.#liveUsage.get(jobId) ?? null) : null,
      liveActivity: job.status === "running" ? (this.#liveActivity.get(jobId) ?? null) : null,
      safePauseRequested: this.#safePause.has(jobId),
    };
  }

  #usageCallbacks(jobId: string): Pick<JobStageContext, "reportLiveUsage" | "reportLiveActivity" | "recordTurnUsage"> {
    const runningStage = () =>
      this.db
        .listStageRuns(jobId)
        .filter((run) => run.status === "running")
        .at(-1) ?? null;
    return {
      reportLiveUsage: (usage) => {
        const run = runningStage();
        if (!run || this.#disposed) return;
        const live = addTurnUsage(this.#usage.read(run.id), usage);
        const previous = this.#liveUsage.get(jobId);
        if (previous && previous.newTokens + previous.outputTokens === live.newTokens + live.outputTokens) return;
        this.#liveUsage.set(jobId, { ...live, stage: run.stage });
        this.#emit({ type: "job-updated", jobId });
      },
      reportLiveActivity: (activity) => {
        const run = runningStage();
        if (!run || this.#disposed) return;
        const summary = activity.summary.trim();
        const updates = activity.updates.map((item) => item.trim()).filter((item) => item.length > 0);
        const progressPercent =
          typeof activity.progressPercent === "number" && Number.isFinite(activity.progressPercent)
            ? Math.max(0, Math.min(99, Math.round(activity.progressPercent)))
            : null;
        const progressHint = activity.progressHint?.trim() || null;
        const tasks = activity.tasks && activity.tasks.length > 0 ? activity.tasks : null;
        const current = activity.current ?? null;
        const tally = activity.tally ?? null;
        if (!summary && updates.length === 0 && progressPercent === null && !current) return;
        const previous = this.#liveActivity.get(jobId);
        const unchanged =
          previous !== undefined &&
          previous.stage === run.stage &&
          previous.summary === summary &&
          (previous.progressPercent ?? null) === progressPercent &&
          (previous.progressHint ?? null) === progressHint &&
          JSON.stringify(previous.tasks ?? null) === JSON.stringify(tasks) &&
          JSON.stringify(previous.current ?? null) === JSON.stringify(current) &&
          JSON.stringify(previous.tally ?? null) === JSON.stringify(tally) &&
          previous.updates.length === updates.length &&
          (previous.milestone ?? null) === (activity.milestone ?? null) &&
          previous.updates.every((item, index) => item === updates[index]);
        if (unchanged && Date.parse(activity.updatedAt) - Date.parse(previous.updatedAt) < 10_000) return;
        const next: JobLiveActivity = {
          stage: run.stage,
          summary,
          updates,
          updatedAt: activity.updatedAt,
          progressPercent,
          progressHint,
          tasks,
          current,
          tally,
          milestone: activity.milestone ?? null,
        };
        this.#liveActivity.set(jobId, next);
        this.#lastActivity.set(jobId, next);
        const finishedTasks = tasks ? this.#announceCompletedTasks(jobId, run.stage, tasks) : 0;
        const milestone = activity.milestone ?? null;
        const milestoneAdvanced =
          milestone !== null &&
          previous?.stage === run.stage &&
          typeof previous.milestone === "number" &&
          milestone > previous.milestone;
        this.#saveProgress(jobId, run.stage, next);
        if ((finishedTasks > 0 || milestoneAdvanced) && this.#safePause.has(jobId)) {
          queueMicrotask(() => this.#pauseNow(jobId));
        }
        this.#emit({ type: "job-updated", jobId });
      },
      recordTurnUsage: (usage) => {
        const run = runningStage();
        this.#liveUsage.delete(jobId);
        this.#liveActivity.delete(jobId);
        if (!run) return () => undefined;
        if (usage) this.#saveUsage(jobId, run.id, usage);
        return (quota) => {
          if (this.#disposed) return;
          const saved = this.#usage.read(run.id);
          if (!saved) return;
          this.#saveUsage(jobId, run.id, { ...emptyUsage(saved), quota });
          this.#emit({ type: "job-updated", jobId });
        };
      },
    };
  }

  #saveUsage(jobId: string, stageRunId: string, usage: JobTurnUsage): void {
    try {
      this.#usage.save(jobId, stageRunId, addTurnUsage(this.#usage.read(stageRunId), usage), this.#now());
    } catch {
      return;
    }
  }

  createJob(input?: CreateJobInput): JobDetail {
    const now = this.#now();
    const project = input?.projectId ? this.db.getProjectById(input.projectId) : null;
    if (input?.projectId && !project) {
      throw new Error(`Projeto não encontrado: ${input.projectId}`);
    }
    const mode = input?.executionMode ?? this.#defaultExecutionMode;
    const jobKind: JobKind = input?.jobKind ?? "task";
    const baseRoles = project?.roleAssignments ?? this.db.getDefaultRoleAssignments();
    const roleAssignments = normalizeRoleAssignments(input?.roleAssignments, baseRoles);
    const baseModels = project?.roleModelConfigs ?? this.db.getDefaultRoleModelConfigs();
    const roleModelConfigs = normalizeRoleModelConfigs(input?.roleModelConfigs, baseModels);
    const coordinatorId = roleAssignments.plan;
    const coordinatorLabel = jobProviderDisplayName(coordinatorId);

    const job = this.db.transaction(() => {
      const created = this.db.createJob({
        projectId: project?.id ?? null,
        draftFolderPath: project?.folderPath ?? null,
        githubRepoFullName: project?.githubRepoFullName ?? null,
        githubRepoPrivate: project?.githubRepoPrivate ?? null,
        title: project
          ? jobKind === "maintenance"
            ? `Manutenção ${project.name}`
            : `Novo trabalho em ${project.name}`
          : jobKind === "maintenance"
            ? "Novo projeto de manutenção"
            : "Novo trabalho",
        jobKind,
        executionMode: mode,
        roleAssignments,
        roleModelConfigs,
        maxRevisionRounds: this.#maxRevisionRounds,
        now,
      });

      const promptBody = project
        ? `Olá! Sou ${coordinatorLabel}, atuando na coordenação deste trabalho para a pasta "${project.folderPath}".\n\nO que você precisa fazer nesta tarefa? Você também pode trocar a pasta local e ajustar os agentes de cada etapa antes de confirmar. O fluxo só começa depois que você responder e confirmar.`
        : `Olá! Sou ${coordinatorLabel}, atuando na coordenação deste trabalho. Antes de começarmos, me diga:\n1. O que você precisa fazer neste trabalho?\n2. Em qual pasta local devo trabalhar? (Use o botão de escolher pasta do sistema.)\n\nVocê também pode ajustar quais agentes assumem cada papel antes de confirmar. O fluxo só será iniciado depois da sua confirmação.`;

      this.db.appendTimelineEvent({
        jobId: created.id,
        kind: "agent_message",
        actor: coordinatorId,
        stage: "intake",
        title: `${coordinatorLabel} iniciou o alinhamento`,
        body: promptBody,
        metadata: {
          intakePrompt: true,
          preselectedFolder: project?.folderPath ?? null,
          providerId: coordinatorId,
          providerLabel: coordinatorLabel,
          roleAssignments,
        },
        createdAt: now,
      });
      return created;
    });

    this.#emit({ type: "workspace-updated", jobId: job.id });
    return this.getJob(job.id);
  }

  async validateProjectFolder(folderPath: string): Promise<string> {
    const trimmed = folderPath.trim();
    if (!trimmed) throw new Error("Informe uma pasta local válida.");
    const info = await stat(trimmed).catch(() => null);
    if (!info?.isDirectory()) {
      throw new Error(`A pasta local não existe ou não é um diretório: ${trimmed}`);
    }
    const canonical = await realpath(trimmed).catch(() => resolve(trimmed));
    if (parse(canonical).root === canonical) {
      throw new Error("Não é permitido selecionar a raiz do disco como pasta do projeto.");
    }
    for (const root of this.#protectedRoots) {
      const canonicalRoot = await realpath(root).catch(() => root);
      if (folderInside(canonicalRoot, canonical) || folderInside(canonical, canonicalRoot)) {
        throw new Error("A pasta selecionada pertence aos dados internos do aplicativo e não pode ser usada.");
      }
    }
    return canonical;
  }

  setJobRoleAssignments(input: SetJobRoleAssignmentsInput): JobDetail {
    const job = this.#requireJob(input.jobId);
    if (job.status === "running") {
      throw new Error("Não é possível alterar os agentes enquanto uma etapa está em andamento.");
    }
    const normalized = normalizeRoleAssignments(input.roleAssignments, job.roleAssignments);
    const nextModels = cloneRoleModelConfigs(job.roleModelConfigs);
    let modelsUpdated = false;
    for (const role of JOB_WORKFLOW_ROLES) {
      if (job.roleAssignments[role] !== normalized[role] && nextModels[role].model !== null) {
        nextModels[role] = { ...nextModels[role], model: null };
        modelsUpdated = true;
      }
    }
    const reviewProviderChanged = job.roleAssignments.review !== normalized.review;
    const now = this.#now();

    this.db.transaction(() => {
      this.db.updateJob(job.id, {
        roleAssignments: normalized,
        ...(modelsUpdated ? { roleModelConfigs: nextModels } : {}),
        ...(job.confirmedAt !== null && reviewProviderChanged ? { reviewEffortManualOverride: true } : {}),
        updatedAt: now,
      });
      if (input.saveAsProjectDefault && job.projectId) {
        this.db.setProjectAgentConfig(job.projectId, normalized, nextModels, now);
      }
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "decision",
        actor: "user",
        stage: job.currentStage ?? "intake",
        title: "Configuração dos agentes atualizada para este trabalho",
        body: formatRoleAssignmentsSummary(normalized, nextModels),
        metadata: { roleAssignments: normalized, roleModelConfigs: nextModels },
        createdAt: now,
      });
    });

    this.#emit({ type: input.saveAsProjectDefault ? "workspace-updated" : "job-updated", jobId: job.id });
    return this.getJob(job.id);
  }

  setJobRoleModelConfigs(input: SetJobRoleModelConfigsInput): JobDetail {
    const job = this.#requireJob(input.jobId);
    if (job.status === "running") {
      throw new Error("Não é possível alterar modelo ou esforço enquanto uma etapa está em andamento.");
    }
    const normalized = normalizeRoleModelConfigs(input.roleModelConfigs, job.roleModelConfigs);
    const reviewConfigChanged =
      job.roleModelConfigs.review.model !== normalized.review.model ||
      job.roleModelConfigs.review.reasoningEffort !== normalized.review.reasoningEffort;
    const now = this.#now();

    this.db.transaction(() => {
      this.db.updateJob(job.id, {
        roleModelConfigs: normalized,
        ...(job.confirmedAt !== null && reviewConfigChanged ? { reviewEffortManualOverride: true } : {}),
        updatedAt: now,
      });
      if (input.saveAsProjectDefault && job.projectId) {
        this.db.setProjectAgentConfig(job.projectId, job.roleAssignments, normalized, now);
      }
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "system_notice",
        actor: "user",
        stage: job.currentStage ?? "intake",
        title: "Modelo e esforço atualizados para este trabalho",
        body: formatRoleAssignmentsSummary(job.roleAssignments, normalized),
        metadata: { executionMode: job.executionMode, roleModelConfigs: normalized },
        createdAt: now,
      });
    });

    this.#emit({ type: input.saveAsProjectDefault ? "workspace-updated" : "job-updated", jobId: job.id });
    return this.getJob(job.id);
  }

  setProjectGitHubRepo(input: SetProjectGitHubRepoInput): JobProjectSummary {
    const existing = this.db.getProjectById(input.projectId);
    if (!existing) throw new Error(`Projeto não encontrado: ${input.projectId}`);
    const now = this.#now();
    const updated = this.db.setProjectGitHubRepo(input.projectId, input.repoFullName, input.repoPrivate ?? null, now);
    if (!updated) throw new Error(`Projeto não encontrado: ${input.projectId}`);
    this.#emit({ type: "workspace-updated" });
    return updated;
  }

  setJobGitHubRepo(input: SetJobGitHubRepoInput): JobDetail {
    const job = this.#requireJob(input.jobId);
    const now = this.#now();
    const repoPrivate = input.repoFullName ? (input.repoPrivate ?? null) : null;
    this.db.transaction(() => {
      this.db.updateJob(job.id, {
        githubRepoFullName: input.repoFullName,
        githubRepoPrivate: repoPrivate,
        updatedAt: now,
      });
      if (job.projectId && input.repoFullName) {
        const project = this.db.getProjectById(job.projectId);
        if (project && !project.githubRepoFullName) {
          this.db.setProjectGitHubRepo(project.id, input.repoFullName, repoPrivate, now);
        }
      }
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "decision",
        actor: "user",
        stage: job.currentStage ?? "intake",
        title: input.repoFullName
          ? `Repositório GitHub vinculado: ${input.repoFullName}`
          : "Repositório GitHub desvinculado deste trabalho",
        body: input.repoFullName
          ? `Repositório ${input.repoFullName}${repoPrivate === true ? " (privado)" : repoPrivate === false ? " (público)" : ""} selecionado para este trabalho.`
          : "Este trabalho permanecerá apenas local, sem vínculo com GitHub.",
        metadata: { githubRepoFullName: input.repoFullName, githubRepoPrivate: repoPrivate },
        createdAt: now,
      });
    });
    this.#emit({ type: "workspace-updated", jobId: job.id });
    return this.getJob(job.id);
  }

  async setJobFolder(input: SetJobFolderInput): Promise<JobDetail> {
    const job = this.#requireJob(input.jobId);
    if (job.status !== "awaiting_intake" && job.status !== "awaiting_confirmation") {
      throw new Error("A pasta local só pode ser alterada antes da confirmação de início do trabalho.");
    }
    const canonical = await this.validateProjectFolder(input.folderPath);
    const detectedOrigin = await detectGitHubOriginRepo(canonical);
    const now = this.#now();
    const coordinatorId = job.roleAssignments.plan;
    const coordinatorLabel = jobProviderDisplayName(coordinatorId);

    this.db.transaction(() => {
      let project = this.db.upsertProjectByFolder(canonical, now);
      if (!project.githubRepoFullName && detectedOrigin) {
        project = this.db.setProjectGitHubRepo(project.id, detectedOrigin, null, now) ?? project;
      }
      const nextRepoFullName = job.githubRepoFullName ?? project.githubRepoFullName ?? detectedOrigin;
      const nextRepoPrivate = job.githubRepoFullName ? job.githubRepoPrivate : project.githubRepoPrivate;
      const globalRoles = this.db.getDefaultRoleAssignments();
      const globalModels = this.db.getDefaultRoleModelConfigs();
      const nextRoleAssignments =
        project.roleAssignments && areRoleAssignmentsEqual(job.roleAssignments, globalRoles)
          ? project.roleAssignments
          : job.roleAssignments;
      const nextRoleModelConfigs =
        project.roleModelConfigs && areRoleModelConfigsEqual(job.roleModelConfigs, globalModels)
          ? project.roleModelConfigs
          : job.roleModelConfigs;
      const hasTask = job.draftTask.trim().length > 0;
      const nextStatus = hasTask ? "awaiting_confirmation" : "awaiting_intake";
      const nextTitle = hasTask
        ? deriveJobTitle(job.draftTask)
        : job.jobKind === "maintenance"
          ? `Manutenção ${project.name}`
          : `Novo trabalho em ${project.name}`;

      this.db.updateJob(job.id, {
        projectId: project.id,
        draftFolderPath: project.folderPath,
        githubRepoFullName: nextRepoFullName,
        githubRepoPrivate: nextRepoPrivate,
        roleAssignments: nextRoleAssignments,
        roleModelConfigs: nextRoleModelConfigs,
        title: nextTitle,
        status: nextStatus,
        updatedAt: now,
      });

      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "decision",
        actor: "user",
        stage: "intake",
        title: `Pasta selecionada: ${project.name}`,
        body: `Pasta local definida para este trabalho: ${project.folderPath}`,
        metadata: { projectId: project.id, folderPath: project.folderPath },
        createdAt: now,
      });

      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "agent_message",
        actor: coordinatorId,
        stage: "intake",
        title: hasTask
          ? `${coordinatorLabel} pronto para confirmação de início`
          : `${coordinatorLabel} aguardando descrição da tarefa`,
        body: hasTask
          ? `Pasta "${project.name}" (${project.folderPath}) vinculada com sucesso.\n\nResumo para confirmar:\n- Tarefa: ${job.draftTask}\n- Pasta: ${project.folderPath}\n- Agentes: ${formatRoleAssignmentsSummary(job.roleAssignments)}\n\nConfirme a tarefa, a pasta e os agentes para iniciar o fluxo.`
          : `Pasta "${project.name}" (${project.folderPath}) selecionada.\n\nAgora me diga o que você precisa fazer nesta pasta. O fluxo continuará pausado até você confirmar.`,
        metadata: {
          readyToConfirm: hasTask,
          folderPath: project.folderPath,
          providerId: coordinatorId,
          providerLabel: coordinatorLabel,
        },
        createdAt: now,
      });
    });

    this.#emit({ type: "workspace-updated", jobId: job.id });
    return this.getJob(job.id);
  }

  sendMessage(input: SendJobMessageInput): JobDetail {
    const job = this.#requireJob(input.jobId);
    const now = this.#now();
    const attachments = input.attachments ?? [];
    const attachmentFolder = job.projectPath ?? job.draftFolderPath;
    const attachmentPaths =
      attachments.length === 0
        ? []
        : attachmentFolder
          ? saveJobAttachments(attachmentFolder, attachments, new Date(now))
          : saveAttachmentsIn(this.attachmentFolderFor(job.id), attachments, new Date(now));
    const text = withAttachmentList(input.text.trim(), attachmentPaths);
    if (!text) throw new Error("Escreva uma mensagem antes de enviar.");
    const coordinatorId = job.roleAssignments.plan;
    const coordinatorLabel = jobProviderDisplayName(coordinatorId);

    let reopened = false;
    let refiningPlan = false;
    this.db.transaction(() => {
      reopened = this.#reopenWithFollowUp(job, text, now);
      if (reopened) return;
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "user_message",
        actor: "user",
        stage: job.status === "awaiting_plan_approval" ? "gpt_plan" : (job.currentStage ?? "intake"),
        title: "Sua mensagem",
        body: text,
        createdAt: now,
      });

      if (job.status === "awaiting_plan_approval") {
        if (!job.projectPath || !job.confirmedAt) {
          throw new Error("O trabalho ainda não possui pasta confirmada.");
        }
        const unavailable = this.#findUnavailableRoles(job.roleAssignments, job.executionMode);
        if (unavailable.length > 0) {
          const details = unavailable
            .map((item) => `${WORKFLOW_ROLE_LABELS[item.role]}: ${item.label} (${item.reason})`)
            .join("; ");
          throw new Error(`Não é possível continuar porque há provedor(es) indisponível(is): ${details}.`);
        }
        const updatedTask = job.taskDescription.trim()
          ? `${job.taskDescription.trim()}\n\nResposta do usuário no alinhamento:\n${text}`
          : text;
        this.db.updateJob(job.id, {
          taskDescription: updatedTask,
          draftTask: updatedTask,
          status: "running",
          currentStage: "gpt_plan",
          interruptedStage: null,
          updatedAt: now,
        });
        refiningPlan = true;
        return;
      }

      if (job.status === "awaiting_intake" || job.status === "awaiting_confirmation") {
        const combinedTask = job.draftTask.trim().length > 0 ? `${job.draftTask.trim()}\n${text}` : text;
        const hasFolder = Boolean(job.draftFolderPath);
        const nextStatus = hasFolder ? "awaiting_confirmation" : "awaiting_intake";
        this.db.updateJob(job.id, {
          draftTask: combinedTask,
          title: deriveJobTitle(combinedTask),
          status: nextStatus,
          updatedAt: now,
        });

        this.db.appendTimelineEvent({
          jobId: job.id,
          kind: "agent_message",
          actor: coordinatorId,
          stage: "intake",
          title: hasFolder
            ? `${coordinatorLabel} aguardando sua confirmação para iniciar`
            : `${coordinatorLabel} aguardando escolha da pasta local`,
          body: hasFolder
            ? `Entendi a tarefa.\n\nRevise antes de iniciar:\n- Tarefa: ${combinedTask}\n- Pasta local: ${job.draftFolderPath}\n- Agentes: ${formatRoleAssignmentsSummary(job.roleAssignments)}\n\nNada será executado ainda. Clique em "Confirmar tarefa e pasta para iniciar" quando estiver tudo certo.`
            : `Entendi a tarefa: "${combinedTask}".\n\nAgora escolha a pasta local pelo seletor do sistema. O fluxo só começará depois que você selecionar a pasta e confirmar o início.`,
          metadata: {
            readyToConfirm: hasFolder,
            draftTask: combinedTask,
            draftFolderPath: job.draftFolderPath,
            providerId: coordinatorId,
            providerLabel: coordinatorLabel,
          },
          createdAt: now,
        });
      } else {
        this.db.appendTimelineEvent({
          jobId: job.id,
          kind: "agent_message",
          actor: coordinatorId,
          stage: job.currentStage ?? "user_approval",
          title: `${coordinatorLabel} registrou sua observação`,
          body: `Observação registrada no histórico deste trabalho (${job.projectName ?? "sem projeto"}). Ela será considerada na próxima etapa ou ciclo de ajuste.`,
          metadata: { providerId: coordinatorId, providerLabel: coordinatorLabel },
          createdAt: now,
        });
      }
    });

    if (reopened || refiningPlan) {
      this.#emit({ type: "workspace-updated", jobId: job.id });
      this.#launchPipeline(job.id, "gpt_plan");
      return this.getJob(job.id);
    }
    this.#emit({ type: "job-updated", jobId: job.id });
    return this.getJob(job.id);
  }

  setExecutionMode(input: SetJobExecutionModeInput): JobDetail {
    const job = this.#requireJob(input.jobId);
    if (job.executionMode === input.executionMode) return this.getJob(job.id);
    if (job.status === "running") {
      throw new Error("Não é possível trocar o modo de execução enquanto uma etapa está em andamento.");
    }
    const now = this.#now();
    this.db.transaction(() => {
      this.db.updateJob(job.id, {
        executionMode: input.executionMode,
        updatedAt: now,
      });
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "system_notice",
        actor: "system",
        stage: job.currentStage ?? "intake",
        title: "Modo de execução atualizado",
        body:
          input.executionMode === "openbot_live"
            ? "Modo alterado para Agentes OpenBot Reais."
            : "Modo alterado para Sandbox Local (seguro para validação em pastas de exemplo).",
        metadata: { executionMode: input.executionMode },
        createdAt: now,
      });
    });
    this.#emit({ type: "job-updated", jobId: job.id });
    return this.getJob(job.id);
  }

  async confirmJobStart(input: ConfirmJobStartInput): Promise<JobDetail> {
    const job = this.#requireJob(input.jobId);
    if (job.status !== "awaiting_intake" && job.status !== "awaiting_confirmation") {
      throw new Error("Este trabalho já foi confirmado ou não está aguardando confirmação inicial.");
    }

    const jobKind: JobKind = input.jobKind ?? job.jobKind;
    const finalTask = (input.taskDescription ?? job.draftTask).trim();
    const isIdleMaintenance = jobKind === "maintenance" && finalTask.length === 0;
    if (!finalTask && !isIdleMaintenance) {
      throw new Error("Descreva o que precisa ser feito antes de confirmar e iniciar o trabalho.");
    }
    const candidateFolder = (input.folderPath ?? job.draftFolderPath ?? "").trim();
    if (!candidateFolder) {
      throw new Error("Escolha uma pasta local antes de confirmar e iniciar o trabalho.");
    }
    const canonicalFolder = await this.validateProjectFolder(candidateFolder);
    const executionMode = input.executionMode ?? job.executionMode;
    const roleAssignments = normalizeRoleAssignments(input.roleAssignments ?? job.roleAssignments, job.roleAssignments);
    const roleModelConfigs = normalizeRoleModelConfigs(
      input.roleModelConfigs ?? job.roleModelConfigs,
      job.roleModelConfigs,
    );

    if (!isIdleMaintenance) {
      const unavailable = this.#findUnavailableRoles(roleAssignments, executionMode);
      if (unavailable.length > 0) {
        const details = unavailable
          .map((item) => `${WORKFLOW_ROLE_LABELS[item.role]}: ${item.label} (${item.reason})`)
          .join("; ");
        throw new Error(
          `Não é possível iniciar porque há provedor(es) indisponível(is): ${details}. Escolha outro agente disponível ou conecte o provedor antes de iniciar.`,
        );
      }
    }

    const detectedOrigin = await detectGitHubOriginRepo(canonicalFolder);
    const now = this.#now();
    const customTitle = input.title?.trim() ?? "";
    const coordinatorId = roleAssignments.plan;

    this.db.transaction(() => {
      let project = this.db.upsertProjectByFolder(canonicalFolder, now);
      const chosenRepo =
        input.githubRepoFullName !== undefined
          ? input.githubRepoFullName
          : (job.githubRepoFullName ?? project.githubRepoFullName ?? detectedOrigin);
      const chosenRepoPrivate =
        input.githubRepoFullName !== undefined
          ? (input.githubRepoPrivate ?? null)
          : job.githubRepoFullName
            ? job.githubRepoPrivate
            : project.githubRepoPrivate;
      if (!project.githubRepoFullName && chosenRepo) {
        project = this.db.setProjectGitHubRepo(project.id, chosenRepo, chosenRepoPrivate, now) ?? project;
      }
      if (input.saveAsProjectDefault) {
        project = this.db.setProjectAgentConfig(project.id, roleAssignments, roleModelConfigs, now) ?? project;
      }
      const nextTitle = customTitle || (isIdleMaintenance ? `Manutenção ${project.name}` : deriveJobTitle(finalTask));

      this.db.updateJob(job.id, {
        projectId: project.id,
        title: nextTitle,
        jobKind,
        taskDescription: finalTask,
        draftTask: finalTask,
        draftFolderPath: project.folderPath,
        githubRepoFullName: chosenRepo,
        githubRepoPrivate: chosenRepo ? chosenRepoPrivate : null,
        status: isIdleMaintenance ? "completed" : "running",
        currentStage: isIdleMaintenance ? null : "gpt_plan",
        interruptedStage: null,
        executionMode,
        roleAssignments,
        roleModelConfigs,
        confirmedAt: now,
        completedAt: isIdleMaintenance ? now : null,
        updatedAt: now,
      });

      if (isIdleMaintenance) {
        this.db.appendTimelineEvent({
          jobId: job.id,
          kind: "system_notice",
          actor: coordinatorId,
          stage: "intake",
          title: `Projeto de manutenção criado: ${nextTitle}`,
          body: `Projeto de manutenção pronto e vinculado à pasta "${project.folderPath}". Nenhuma alteração será feita agora. Quando quiser tirar uma dúvida, analisar algo ou planejar uma mudança, é só enviar uma mensagem aqui.`,
          metadata: {
            projectId: project.id,
            folderPath: project.folderPath,
            jobKind,
            maintenanceReady: true,
            roleAssignments,
            roleModelConfigs,
          },
          createdAt: now,
        });
      } else {
        this.db.appendTimelineEvent({
          jobId: job.id,
          kind: "decision",
          actor: "user",
          stage: "intake",
          title: "Tarefa, pasta e agentes confirmados para início",
          body: [
            `Confirmado iniciar o trabalho no projeto "${project.name}" (${project.folderPath}).`,
            `Tarefa: ${finalTask}`,
            `Agentes: ${formatRoleAssignmentsSummary(roleAssignments, roleModelConfigs)}`,
            chosenRepo
              ? `Repositório GitHub: ${chosenRepo}${chosenRepoPrivate === true ? " (privado)" : chosenRepoPrivate === false ? " (público)" : ""}`
              : null,
          ]
            .filter(Boolean)
            .join("\n"),
          metadata: {
            projectId: project.id,
            folderPath: project.folderPath,
            task: finalTask,
            jobKind,
            executionMode,
            roleAssignments,
            roleModelConfigs,
            githubRepoFullName: chosenRepo,
            githubRepoPrivate: chosenRepoPrivate,
          },
          createdAt: now,
        });
      }
    });

    this.#emit({ type: "workspace-updated", jobId: job.id });
    if (!isIdleMaintenance) {
      this.#launchPipeline(job.id, "gpt_plan");
    }
    return this.getJob(job.id);
  }

  approveJobPlan(input: ApproveJobPlanInput): JobDetail {
    const job = this.#requireJob(input.jobId);
    if (job.status !== "awaiting_plan_approval") {
      throw new Error("Este trabalho não está aguardando aprovação do plano.");
    }
    if (!job.projectPath || !job.confirmedAt) {
      throw new Error("O trabalho ainda não possui pasta confirmada.");
    }
    const unavailable = this.#findUnavailableRoles(job.roleAssignments, job.executionMode);
    if (unavailable.length > 0) {
      const details = unavailable
        .map((item) => `${WORKFLOW_ROLE_LABELS[item.role]}: ${item.label} (${item.reason})`)
        .join("; ");
      throw new Error(`Não é possível iniciar a implementação porque há provedor(es) indisponível(is): ${details}.`);
    }
    const now = this.#now();
    const note = input.note?.trim() || null;
    const implementerLabel = jobProviderDisplayName(job.roleAssignments.implement);
    const updatedTask =
      note && job.taskDescription.trim()
        ? `${job.taskDescription.trim()}\n\nObservação ao aprovar o plano:\n${note}`
        : (note ?? job.taskDescription);

    this.db.transaction(() => {
      this.db.updateJob(job.id, {
        taskDescription: updatedTask,
        status: "running",
        currentStage: "claude_implement",
        interruptedStage: null,
        updatedAt: now,
      });
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "decision",
        actor: "user",
        stage: "gpt_plan",
        title: `Plano aprovado — enviado para ${implementerLabel}`,
        body: note
          ? `Plano aprovado e enviado para implementação (${implementerLabel}). Observação: ${note}`
          : `Plano aprovado. Enviando instruções para ${implementerLabel} iniciar a implementação e os testes.`,
        metadata: {
          planApproved: true,
          note,
          implementer: job.roleAssignments.implement,
          roleModelConfigs: job.roleModelConfigs,
        },
        createdAt: now,
      });
    });

    this.#emit({ type: "workspace-updated", jobId: job.id });
    this.#launchPipeline(job.id, "claude_implement");
    return this.getJob(job.id);
  }

  dismissJobPlan(jobId: string): JobDetail {
    const job = this.#requireJob(jobId);
    if (job.status !== "awaiting_plan_approval") {
      throw new Error("Este trabalho não está aguardando aprovação do plano.");
    }
    const now = this.#now();
    this.db.transaction(() => {
      this.db.updateJob(job.id, {
        status: "completed",
        currentStage: null,
        interruptedStage: null,
        completedAt: now,
        updatedAt: now,
      });
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "decision",
        actor: "user",
        stage: "gpt_plan",
        title: "Plano dispensado",
        body: "Nenhuma alteração será feita agora. Você pode continuar conversando ou pedir uma nova tarefa quando quiser.",
        metadata: { planDismissed: true },
        createdAt: now,
      });
    });
    this.#emit({ type: "workspace-updated", jobId: job.id });
    return this.getJob(job.id);
  }

  resumeJob(jobId: string): JobDetail {
    const job = this.#requireJob(jobId);
    this.#exhaustedProviders.delete(jobId);
    if (job.status !== "paused_interrupted" && job.status !== "failed") {
      throw new Error(`O trabalho não está pausado ou falho para retomada (estado atual: ${job.status}).`);
    }
    if (!job.projectPath || !job.confirmedAt) {
      throw new Error("O trabalho ainda não teve tarefa e pasta confirmadas.");
    }
    const resumeStage: JobStageId = job.interruptedStage ?? job.currentStage ?? "gpt_plan";
    if (resumeStage === "user_approval") {
      const now = this.#now();
      this.db.updateJob(job.id, {
        status: "awaiting_approval",
        currentStage: "user_approval",
        interruptedStage: null,
        updatedAt: now,
      });
      this.#emit({ type: "job-updated", jobId: job.id });
      return this.getJob(job.id);
    }

    const unavailable = this.#findUnavailableRoles(job.roleAssignments, job.executionMode);
    if (unavailable.length > 0) {
      const details = unavailable
        .map((item) => `${WORKFLOW_ROLE_LABELS[item.role]}: ${item.label} (${item.reason})`)
        .join("; ");
      throw new Error(`Não é possível retomar porque há provedor(es) indisponível(is): ${details}.`);
    }

    const now = this.#now();
    this.db.transaction(() => {
      this.db.updateJob(job.id, {
        status: "running",
        currentStage: resumeStage,
        interruptedStage: null,
        updatedAt: now,
      });
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "decision",
        actor: "user",
        stage: resumeStage,
        title: `Trabalho retomado em ${stageDisplayName(resumeStage)}`,
        body: `Retomando a execução a partir da etapa ${stageDisplayName(resumeStage)} com a configuração salva neste trabalho (${formatRoleAssignmentsSummary(job.roleAssignments)}).`,
        metadata: { resumeStage, roleAssignments: job.roleAssignments },
        createdAt: now,
      });
    });

    this.#emit({ type: "workspace-updated", jobId: job.id });
    this.#launchPipeline(job.id, resumeStage);
    return this.getJob(job.id);
  }

  decideApproval(input: DecideJobApprovalInput): JobDetail {
    const job = this.#requireJob(input.jobId);
    if (job.status !== "awaiting_approval") {
      throw new Error("Este trabalho não está aguardando sua aprovação final.");
    }
    const pending = this.db.getPendingApproval(job.id);
    if (!pending) {
      throw new Error("Nenhum pedido de aprovação pendente foi encontrado para este trabalho.");
    }
    const now = this.#now();
    const note = input.note?.trim() || null;

    if (input.approved) {
      const targetRepo = input.githubRepoFullName !== undefined ? input.githubRepoFullName : job.githubRepoFullName;
      const targetRepoPrivate =
        input.githubRepoFullName !== undefined ? (input.githubRepoPrivate ?? null) : job.githubRepoPrivate;
      const shouldPublish = Boolean(input.publishToGitHub && targetRepo);

      this.db.transaction(() => {
        this.db.resolveApproval(pending.id, "approved", note, now);
        this.db.updateJob(job.id, {
          status: "approved",
          currentStage: "user_approval",
          interruptedStage: null,
          githubRepoFullName: targetRepo,
          githubRepoPrivate: targetRepo ? targetRepoPrivate : null,
          githubPublishStatus: shouldPublish ? "publishing" : job.githubPublishStatus,
          completedAt: now,
          updatedAt: now,
        });
        this.db.appendTimelineEvent({
          jobId: job.id,
          kind: "approval_response",
          actor: "user",
          stage: "user_approval",
          title: shouldPublish
            ? `Resultado aprovado — publicação autorizada no GitHub (${targetRepo})`
            : "Resultado final aprovado por você",
          body: [
            note ? `Aprovado com observação: ${note}` : "Entrega final aprovada.",
            shouldPublish
              ? `O agente ${jobProviderDisplayName(job.roleAssignments.evaluate)} recebeu autonomia para escolher a forma mais segura de enviar as atualizações para ${targetRepo}.`
              : null,
          ]
            .filter(Boolean)
            .join("\n"),
          metadata: {
            approvalId: pending.id,
            approved: true,
            note,
            publishToGitHub: shouldPublish,
            githubRepoFullName: targetRepo,
          },
          createdAt: now,
        });
      });
      this.#emit({ type: "workspace-updated", jobId: job.id });
      if (shouldPublish && targetRepo) {
        this.#launchGitHubPublish(job.id, targetRepo, targetRepoPrivate, note);
      }
      return this.getJob(job.id);
    }

    const nextRound = job.revisionRound + 1;
    const adjustmentNote = note ?? "Ajustes solicitados pelo usuário na etapa de aprovação final.";
    const evaluatorId = job.roleAssignments.evaluate;
    const evaluatorLabel = jobProviderDisplayName(evaluatorId);
    const implementerLabel = jobProviderDisplayName(job.roleAssignments.implement);
    const reviewerLabel = jobProviderDisplayName(job.roleAssignments.review);

    this.db.transaction(() => {
      this.db.resolveApproval(pending.id, "changes_requested", adjustmentNote, now);
      this.db.updateJob(job.id, {
        status: "running",
        currentStage: "claude_implement",
        interruptedStage: null,
        revisionRound: nextRound,
        updatedAt: now,
      });
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "approval_response",
        actor: "user",
        stage: "user_approval",
        title: "Ajustes solicitados na aprovação final",
        body: adjustmentNote,
        metadata: { approvalId: pending.id, approved: false, nextRound },
        createdAt: now,
      });
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "decision",
        actor: evaluatorId,
        stage: "gpt_evaluate",
        title: `${evaluatorLabel} iniciou rodada ${nextRound} de ajustes`,
        body: `Encaminhando seu feedback para ${implementerLabel} (Implementação e testes), seguido de nova revisão com ${reviewerLabel}.`,
        metadata: {
          nextRound,
          feedback: adjustmentNote,
          providerId: evaluatorId,
          providerLabel: evaluatorLabel,
        },
        createdAt: now,
      });
    });

    this.#emit({ type: "workspace-updated", jobId: job.id });
    this.#launchPipeline(job.id, "claude_implement", [adjustmentNote]);
    return this.getJob(job.id);
  }

  renameJob(input: RenameJobInput): JobDetail {
    const job = this.#requireJob(input.jobId);
    const title = input.title.trim().slice(0, 120);
    if (!title) {
      throw new Error("Informe um nome para o trabalho.");
    }
    if (title === job.title) {
      return this.getJob(job.id);
    }
    const now = this.#now();
    this.db.updateJob(job.id, { title, updatedAt: now });
    this.#emit({ type: "workspace-updated", jobId: job.id });
    return this.getJob(job.id);
  }

  deleteJob(jobId: string): void {
    const active = this.#activeRuns.get(jobId);
    if (active) {
      active.abort.abort();
      this.#activeRuns.delete(jobId);
    }
    this.#liveUsage.delete(jobId);
    this.#liveActivity.delete(jobId);
    this.#safePause.delete(jobId);
    this.#progress.remove(jobId);
    const job = this.db.getJobSummary(jobId);
    const attachmentPaths = this.db
      .listTimelineEvents(jobId)
      .filter((event) => event.kind === "user_message")
      .flatMap((event) => splitJobMessageAttachments(event.body).attachmentPaths);
    this.db.deleteJob(jobId);
    const folder = job?.projectPath ?? job?.draftFolderPath;
    if (folder) deleteJobAttachments(folder, attachmentPaths);
    deleteAttachmentFolder(this.#attachmentRoot, this.attachmentFolderFor(jobId));
    this.#emit({ type: "workspace-updated", jobId });
  }

  #pauseForPlanApproval(
    jobId: string,
    providerId: JobSummary["roleAssignments"]["plan"],
    providerLabel: string,
    planMarkdown: string,
  ): void {
    const now = this.#now();
    this.db.transaction(() => {
      this.db.updateJob(jobId, {
        status: "awaiting_plan_approval",
        currentStage: "gpt_plan",
        interruptedStage: null,
        updatedAt: now,
      });
      this.db.appendTimelineEvent({
        jobId,
        kind: "agent_message",
        actor: providerId,
        stage: "gpt_plan",
        title: `Plano proposto por ${providerLabel}`,
        body: planMarkdown,
        metadata: { planProposal: true, providerId, providerLabel },
        createdAt: now,
      });
    });
    this.#emit({ type: "workspace-updated", jobId });
  }

  async waitForIdle(jobId?: string): Promise<void> {
    if (jobId) {
      const entry = this.#activeRuns.get(jobId);
      if (entry) await entry.promise.catch(() => {});
      return;
    }
    const promises = [...this.#activeRuns.values()].map((entry) => entry.promise.catch(() => {}));
    await Promise.all(promises);
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const timer of this.#networkWaits.values()) clearTimeout(timer);
    this.#networkWaits.clear();
    for (const entry of this.#activeRuns.values()) {
      entry.abort.abort();
    }
    await this.waitForIdle();
    this.db.close();
  }

  #requireJob(jobId: string): JobSummary {
    const job = this.db.getJobSummary(jobId);
    if (!job) throw new Error(`Trabalho não encontrado: ${jobId}`);
    return job;
  }

  #finishWithNothingToDo(
    jobId: string,
    providerId: JobSummary["roleAssignments"]["plan"],
    providerLabel: string,
    answer: string,
  ): void {
    const now = this.#now();
    this.db.transaction(() => {
      this.db.updateJob(jobId, {
        status: "completed",
        currentStage: null,
        interruptedStage: null,
        completedAt: now,
        updatedAt: now,
      });
      this.db.appendTimelineEvent({
        jobId,
        kind: "system_notice",
        actor: providerId,
        stage: "gpt_plan",
        title: "Resposta do planejamento",
        body: answer,
        metadata: { nothingToDo: true, providerId, providerLabel },
        createdAt: now,
      });
    });
    this.#emit({ type: "workspace-updated", jobId });
  }

  #reopenWithFollowUp(job: JobSummary, text: string, now: string): boolean {
    if (job.status !== "approved" && job.status !== "completed") return false;
    if (job.githubPublishStatus === "publishing") {
      throw new Error("Aguarde a publicação no GitHub antes de iniciar outro pedido.");
    }
    if (!job.projectPath || !job.confirmedAt) return false;
    const unavailable = this.#findUnavailableRoles(job.roleAssignments, job.executionMode);
    if (unavailable.length > 0) {
      const details = unavailable
        .map((item) => `${WORKFLOW_ROLE_LABELS[item.role]}: ${item.label} (${item.reason})`)
        .join("; ");
      throw new Error(`Não é possível continuar porque há provedor(es) indisponível(is): ${details}.`);
    }
    this.db.updateJob(job.id, {
      githubPublishStatus: null,
      githubPublishSummary: null,
      taskDescription: text,
      draftTask: text,
      status: "running",
      currentStage: "gpt_plan",
      interruptedStage: null,
      revisionRound: 1,
      completedAt: null,
      updatedAt: now,
    });
    this.db.appendTimelineEvent({
      jobId: job.id,
      kind: "decision",
      actor: "user",
      stage: "intake",
      title: "Novo pedido neste trabalho",
      body: `Continuando o trabalho com um novo pedido:\n${text}`,
      metadata: { followUp: true, task: text, executionMode: job.executionMode },
      createdAt: now,
    });
    return true;
  }

  #launchPipeline(jobId: string, startStage: JobStageId, initialCorrections: string[] = []): void {
    const existing = this.#activeRuns.get(jobId);
    if (existing) existing.abort.abort();

    const abort = new AbortController();
    const promise = this.#runPipeline(jobId, startStage, initialCorrections, abort.signal).finally(() => {
      const current = this.#activeRuns.get(jobId);
      if (current?.abort === abort) this.#activeRuns.delete(jobId);
    });
    this.#activeRuns.set(jobId, { abort, promise });
  }

  #launchGitHubPublish(
    jobId: string,
    repoFullName: string,
    repoPrivate: boolean | null,
    approvalNote: string | null,
  ): void {
    const existing = this.#activeRuns.get(jobId);
    if (existing) existing.abort.abort();

    const abort = new AbortController();
    const promise = this.#runGitHubPublish(jobId, repoFullName, repoPrivate, approvalNote, abort.signal).finally(() => {
      const current = this.#activeRuns.get(jobId);
      if (current?.abort === abort) this.#activeRuns.delete(jobId);
    });
    this.#activeRuns.set(jobId, { abort, promise });
  }

  async #runGitHubPublish(
    jobId: string,
    repoFullName: string,
    repoPrivate: boolean | null,
    approvalNote: string | null,
    signal: AbortSignal,
  ): Promise<void> {
    const job = this.db.getJobSummary(jobId);
    if (!job?.projectPath || !job.projectName) return;
    const executor = this.#executorFor(job.executionMode);
    const publisherId = job.roleAssignments.evaluate;
    const publisherLabel = jobProviderDisplayName(publisherId);

    try {
      if (!executor.runGitHubPublish) {
        throw new Error("Executor atual não oferece suporte à publicação no GitHub.");
      }
      const result = await executor.runGitHubPublish({
        job,
        projectName: job.projectName,
        projectPath: job.projectPath,
        round: job.revisionRound,
        stageRole: "evaluate",
        providerId: publisherId,
        providerLabel: publisherLabel,
        roleAssignments: job.roleAssignments,
        roleModelConfigs: job.roleModelConfigs,
        model: job.roleModelConfigs.evaluate.model,
        reasoningEffort: job.roleModelConfigs.evaluate.reasoningEffort,
        ...this.#requestContext(job),
        correctionNotes: [],
        sessionMap: this.db.getSessionMap(jobId),
        saveSessionMap: (next) => this.db.setSessionMap(jobId, next, this.#now()),
        ...this.#usageCallbacks(jobId),
        recordAction: (actor, title, body, metadata) => {
          if (signal.aborted || this.#disposed) return;
          this.db.appendTimelineEvent({
            jobId,
            kind: "agent_action",
            actor,
            stage: "user_approval",
            title,
            body,
            metadata,
            createdAt: this.#now(),
          });
          this.#emit({ type: "job-updated", jobId });
        },
        signal,
        repoFullName,
        repoPrivate,
        approvalNote,
      });

      if (signal.aborted || this.#disposed) return;
      const doneAt = this.#now();
      this.db.transaction(() => {
        this.db.updateJob(jobId, {
          githubPublishStatus: "published",
          githubPublishSummary: result.summary,
          updatedAt: doneAt,
        });
        this.db.appendTimelineEvent({
          jobId,
          kind: "stage_completed",
          actor: publisherId,
          stage: "user_approval",
          title: `Publicado no GitHub (${repoFullName}) por ${publisherLabel}`,
          body: result.details,
          metadata: {
            githubPublish: true,
            repoFullName,
            repoPrivate,
            strategyUsed: result.strategyUsed,
            providerId: publisherId,
            providerLabel: publisherLabel,
          },
          createdAt: doneAt,
        });
      });
      this.#emit({ type: "workspace-updated", jobId });
    } catch (error) {
      if (signal.aborted || this.#disposed) return;
      const message = error instanceof Error ? error.message : String(error);
      const failedAt = this.#now();
      this.db.transaction(() => {
        this.db.updateJob(jobId, {
          githubPublishStatus: "failed",
          githubPublishSummary: message,
          updatedAt: failedAt,
        });
        this.db.appendTimelineEvent({
          jobId,
          kind: "system_notice",
          actor: "system",
          stage: "user_approval",
          title: `Falha ao publicar no GitHub (${repoFullName})`,
          body: `${message}\nO resultado aprovado localmente foi preservado na pasta do projeto.`,
          metadata: { githubPublishError: message, repoFullName },
          createdAt: failedAt,
        });
      });
      this.#emit({ type: "workspace-updated", jobId });
    }
  }

  #requestContext(job: JobSummary, planning = false) {
    const runs = planning ? [] : this.db.listStageRuns(job.id);
    const start = runs.map((run) => run.stage).lastIndexOf("gpt_plan");
    const ids = new Set(runs.slice(start).map((run) => run.id));
    const belongsToRequest = (item: { stageRunId: string | null }) =>
      item.stageRunId !== null && ids.has(item.stageRunId);
    return {
      planSummary: runs[start]?.outputSummary ?? job.taskDescription,
      changedFiles: this.db.listChangedFiles(job.id).filter(belongsToRequest),
      testResults: this.db.listTestResults(job.id).filter(belongsToRequest),
      latestReview: this.db.listReviewReports(job.id).filter(belongsToRequest).at(-1) ?? null,
    };
  }

  async #runPipeline(
    jobId: string,
    startStage: JobStageId,
    initialCorrections: string[],
    signal: AbortSignal,
  ): Promise<void> {
    let stage: JobStageId = startStage;
    const correctionNotes = [...initialCorrections];

    try {
      let firstPass = true;
      while (!signal.aborted && !this.#disposed) {
        if (!firstPass && this.#safePause.has(jobId)) {
          this.#pauseNow(jobId);
          return;
        }
        firstPass = false;
        this.#restorePrimaries(jobId, stage);
        const job = this.db.getJobSummary(jobId);
        if (!job?.projectPath || !job.projectName) return;
        const { projectName, projectPath } = job;
        const executor = this.#executorFor(job.executionMode);
        const makeContext = (stageRole: JobWorkflowRole): JobStageContext => {
          const providerId = job.roleAssignments[stageRole];
          const modelConfig = job.roleModelConfigs[stageRole];
          return {
            job,
            projectName,
            projectPath,
            round: job.revisionRound,
            stageRole,
            providerId,
            providerLabel: jobProviderDisplayName(providerId),
            roleAssignments: job.roleAssignments,
            roleModelConfigs: job.roleModelConfigs,
            model: modelConfig.model,
            reasoningEffort: modelConfig.reasoningEffort,
            ...this.#requestContext(job, stage === "gpt_plan"),
            correctionNotes,
            handoffNote: this.#handoffNote(jobId, stage, providerId),
            sessionMap: this.db.getSessionMap(jobId),
            saveSessionMap: (next) => this.db.setSessionMap(jobId, next, this.#now()),
            ...this.#usageCallbacks(jobId),
            recordAction: (actor, title, body, metadata) => {
              if (signal.aborted || this.#disposed) return;
              this.db.appendTimelineEvent({
                jobId,
                kind: "agent_action",
                actor,
                stage,
                title,
                body,
                metadata,
                createdAt: this.#now(),
              });
              this.#emit({ type: "job-updated", jobId });
            },
            signal,
          };
        };

        if (stage === "gpt_plan") {
          const ctx = makeContext("plan");
          const startedAt = this.#now();
          const run = this.db.startStageRun({
            jobId,
            stage: "gpt_plan",
            actor: ctx.providerId,
            round: job.revisionRound,
            inputSummary: job.taskDescription,
            startedAt,
          });
          this.db.updateJob(jobId, { currentStage: "gpt_plan", status: "running", updatedAt: startedAt });
          this.db.appendTimelineEvent({
            jobId,
            kind: "stage_started",
            actor: ctx.providerId,
            stage: "gpt_plan",
            title: `Etapa 1 · Coordenação e planejamento (${ctx.providerLabel})`,
            body: `${ctx.providerLabel} investigando o projeto ${job.projectName} (${job.projectPath}) para montar o plano de execução.`,
            metadata: {
              stageRunId: run.id,
              round: job.revisionRound,
              providerId: ctx.providerId,
              providerLabel: ctx.providerLabel,
            },
            createdAt: startedAt,
          });
          this.#emit({ type: "job-updated", jobId });

          const result = await executor.runGptPlan(ctx);
          if (signal.aborted || this.#disposed) return;

          const doneAt = this.#now();
          this.db.transaction(() => {
            this.db.finishStageRun(run.id, "completed", result.planMarkdown, doneAt);
            this.db.appendTimelineEvent({
              jobId,
              kind: "stage_completed",
              actor: ctx.providerId,
              stage: "gpt_plan",
              title: `Plano concluído por ${ctx.providerLabel}`,
              body: result.planMarkdown,
              metadata: {
                stageRunId: run.id,
                providerId: ctx.providerId,
                providerLabel: ctx.providerLabel,
                nothingToDo: result.nothingToDo,
                inspectedFiles: result.inspectedFiles,
                targetFiles: result.targetFiles,
              },
              createdAt: doneAt,
            });
          });
          if (result.nothingToDo) {
            this.#finishWithNothingToDo(jobId, ctx.providerId, ctx.providerLabel, result.planMarkdown);
            return;
          }
          this.#pauseForPlanApproval(jobId, ctx.providerId, ctx.providerLabel, result.planMarkdown);
          return;
        }

        if (stage === "claude_implement") {
          const ctx = makeContext("implement");
          const startedAt = this.#now();
          const run = this.db.startStageRun({
            jobId,
            stage: "claude_implement",
            actor: ctx.providerId,
            round: job.revisionRound,
            inputSummary: correctionNotes.at(-1) ?? ctx.planSummary,
            startedAt,
          });
          this.db.updateJob(jobId, { currentStage: "claude_implement", status: "running", updatedAt: startedAt });
          this.db.appendTimelineEvent({
            jobId,
            kind: "stage_started",
            actor: ctx.providerId,
            stage: "claude_implement",
            title: `Etapa 2 · Implementação e testes (${ctx.providerLabel} · rodada ${job.revisionRound})`,
            body:
              correctionNotes.length > 0
                ? `${ctx.providerLabel} aplicando correções e reexecutando testes em ${job.projectName}.`
                : `${ctx.providerLabel} executando o plano e rodando testes em ${job.projectName}.`,
            metadata: {
              stageRunId: run.id,
              round: job.revisionRound,
              providerId: ctx.providerId,
              providerLabel: ctx.providerLabel,
            },
            createdAt: startedAt,
          });
          this.#emit({ type: "job-updated", jobId });

          const result = await executor.runClaudeImplement(ctx);
          if (signal.aborted || this.#disposed) return;

          const doneAt = this.#now();
          this.db.transaction(() => {
            const savedFiles = this.db.addChangedFiles(jobId, run.id, result.changedFiles, doneAt);
            const savedTest = this.db.addTestResult({
              jobId,
              stageRunId: run.id,
              ...result.testResult,
              createdAt: doneAt,
            });
            this.db.finishStageRun(run.id, "completed", result.summary, doneAt);

            this.db.appendTimelineEvent({
              jobId,
              kind: "files_changed",
              actor: ctx.providerId,
              stage: "claude_implement",
              title: `${ctx.providerLabel} registrou ${savedFiles.length} arquivo(s) alterado(s)`,
              body: savedFiles
                .map((file) => `${file.changeType.toUpperCase()}: ${file.filePath} — ${file.summary}`)
                .join("\n"),
              metadata: {
                stageRunId: run.id,
                round: job.revisionRound,
                files: savedFiles,
                providerId: ctx.providerId,
                providerLabel: ctx.providerLabel,
              },
              createdAt: doneAt,
            });

            this.db.appendTimelineEvent({
              jobId,
              kind: "test_result",
              actor: ctx.providerId,
              stage: "claude_implement",
              title: `Testes (${savedTest.status === "passed" ? "aprovados" : savedTest.status}): ${savedTest.command}`,
              body: savedTest.output,
              metadata: {
                stageRunId: run.id,
                round: job.revisionRound,
                testResult: savedTest,
                providerId: ctx.providerId,
                providerLabel: ctx.providerLabel,
              },
              createdAt: doneAt,
            });

            this.db.appendTimelineEvent({
              jobId,
              kind: "stage_completed",
              actor: ctx.providerId,
              stage: "claude_implement",
              title: `Implementação concluída por ${ctx.providerLabel} (rodada ${job.revisionRound})`,
              body: result.summary,
              metadata: {
                stageRunId: run.id,
                round: job.revisionRound,
                providerId: ctx.providerId,
                providerLabel: ctx.providerLabel,
              },
              createdAt: doneAt,
            });
          });
          this.#emit({ type: "job-updated", jobId });
          stage = "antigravity_review";
          continue;
        }

        if (stage === "antigravity_review") {
          const ctx = makeContext("review");
          const startedAt = this.#now();
          const run = this.db.startStageRun({
            jobId,
            stage: "antigravity_review",
            actor: ctx.providerId,
            round: job.revisionRound,
            inputSummary: `Revisão de ${ctx.changedFiles.length} arquivo(s) alterado(s)`,
            startedAt,
          });
          this.db.updateJob(jobId, { currentStage: "antigravity_review", status: "running", updatedAt: startedAt });
          this.db.appendTimelineEvent({
            jobId,
            kind: "stage_started",
            actor: ctx.providerId,
            stage: "antigravity_review",
            title: `Etapa 3 · Revisão e busca de regressões (${ctx.providerLabel} · rodada ${job.revisionRound})`,
            body: `${ctx.providerLabel} inspecionando alterações e riscos de regressão na pasta ${job.projectPath}.`,
            metadata: {
              stageRunId: run.id,
              round: job.revisionRound,
              providerId: ctx.providerId,
              providerLabel: ctx.providerLabel,
            },
            createdAt: startedAt,
          });
          this.#emit({ type: "job-updated", jobId });

          const result = await executor.runAntigravityReview(ctx);
          if (signal.aborted || this.#disposed) return;

          const doneAt = this.#now();
          this.db.transaction(() => {
            const savedReview = this.db.addReviewReport({
              jobId,
              stageRunId: run.id,
              reviewer: ctx.providerId,
              round: job.revisionRound,
              verdict: result.verdict,
              summary: result.summary,
              findings: result.findings,
              regressionsChecked: result.regressionsChecked,
              createdAt: doneAt,
            });
            this.db.finishStageRun(run.id, "completed", result.summary, doneAt);

            this.db.appendTimelineEvent({
              jobId,
              kind: "review_report",
              actor: ctx.providerId,
              stage: "antigravity_review",
              title:
                savedReview.verdict === "approved"
                  ? `Revisão de ${ctx.providerLabel} aprovada (rodada ${job.revisionRound})`
                  : `${ctx.providerLabel} encontrou ${savedReview.findings.length} ponto(s) na rodada ${job.revisionRound}`,
              body: savedReview.summary,
              metadata: {
                stageRunId: run.id,
                round: job.revisionRound,
                review: savedReview,
                providerId: ctx.providerId,
                providerLabel: ctx.providerLabel,
              },
              createdAt: doneAt,
            });
          });
          this.#emit({ type: "job-updated", jobId });
          stage = "gpt_evaluate";
          continue;
        }

        if (stage === "gpt_evaluate") {
          const ctx = makeContext("evaluate");
          const reviewerLabel = jobProviderDisplayName(job.roleAssignments.review);
          const implementerLabel = jobProviderDisplayName(job.roleAssignments.implement);
          const startedAt = this.#now();
          const run = this.db.startStageRun({
            jobId,
            stage: "gpt_evaluate",
            actor: ctx.providerId,
            round: job.revisionRound,
            inputSummary: ctx.latestReview?.summary ?? "Avaliar resultado da revisão",
            startedAt,
          });
          this.db.updateJob(jobId, { currentStage: "gpt_evaluate", status: "running", updatedAt: startedAt });
          this.db.appendTimelineEvent({
            jobId,
            kind: "stage_started",
            actor: ctx.providerId,
            stage: "gpt_evaluate",
            title: `Etapa 4 · Avaliação da revisão (${ctx.providerLabel} · rodada ${job.revisionRound})`,
            body: `${ctx.providerLabel} analisando os achados de ${reviewerLabel} e decidindo se são necessárias correções antes da aprovação.`,
            metadata: {
              stageRunId: run.id,
              round: job.revisionRound,
              providerId: ctx.providerId,
              providerLabel: ctx.providerLabel,
            },
            createdAt: startedAt,
          });
          this.#emit({ type: "job-updated", jobId });

          const result = await executor.runGptEvaluate(ctx);
          if (signal.aborted || this.#disposed) return;

          const doneAt = this.#now();
          if (result.decision === "request_corrections" && job.revisionRound < job.maxRevisionRounds) {
            const nextRound = job.revisionRound + 1;
            const fixNote = result.correctionPrompt ?? result.summary;
            correctionNotes.push(fixNote);
            const escalation = this.#resolveReviewEffortEscalation(
              job,
              executor.getProviderAvailability(),
              nextRound,
              Boolean(result.escalateReviewEffort),
              result.escalationJustification ?? null,
            );
            const implementStep = this.#implementEffortStep(job, executor.getProviderAvailability());
            const nextRoleModelConfigs =
              escalation.applied || implementStep
                ? {
                    ...cloneRoleModelConfigs(job.roleModelConfigs),
                    ...(escalation.applied
                      ? { review: { ...job.roleModelConfigs.review, reasoningEffort: escalation.nextEffort } }
                      : {}),
                    ...(implementStep
                      ? { implement: { ...job.roleModelConfigs.implement, reasoningEffort: implementStep.next } }
                      : {}),
                  }
                : null;
            this.db.transaction(() => {
              this.db.finishStageRun(run.id, "completed", result.summary, doneAt);
              this.db.updateJob(jobId, {
                revisionRound: nextRound,
                currentStage: "claude_implement",
                ...(nextRoleModelConfigs ? { roleModelConfigs: nextRoleModelConfigs } : {}),
                updatedAt: doneAt,
              });
              this.db.appendTimelineEvent({
                jobId,
                kind: "decision",
                actor: ctx.providerId,
                stage: "gpt_evaluate",
                title: `${ctx.providerLabel} solicitou correções para ${implementerLabel} (rodada ${nextRound})`,
                body: fixNote,
                metadata: {
                  stageRunId: run.id,
                  nextRound,
                  decision: "request_corrections",
                  providerId: ctx.providerId,
                  providerLabel: ctx.providerLabel,
                  reviewEffortEscalation: escalation,
                },
                createdAt: doneAt,
              });
              this.db.appendTimelineEvent({
                jobId,
                kind: "system_notice",
                actor: "system",
                stage: "gpt_evaluate",
                title: escalation.applied
                  ? `Esforço da revisão escalonado para rodada ${nextRound}: ${escalation.previousEffort} → ${escalation.nextEffort}`
                  : `Esforço da revisão mantido para rodada ${nextRound}: ${escalation.previousEffort}`,
                body: [
                  formatEscalationLogBody(escalation, reviewerLabel),
                  implementStep
                    ? `Implementação (${implementerLabel}) sobe para a rodada ${nextRound}: ${implementStep.previous} → ${implementStep.next}.`
                    : null,
                ]
                  .filter(Boolean)
                  .join("\n"),
                metadata: {
                  reviewEffortEscalation: escalation,
                  round: nextRound,
                  role: "review",
                  providerId: job.roleAssignments.review,
                  providerLabel: reviewerLabel,
                },
                createdAt: doneAt,
              });
            });
            this.#emit({ type: "job-updated", jobId });
            stage = "claude_implement";
            continue;
          }

          this.db.transaction(() => {
            this.db.finishStageRun(run.id, "completed", result.summary, doneAt);
            const approval = this.db.createApproval({
              jobId,
              title: result.approvalTitle || `Aprovar entrega: ${job.title}`,
              summary: result.approvalSummary || result.summary,
              requestedBy: ctx.providerId,
              createdAt: doneAt,
            });
            this.db.updateJob(jobId, {
              status: "awaiting_approval",
              currentStage: "user_approval",
              interruptedStage: null,
              updatedAt: doneAt,
            });
            this.db.appendTimelineEvent({
              jobId,
              kind: "decision",
              actor: ctx.providerId,
              stage: "gpt_evaluate",
              title: `${ctx.providerLabel} aprovou a revisão e encaminhou para sua decisão final`,
              body: result.summary,
              metadata: {
                stageRunId: run.id,
                decision: "ready_for_approval",
                providerId: ctx.providerId,
                providerLabel: ctx.providerLabel,
              },
              createdAt: doneAt,
            });
            this.db.appendTimelineEvent({
              jobId,
              kind: "approval_request",
              actor: ctx.providerId,
              stage: "user_approval",
              title: approval.title,
              body: approval.summary,
              metadata: {
                approvalId: approval.id,
                status: approval.status,
                providerId: ctx.providerId,
                providerLabel: ctx.providerLabel,
              },
              createdAt: doneAt,
            });
          });
          this.#emit({ type: "workspace-updated", jobId });
          return;
        }

        return;
      }
    } catch (error) {
      if (signal.aborted || this.#disposed) return;
      const message = error instanceof Error ? error.message : String(error);
      const now = this.#now();
      if (isNetworkFailure(message)) {
        this.#waitForNetwork(jobId, message);
        return;
      }
      const isQuotaExhausted = message.startsWith("Sem franquia disponível em ");
      const handoff = isQuotaExhausted ? this.#quotaHandoff(jobId, stage) : null;
      if (handoff && this.#switchToFallback(jobId, stage, handoff, message, now)) return;
      this.db.transaction(() => {
        this.db.interruptOpenStageRuns(jobId, now);
        this.db.updateJob(jobId, {
          status: "failed",
          interruptedStage: stage,
          updatedAt: now,
        });
        this.db.appendTimelineEvent({
          jobId,
          kind: "system_notice",
          actor: "system",
          stage,
          title: isQuotaExhausted
            ? `Franquia esgotada em ${stageDisplayName(stage)}`
            : `Falha na etapa ${stageDisplayName(stage)}`,
          body: isQuotaExhausted
            ? message
            : `${message}\n\nVocê pode corrigir o ambiente/provedor ou alternar o modo de execução e retomar o trabalho a partir desta etapa.`,
          metadata: {
            error: message,
            failedStage: stage,
            ...(isQuotaExhausted ? { quotaExhausted: true } : {}),
            ...(handoff ? { handoff } : {}),
          },
          createdAt: now,
        });
      });
      this.#emit({ type: "workspace-updated", jobId });
    }
  }
  #saveProgress(jobId: string, stage: JobStageId, activity: JobLiveActivity): void {
    const role = roleForStage(stage);
    const job = this.db.getJobSummary(jobId);
    if (!role || !job) return;
    const progress: SavedJobProgress = {
      stage,
      round: job.revisionRound,
      providerId: job.roleAssignments[role],
      tasks: activity.tasks ?? [],
      updates: activity.updates.slice(-8),
    };
    this.#progress.write(jobId, progress);
  }

  #savedProgress(jobId: string, stage: JobStageId, round: number): JobQuotaHandoff | null {
    const raw = this.#progress.read(jobId);
    if (typeof raw !== "object" || raw === null) return null;
    if (!("stage" in raw) || raw.stage !== stage || !("round" in raw) || raw.round !== round) return null;
    return parseQuotaHandoff(raw);
  }

  requestSafePause(jobId: string): JobDetail {
    const job = this.#requireJob(jobId);
    if (job.status !== "running" || !this.#activeRuns.has(jobId)) {
      throw new Error("Este trabalho não está rodando agora.");
    }
    if (!this.#safePause.has(jobId)) {
      this.#safePause.add(jobId);
      const role = job.currentStage ? roleForStage(job.currentStage) : null;
      const label = role ? jobProviderDisplayName(job.roleAssignments[role]) : "o agente";
      this.db.appendTimelineEvent({
        jobId,
        kind: "system_notice",
        actor: "system",
        stage: job.currentStage,
        title: "Pausa com segurança pedida",
        body: `O TunaBot pausa assim que ${label} concluir a tarefa ou o passo atual. Nada se perde: depois é só clicar em Retomar trabalho.`,
        metadata: { safePause: true },
        createdAt: this.#now(),
      });
      this.#emit({ type: "job-updated", jobId });
    }
    return this.getJob(jobId);
  }

  cancelSafePause(jobId: string): JobDetail {
    this.#requireJob(jobId);
    if (this.#safePause.delete(jobId)) this.#emit({ type: "job-updated", jobId });
    return this.getJob(jobId);
  }

  runningJobIds(): string[] {
    return this.db
      .listRunningJobs()
      .filter((job) => this.#activeRuns.has(job.id))
      .map((job) => job.id);
  }

  requestSafePauseForAll(): string[] {
    const ids = this.runningJobIds();
    for (const id of ids) this.requestSafePause(id);
    return ids;
  }

  #waitForNetwork(jobId: string, message: string): void {
    const job = this.db.getJobSummary(jobId);
    if (!job) return;
    this.#markInterrupted(
      job,
      this.#now(),
      "A conexão com a internet caiu",
      `O progresso ficou salvo. O TunaBot testa a conexão a cada 30 segundos e retoma sozinho quando ela voltar (até 2 horas). Você também pode clicar em Retomar trabalho.\n\nErro: ${message.slice(0, 300)}`,
    );
    this.#liveActivity.delete(jobId);
    this.#emit({ type: "job-updated", jobId });
    const startedAt = Date.now();
    const check = () => {
      this.#networkWaits.delete(jobId);
      if (this.#disposed) return;
      const current = this.db.getJobSummary(jobId);
      if (current?.status !== "paused_interrupted") return;
      void lookup("github.com").then(
        () => {
          if (this.#disposed || this.db.getJobSummary(jobId)?.status !== "paused_interrupted") return;
          try {
            this.resumeJob(jobId);
            this.db.appendTimelineEvent({
              jobId,
              kind: "system_notice",
              actor: "system",
              stage: current.interruptedStage ?? current.currentStage,
              title: "A internet voltou. O trabalho continua de onde parou",
              body: "",
              metadata: { networkResumed: true },
              createdAt: this.#now(),
            });
            this.#emit({ type: "job-updated", jobId });
          } catch (error) {
            this.db.appendTimelineEvent({
              jobId,
              kind: "system_notice",
              actor: "system",
              stage: current.interruptedStage ?? current.currentStage,
              title: "A internet voltou, mas não deu para retomar sozinho",
              body: `${error instanceof Error ? error.message : String(error)}\n\nClique em Retomar trabalho.`,
              metadata: { networkResumeFailed: true },
              createdAt: this.#now(),
            });
            this.#emit({ type: "job-updated", jobId });
          }
        },
        () => {
          if (Date.now() - startedAt < 2 * 60 * 60 * 1000) {
            this.#networkWaits.set(jobId, setTimeout(check, 30_000));
          }
        },
      );
    };
    const previous = this.#networkWaits.get(jobId);
    if (previous) clearTimeout(previous);
    this.#networkWaits.set(jobId, setTimeout(check, 30_000));
  }

  #pauseNow(jobId: string): void {
    this.#safePause.delete(jobId);
    const job = this.db.getJobSummary(jobId);
    const active = this.#activeRuns.get(jobId);
    if (job?.status !== "running" || !active) return;
    active.abort.abort();
    this.#markInterrupted(
      job,
      this.#now(),
      "Pausado com segurança",
      "O trabalho foi pausado entre uma tarefa e outra. O progresso ficou salvo: clique em Retomar trabalho para continuar de onde parou.",
    );
    this.#liveActivity.delete(jobId);
    this.#emit({ type: "job-updated", jobId });
  }

  #markInterrupted(job: JobSummary, now: string, title: string, body: string): void {
    const stageToResume: JobStageId = job.currentStage ?? "gpt_plan";
    this.db.transaction(() => {
      this.db.interruptOpenStageRuns(job.id, now);
      this.db.updateJob(job.id, {
        status: "paused_interrupted",
        interruptedStage: stageToResume,
        updatedAt: now,
      });
      this.db.appendTimelineEvent({
        jobId: job.id,
        kind: "stage_interrupted",
        actor: "system",
        stage: stageToResume,
        title,
        body,
        metadata: { interruptedStage: stageToResume, roleAssignments: job.roleAssignments },
        createdAt: now,
      });
    });
  }

  #announceCompletedTasks(jobId: string, stage: JobStageId, tasks: readonly JobLiveTask[]): number {
    const role = roleForStage(stage);
    const job = this.db.getJobSummary(jobId);
    if (!role || !job) return 0;
    let finished = 0;
    const providerId = job.roleAssignments[role];
    const announced = this.#announcedTasks.get(jobId) ?? new Set<string>();
    this.#announcedTasks.set(jobId, announced);
    const now = this.#now();
    tasks.forEach((task, index) => {
      if (task.status !== "completed") return;
      const key = `${stage}:${job.revisionRound}:${providerId}:${index}:${task.text}`;
      if (announced.has(key)) return;
      announced.add(key);
      finished += 1;
      this.db.appendTimelineEvent({
        jobId,
        kind: "agent_action",
        actor: providerId,
        stage,
        title: `${jobProviderDisplayName(providerId)} concluiu a tarefa ${index + 1} de ${tasks.length}: ${task.text}`,
        body: "",
        metadata: { providerId, taskCompleted: true, taskIndex: index + 1, taskTotal: tasks.length },
        createdAt: now,
      });
    });
    return finished;
  }

  #quotaHandoff(jobId: string, stage: JobStageId): JobQuotaHandoff | null {
    const role = roleForStage(stage);
    const job = this.db.getJobSummary(jobId);
    if (!role || !job) return null;
    const last = this.#lastActivity.get(jobId);
    const activity = last?.stage === stage ? last : null;
    return {
      providerId: job.roleAssignments[role],
      tasks: activity?.tasks ?? [],
      updates: activity?.updates.slice(-8) ?? [],
    };
  }

  #switchToFallback(jobId: string, stage: JobStageId, handoff: JobQuotaHandoff, message: string, now: string): boolean {
    const role = roleForStage(stage);
    const job = this.db.getJobSummary(jobId);
    if (!role || !job) return false;
    const exhausted = this.#exhaustedProviders.get(jobId) ?? new Set<AgentProviderId>();
    exhausted.add(handoff.providerId);
    this.#exhaustedProviders.set(jobId, exhausted);
    const fallback = job.roleModelConfigs[role].fallbackProviderId ?? null;
    if (!fallback || fallback === handoff.providerId || exhausted.has(fallback)) return false;
    const roleAssignments: JobRoleAssignments = { ...job.roleAssignments, [role]: fallback };
    if (this.#findUnavailableRoles(roleAssignments, job.executionMode).some((item) => item.role === role)) return false;
    const roleModelConfigs = cloneRoleModelConfigs(job.roleModelConfigs);
    const primary = roleModelConfigs[role];
    roleModelConfigs[role] = {
      model: primary.fallbackModel ?? null,
      reasoningEffort: primary.fallbackReasoningEffort ?? primary.reasoningEffort,
      fallbackProviderId: handoff.providerId,
      fallbackModel: primary.model,
      fallbackReasoningEffort: primary.reasoningEffort,
      primaryProviderId: handoff.providerId,
      primaryModel: primary.model,
      primaryReasoningEffort: primary.reasoningEffort,
    };
    const previousLabel = jobProviderDisplayName(handoff.providerId);
    const fallbackLabel = jobProviderDisplayName(fallback);
    const doneTasks = handoff.tasks.filter((task) => task.status === "completed").length;
    const progress =
      handoff.tasks.length > 0
        ? ` ${previousLabel} tinha concluído ${doneTasks} de ${handoff.tasks.length} tarefas.`
        : "";
    this.db.transaction(() => {
      this.db.interruptOpenStageRuns(jobId, now);
      this.db.updateJob(jobId, { roleAssignments, roleModelConfigs, updatedAt: now });
      this.db.appendTimelineEvent({
        jobId,
        kind: "system_notice",
        actor: "system",
        stage,
        title: `A franquia de ${previousLabel} acabou. ${fallbackLabel} assume ${WORKFLOW_ROLE_LABELS[role].toLowerCase()}`,
        body: `${message}\n\n${fallbackLabel} é o agente reserva deste papel. Ele recebe a lista de tarefas e as últimas atualizações, confere o que já foi alterado no projeto e continua de onde ${previousLabel} parou.${progress}`,
        metadata: { failedStage: stage, quotaExhausted: true, fallbackProviderId: fallback, handoff },
        createdAt: now,
      });
    });
    this.#emit({ type: "workspace-updated", jobId });
    this.#launchPipeline(jobId, stage);
    return true;
  }

  #restorePrimaries(jobId: string, stage: JobStageId): void {
    const job = this.db.getJobSummary(jobId);
    if (!job) return;
    const executor = this.#executorFor(job.executionMode);
    const exhausted = this.#exhaustedProviders.get(jobId);
    const roleAssignments: JobRoleAssignments = { ...job.roleAssignments };
    const roleModelConfigs = cloneRoleModelConfigs(job.roleModelConfigs);
    const restored: string[] = [];
    for (const role of JOB_WORKFLOW_ROLES) {
      const config = roleModelConfigs[role];
      const primaryId = config.primaryProviderId;
      const reserveId = roleAssignments[role];
      if (!primaryId || primaryId === reserveId || exhausted?.has(primaryId)) continue;
      if (executor.hasQuota?.(primaryId, config.primaryModel ?? null) === false) continue;
      const candidate: JobRoleAssignments = { ...roleAssignments, [role]: primaryId };
      if (this.#findUnavailableRoles(candidate, job.executionMode).some((item) => item.role === role)) continue;
      roleAssignments[role] = primaryId;
      roleModelConfigs[role] = {
        model: config.primaryModel ?? null,
        reasoningEffort: config.primaryReasoningEffort ?? config.reasoningEffort,
        fallbackProviderId: reserveId,
        fallbackModel: config.model,
        fallbackReasoningEffort: config.reasoningEffort,
      };
      restored.push(
        `${jobProviderDisplayName(primaryId)} reassume ${WORKFLOW_ROLE_LABELS[role].toLowerCase()} no lugar de ${jobProviderDisplayName(reserveId)}`,
      );
    }
    if (restored.length === 0) return;
    const now = this.#now();
    this.db.transaction(() => {
      this.db.updateJob(jobId, { roleAssignments, roleModelConfigs, updatedAt: now });
      this.db.appendTimelineEvent({
        jobId,
        kind: "system_notice",
        actor: "system",
        stage,
        title: "A franquia do agente principal voltou",
        body: `${restored.join(". ")}. A reserva só é usada enquanto o principal está sem franquia.`,
        metadata: { primaryRestored: true },
        createdAt: now,
      });
    });
    this.#emit({ type: "workspace-updated", jobId });
  }

  #handoffNote(jobId: string, stage: JobStageId, providerId: AgentProviderId): string | null {
    const events = this.db.listTimelineEvents(jobId);
    const notice = events.findLast((event) => event.stage === stage && event.kind === "system_notice");
    if (notice?.metadata.quotaExhausted !== true) return this.#resumeNote(jobId, stage, providerId, events);
    const finishedSince = this.db
      .listStageRuns(jobId)
      .some((run) => run.stage === stage && run.status === "completed" && (run.completedAt ?? "") > notice.createdAt);
    const handoff = finishedSince ? null : parseQuotaHandoff(notice.metadata.handoff);
    if (!handoff || handoff.providerId === providerId) return null;
    const previous = jobProviderDisplayName(handoff.providerId);
    const lines = [
      `Continuação: ${previous} começou esta etapa e parou porque a franquia dele acabou. Você assume a partir daqui.`,
      "Antes de editar, rode `git status` e `git diff` na pasta do projeto para ver o que já foi feito. Não desfaça o trabalho anterior: continue de onde parou.",
    ];
    if (handoff.tasks.length > 0) {
      lines.push(`Lista de tarefas de ${previous} quando parou:`);
      handoff.tasks.forEach((task, index) => {
        const mark = task.status === "completed" ? "[x]" : task.status === "inProgress" ? "[em andamento]" : "[ ]";
        lines.push(`${index + 1}. ${mark} ${task.text}`);
      });
    }
    if (handoff.updates.length > 0) {
      lines.push(`Últimas atualizações de ${previous}:`, ...handoff.updates.map((update) => `- ${update}`));
    }
    return lines.join("\n");
  }

  #resumeNote(
    jobId: string,
    stage: JobStageId,
    providerId: AgentProviderId,
    events: readonly JobTimelineEvent[],
  ): string | null {
    const interrupted = events.findLast((event) => event.stage === stage && event.kind === "stage_interrupted");
    const job = this.db.getJobSummary(jobId);
    if (!interrupted || !job) return null;
    const finishedSince = this.db
      .listStageRuns(jobId)
      .some(
        (run) => run.stage === stage && run.status === "completed" && (run.completedAt ?? "") > interrupted.createdAt,
      );
    if (finishedSince) return null;
    const saved = this.#savedProgress(jobId, stage, job.revisionRound);
    const who =
      saved && saved.providerId !== providerId
        ? `${jobProviderDisplayName(saved.providerId)} começou esta etapa e ela foi interrompida. Você assume a partir daqui.`
        : "Você já estava trabalhando nesta etapa e ela foi interrompida (o TunaBot foi fechado ou pausado).";
    const lines = [
      `Continuação: ${who}`,
      "Antes de editar, rode `git status` e `git diff` na pasta do projeto para ver o que já foi feito. Não refaça nem desfaça o que já está pronto: continue de onde parou.",
      "Se um teste ou comando estava rodando quando parou, rode de novo só ele.",
    ];
    if (saved && saved.tasks.length > 0) {
      lines.push("Lista de tarefas quando parou:");
      saved.tasks.forEach((task, index) => {
        const mark = task.status === "completed" ? "[x]" : task.status === "inProgress" ? "[em andamento]" : "[ ]";
        lines.push(`${index + 1}. ${mark} ${task.text}`);
      });
    }
    if (saved && saved.updates.length > 0) {
      lines.push("Últimas atualizações antes de parar:", ...saved.updates.map((update) => `- ${update}`));
    }
    return lines.join("\n");
  }

  #implementEffortStep(
    job: JobSummary,
    availability: readonly JobProviderAvailability[],
  ): { previous: AgentReasoningEffort; next: AgentReasoningEffort } | null {
    if (!this.db.getAutoEscalateReviewEffort()) return null;
    const providerId = job.roleAssignments.implement;
    const config = job.roleModelConfigs.implement;
    const previous = config.reasoningEffort ?? DEFAULT_JOB_REASONING_EFFORT;
    const models = availability.find((entry) => entry.providerId === providerId)?.models ?? [];
    const model = config.model
      ? models.find((entry) => entry.id === config.model)
      : pickLatestProviderModel(providerId, models);
    const next = nextSupportedReasoningEffort(previous, model?.supportedReasoningEfforts);
    return next ? { previous, next } : null;
  }

  #resolveReviewEffortEscalation(
    job: JobSummary,
    availability: readonly JobProviderAvailability[],
    nextRound: number,
    shouldEscalate: boolean,
    justification: string | null,
  ): ReviewEffortEscalationRecord {
    const reviewerProviderId = job.roleAssignments.review;
    const reviewConfig = job.roleModelConfigs.review;
    const previousEffort = reviewConfig.reasoningEffort ?? DEFAULT_JOB_REASONING_EFFORT;
    const providerEntry = availability.find((entry) => entry.providerId === reviewerProviderId);
    const providerModels = providerEntry?.models ?? [];
    const selectedModel = reviewConfig.model
      ? providerModels.find((entry) => entry.id === reviewConfig.model)
      : pickLatestProviderModel(reviewerProviderId, providerModels);
    const reviewerModel = selectedModel?.id ?? reviewConfig.model ?? null;
    const supportedEfforts = selectedModel?.supportedReasoningEfforts;

    const base = {
      shouldEscalate,
      previousEffort,
      round: nextRound,
      reviewerProviderId,
      reviewerModel,
      justification,
    };

    if (!this.db.getAutoEscalateReviewEffort()) {
      return { ...base, applied: false, reason: "disabled", nextEffort: previousEffort };
    }
    if (job.reviewEffortManualOverride) {
      return { ...base, applied: false, reason: "manual_override", nextEffort: previousEffort };
    }
    if (!shouldEscalate) {
      return { ...base, applied: false, reason: "kept_trivial", nextEffort: previousEffort };
    }
    const candidate = nextSupportedReasoningEffort(previousEffort, supportedEfforts);
    if (!candidate) {
      return { ...base, applied: false, reason: "at_max_effort", nextEffort: previousEffort };
    }
    return { ...base, applied: true, reason: "escalated", nextEffort: candidate };
  }
}

function formatEscalationLogBody(record: ReviewEffortEscalationRecord, reviewerLabel: string): string {
  const modelSuffix = record.reviewerModel ? ` (${record.reviewerModel})` : "";
  const reasonLine = (() => {
    switch (record.reason) {
      case "escalated":
        return `Aumento automático de 1 nível aplicado apenas ao agente de revisão (${reviewerLabel}${modelSuffix}) para a rodada ${record.round}: ${record.previousEffort} → ${record.nextEffort}.`;
      case "disabled":
        return `Escalonamento automático desabilitado nas configurações; esforço de ${reviewerLabel}${modelSuffix} mantido em ${record.previousEffort}.`;
      case "manual_override":
        return `Alteração manual do usuário tem prioridade neste trabalho; esforço de ${reviewerLabel}${modelSuffix} mantido em ${record.previousEffort}.`;
      case "at_max_effort":
        return `O modelo atual de ${reviewerLabel}${modelSuffix} já está no nível máximo de esforço suportado (${record.previousEffort}).`;
      case "kept_trivial":
        return `Os achados da rodada não justificaram aumentar o esforço de ${reviewerLabel}${modelSuffix}; nível mantido em ${record.previousEffort}.`;
    }
  })();
  return record.justification ? `${reasonLine}\nJustificativa: ${record.justification}` : reasonLine;
}

export function stageDisplayName(stage: JobStageId) {
  switch (stage) {
    case "gpt_plan":
      return "Coordenação e planejamento";
    case "claude_implement":
      return "Implementação e testes";
    case "antigravity_review":
      return "Revisão e busca de regressões";
    case "gpt_evaluate":
      return "Avaliação da revisão";
    case "user_approval":
      return "Aprovação final";
  }
}

function formatRoleEntry(
  roleLabel: string,
  providerId: JobRoleAssignments[JobWorkflowRole],
  config?: JobRoleModelConfigs[JobWorkflowRole],
): string {
  const extras = [config?.model, config?.reasoningEffort].filter(Boolean);
  const name = jobProviderDisplayName(providerId);
  return extras.length > 0 ? `${roleLabel}=${name} (${extras.join(" · ")})` : `${roleLabel}=${name}`;
}

export function formatRoleAssignmentsSummary(
  assignments: JobRoleAssignments,
  modelConfigs?: JobRoleModelConfigs,
): string {
  return [
    formatRoleEntry("Coordenação", assignments.plan, modelConfigs?.plan),
    formatRoleEntry("Implementação", assignments.implement, modelConfigs?.implement),
    formatRoleEntry("Revisão", assignments.review, modelConfigs?.review),
    formatRoleEntry("Avaliação", assignments.evaluate, modelConfigs?.evaluate),
  ].join(" · ");
}

function areRoleAssignmentsEqual(a: JobRoleAssignments, b: JobRoleAssignments): boolean {
  return JOB_WORKFLOW_ROLES.every((role) => a[role] === b[role]);
}

function areRoleModelConfigsEqual(a: JobRoleModelConfigs, b: JobRoleModelConfigs): boolean {
  return JOB_WORKFLOW_ROLES.every(
    (role) => a[role].model === b[role].model && a[role].reasoningEffort === b[role].reasoningEffort,
  );
}

function deriveJobTitle(task: string): string {
  const first = task
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!first) return "Novo trabalho";
  return first.length > 72 ? `${first.slice(0, 69).trimEnd()}...` : first;
}

export function projectNameFromPath(folderPath: string): string {
  return basename(folderPath) || folderPath;
}

export function parseGitHubRepoFromRemoteUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const httpsMatch = trimmed.match(
    /^https?:\/\/(?:[^@]+@)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/iu,
  );
  if (httpsMatch?.[1]) return httpsMatch[1];
  const sshMatch = trimmed.match(/^git@github\.com:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/iu);
  if (sshMatch?.[1]) return sshMatch[1];
  const sshProtoMatch = trimmed.match(/^ssh:\/\/git@github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/iu);
  if (sshProtoMatch?.[1]) return sshProtoMatch[1];
  return null;
}

async function detectGitHubOriginRepo(folderPath: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", ["remote", "get-url", "origin"], {
      cwd: folderPath,
      timeout: 4_000,
    });
    return parseGitHubRepoFromRemoteUrl(stdout);
  } catch {
    return null;
  }
}

function emptyUsage(usage: JobTurnUsage): JobTurnUsage {
  return { providerId: usage.providerId, newTokens: 0, cachedTokens: 0, outputTokens: 0, quota: null };
}

const NETWORK_FAILURE_PATTERN =
  /\b(ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ECONNABORTED)\b|fetch failed|socket hang up|network (error|is unreachable)|getaddrinfo|internet connection|connection (reset|refused|timed out|error)|sem conex[aã]o/i;

function isNetworkFailure(message: string): boolean {
  return NETWORK_FAILURE_PATTERN.test(message);
}
