import { type AgentProviderId, isAgentProvider } from "@openbot/contracts/agent-providers";
import {
  type JobAgentRole,
  type JobArchive,
  type JobDetail,
  type JobLiveActionKind,
  type JobPermission,
  type JobProjectSummary,
  type JobQuotaWait,
  type JobStatus,
  type JobSummary,
  jobProviderDisplayName,
  roleForStage,
} from "@openbot/contracts/ipc-jobs";
import {
  actorForStage,
  conversationText,
  estimateStageProgress,
  JOB_STATUS_LABELS,
  PIPELINE_STAGES,
  pendingIssues,
  pendingIssuesLabel,
  roundProgress,
  splitAtSentence,
  visibleMarkdown,
} from "@openbot/contracts/job-view";
import type {
  PhoneAgentQuota,
  PhoneJobCard,
  PhoneJobView,
  PhoneMessage,
  PhoneMeter,
  PhoneProject,
  PhoneTone,
} from "@openbot/contracts/phone-link";
import { phoneControls, phoneEfforts } from "./job-phone-actions";

const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 8_000;
const MAX_TALK_CHARS = 90_000;
const MAX_CARDS = 60;

const TONES: Readonly<Record<JobStatus, PhoneTone>> = {
  awaiting_intake: "idle",
  awaiting_confirmation: "wait",
  awaiting_plan_approval: "wait",
  running: "work",
  paused_interrupted: "pause",
  awaiting_approval: "wait",
  approved: "good",
  completed: "good",
  failed: "bad",
  cancelled: "idle",
};

const WAITING: Partial<Record<JobStatus, string>> = {
  awaiting_confirmation: "O pedido espera sua confirmação para começar.",
  awaiting_plan_approval: "O plano está pronto e espera sua aprovação.",
  awaiting_approval: "A entrega está pronta e espera sua aprovação.",
  failed: "O trabalho parou com um erro.",
  paused_interrupted: "O trabalho está pausado.",
};

const ACTIONS: Readonly<Record<JobLiveActionKind, string>> = {
  reading: "Lendo o código",
  editing: "Editando",
  testing: "Rodando testes",
  running: "Rodando um comando",
  searching: "Pesquisando",
  thinking: "Pensando",
};

export interface PhoneJobSource {
  listJobs(): JobSummary[];
  listProjects(): JobProjectSummary[];
  getJob(jobId: string): JobDetail;
  summary(jobId: string): JobSummary | null;
  archive(): JobArchive;
  permission?(jobId: string): JobPermission | null;
  quota?(providerId: AgentProviderId, model: string | null): PhoneAgentQuota | null;
}

export class JobPhoneView {
  readonly #source: PhoneJobSource;
  readonly #now: () => number;
  readonly #peaks = new Map<string, number>();

  constructor(source: PhoneJobSource, now: () => number = Date.now) {
    this.#source = source;
    this.#now = now;
  }

  cards(): PhoneJobCard[] {
    const archive = this.#source.archive();
    return this.#source
      .listJobs()
      .map((job) => ({ job, archived: archivedAs(job, archive) }))
      .toSorted(
        (first, second) =>
          Number(first.archived !== null) - Number(second.archived !== null) ||
          second.job.updatedAt.localeCompare(first.job.updatedAt),
      )
      .slice(0, MAX_CARDS)
      .map(({ job, archived }) => ({
        ...this.#card(job, job.status === "running" ? this.#progress(this.#source.getJob(job.id)) : null),
        archived,
      }));
  }

  projects(): PhoneProject[] {
    const archived = new Set(this.#source.archive().projects);
    return this.#source
      .listProjects()
      .map(({ id, name, jobCount }) => ({ id, name, jobCount, archived: archived.has(id) }));
  }

  job(jobId: string): { view: PhoneJobView; messages: PhoneMessage[] } {
    const detail = this.#source.getJob(jobId);
    const { job, liveActivity, work } = detail;
    const running = job.status === "running";
    const progress = running ? this.#progress(detail) : null;
    const stageIndex = PIPELINE_STAGES.findIndex((stage) => stage.id === job.currentStage);
    const lastTest = detail.testResults;
    const issues = pendingIssues(detail).length;
    const roadmap = work?.roadmap ?? null;
    const current = roadmap?.current ?? null;
    return {
      view: {
        ...this.#card(job, progress),
        archived: archivedAs(job, this.#source.archive()),
        controls: phoneControls(detail),
        efforts: phoneEfforts(detail),
        agent: agentName(faceOf(job)),
        stageLabel: PIPELINE_STAGES[stageIndex]?.shortLabel ?? null,
        whole: progress?.whole ?? null,
        stage: progress?.stage ?? null,
        startedAt: running ? requestStart(detail) : null,
        steps: steps(detail, stageIndex),
        tasks: running ? (liveActivity?.tasks ?? []).map(({ text, status }) => ({ text, status })) : [],
        action: running && liveActivity?.current ? ACTIONS[liveActivity.current.kind] : null,
        summary:
          running && liveActivity?.summary
            ? splitAtSentence(visibleMarkdown(liveActivity.summary).trim(), 6_000).head
            : null,
        waitingFor: detail.quotaWait
          ? `${detail.quotaWait.early ? "Pausado antes de a franquia acabar." : "A franquia acabou."} Ele volta sozinho quando ela renovar.`
          : issues > 0
            ? pendingNotice(issues)
            : (WAITING[job.status] ?? null),
        retryAt: detail.quotaWait?.retryAt ?? null,
        roadmap:
          roadmap && current !== null
            ? { number: current + 1, total: roadmap.stages.length, title: roadmap.stages[current]?.title ?? "" }
            : null,
        changedFiles: detail.changedFiles.length,
        tests: {
          passed: lastTest.filter((test) => test.status === "passed").length,
          failed: lastTest.filter((test) => test.status === "failed").length,
        },
      },
      messages: phoneMessages(detail),
    };
  }

  #card(job: JobSummary, progress: { whole: PhoneMeter } | null): PhoneJobCard {
    return {
      id: job.id,
      title: job.title,
      project: job.projectName ?? "",
      projectId: job.projectId,
      agent: agentName(faceOf(job)),
      stageLabel: PIPELINE_STAGES.find((stage) => stage.id === job.currentStage)?.shortLabel ?? null,
      statusLabel: statusLabel(job),
      tone: job.status === "approved" && job.githubPublishStatus === "failed" ? "bad" : TONES[job.status],
      needsYou:
        Boolean(this.#source.permission?.(job.id)) ||
        ["awaiting_confirmation", "awaiting_plan_approval", "awaiting_approval", "failed"].includes(job.status),
      percent: progress?.whole.percent ?? null,
      updatedAt: job.updatedAt,
      agentQuota: this.#agentQuota(job),
    };
  }

  #agentQuota(job: JobSummary): PhoneAgentQuota | null {
    const stage = job.interruptedStage ?? job.currentStage;
    const role = stage ? roleForStage(stage) : null;
    if (!["running", "paused_interrupted"].includes(job.status) || job.executionMode !== "openbot_live" || !role)
      return null;
    return this.#source.quota?.(job.roleAssignments[role], job.roleModelConfigs[role].model) ?? null;
  }

  #progress(detail: JobDetail): { whole: PhoneMeter; stage: PhoneMeter } {
    const { job, liveActivity, work } = detail;
    const startedAt = detail.stageRuns.findLast((run) => run.status === "running")?.startedAt ?? null;
    const tasks = liveActivity?.tasks ?? [];
    const doneTasks = tasks.filter((task) => task.status === "completed").length;
    const usage = detail.liveUsage;
    const estimate = estimateStageProgress(
      job.currentStage,
      startedAt,
      liveActivity,
      usage ? usage.newTokens + usage.outputTokens : 0,
      this.#now(),
    );
    const percent = Math.min(
      99,
      tasks.length > 0
        ? Math.round((doneTasks / tasks.length) * 100)
        : this.#peak(`${job.id}:${job.currentStage ?? ""}:${startedAt ?? ""}`, estimate.percent),
    );
    const stage = {
      percent,
      note: tasks.length > 0 ? `${doneTasks} de ${tasks.length} tarefas concluídas` : estimate.hint,
    };
    const phases = work?.flow?.phases ?? [];
    const done = phases.filter((phase) => phase.state === "done").length;
    const round = roundProgress(job.currentStage, job.revisionRound, percent);
    const whole =
      phases.length > 0 ? Math.min(99, Math.round(((done + percent / 100) / phases.length) * 100)) : round.percent;
    return {
      stage,
      whole: {
        percent: whole,
        note:
          phases.length > 0 ? `Fase ${Math.min(phases.length, done + 1)} de ${phases.length}` : `Rodada ${round.round}`,
      },
    };
  }

  #peak(key: string, value: number): number {
    const peak = Math.max(this.#peaks.get(key) ?? 0, value);
    this.#peaks.set(key, peak);
    return peak;
  }
}

export function archivedAs(job: JobSummary, archive: JobArchive): "job" | "project" | null {
  if (job.projectId !== null && archive.projects.includes(job.projectId)) return "project";
  return archive.jobs.includes(job.id) ? "job" : null;
}

function statusLabel(job: JobSummary): string {
  if (job.status === "approved" && job.githubPublishStatus === "failed") return "Não subiu para o GitHub";
  if (job.projectStage && (job.status === "approved" || job.status === "completed"))
    return `Falta a etapa ${job.projectStage.number} de ${job.projectStage.total}`;
  if (job.status === "paused_interrupted") return "Pausado";
  return job.status === "failed" ? "Falhou" : JOB_STATUS_LABELS[job.status];
}

function requestStart(detail: JobDetail): string | null {
  const request = detail.timeline.findLast(
    (event) => event.actor === "user" && event.kind !== "system_notice" && !event.metadata.note,
  );
  return request?.createdAt ?? detail.stageRuns[0]?.startedAt ?? null;
}

function steps(detail: JobDetail, stageIndex: number): PhoneJobView["steps"] {
  const phases = detail.work?.flow?.phases ?? [];
  if (phases.length > 0)
    return phases.map(({ label, state }) => ({
      label,
      state: state === "done" ? "done" : state === "running" ? "now" : "next",
    }));
  const finished = detail.job.status === "approved" || detail.job.status === "completed";
  return PIPELINE_STAGES.map(({ shortLabel }, index) => ({
    label: shortLabel,
    state: finished || index < stageIndex ? "done" : index === stageIndex ? "now" : "next",
  }));
}

function phoneMessages(detail: JobDetail): PhoneMessage[] {
  const { job, timeline } = detail;
  const pending = detail.approvals.find((approval) => approval.status === "pending")?.id;
  const preStart = job.status === "awaiting_intake" || job.status === "awaiting_confirmation";
  const messages: PhoneMessage[] = [];
  let room = MAX_TALK_CHARS;
  for (let index = timeline.length - 1; index >= 0 && messages.length < MAX_MESSAGES && room > 0; index -= 1) {
    const event = timeline[index];
    if (!event) continue;
    const next = timeline[index + 1]?.metadata;
    if (event.kind === "stage_completed" && (next?.nothingToDo || next?.planProposal)) continue;
    const body =
      conversationText(event, pending, preStart) ??
      (event.kind === "stage_completed" || (event.kind === "approval_request" && event.metadata.approvalId === pending)
        ? event.body
        : null);
    if (!body?.trim()) continue;
    const text =
      body.length > MAX_MESSAGE_CHARS ? `${body.slice(0, MAX_MESSAGE_CHARS)}\n\n[continua no TunaBot]` : body;
    room -= text.length;
    messages.unshift({
      id: event.id,
      from: event.actor === "user" ? "you" : event.actor === "system" ? "system" : "agent",
      name: agentName(event.actor),
      text,
      at: event.createdAt,
    });
  }
  return messages;
}

export interface PhoneNotice {
  title: string;
  body: string;
  jobId: string;
}

export class JobPhoneNotices {
  readonly #source: PhoneJobSource;
  readonly #last = new Map<string, string>();
  readonly #asked = new Map<string, string>();

  constructor(source: PhoneJobSource) {
    this.#source = source;
    for (const job of source.listJobs()) this.#last.set(job.id, uploadState(job) ?? job.status);
  }

  changed(jobId: string): PhoneNotice | null {
    const job = this.#source.summary(jobId);
    if (!job) {
      this.#last.delete(jobId);
      this.#asked.delete(jobId);
      return null;
    }
    const asking = this.#source.permission?.(jobId);
    if (asking && this.#asked.get(jobId) !== asking.id) {
      this.#asked.set(jobId, asking.id);
      return { jobId, title: job.projectName || job.title, body: `${asking.title}.` };
    }
    const waiting = job.status === "paused_interrupted" ? (this.#source.getJob(jobId).quotaWait ?? null) : null;
    const state = waiting ? "waiting_quota" : (uploadState(job) ?? job.status);
    const before = this.#last.get(jobId);
    if (before === state) return null;
    this.#last.set(jobId, state);
    const body = this.#body(job, state, before, waiting);
    return body ? { jobId, title: job.projectName || job.title, body } : null;
  }

  #body(job: JobSummary, state: string, before: string | undefined, waiting: JobQuotaWait | null): string | null {
    if (state === "running") return before === "waiting_quota" ? "A franquia renovou e o trabalho continuou." : null;
    if (state === "waiting_quota")
      return `${waiting?.early ? "A franquia está quase acabando e o trabalho foi pausado para não perder nada." : "A franquia acabou."}${waiting ? ` Ele ${waiting.early ? "volta" : "tenta de novo"} às ${clock(waiting.retryAt)}.` : ""}`;
    if (before === "publishing" && state === "failed_upload")
      return "O resultado não subiu para o GitHub. Abra para enviar de novo.";
    if (before === "publishing" && state === "published")
      return job.projectStage
        ? `A etapa aprovada subiu para o GitHub. Quando quiser, comece a etapa ${job.projectStage.number} de ${job.projectStage.total}.`
        : "O resultado aprovado subiu para o GitHub.";
    if (before !== "running" && before !== "waiting_quota") return null;
    if (state === "awaiting_plan_approval") return "O plano está pronto para sua aprovação.";
    if (state === "awaiting_approval") {
      const issues = pendingIssues(this.#source.getJob(job.id)).length;
      return issues > 0 ? pendingNotice(issues) : "A entrega está pronta para sua aprovação.";
    }
    if (state === "completed") return "Trabalho concluído.";
    if (state === "failed") return "O trabalho parou com um erro.";
    if (state !== "paused_interrupted" || before === "waiting_quota") return null;
    const pause = this.#source.getJob(job.id).timeline.findLast((event) => event.kind === "stage_interrupted");
    return pause?.title.startsWith("Pausado") ? null : "O trabalho foi interrompido.";
  }
}

function pendingNotice(issues: number): string {
  return `As rodadas acabaram e ${pendingIssuesLabel(issues)}. Leia antes de aprovar.`;
}

function uploadState(job: JobSummary): string | null {
  if (job.status !== "approved" || !job.githubPublishStatus) return null;
  return job.githubPublishStatus === "failed" ? "failed_upload" : job.githubPublishStatus;
}

export function faceOf(job: JobSummary): JobAgentRole {
  const actor = actorForStage(job.currentStage, job.roleAssignments);
  return isAgentProvider(actor) || actor === "gpt" ? actor : job.roleAssignments.plan;
}

function agentName(role: JobAgentRole): string {
  if (role === "user") return "Você";
  if (role === "system") return "TunaBot";
  if (role === "gpt") return "GPT (Codex)";
  return isAgentProvider(role) ? jobProviderDisplayName(role) : role;
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
