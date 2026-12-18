import type { JobDetail, JobTurnUsage } from "@openbot/contracts/ipc-jobs";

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

export function usageSummary(usage: JobTurnUsage): string {
  const parts = [formatTokens(usage.newTokens + usage.outputTokens)];
  for (const spend of usage.quota ?? [])
    parts.push(`${formatPercent(spend.percent)} ${quotaWindowName(spend.windowMinutes)}`);
  return parts.join(" · ");
}

export function usageDetails(usage: JobTurnUsage): string {
  const lines = [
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

export function usageForTimelineEvent(detail: JobDetail, index: number): JobTurnUsage | null {
  const { timeline } = detail;
  const event = timeline[index];
  if (!event || event.actor === "user") return null;
  const byRun = new Map((detail.stageUsage ?? []).map((usage) => [usage.stageRunId, usage]));
  const runId = event.metadata.stageRunId;
  if (event.kind === "stage_completed") return typeof runId === "string" ? (byRun.get(runId) ?? null) : null;
  if (event.kind === "agent_message" || event.kind === "system_notice") {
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

function requestTotal(detail: JobDetail, until: string, byRun: ReadonlyMap<string, JobTurnUsage>): JobTurnUsage | null {
  const runs = detail.stageRuns.filter((run) => run.startedAt <= until);
  const start = runs.map((run) => run.stage).lastIndexOf("gpt_plan");
  const used = runs
    .slice(Math.max(0, start))
    .map((run) => byRun.get(run.id))
    .filter((usage): usage is JobTurnUsage => usage !== undefined);
  const first = used[0];
  if (!first) return null;
  return {
    providerId: first.providerId,
    newTokens: used.reduce((sum, usage) => sum + usage.newTokens, 0),
    cachedTokens: used.reduce((sum, usage) => sum + usage.cachedTokens, 0),
    outputTokens: used.reduce((sum, usage) => sum + usage.outputTokens, 0),
    quota: null,
  };
}
