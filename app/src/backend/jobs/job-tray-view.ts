import { isAgentProvider } from "@openbot/contracts/agent-providers";
import type { JobDetail, JobStageId, JobStatus, JobSummary } from "@openbot/contracts/ipc-jobs";
import { pendingIssues } from "@openbot/contracts/job-view";
import type { PhoneJobView } from "@openbot/contracts/phone-link";
import type { TrayJob, TrayMeter, TrayPanelState } from "@openbot/contracts/tray-panel";
import { archivedAs, clock, faceOf, JobPhoneView, type PhoneJobSource } from "./job-phone-view";

const DOING: Partial<Record<JobStageId, string>> = {
  gpt_plan: "está planejando",
  claude_implement: "está programando",
  antigravity_review: "está revisando",
  gpt_evaluate: "está avaliando a revisão",
};

const ASKS: Partial<Record<JobStatus, string>> = {
  awaiting_confirmation: "Ver e confirmar",
  awaiting_plan_approval: "Ver o plano",
  awaiting_approval: "Ver e aprovar",
  failed: "Ver o que houve",
};

const ENDED: Partial<Record<JobStatus, string>> = {
  paused_interrupted: "pausado",
  approved: "aprovado",
  completed: "concluído",
  cancelled: "cancelado",
};

const TIP_LIMIT = 120;

export class JobTrayView {
  readonly #source: PhoneJobSource;
  readonly #view: JobPhoneView;
  readonly #now: () => number;

  constructor(source: PhoneJobSource, now: () => number = Date.now) {
    this.#source = source;
    this.#view = new JobPhoneView(source, now);
    this.#now = now;
  }

  state(): TrayPanelState {
    const archive = this.#source.archive();
    const known = this.#source
      .listJobs()
      .filter((job) => archivedAs(job, archive) === null)
      .toSorted((first, second) => second.updatedAt.localeCompare(first.updatedAt));
    const jobs = known.flatMap((job) => this.#job(job) ?? []);
    const last = known.find((job) => ENDED[job.status]);
    return {
      jobs: [...jobs.filter((job) => job.tone !== "work"), ...jobs.filter((job) => job.tone === "work")],
      last:
        jobs.length === 0 && last
          ? { provider: provider(last), text: `Último: ${nameOf(last)}, ${ENDED[last.status]} ${this.#when(last)}` }
          : null,
    };
  }

  tooltip(): string | null {
    const { jobs } = this.state();
    if (jobs.length > 1) {
      const waiting = jobs.filter((job) => job.open).length;
      const working = jobs.filter((job) => job.tone === "work").length;
      return [
        "TunaBot",
        working > 0 ? `${working} trabalhando` : null,
        waiting > 0 ? `${waiting} ${waiting === 1 ? "espera" : "esperam"} por você` : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    const [job] = jobs;
    if (!job) return null;
    const lines = [
      [job.name, job.whole?.value],
      [job.headline, job.stage?.value],
    ].map((parts) => parts.filter(Boolean).join(" · "));
    const text = lines.join("\n");
    return text.length <= TIP_LIMIT ? text : job.headline.slice(0, TIP_LIMIT);
  }

  #job(job: JobSummary): TrayJob | null {
    if (job.status !== "running" && job.status !== "paused_interrupted" && !ASKS[job.status]) return null;
    const detail = this.#source.getJob(job.id);
    if (job.status === "paused_interrupted" && !detail.quotaWait) return null;
    const { view } = this.#view.job(job.id);
    const running = job.status === "running";
    const quota = view.agentQuota;
    return {
      id: job.id,
      name: nameOf(job),
      tone: running ? "work" : job.status === "failed" ? "bad" : detail.quotaWait ? "pause" : "wait",
      provider: provider(job),
      headline: headline(detail, view),
      since: running ? (detail.stageRuns.findLast((run) => run.status === "running")?.startedAt ?? null) : null,
      now: running ? doingNow(view) : null,
      stage: stageMeter(view),
      whole: wholeMeter(job, view),
      quota: quota
        ? { agent: view.agent ?? "agente", fiveHours: quota.fiveHours?.left ?? null, week: quota.week?.left ?? null }
        : null,
      pause: view.controls?.pause ?? null,
      open: ASKS[job.status] ?? null,
    };
  }

  #when({ updatedAt }: JobSummary): string {
    const date = new Date(updatedAt);
    if (date.toDateString() !== new Date(this.#now()).toDateString())
      return `em ${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}`;
    return `${date.getHours() === 1 ? "à" : "às"} ${clock(updatedAt)}`;
  }
}

function nameOf(job: JobSummary): string {
  return job.projectName || job.title;
}

function provider(job: JobSummary): TrayJob["provider"] {
  const face = faceOf(job);
  return isAgentProvider(face) ? face : "codex";
}

function headline(detail: JobDetail, view: PhoneJobView): string {
  const { job, quotaWait } = detail;
  if (job.status === "running") {
    const phase = view.steps.find((step) => step.state === "now")?.label;
    const doing = job.jobKind === "onboarding" ? null : job.currentStage && DOING[job.currentStage];
    return doing ? `${view.agent} ${doing}` : [view.agent, phase].filter(Boolean).join(" · ");
  }
  if (quotaWait)
    return quotaWait.early
      ? `Pausado antes de a franquia acabar. Ele volta sozinho às ${clock(quotaWait.retryAt)}.`
      : `A franquia acabou. Ele tenta de novo sozinho às ${clock(quotaWait.retryAt)}.`;
  if (job.status === "awaiting_approval" && pendingIssues(detail).length > 0 && view.waitingFor) return view.waitingFor;
  if (job.status === "awaiting_approval" && view.roadmap)
    return `A etapa ${view.roadmap.number} ficou pronta e espera sua aprovação.`;
  return view.waitingFor ?? view.statusLabel;
}

function doingNow({ tasks, action }: PhoneJobView): string | null {
  const index = tasks.findIndex((task) => task.status === "inProgress");
  const task = tasks[index];
  return task ? `Tarefa ${index + 1}: ${task.text}` : action;
}

function stageMeter({ tasks, stage }: PhoneJobView): TrayMeter | null {
  if (!stage) return null;
  const done = tasks.filter((task) => task.status === "completed").length;
  return tasks.length > 0
    ? { label: "Nesta etapa", value: `${done} de ${tasks.length} tarefas`, percent: stage.percent }
    : { label: "Nesta etapa", value: `${stage.percent}%`, percent: stage.percent };
}

function wholeMeter({ status, revisionRound }: JobSummary, { roadmap, whole }: PhoneJobView): TrayMeter | null {
  if (!roadmap) return whole && { label: "Trabalho inteiro", value: whole.note, percent: whole.percent };
  const left = 0.5 ** Math.max(0, revisionRound - 1);
  const part = status === "awaiting_approval" ? 1 : 1 - left + (left / 2) * ((whole?.percent ?? 0) / 100);
  return {
    label: "Projeto inteiro",
    value: `Etapa ${roadmap.number} de ${roadmap.total}`,
    percent: Math.round(((roadmap.number - 1 + part) / roadmap.total) * 100),
  };
}
