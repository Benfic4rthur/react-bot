import { addTurnUsage, type JobDetail, type JobTurnUsage } from "@openbot/contracts/ipc-jobs";

export interface ShownUsage extends JobTurnUsage {
  durationMs?: number;
}

const NUMBER = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${NUMBER.format(count / 1_000_000)} mi tokens`;
  if (count >= 1_000) return `${NUMBER.format(count / 1_000)} mil tokens`;
  return `${count} tokens`;
}

export function quotaWindowName(minutes: number): string {
  if (minutes === 300) return "da franquia de 5h";
  if (minutes === 10_080) return "da semanal";
  if (minutes % 1_440 === 0) return `da franquia de ${minutes / 1_440} dias`;
  return `da franquia de ${NUMBER.format(minutes / 60)}h`;
}

export function formatPercent(percent: number): string {
  if (percent < 1) return "<1%";
  return `~${Math.round(percent)}%`;
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1_000));
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}min`;
  if (minutes > 0) return `${minutes} min ${String(seconds % 60).padStart(2, "0")} s`;
  return `${seconds} s`;
}

export function usageSummary(usage: ShownUsage): string {
  const parts = [formatTokens(usage.newTokens + usage.outputTokens)];
  if (usage.durationMs !== undefined) parts.unshift(`Pedido: ${formatDuration(usage.durationMs)}`);
  for (const spend of usage.quota ?? [])
    parts.push(`${formatPercent(spend.percent)} ${quotaWindowName(spend.windowMinutes)}`);
  return parts.join(" · ");
}

export function usageDetails(usage: ShownUsage): string {
  const lines = [
    ...(usage.durationMs !== undefined ? ["Total do pedido, somando todas as etapas."] : []),
    `Entrada nova: ${formatTokens(usage.newTokens)}`,
    `Resposta: ${formatTokens(usage.outputTokens)}`,
    `Lidos do cache: ${formatTokens(usage.cachedTokens)} (pesam bem menos na franquia)`,
  ];
  if (usage.quota && usage.quota.length > 0) {
    lines.push(
      "A porcentagem é estimada pela diferença da franquia antes e depois da etapa, e inclui outros usos da mesma conta nesse tempo.",
    );
  } else {
    lines.push("A porcentagem da franquia aparece cerca de meio minuto depois que a etapa termina.");
  }
  return lines.join("\n");
}

export function usageForTimelineEvent(detail: JobDetail, index: number): ShownUsage | null {
  const { timeline } = detail;
  const event = timeline[index];
  if (!event || event.actor === "user") return null;
  const byRun = new Map((detail.stageUsage ?? []).map((usage) => [usage.stageRunId, usage]));
  const runId = event.metadata.stageRunId;
  if (
    event.kind === "stage_completed" ||
    event.kind === "review_report" ||
    (event.kind === "decision" && event.stage === "gpt_evaluate")
  ) {
    return typeof runId === "string" ? (byRun.get(runId) ?? null) : null;
  }
  if (event.kind === "agent_message" || event.kind === "system_notice") {
    if (detail.job.status !== "running" && isLastReplyOfRequest(timeline, index)) {
      return requestTotal(detail, event.createdAt, byRun);
    }
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const previous = timeline[cursor];
      if (!previous || previous.kind === "user_message") return null;
      if (previous.kind !== "stage_completed") continue;
      const previousRun = previous.metadata.stageRunId;
      return typeof previousRun === "string" ? (byRun.get(previousRun) ?? null) : null;
    }
    return null;
  }
  if (event.kind === "approval_request") return requestTotal(detail, event.createdAt, byRun);
  return null;
}

function isLastReplyOfRequest(timeline: JobDetail["timeline"], index: number): boolean {
  for (const later of timeline.slice(index + 1)) {
    if (later.actor === "user") return true;
    if (later.kind === "agent_message" || later.kind === "system_notice" || later.kind === "approval_request")
      return false;
  }
  return true;
}

function requestTotal(detail: JobDetail, until: string, byRun: ReadonlyMap<string, JobTurnUsage>): ShownUsage | null {
  const runs = detail.stageRuns.filter((run) => run.startedAt <= until);
  const start = runs.map((run) => run.stage).lastIndexOf("gpt_plan");
  const requestRuns = runs.slice(Math.max(0, start));
  const total = requestRuns
    .map((run) => byRun.get(run.id))
    .filter((usage): usage is JobTurnUsage => usage !== undefined)
    .reduce<JobTurnUsage | null>((sum, usage) => addTurnUsage(sum, usage), null);
  const firstRun = requestRuns[0];
  if (!total || !firstRun) return null;
  const request = detail.timeline.findLast((item) => item.actor === "user" && item.createdAt <= firstRun.startedAt);
  const startedAt = Date.parse(request?.createdAt ?? firstRun.startedAt);
  return { ...total, durationMs: Date.parse(until) - startedAt };
}
