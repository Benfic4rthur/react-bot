import type { AgentProviderId } from "@openbot/contracts/ipc";
import type { JobDetail } from "@openbot/contracts/ipc-jobs";
import { BarChart3, Clock, Cpu, Gauge } from "lucide-react";
import { providerLabel } from "../lib/stage-meta";
import {
  buildJobUsageBreakdown,
  formatDuration,
  formatPercent,
  formatTokens,
  quotaWindowName,
  type UsageTaskScope,
} from "../lib/usage-format";
import { AgentAvatar } from "./AgentAvatar";

const PROVIDER_BAR_COLOR: Readonly<Partial<Record<AgentProviderId, string>>> = {
  codex: "bg-sky-400",
  claude: "bg-violet-400",
  antigravity: "bg-teal-400",
};

const PROVIDER_DOT_COLOR: Readonly<Partial<Record<AgentProviderId, string>>> = {
  codex: "bg-sky-400",
  claude: "bg-violet-400",
  antigravity: "bg-teal-400",
};

function barColor(providerId: AgentProviderId): string {
  return PROVIDER_BAR_COLOR[providerId] ?? "bg-amber-400";
}

function dotColor(providerId: AgentProviderId): string {
  return PROVIDER_DOT_COLOR[providerId] ?? "bg-amber-400";
}

export function usageTaskScopes(detail: JobDetail): {
  closedBy: Map<string, UsageTaskScope>;
  current: UsageTaskScope;
} {
  const closedBy = new Map<string, UsageTaskScope>();
  let current: UsageTaskScope = { from: null, to: null, task: null };
  for (const event of detail.timeline) {
    if (event.kind !== "decision" || event.metadata.followUp !== true) continue;
    closedBy.set(event.id, { ...current, to: event.createdAt });
    const task = event.metadata.task;
    current = { from: event.createdAt, to: null, task: typeof task === "string" ? task : null };
  }
  return { closedBy, current };
}

function quotaExplanation(spends: readonly { windowMinutes: number; percent: number }[]): string | null {
  const over = spends.find((spend) => spend.percent > 100);
  if (!over) return null;
  const times = Math.round((over.percent / 100) * 10) / 10;
  return `Soma de todo o uso nesta tarefa: ${formatPercent(over.percent)} equivale a ${times.toLocaleString("pt-BR")} franquias inteiras ${quotaWindowName(over.windowMinutes)}.`;
}

export function JobUsageSummaryCard({ detail, scope }: { detail: JobDetail; scope?: UsageTaskScope }) {
  const breakdown = buildJobUsageBreakdown(detail, scope);
  if (!breakdown) return null;

  const hasTokens = breakdown.totalBilledTokens > 0;
  const agentTimeMs = breakdown.activeWorkDurationMs > 0 ? breakdown.activeWorkDurationMs : breakdown.totalDurationMs;
  const showWallSubtext = breakdown.totalDurationMs - agentTimeMs >= 60_000;
  const taskText = scope?.task?.replace(/\s+/gu, " ").trim() ?? "";

  return (
    <section
      aria-label="Resumo de consumo e tempo"
      className="rounded-2xl border border-white/[0.08] bg-[#15171c] p-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-teal-300" />
          <h3 className="text-sm font-semibold text-zinc-100">Resumo desta tarefa</h3>
        </div>
        <span className="text-[11px] text-zinc-400">
          {breakdown.totalStages} {breakdown.totalStages === 1 ? "etapa" : "etapas"} · {breakdown.providers.length}{" "}
          {breakdown.providers.length === 1 ? "agente" : "agentes"}
        </span>
      </div>

      {taskText && (
        <p title={taskText} className="mt-1 truncate text-[11px] text-zinc-400">
          Pedido: {taskText}
        </p>
      )}

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-xl border border-white/[0.06] bg-[#111216] px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Clock className="h-3.5 w-3.5 text-sky-300" />
            <span>Tempo dos agentes trabalhando</span>
          </div>
          <p className="mt-1 text-sm font-semibold tabular-nums text-zinc-100">
            {agentTimeMs > 0 ? formatDuration(agentTimeMs) : "—"}
          </p>
          {showWallSubtext && (
            <p
              title="Inclui o tempo esperando sua aprovação ou com o app fechado."
              className="mt-0.5 text-[10px] text-zinc-500"
            >
              Do pedido à entrega: {formatDuration(breakdown.totalDurationMs)}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.06] bg-[#111216] px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Cpu className="h-3.5 w-3.5 text-violet-300" />
            <span>Total de tokens</span>
          </div>
          <p className="mt-1 text-sm font-semibold tabular-nums text-zinc-100">
            {hasTokens ? formatTokens(breakdown.totalBilledTokens) : "Sem contagem"}
          </p>
          {breakdown.totalCachedTokens > 0 && (
            <p className="mt-0.5 text-[10px] text-zinc-500">+ {formatTokens(breakdown.totalCachedTokens)} em cache</p>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.06] bg-[#111216] px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Gauge className="h-3.5 w-3.5 text-teal-300" />
            <span>Distribuição por agente</span>
          </div>
          <div
            role="img"
            aria-label="Distribuição proporcional de consumo por agente"
            className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06]"
          >
            {breakdown.providers.map((item) => (
              <div
                key={item.providerId}
                style={{ width: `${Math.max(4, item.sharePercent)}%` }}
                title={`${providerLabel(item.providerId)}: ${Math.round(item.sharePercent)}%`}
                className={`${barColor(item.providerId)} transition-all`}
              />
            ))}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-zinc-400">
            {breakdown.providers.map((item) => (
              <span key={item.providerId} className="inline-flex items-center gap-1">
                <span className={`h-1.5 w-1.5 rounded-full ${dotColor(item.providerId)}`} />
                {providerLabel(item.providerId)} {Math.round(item.sharePercent)}%
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {breakdown.providers.map((item) => {
          const quotaText =
            item.quota.length > 0
              ? item.quota
                  .map((spend) => `${formatPercent(spend.percent)} ${quotaWindowName(spend.windowMinutes)}`)
                  .join(" · ")
              : null;
          return (
            <div key={item.providerId} className="rounded-xl border border-white/[0.06] bg-[#111216] px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AgentAvatar agent={item.providerId} size={22} />
                  <span className="font-medium text-zinc-100">{providerLabel(item.providerId)}</span>
                  <span className="rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-400">
                    {item.stagesCount} {item.stagesCount === 1 ? "etapa" : "etapas"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 tabular-nums text-[11px] text-zinc-300">
                  {item.durationMs > 0 && <span>{formatDuration(item.durationMs)}</span>}
                  {item.billedTokens > 0 && (
                    <span
                      title={`Entrada nova: ${formatTokens(item.newTokens)}\nResposta: ${formatTokens(item.outputTokens)}\nCache: ${formatTokens(item.cachedTokens)}`}
                      className="font-medium text-zinc-100"
                    >
                      {formatTokens(item.billedTokens)}
                    </span>
                  )}
                  <span className="text-zinc-500">{Math.round(item.sharePercent)}%</span>
                </div>
              </div>

              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  style={{ width: `${Math.max(item.sharePercent > 0 ? 3 : 0, Math.min(100, item.sharePercent))}%` }}
                  className={`h-full rounded-full ${barColor(item.providerId)}`}
                />
              </div>

              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span title={quotaExplanation(item.quota) ?? undefined}>
                  {quotaText ? `Franquia: ${quotaText}` : "Franquia: sem variação registrada nesta conta"}
                </span>
                {item.cachedTokens > 0 && (
                  <span className="text-[10px] text-zinc-500">Cache: {formatTokens(item.cachedTokens)}</span>
                )}
              </div>
              {quotaExplanation(item.quota) && (
                <p className="mt-1 text-[10px] text-amber-200/80">{quotaExplanation(item.quota)}</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
