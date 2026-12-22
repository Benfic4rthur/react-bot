import { isAgentProvider } from "@openbot/contracts/agent-providers";
import type { AgentReasoningEffort } from "@openbot/contracts/ipc";
import {
  DEFAULT_JOB_REASONING_EFFORT,
  JOB_PROVIDER_DISPLAY_NAMES,
  type JobAgentRole,
  type JobProviderAvailability,
  type JobRoleModelConfig,
  type JobStageId,
  type JobStatus,
  type JobSummary,
  type JobWorkflowRole,
  pickLatestProviderModel,
} from "@openbot/contracts/ipc-jobs";
import { JOB_STATUS_LABELS, PIPELINE_STAGES } from "@openbot/contracts/job-view";

export const ROLE_META: ReadonlyArray<{
  role: JobWorkflowRole;
  title: string;
  description: string;
}> = [
  {
    role: "plan",
    title: "Coordenação e planejamento",
    description: "Alinha tarefa e pasta, investiga o projeto e monta o plano.",
  },
  {
    role: "implement",
    title: "Implementação e testes",
    description: "Aplica alterações no código e executa a suíte de testes.",
  },
  {
    role: "review",
    title: "Revisão e busca de regressões",
    description: "Revisa diffs, aponta bugs e procura possíveis regressões.",
  },
  {
    role: "evaluate",
    title: "Avaliação da revisão",
    description: "Avalia os achados, solicita correções ou libera para sua aprovação.",
  },
] as const;

export function jobStatusMeta(job: Pick<JobSummary, "status" | "projectStage" | "githubPublishStatus">) {
  const meta = STATUS_META[job.status];
  if (job.status === "approved" && job.githubPublishStatus === "failed")
    return {
      label: "Não subiu para o GitHub",
      badgeClass: "bg-rose-500/15 text-rose-200 border-rose-400/30",
      dotClass: "bg-rose-400",
    };
  if (!job.projectStage || (job.status !== "approved" && job.status !== "completed")) return meta;
  return {
    label: `Falta a etapa ${job.projectStage.number} de ${job.projectStage.total}`,
    badgeClass: "bg-amber-500/15 text-amber-200 border-amber-400/30",
    dotClass: "bg-amber-400",
  };
}

export const STATUS_META: Record<JobStatus, { label: string; badgeClass: string; dotClass: string }> = {
  awaiting_intake: {
    label: JOB_STATUS_LABELS.awaiting_intake,
    badgeClass: "bg-white/[0.06] text-zinc-200 border-white/[0.1]",
    dotClass: "bg-zinc-400",
  },
  awaiting_confirmation: {
    label: JOB_STATUS_LABELS.awaiting_confirmation,
    badgeClass: "bg-amber-500/12 text-amber-200 border-amber-400/25",
    dotClass: "bg-amber-400",
  },
  awaiting_plan_approval: {
    label: JOB_STATUS_LABELS.awaiting_plan_approval,
    badgeClass: "bg-sky-500/15 text-sky-200 border-sky-400/30",
    dotClass: "bg-sky-400",
  },
  running: {
    label: JOB_STATUS_LABELS.running,
    badgeClass: "bg-blue-500/15 text-blue-200 border-blue-400/30",
    dotClass: "bg-blue-400",
  },
  paused_interrupted: {
    label: JOB_STATUS_LABELS.paused_interrupted,
    badgeClass: "bg-orange-500/15 text-orange-200 border-orange-400/30",
    dotClass: "bg-orange-400",
  },
  awaiting_approval: {
    label: JOB_STATUS_LABELS.awaiting_approval,
    badgeClass: "bg-teal-500/15 text-teal-200 border-teal-400/30",
    dotClass: "bg-teal-400",
  },
  approved: {
    label: JOB_STATUS_LABELS.approved,
    badgeClass: "bg-emerald-500/15 text-emerald-200 border-emerald-400/30",
    dotClass: "bg-emerald-400",
  },
  completed: {
    label: JOB_STATUS_LABELS.completed,
    badgeClass: "bg-emerald-500/10 text-emerald-200 border-emerald-400/20",
    dotClass: "bg-emerald-400",
  },
  failed: {
    label: JOB_STATUS_LABELS.failed,
    badgeClass: "bg-rose-500/15 text-rose-200 border-rose-400/30",
    dotClass: "bg-rose-400",
  },
  cancelled: {
    label: JOB_STATUS_LABELS.cancelled,
    badgeClass: "bg-white/[0.05] text-zinc-400 border-white/[0.08]",
    dotClass: "bg-zinc-500",
  },
};

export function providerLabel(providerId: string): string {
  if (providerId === "gpt" || providerId === "codex") return "GPT (Codex)";
  if (providerId === "claude") return "Claude Code";
  if (providerId === "user") return "Você";
  if (providerId === "system") return "Sistema";
  return isAgentProvider(providerId) ? (JOB_PROVIDER_DISPLAY_NAMES[providerId] ?? providerId) : providerId;
}

export function actorMeta(actor: JobAgentRole): { label: string; pillClass: string; borderClass: string } {
  if (actor === "codex" || actor === "gpt") {
    return {
      label: "GPT (Codex)",
      pillClass: "bg-blue-500/15 text-blue-200 border-blue-400/25",
      borderClass: "border-white/[0.08]",
    };
  }
  if (actor === "claude") {
    return {
      label: "Claude",
      pillClass: "bg-violet-500/15 text-violet-200 border-violet-400/25",
      borderClass: "border-white/[0.08]",
    };
  }
  if (actor === "antigravity") {
    return {
      label: "Antigravity",
      pillClass: "bg-teal-500/15 text-teal-200 border-teal-400/25",
      borderClass: "border-white/[0.08]",
    };
  }
  if (actor === "user") {
    return {
      label: "Você",
      pillClass: "bg-white/[0.1] text-zinc-100 border-white/[0.14]",
      borderClass: "border-white/[0.1]",
    };
  }
  if (actor === "system") {
    return {
      label: "Sistema",
      pillClass: "bg-white/[0.06] text-zinc-300 border-white/[0.1]",
      borderClass: "border-white/[0.08]",
    };
  }
  return {
    label: providerLabel(actor),
    pillClass: "bg-sky-500/15 text-sky-200 border-sky-400/25",
    borderClass: "border-white/[0.08]",
  };
}

export function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function stageLabel(stage: JobStageId | "intake" | null): string {
  if (!stage) return "Alinhamento";
  if (stage === "intake") return "Alinhamento inicial";
  return PIPELINE_STAGES.find((entry) => entry.id === stage)?.title ?? stage;
}

export const DEFAULT_EFFORT_OPTIONS: readonly AgentReasoningEffort[] = ["low", "medium", "high", "xhigh", "max"];

const EFFORT_LABELS: Record<AgentReasoningEffort, string> = {
  none: "Nenhum",
  minimal: "Mínimo",
  low: "Baixo",
  medium: "Médio",
  high: "Alto",
  xhigh: "Extra alto",
  max: "Máximo",
  ultra: "Ultra",
  persistent: "Persistente",
};

export function effortLabel(effort: AgentReasoningEffort | null | undefined): string {
  if (!effort) return "Padrão";
  return EFFORT_LABELS[effort] ?? effort;
}

export function formatRoleRuntimeSummary(
  providerId: string,
  config: JobRoleModelConfig | undefined,
  providers: readonly JobProviderAvailability[],
): string {
  const provider = providers.find((entry) => entry.providerId === providerId);
  const latest =
    provider && isAgentProvider(providerId) ? pickLatestProviderModel(providerId, provider.models ?? []) : undefined;
  const modelName = config?.model
    ? (provider?.models?.find((model) => model.id === config.model)?.name ?? config.model)
    : (latest?.name ?? null);
  const effort = effortLabel(config?.reasoningEffort ?? DEFAULT_JOB_REASONING_EFFORT);
  const parts = [providerLabel(providerId), modelName, effort].filter(Boolean);
  return parts.join(" · ");
}
