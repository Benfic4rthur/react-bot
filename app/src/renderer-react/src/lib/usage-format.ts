import type { AgentProviderId } from "@openbot/contracts/ipc";
import { addTurnUsage, type JobDetail, type JobQuotaSpend, type JobTurnUsage } from "@openbot/contracts/ipc-jobs";

export interface ShownUsage extends JobTurnUsage {
  durationMs?: number;
  stageMs?: number;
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
  if (usage.stageMs !== undefined) parts.unshift(`Levou ${formatDuration(usage.stageMs)}`);
  for (const spend of usage.quota ?? [])
    parts.push(`${formatPercent(spend.percent)} ${quotaWindowName(spend.windowMinutes)}`);
  return parts.join(" · ");
}

export function usageDetails(usage: ShownUsage): string {
  const lines = [
    ...(usage.durationMs !== undefined ? ["Total do pedido, somando todas as etapas."] : []),
    ...(usage.stageMs !== undefined ? ["Tempo de trabalho desta etapa, sem contar as pausas."] : []),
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
  if (!event || event.actor === "user" || event.metadata.liveAnswer) return null;
  const byRun = new Map((detail.stageUsage ?? []).map((usage) => [usage.stageRunId, usage]));
  const runId = event.metadata.stageRunId;
  if (
    event.kind === "stage_completed" ||
    event.kind === "review_report" ||
    (event.kind === "decision" && event.stage === "gpt_evaluate")
  ) {
    return stageUsage(detail, runId, byRun);
  }
  if (event.kind === "agent_message" || event.kind === "system_notice") {
    if (detail.job.status !== "running" && isLastReplyOfRequest(timeline, index)) {
      return requestTotal(detail, event.createdAt, byRun);
    }
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      const previous = timeline[cursor];
      if (previous?.metadata.note || previous?.metadata.liveAnswer) continue;
      if (!previous || previous.kind === "user_message") return null;
      if (previous.kind !== "stage_completed") continue;
      const previousRun = previous.metadata.stageRunId;
      return stageUsage(detail, previousRun, byRun);
    }
    return null;
  }
  if (event.kind === "approval_request") return requestTotal(detail, event.createdAt, byRun);
  return null;
}

function stageUsage(
  { stageRuns }: JobDetail,
  runId: JobDetail["timeline"][number]["metadata"][string],
  byRun: ReadonlyMap<string, JobTurnUsage>,
): ShownUsage | null {
  const usage = typeof runId === "string" ? byRun.get(runId) : undefined;
  if (!usage) return null;
  const last = stageRuns.findIndex((run) => run.id === runId);
  const run = stageRuns[last];
  if (!run?.completedAt) return usage;
  let stageMs = 0;
  for (let index = last; index >= 0; index -= 1) {
    const part = stageRuns[index];
    if (!part?.completedAt || part.stage !== run.stage || part.round !== run.round) break;
    if (index !== last && part.status === "completed") break;
    stageMs += Math.max(0, Date.parse(part.completedAt) - Date.parse(part.startedAt));
  }
  return { ...usage, stageMs };
}

function isLastReplyOfRequest(timeline: JobDetail["timeline"], index: number): boolean {
  for (const later of timeline.slice(index + 1)) {
    if (later.metadata.note || later.metadata.liveAnswer) continue;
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

export interface ProviderUsageBreakdown {
  providerId: AgentProviderId;
  stagesCount: number;
  durationMs: number;
  newTokens: number;
  cachedTokens: number;
  outputTokens: number;
  billedTokens: number;
  sharePercent: number;
  quota: JobQuotaSpend[];
}

export interface JobUsageBreakdown {
  totalDurationMs: number;
  activeWorkDurationMs: number;
  totalBilledTokens: number;
  totalCachedTokens: number;
  totalStages: number;
  providers: ProviderUsageBreakdown[];
}

function isProviderActor(actor: string): actor is AgentProviderId {
  return actor !== "user" && actor !== "system";
}

function addQuotaSpends(target: Map<number, number>, spends: readonly JobQuotaSpend[] | null): void {
  if (!spends) return;
  for (const spend of spends) {
    target.set(spend.windowMinutes, (target.get(spend.windowMinutes) ?? 0) + spend.percent);
  }
}

export interface UsageTaskScope {
  from: string | null;
  to: string | null;
  task: string | null;
}

export function buildJobUsageBreakdown(
  detail: JobDetail,
  scope: UsageTaskScope = { from: null, to: null, task: null },
): JobUsageBreakdown | null {
  const inScope = (at: string) => (scope.from === null || at >= scope.from) && (scope.to === null || at < scope.to);
  const scoped = scope.from !== null || scope.to !== null;
  const usageByRun = new Map((detail.stageUsage ?? []).map((usage) => [usage.stageRunId, usage]));
  const consumedUsageIds = new Set<string>();

  interface Bucket {
    providerId: AgentProviderId;
    stagesCount: number;
    durationMs: number;
    newTokens: number;
    cachedTokens: number;
    outputTokens: number;
    quotaMap: Map<number, number>;
  }

  const buckets = new Map<AgentProviderId, Bucket>();
  const ensureBucket = (providerId: AgentProviderId): Bucket => {
    const existing = buckets.get(providerId);
    if (existing) return existing;
    const created: Bucket = {
      providerId,
      stagesCount: 0,
      durationMs: 0,
      newTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      quotaMap: new Map<number, number>(),
    };
    buckets.set(providerId, created);
    return created;
  };

  let activeWorkDurationMs = 0;
  let totalStages = 0;
  let earliestStartMs = Number.POSITIVE_INFINITY;
  let latestEndMs = 0;

  for (const run of detail.stageRuns) {
    if (run.stage === "user_approval") continue;
    if (!inScope(run.startedAt)) continue;
    const usage = usageByRun.get(run.id);
    const providerId = usage?.providerId ?? (isProviderActor(run.actor) ? run.actor : null);
    if (!providerId) continue;

    const bucket = ensureBucket(providerId);
    bucket.stagesCount += 1;
    totalStages += 1;

    const startMs = Date.parse(run.startedAt);
    const endMs = run.completedAt ? Date.parse(run.completedAt) : Number.NaN;
    if (Number.isFinite(startMs)) {
      earliestStartMs = Math.min(earliestStartMs, startMs);
      if (Number.isFinite(endMs) && endMs >= startMs) {
        const delta = endMs - startMs;
        bucket.durationMs += delta;
        activeWorkDurationMs += delta;
        latestEndMs = Math.max(latestEndMs, endMs);
      }
    }

    if (usage) {
      consumedUsageIds.add(run.id);
      bucket.newTokens += usage.newTokens;
      bucket.cachedTokens += usage.cachedTokens;
      bucket.outputTokens += usage.outputTokens;
      addQuotaSpends(bucket.quotaMap, usage.quota);
    }
  }

  for (const usage of detail.stageUsage ?? []) {
    if (scoped || consumedUsageIds.has(usage.stageRunId)) continue;
    const bucket = ensureBucket(usage.providerId);
    bucket.newTokens += usage.newTokens;
    bucket.cachedTokens += usage.cachedTokens;
    bucket.outputTokens += usage.outputTokens;
    addQuotaSpends(bucket.quotaMap, usage.quota);
  }

  if (buckets.size === 0) return null;

  for (const approval of detail.approvals) {
    if (approval.resolvedAt && inScope(approval.resolvedAt)) {
      const resolvedMs = Date.parse(approval.resolvedAt);
      if (Number.isFinite(resolvedMs)) latestEndMs = Math.max(latestEndMs, resolvedMs);
    }
  }

  const rawProviders = [...buckets.values()].map((bucket) => ({
    providerId: bucket.providerId,
    stagesCount: bucket.stagesCount,
    durationMs: bucket.durationMs,
    newTokens: bucket.newTokens,
    cachedTokens: bucket.cachedTokens,
    outputTokens: bucket.outputTokens,
    billedTokens: bucket.newTokens + bucket.outputTokens,
    quota: [...bucket.quotaMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([windowMinutes, percent]) => ({ windowMinutes, percent: Math.round(percent * 10) / 10 })),
  }));

  const totalBilledTokens = rawProviders.reduce((sum, item) => sum + item.billedTokens, 0);
  const totalCachedTokens = rawProviders.reduce((sum, item) => sum + item.cachedTokens, 0);

  const providers: ProviderUsageBreakdown[] = rawProviders
    .sort((a, b) => b.billedTokens - a.billedTokens || b.durationMs - a.durationMs)
    .map((item) => {
      const sharePercent =
        totalBilledTokens > 0
          ? Math.round((item.billedTokens / totalBilledTokens) * 1000) / 10
          : activeWorkDurationMs > 0
            ? Math.round((item.durationMs / activeWorkDurationMs) * 1000) / 10
            : Math.round((100 / rawProviders.length) * 10) / 10;
      return { ...item, sharePercent };
    });

  const wallDurationMs =
    Number.isFinite(earliestStartMs) && latestEndMs >= earliestStartMs ? latestEndMs - earliestStartMs : 0;

  return {
    totalDurationMs: Math.max(wallDurationMs, activeWorkDurationMs),
    activeWorkDurationMs,
    totalBilledTokens,
    totalCachedTokens,
    totalStages,
    providers,
  };
}
