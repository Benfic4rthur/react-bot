import { randomUUID } from "node:crypto";
import { agentProviderDescriptor } from "@openbot/contracts/agent-providers";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AccountUsage,
  type AccountUsageLimit,
  type AccountUsageWindow,
  type AgentApproval,
  type AgentEvent,
  type AgentModelOption,
  type AgentProviderId,
  type AgentProviderStatus,
  type AgentReasoningEffort,
  type AgentRuntimeSnapshot,
  type AgentSummary,
  CONVERSATION_PLAN_ITEM_TYPE,
  CONVERSATION_SUBAGENTS_ITEM_TYPE,
  type ConversationPlan,
  DEFAULT_JOB_REASONING_EFFORT,
  type JobModelOption,
  jobProviderDisplayName,
  pickLatestProviderModel,
  ROUTINE_QUIET_ANSWER_ITEM_TYPE,
  usageQuotaForModel,
} from "@openbot/contracts/ipc";
import type {
  JobLiveAction,
  JobLiveActionKind,
  JobLiveTally,
  JobLiveTask,
  JobPermission,
  JobQuotaSpend,
  JobTurnUsage,
} from "@openbot/contracts/ipc-jobs";
import { splitAtSentence } from "@openbot/contracts/job-view";
import type { PhoneQuotaWindow } from "@openbot/contracts/phone-link";
import type { CauseCode } from "@openbot/telemetry";
import type { Effect } from "effect";
import type { FailureSignal } from "../backend/agent/failure-signal";
import { isUsageLimitDiagnostic } from "../backend/agent/provider-diagnostics";
import type { AgentService } from "../backend/agent-service";
import { runCauseEffect } from "../backend/effect-boundary";
import type { OpenBotLiveBridge, OpenBotTurnResult } from "../backend/jobs/job-executor";
import { describePermission } from "../backend/jobs/job-permission";
import { QuotaExhaustedError } from "../backend/jobs/job-quota-wait";
import { canConfineProcesses } from "../backend/process-confinement";
import type { AgentFolders } from "./agent-folders";
import {
  forcedQuotaNotice,
  QuotaWatch,
  quotaLowError,
  quotaNotice,
  quotaState,
  readPauseNote,
} from "./job-quota-watch";

export interface LiveBridgeAgentService
  extends Pick<
    AgentService,
    | "getRuntimeSnapshot"
    | "getUsage"
    | "getTurnUsage"
    | "listQueue"
    | "cancelQueuedMessage"
    | "sendQueuedMessage"
    | "interrupt"
    | "quotaReturned"
    | "deleteAgent"
    | "listModels"
    | "listAgents"
    | "updateAgent"
    | "readConversation"
    | "sendMessage"
    | "respondToApproval"
  > {
  getStatus(): { providers?: AgentProviderStatus[] | undefined };
  steerQueuedMessage(
    input: Parameters<AgentService["steerQueuedMessage"]>[0],
  ): Effect.Effect<void, { readonly cause: unknown }>;
  createAgentProfile(
    input: Parameters<AgentService["createAgentProfile"]>[0],
  ): Effect.Effect<AgentSummary, { readonly cause: unknown }>;
  on(event: "event", listener: (event: AgentEvent) => void): unknown;
  on(event: "failure", listener: (failure: FailureSignal) => void): unknown;
  off(event: "event", listener: (event: AgentEvent) => void): unknown;
  off(event: "failure", listener: (failure: FailureSignal) => void): unknown;
}

export type LiveBridgeAgentFolders = Pick<AgentFolders, "add" | "addTaskFolder">;

const LIVE_TURN_IDLE_TIMEOUT_MS = 15 * 60 * 1_000;
const POST_TURN_LIMIT_WAIT_MS = 150;
const USAGE_LOOKUP_TIMEOUT_MS = 1_500;
const QUOTA_LOOKUP_TIMEOUT_MS = 8_000;
const QUOTA_RESET_DRIFT_MS = 60_000;
const QUOTA_SETTLE_MS = 35_000;
const STOP_LIMIT_MS = 10_000;
const STOP_CHECK_MS = 200;
const LIVE_USAGE_INTERVAL_MS = 2_000;
const LIVE_ACTIVITY_LIMIT = 6;
const LIVE_ACTIVITY_MAX_CHARS = 20_000;
const CHECKLIST_BREAK = /(?<![-*+•]|\d[.)])\s+(?:(?:[-*+•]|\d{1,2}[.)])\s+)?(?=\[(?:\s|x|X|~|-|em andamento)\]\s)/gu;
const CHECKLIST_LINE = /^\s*(?:(?:[-*+•]|\d{1,2}[.)])\s+)?\[(\s|x|X|~|-|em andamento)\]\s+(.+)$/u;

const FIVE_HOURS_MINUTES = 300;
const WEEK_MINUTES = 10_080;
const RETURNED_BELOW_PERCENT = 95;
const FIRST_MILLISECOND_STAMP = 100_000_000_000;

interface QuotaReading {
  usedPercent: number;
  resetsAt: number | null;
}

async function readQuotaWindows(
  service: LiveBridgeAgentService,
  providerId: AgentProviderId,
  model: string | null,
): Promise<Map<number, QuotaReading> | null> {
  const usage = await withTimeout(runCauseEffect(service.getUsage()), QUOTA_LOOKUP_TIMEOUT_MS).catch(() => null);
  return usage ? usageWindows(usage, providerId, model) : null;
}

function usageWindows(
  usage: AccountUsage,
  providerId: AgentProviderId,
  model: string | null,
): Map<number, QuotaReading> | null {
  const limit = pickLimitForProvider(usage.limits, providerId);
  if (!limit || limit.readFailed) return null;
  const windows = new Map<number, QuotaReading>();
  for (const window of matchingGroupWindows(limit, model)) {
    if (window.windowDurationMins === null || windows.has(window.windowDurationMins)) continue;
    windows.set(window.windowDurationMins, { usedPercent: window.usedPercent, resetsAt: window.resetsAt });
  }
  return windows.size > 0 ? windows : null;
}

function quotaLeft(reading: QuotaReading | undefined): PhoneQuotaWindow | null {
  if (!reading) return null;
  const { usedPercent, resetsAt } = reading;
  const at = resetsAt !== null && resetsAt < FIRST_MILLISECOND_STAMP ? resetsAt * 1_000 : resetsAt;
  return {
    left: Math.max(0, Math.min(100, Math.round(100 - usedPercent))),
    renewsAt: at === null ? null : new Date(at).toISOString(),
  };
}

async function quotaCameBack(
  service: LiveBridgeAgentService,
  providerId: AgentProviderId,
  model: string | null,
  accountId: string | null,
): Promise<boolean> {
  const windows = await readQuotaWindows(service, providerId, model);
  if (!windows || [...windows.values()].some(({ usedPercent }) => usedPercent >= RETURNED_BELOW_PERCENT)) return false;
  await runCauseEffect(service.quotaReturned(providerId, accountId));
  return true;
}

function eventAgentId(event: AgentEvent): string | null {
  if ("agentId" in event && typeof event.agentId === "string") return event.agentId;
  if (event.type === "queue-changed") return event.snapshot.agentId;
  return null;
}

function quotaSpent(before: Map<number, QuotaReading>, after: Map<number, QuotaReading>): JobQuotaSpend[] {
  const spends: JobQuotaSpend[] = [];
  for (const [windowMinutes, earlier] of before) {
    const later = after.get(windowMinutes);
    if (!later) continue;
    const reset = later.resetsAt !== null && earlier.resetsAt !== null && later.resetsAt > earlier.resetsAt + 60_000;
    const percent = reset ? later.usedPercent : Math.max(0, later.usedPercent - earlier.usedPercent);
    spends.push({ windowMinutes, percent: Math.round(percent * 10) / 10 });
  }
  return spends.sort((a, b) => a.windowMinutes - b.windowMinutes);
}

function turnUsageTotals(
  service: LiveBridgeAgentService,
  providerId: AgentProviderId,
  agentId: string,
  turnIds: ReadonlySet<string>,
  since: string,
): JobTurnUsage | null {
  let newTokens = 0;
  let cachedTokens = 0;
  let outputTokens = 0;
  for (const turnId of turnIds) {
    for (const entry of service.getTurnUsage(agentId, turnId, since)) {
      newTokens += (entry.tokens.uncachedInput ?? 0) + (entry.tokens.cacheCreation ?? 0);
      cachedTokens += entry.tokens.cachedInput ?? 0;
      outputTokens += entry.tokens.output ?? 0;
    }
  }
  if (newTokens + cachedTokens + outputTokens === 0) return null;
  return { providerId, newTokens, cachedTokens, outputTokens, quota: null };
}

function readRuntimeContextTokens(snapshot: AgentRuntimeSnapshot | null, agentId: string): number {
  if (!snapshot) return 0;
  let best = 0;
  for (const list of [snapshot.contextStates, snapshot.threadContextStates]) {
    if (!list) continue;
    for (const entry of list) {
      if (entry.agentId !== agentId || !entry.usage) continue;
      if (Number.isFinite(entry.usage.usedTokens) && entry.usage.usedTokens > best) {
        best = Math.round(entry.usage.usedTokens);
      }
    }
  }
  return best;
}

function readRuntimePlanStep(
  snapshot: AgentRuntimeSnapshot | null,
  agentId: string,
): { current: number; total: number } | null {
  if (!snapshot?.planSteps) return null;
  const entry = snapshot.planSteps.find((step) => step.agentId === agentId && step.total > 0);
  return entry ? { current: entry.current, total: entry.total } : null;
}

const LIVE_TASK_LIMIT = 30;

function readLiveTasks(
  messages: ReadonlyArray<{ id: string; itemType?: string | null; plan?: ConversationPlan | null }>,
  seenMessageIds: ReadonlySet<string>,
): JobLiveTask[] | null {
  const plan = messages.findLast(
    (message) => message.itemType === CONVERSATION_PLAN_ITEM_TYPE && message.plan && !seenMessageIds.has(message.id),
  )?.plan;
  if (!plan || plan.steps.length < 2) return null;
  return plan.steps.slice(0, LIVE_TASK_LIMIT).map((step) => ({
    text: ((step.status === "inProgress" && step.activeText) || step.text).trim(),
    status: step.status,
  }));
}

function currentTaskHint(tasks: readonly JobLiveTask[] | null, total: number, current: number): string {
  const task = tasks?.[current - 1]?.text;
  return task ? `Tarefa ${current} de ${total}: ${task}` : `Tarefa ${current} de ${total}`;
}

function estimateActivityProgress(
  planStep: { current: number; total: number } | null,
  updates: readonly string[],
  summary: string,
  tasks: readonly JobLiveTask[] | null,
): { progressPercent: number | null; progressHint: string | null } {
  if (planStep && planStep.total > 0) {
    const ratio = Math.min(1, Math.max(0, planStep.current / planStep.total));
    const percent = Math.min(95, Math.max(10, Math.round(ratio * 92)));
    return {
      progressPercent: percent,
      progressHint: currentTaskHint(tasks, planStep.total, planStep.current),
    };
  }
  const checklistDone = tasks?.filter((task) => task.status === "completed").length ?? 0;
  const checklistTotal = tasks?.length ?? 0;
  if (checklistTotal > 0) {
    const percent = Math.min(94, Math.max(10, Math.round((checklistDone / checklistTotal) * 90)));
    return {
      progressPercent: percent,
      progressHint: `${checklistDone} de ${checklistTotal} itens concluídos`,
    };
  }
  if (/\b(?:veredicto|decis[ãa]o|pronto para aprova[çc][ãa]o|parecer final|todos os \d+ testes)\b/iu.test(summary)) {
    return {
      progressPercent: 92,
      progressHint: "Fechando resumo final da etapa",
    };
  }
  if (updates.length > 0) {
    const percent = Math.min(86, 18 + updates.length * 14);
    return {
      progressPercent: percent,
      progressHint: `${updates.length} ${updates.length === 1 ? "marco concluído" : "marcos concluídos"}`,
    };
  }
  return { progressPercent: null, progressHint: null };
}

const TEST_COMMAND_PATTERN =
  /\b(test|tests|testes?|vitest|jest|pytest|mocha|spec|e2e|playwright|cypress|go test|cargo test|dotnet test|phpunit|rspec)\b/iu;

function liveActionKind(activity: string | undefined, detail: string): JobLiveActionKind | null {
  if (activity === "reading") return "reading";
  if (activity === "editing") return "editing";
  if (activity === "searching" || activity === "browsing") return "searching";
  if (activity === "running") return TEST_COMMAND_PATTERN.test(detail) ? "testing" : "running";
  if (activity === "reviewing") return "thinking";
  return null;
}

function isPromptEcho(text: string, prompt: string): boolean {
  const head = text.replace(/…$/u, "").replace(/\s+/gu, " ").trim().slice(0, 80);
  return head.length > 0 && prompt.replace(/\s+/gu, " ").includes(head);
}

function readRuntimeWorkText(snapshot: AgentRuntimeSnapshot | null, agentId: string): string {
  if (!snapshot) return "";
  const item = snapshot.work.find(
    (entry) => entry.agentId === agentId && (entry.status === "running" || entry.status === "starting"),
  );
  return item?.text?.trim() ?? "";
}

function compactActivityText(raw: string): string {
  const cleaned = raw
    .replace(/^#+\s*/gmu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return splitAtSentence(cleaned, LIVE_ACTIVITY_MAX_CHARS).head;
}

function formattedActivityText(raw: string): string {
  return splitAtSentence(raw.replace(/\n{3,}/gu, "\n\n").trim(), LIVE_ACTIVITY_MAX_CHARS).head;
}

function splitChecklist(raw: string): { note: string; tasks: JobLiveTask[] } {
  const notes: string[] = [];
  const tasks: JobLiveTask[] = [];
  for (const line of raw.replace(CHECKLIST_BREAK, "\n").split("\n")) {
    const [, mark = "", text = ""] = CHECKLIST_LINE.exec(line) ?? [];
    if (!text && /^\s*[-*+•]\s*$/u.test(line)) continue;
    if (!text) {
      notes.push(line);
      continue;
    }
    if (tasks.length === 0 && notes.at(-1)?.trimEnd().endsWith(":")) notes.pop();
    const status = /x/iu.test(mark) ? "completed" : mark.trim() ? "inProgress" : "pending";
    tasks.push({ text: compactActivityText(text), status });
  }
  return tasks.length < 2
    ? { note: raw, tasks: [] }
    : { note: notes.join("\n"), tasks: tasks.slice(0, LIVE_TASK_LIMIT) };
}

export function extractLiveActivity(
  messages: ReadonlyArray<{ id: string; author: string; text: string; itemType?: string | null }>,
  seenMessageIds: ReadonlySet<string>,
  fallbackDetail: string,
): { summary: string; updates: string[]; footprint: number; tasks: JobLiveTask[] | null } {
  const fresh = messages.filter(
    (message) => !seenMessageIds.has(message.id) && message.author === "assistant" && message.text.trim().length > 0,
  );
  let footprint = 0;
  for (const message of fresh) {
    footprint += message.text.length;
  }
  const visible = fresh.filter(
    (message) => !message.id.includes(":thought:") && message.itemType !== CONVERSATION_PLAN_ITEM_TYPE,
  );
  let tasks: JobLiveTask[] | null = null;
  const updates: string[] = [];
  for (const message of visible) {
    const { note, tasks: listed } = splitChecklist(message.text);
    if (listed.length > 0) tasks = listed;
    const line = formattedActivityText(note);
    if (!line) continue;
    if (updates.at(-1) !== line) updates.push(line);
  }
  const trimmedFallback = formattedActivityText(splitChecklist(fallbackDetail).note);
  const recent = updates.slice(-LIVE_ACTIVITY_LIMIT);
  const summary = recent.at(-1) ?? trimmedFallback;
  if (trimmedFallback && recent.length === 0) {
    return { summary: trimmedFallback, updates: [trimmedFallback], footprint, tasks };
  }
  return { summary, updates: recent, footprint, tasks };
}

function buildAvatarSeed(jobId: string, role: string, providerId: string): string {
  const sanitized = `${jobId}-${role}-${providerId}`
    .toLowerCase()
    .replace(/[^a-z0-9:-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 128);
  return sanitized.length > 0 ? sanitized : "tunabot-agent";
}

const EFFORT_RANK: Record<AgentReasoningEffort, number> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
  ultra: 7,
  persistent: 8,
};

function closestSupportedEffort(
  requested: AgentReasoningEffort,
  supported: readonly AgentReasoningEffort[],
): AgentReasoningEffort {
  const first = supported[0];
  if (!first || supported.includes(requested)) return requested;
  const target = EFFORT_RANK[requested];
  let best = first;
  let bestDistance = Math.abs(EFFORT_RANK[best] - target);
  for (const candidate of supported.slice(1)) {
    const distance = Math.abs(EFFORT_RANK[candidate] - target);
    if (distance < bestDistance || (distance === bestDistance && EFFORT_RANK[candidate] < EFFORT_RANK[best])) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function resolveRequestedRuntime(
  models: readonly AgentModelOption[],
  providerId: AgentProviderId,
  requestedModel: string | null | undefined,
  requestedEffort: AgentReasoningEffort | null | undefined,
  fallbackModelId?: string | null,
): { model?: string; reasoningEffort?: AgentReasoningEffort } {
  const providerModels = models.filter((entry) => entry.provider === providerId);
  const chosenModel = requestedModel
    ? providerModels.find((entry) => entry.id === requestedModel)
    : pickLatestProviderModel(providerId, providerModels);
  const referenceModel =
    chosenModel ?? (fallbackModelId ? providerModels.find((entry) => entry.id === fallbackModelId) : undefined);
  const model = chosenModel ? chosenModel.id : undefined;
  const effectiveEffort = requestedEffort ?? DEFAULT_JOB_REASONING_EFFORT;
  const reasoningEffort = referenceModel
    ? closestSupportedEffort(effectiveEffort, referenceModel.supportedReasoningEfforts)
    : effectiveEffort;
  return {
    ...(model ? { model } : {}),
    reasoningEffort,
  };
}

function toEpochMs(value: number): number {
  return value > 1e12 ? value : value * 1_000;
}

function formatResetCountdown(resetsAt: number | null, now = Date.now()): string | null {
  if (resetsAt === null || !Number.isFinite(resetsAt)) return null;
  const diffMs = toEpochMs(resetsAt) - now;
  if (diffMs <= 0) return null;
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) return `em ${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) return mins > 0 ? `em ${hours}h ${mins}m` : `em ${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `em ${days}d ${remHours}h` : `em ${days}d`;
}

function formatWindowLabel(minutes: number | null): string | null {
  if (minutes === null || minutes <= 0) return null;
  if (minutes < 60) return `janela de ${Math.round(minutes)} min`;
  const hours = Math.round(minutes / 60);
  if (hours === 5) return "janela de 5h";
  if (hours < 24) return `janela de ${hours}h`;
  const days = Math.round(hours / 24);
  return days === 7 ? "janela semanal" : `janela de ${days} dias`;
}

function alternativeProvidersText(providerId: AgentProviderId): string {
  if (providerId === "codex") return "Claude Code ou Antigravity";
  if (providerId === "claude") return "GPT (Codex) ou Antigravity";
  if (providerId === "antigravity") return "GPT (Codex) ou Claude Code";
  return "outro provedor";
}

function formatQuotaExhaustedMessage(
  providerId: AgentProviderId,
  label: string,
  windowLabel: string | null,
  resetsAt: number | null,
): string {
  const resetText = formatResetCountdown(resetsAt);
  const details = [windowLabel ? `${windowLabel} esgotada` : null, resetText ? `renova ${resetText}` : null]
    .filter((item): item is string => item !== null)
    .join("; ");
  const suffix = details.length > 0 ? ` (${details})` : "";
  const alternatives = alternativeProvidersText(providerId);
  return `Sem franquia disponível em ${label} no momento${suffix}. Troque este papel para ${alternatives} no painel Detalhes e clique em Retomar trabalho, ou aguarde a renovação.`;
}

function quotaExhausted(
  providerId: AgentProviderId,
  label: string,
  windowLabel: string | null,
  resetsAt: number | null,
): QuotaExhaustedError {
  return new QuotaExhaustedError(
    formatQuotaExhaustedMessage(providerId, label, windowLabel, resetsAt),
    resetsAt === null ? null : toEpochMs(resetsAt),
  );
}

function pickLimitForProvider(
  limits: readonly AccountUsageLimit[],
  providerId: AgentProviderId,
): AccountUsageLimit | null {
  const direct = limits.find((entry) => entry.id === providerId && !entry.accountId);
  if (direct) return direct;
  const byId = limits.find((entry) => entry.id === providerId || entry.id.startsWith(`${providerId}:`));
  if (byId) return byId;
  if (providerId === "codex") {
    return (
      limits.find((entry) => entry.id.toLowerCase().includes("codex") || entry.id.toLowerCase().includes("gpt")) ?? null
    );
  }
  return limits.find((entry) => entry.id.toLowerCase().includes(providerId)) ?? null;
}

function matchingGroupWindows(limit: AccountUsageLimit, model: string | null): AccountUsageWindow[] {
  if (!limit.groups || limit.groups.length === 0) {
    return [limit.primary, limit.secondary, limit.tertiary ?? null].filter(
      (window): window is AccountUsageWindow => window !== null,
    );
  }
  const hasNamedModels = limit.groups.some((group) => group.models.length > 0);
  if (model && hasNamedModels) {
    const matched = usageQuotaForModel(limit, model);
    if (matched && (matched.primary || matched.secondary)) {
      return [matched.primary, matched.secondary].filter((window): window is AccountUsageWindow => window !== null);
    }
  }
  let namePattern: RegExp | null = null;
  if (!model || /gemini/iu.test(model)) namePattern = /gemini/iu;
  else if (/claude/iu.test(model)) namePattern = /claude/iu;
  else if (/gpt|codex|\bo[134]\b/iu.test(model)) namePattern = /gpt|codex/iu;
  if (!namePattern) return [];
  const windows: AccountUsageWindow[] = [];
  for (const group of limit.groups) {
    if (!namePattern.test(group.name)) continue;
    if (group.primary) windows.push(group.primary);
    if (group.secondary) windows.push(group.secondary);
  }
  return windows;
}

function findExhaustedWindow(
  usage: AccountUsage | null,
  providerId: AgentProviderId,
  model: string | null,
  now = Date.now(),
): { windowLabel: string | null; resetsAt: number | null } | null {
  if (!usage || usage.limits.length === 0) return null;
  const limit = pickLimitForProvider(usage.limits, providerId);
  if (!limit || limit.readFailed) return null;
  const windows = matchingGroupWindows(limit, model);
  let chosen: AccountUsageWindow | null = null;
  for (const window of windows) {
    if (window.usedPercent < 100) continue;
    if (window.resetsAt !== null && toEpochMs(window.resetsAt) <= now) continue;
    if (!chosen) {
      chosen = window;
      continue;
    }
    if (
      window.resetsAt !== null &&
      (chosen.resetsAt === null || toEpochMs(window.resetsAt) > toEpochMs(chosen.resetsAt))
    ) {
      chosen = window;
    }
  }
  if (!chosen) return null;
  return {
    windowLabel: formatWindowLabel(chosen.windowDurationMins),
    resetsAt: chosen.resetsAt,
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

async function readExhaustedWindow(
  service: LiveBridgeAgentService,
  providerId: AgentProviderId,
  model: string | null,
  agentId: string | undefined,
  cachedUsage: AccountUsage | null,
): Promise<{ windowLabel: string | null; resetsAt: number | null } | null> {
  const fromCached = findExhaustedWindow(cachedUsage, providerId, model);
  if (fromCached) return fromCached;
  if (agentId) {
    const scoped = await withTimeout(runCauseEffect(service.getUsage(agentId)), USAGE_LOOKUP_TIMEOUT_MS);
    const fromScoped = findExhaustedWindow(scoped, providerId, model);
    if (fromScoped) return fromScoped;
  }
  const all = await withTimeout(runCauseEffect(service.getUsage()), USAGE_LOOKUP_TIMEOUT_MS);
  return findExhaustedWindow(all, providerId, model);
}

interface RuntimeUsageLimitMatch {
  limited: boolean;
  resetsAt: number | null;
  hasActiveTurn: boolean;
}

function isRuntimeSnapshotLimited(
  snapshot: AgentRuntimeSnapshot,
  service: LiveBridgeAgentService,
  providerId: AgentProviderId,
  model: string | null,
  agentId: string | undefined,
  accountId: string | undefined,
  now = Date.now(),
): RuntimeUsageLimitMatch {
  const hasActiveTurn = agentId ? snapshot.activeTurns.some((turn) => turn.agentId === agentId) : false;
  const isFutureOrUnknown = (resetsAt: number | null) => resetsAt === null || toEpochMs(resetsAt) > now;
  if (agentId) {
    const direct = snapshot.usageLimits?.find((entry) => entry.agentId === agentId);
    if (direct && isFutureOrUnknown(direct.resetsAt)) {
      return { limited: true, resetsAt: direct.resetsAt, hasActiveTurn };
    }
  }
  const modelMatch = snapshot.usageLimitedModels?.find(
    (entry) =>
      entry.provider === providerId &&
      (!model || !entry.model || entry.model === model) &&
      (!accountId || !entry.providerAccountId || entry.providerAccountId === accountId),
  );
  if (!modelMatch) {
    return { limited: false, resetsAt: null, hasActiveTurn };
  }
  let resetsAt: number | null = null;
  if (snapshot.usageLimits && snapshot.usageLimits.length > 0) {
    const matchingAgentIds = new Set(
      service
        .listAgents()
        .filter((agent) => agent.provider === providerId && (!model || agent.model === model))
        .map((agent) => agent.id),
    );
    const peer = snapshot.usageLimits.find((entry) => matchingAgentIds.has(entry.agentId));
    if (peer) resetsAt = peer.resetsAt;
  }
  return {
    limited: isFutureOrUnknown(resetsAt),
    resetsAt,
    hasActiveTurn,
  };
}

function readRuntimeUsageLimit(
  service: LiveBridgeAgentService,
  providerId: AgentProviderId,
  model: string | null,
  agentId: string | undefined,
  accountId: string | undefined,
): RuntimeUsageLimitMatch {
  try {
    return isRuntimeSnapshotLimited(service.getRuntimeSnapshot(), service, providerId, model, agentId, accountId);
  } catch {
    return { limited: false, resetsAt: null, hasActiveTurn: false };
  }
}

function listQueuedDeliveryIds(service: LiveBridgeAgentService, agentId: string): string[] | null {
  try {
    return service
      .listQueue(agentId)
      .deliveries.filter((delivery) => delivery.status === "queued")
      .map((delivery) => delivery.id);
  } catch {
    return null;
  }
}

export function isJobAgent(agent: Pick<AgentSummary, "description">): boolean {
  return /^Agente isolado \(.+, papel .+\) do trabalho /u.test(agent.description);
}

const ANSWER_ROLE = "resposta";

function agentLabel(label: string, role: string, jobId: string): string {
  return `Agente isolado (${label}, papel ${role}) do trabalho ${jobId} no projeto `;
}

function isWorking(service: LiveBridgeAgentService, agentId: string): boolean {
  return (
    service.getRuntimeSnapshot().activeTurns.some((turn) => turn.agentId === agentId) ||
    service.listQueue(agentId).deliveries.some(({ status }) => status === "starting" || status === "running")
  );
}

async function stopAgentWork(service: LiveBridgeAgentService, agentId: string): Promise<boolean> {
  const deadline = Date.now() + STOP_LIMIT_MS;
  let asked: string | null = null;
  while (isWorking(service, agentId)) {
    if (Date.now() >= deadline) return false;
    const turnId = service.getRuntimeSnapshot().activeTurns.find((turn) => turn.agentId === agentId)?.turnId;
    if (turnId && turnId !== asked) {
      asked = turnId;
      const stopped = runCauseEffect(service.interrupt(agentId, turnId, undefined, { dropsQueued: true }));
      stopped.catch(() => {
        asked = null;
      });
    }
    await new Promise((resolve) => setTimeout(resolve, STOP_CHECK_MS));
  }
  return true;
}

async function stopEarlierAgents(service: LiveBridgeAgentService, jobId: string, label: string): Promise<void> {
  const owner = `) do trabalho ${jobId} no projeto `;
  const answering = `, papel ${ANSWER_ROLE}${owner}`;
  for (const agent of service.listAgents()) {
    if (!isJobAgent(agent) || !agent.description.includes(owner) || agent.description.includes(answering)) continue;
    if (!isWorking(service, agent.id)) continue;
    if (!(await stopAgentWork(service, agent.id)))
      throw new Error(
        `Um agente deste trabalho ainda está trabalhando e não parou. Para dois agentes não mexerem nos mesmos arquivos, ${label} não começou. Espere um pouco e clique em Retomar trabalho.`,
      );
  }
}

async function steerIntoTurn(service: LiveBridgeAgentService, agentId: string, text: string): Promise<boolean> {
  const turnId = service.getRuntimeSnapshot().activeTurns.find((turn) => turn.agentId === agentId)?.turnId;
  if (!turnId) return false;
  const receipt = await runCauseEffect(service.sendQueuedMessage({ agentId, text }));
  const deliveryId = receipt.deliveries[0]?.id;
  if (!deliveryId) return false;
  try {
    await runCauseEffect(service.steerQueuedMessage({ agentId, deliveryId, expectedTurnId: turnId }));
    return true;
  } catch {
    await runCauseEffect(service.cancelQueuedMessage(agentId, deliveryId)).catch(() => undefined);
    return false;
  }
}

async function cleanupFailedTurn(
  service: LiveBridgeAgentService,
  agentId: string,
  sentDeliveryIds: readonly string[],
  deleteCreatedAgent: boolean,
): Promise<void> {
  const queued = listQueuedDeliveryIds(service, agentId);
  const toCancel = queued ?? [...sentDeliveryIds];
  for (const deliveryId of toCancel) {
    await runCauseEffect(service.cancelQueuedMessage(agentId, deliveryId)).catch(() => undefined);
  }
  const stopped = await stopAgentWork(service, agentId).catch(() => false);
  if (deleteCreatedAgent && stopped) {
    await runCauseEffect(service.deleteAgent(agentId)).catch(() => undefined);
  }
}

const NON_ANSWER_ITEM_TYPES = new Set<string>([
  "commentary",
  "question_prompt",
  "agent_attachment",
  CONVERSATION_PLAN_ITEM_TYPE,
  CONVERSATION_SUBAGENTS_ITEM_TYPE,
  ROUTINE_QUIET_ANSWER_ITEM_TYPE,
]);

function extractAssistantReply(
  messages: ReadonlyArray<{ id: string; author: string; text: string; itemType?: string | null }>,
  seenMessageIds: ReadonlySet<string>,
): string {
  const fresh = messages.filter(
    (message) => !seenMessageIds.has(message.id) && message.author === "assistant" && message.text.trim().length > 0,
  );
  if (fresh.length === 0) return "";
  const finalAnswers = fresh.filter((message) => message.itemType === "final_answer");
  if (finalAnswers.length > 0) {
    return finalAnswers.map((message) => message.text.trim()).join("\n\n");
  }
  const substantive = fresh.filter((message) => !message.itemType || !NON_ANSWER_ITEM_TYPES.has(message.itemType));
  const chosen = substantive.length > 0 ? substantive : fresh;
  return chosen.map((message) => message.text.trim()).join("\n\n");
}

interface TurnOutcome {
  status: "completed" | "failed" | "interrupted";
  lastErrorMessage: string | null;
  lastFailureCause: CauseCode | null;
  usageLimitReached: { resetsAt: number | null } | null;
  sawQueuedDelivery: boolean;
  latestUsage: AccountUsage | null;
}

export function createOpenBotLiveBridge(
  service: LiveBridgeAgentService,
  folders: LiveBridgeAgentFolders,
): OpenBotLiveBridge {
  const workers = new Map<string, string>();
  const permissions = new Map<string, AgentApproval["requestId"]>();
  const respond = (requestId: AgentApproval["requestId"], allow: boolean) =>
    runCauseEffect(service.respondToApproval({ requestId, decision: allow ? "accept" : "decline" })).then(
      () => true,
      () => false,
    );
  return {
    async answerPermission(permissionId, allow) {
      const requestId = permissions.get(permissionId);
      return requestId === undefined ? false : respond(requestId, allow);
    },
    async tellWorker(jobId, text) {
      const agentId = workers.get(jobId);
      return agentId ? steerIntoTurn(service, agentId, text) : false;
    },
    getProviderStatuses(): AgentProviderStatus[] {
      return service.getStatus().providers ?? [];
    },

    getAvailableModels(): JobModelOption[] {
      return service.listModels().map((model) => ({
        provider: model.provider,
        id: model.id,
        name: model.name,
        defaultReasoningEffort: model.defaultReasoningEffort,
        supportedReasoningEfforts: [...model.supportedReasoningEfforts],
        ...(model.listing ? { listing: model.listing } : {}),
      }));
    },

    async readQuotaLeft(providerId, model) {
      const windows = await readQuotaWindows(service, providerId, model);
      const fiveHours = quotaLeft(windows?.get(FIVE_HOURS_MINUTES));
      const week = quotaLeft(windows?.get(WEEK_MINUTES));
      return fiveHours || week ? { fiveHours, week } : null;
    },

    quotaCameBack: (providerId, model) => quotaCameBack(service, providerId, model, null),

    hasQuota(providerId, model) {
      return !readRuntimeUsageLimit(service, providerId, model ?? null, undefined, undefined).limited;
    },

    async runIsolatedProviderTurn(input): Promise<OpenBotTurnResult> {
      const providerStatuses = service.getStatus().providers ?? [];
      const status = providerStatuses.find((entry) => entry.id === input.providerId);
      const label = jobProviderDisplayName(input.providerId);
      if (!status || status.off || status.state !== "available") {
        throw new Error(
          `Provedor ${label} (${input.providerId}) indisponível no OpenBot (${status?.message ?? status?.state ?? "não configurado"}). Conecte o provedor em Provedores e Franquias ou escolha outro agente.`,
        );
      }

      const availableModels = service.listModels();
      const requiresWindowsConfinement =
        agentProviderDescriptor(input.providerId).workspaceEnforcement === "confined-process" ||
        (process.platform === "win32" && (input.providerId === "claude" || input.providerId === "codex"));
      if (input.protectedWorkspace && requiresWindowsConfinement && !canConfineProcesses())
        throw new Error(
          process.platform === "win32"
            ? `O agente ${label} (${input.providerId}) exige o isolador nativo do Windows (TunaBotConfine.exe), que não foi encontrado. Recompile ou reinstale o TunaBot para executar etapas protegidas com segurança.`
            : `O agente ${label} (${input.providerId}) exige isolamento de processo (sandbox-exec), que não está disponível neste sistema.`,
        );
      if (!input.disposable) await stopEarlierAgents(service, input.jobId, label);
      if (input.signal.aborted) throw new Error("aborted");
      const existingAgent = input.existingAgentId
        ? service.listAgents().find((agent) => agent.id === input.existingAgentId)
        : undefined;
      const runtime = resolveRequestedRuntime(
        availableModels,
        input.providerId,
        input.model,
        input.reasoningEffort,
        existingAgent?.model ?? null,
      );
      const effectiveModel = runtime.model ?? existingAgent?.model ?? null;
      const existingAccountId = existingAgent?.providerAccountId ?? undefined;

      const preflightLimit = readRuntimeUsageLimit(
        service,
        input.providerId,
        effectiveModel,
        existingAgent?.id,
        existingAccountId,
      );
      if (
        preflightLimit.limited &&
        !(await quotaCameBack(service, input.providerId, effectiveModel, existingAccountId ?? null))
      ) {
        const exhausted = await readExhaustedWindow(service, input.providerId, effectiveModel, existingAgent?.id, null);
        throw quotaExhausted(
          input.providerId,
          label,
          exhausted?.windowLabel ?? null,
          preflightLimit.resetsAt ?? exhausted?.resetsAt ?? null,
        );
      }

      const quotaBeforeAt = Date.now();
      const quotaBefore = await readQuotaWindows(service, input.providerId, effectiveModel);
      const quotaAtStart = input.disposable ? null : quotaState(quotaBefore);
      const lowAtStart = quotaAtStart && quotaAtStart.level !== "fine" ? quotaAtStart : null;
      const forced = input.ignoreLowQuota ? lowAtStart : null;
      if (!forced && lowAtStart?.level === "stop" && lowAtStart.left > 0)
        throw quotaLowError(input.providerId, lowAtStart, null);
      const startNotice = forced
        ? forcedQuotaNotice(forced)
        : lowAtStart?.level === "low"
          ? quotaNotice(lowAtStart)
          : null;
      const prompt = startNotice ? `${input.prompt}\n\n${startNotice}` : input.prompt;

      let agentId = existingAgent?.id;
      let agentAccountId = existingAccountId;
      let createdInThisCall = false;

      if (!agentId) {
        const shortJob = input.jobId.slice(0, 10);
        const agentName =
          `${label} · ${input.role} · ${input.projectName} · ${shortJob}`.slice(0, 48).trim() || "TunaBot";
        const agentDescription =
          `${agentLabel(label, input.disposable ? ANSWER_ROLE : input.role, input.jobId)}${input.projectName} (${input.projectPath}).`.slice(
            0,
            INPUT_LIMITS.agentDescription,
          );
        const created = await runCauseEffect(
          service.createAgentProfile({
            name: agentName,
            description: agentDescription,
            avatarSeed: buildAvatarSeed(input.jobId, input.role, input.providerId),
            avatarHue: null,
            provider: input.providerId,
            ...(runtime.model ? { model: runtime.model } : {}),
            ...(runtime.reasoningEffort ? { reasoningEffort: runtime.reasoningEffort } : {}),
          }),
        );
        agentId = created.id;
        agentAccountId = created.providerAccountId ?? undefined;
        createdInThisCall = true;
        try {
          if (input.protectedWorkspace)
            await runCauseEffect(
              service.updateAgent({
                agentId,
                access: "workspace",
                computerUse: false,
                allowAutomation: false,
                allowNewChat: false,
              }),
            );
          const folderChange = input.protectedWorkspace
            ? await folders.addTaskFolder(agentId, input.projectPath)
            : await folders.add(agentId, input.projectPath);
          if (folderChange.outcome === "refused") {
            throw new Error(
              `Não foi possível vincular a pasta "${input.projectPath}" ao agente ${label} (${folderChange.refusal}).`,
            );
          }
        } catch (error) {
          await cleanupFailedTurn(service, agentId, [], true);
          throw error;
        }
      } else if (existingAgent) {
        const nextModel = runtime.model && runtime.model !== existingAgent.model ? runtime.model : undefined;
        const nextEffort =
          runtime.reasoningEffort && runtime.reasoningEffort !== existingAgent.reasoningEffort
            ? runtime.reasoningEffort
            : undefined;
        if (nextModel || nextEffort) {
          await runCauseEffect(
            service.updateAgent({
              agentId,
              provider: input.providerId,
              ...(nextModel ? { model: nextModel } : {}),
              ...(nextEffort ? { reasoningEffort: nextEffort } : {}),
            }),
          );
        }
      }

      if (input.protectedWorkspace) {
        const actual = service.listAgents().find((agent) => agent.id === agentId);
        if (
          actual?.access !== "workspace" ||
          actual.provider !== input.providerId ||
          actual.additionalFolders?.length !== 1 ||
          actual.additionalFolders[0] !== input.projectPath
        )
          throw new Error("Não foi possível garantir o isolamento do agente na pasta da tarefa.");
      }
      const previousSnapshot = await runCauseEffect(service.readConversation(agentId));
      const seenMessageIds = new Set(previousSnapshot.messages.map((message) => message.id));
      const usageSince = new Date(Date.now() - 5_000).toISOString();
      const turnIds = new Set<string>();

      let cleanupWait = () => {};
      let markSentAndCheckHeld = () => {};
      let markObservedActivity = () => {};
      let observedContextTokens = 0;
      let latestProgressText = "";
      let observedPlanStep: { current: number; total: number } | null = null;
      let liveAction: JobLiveAction | null = null;
      const tally: JobLiveTally = { reads: 0, edits: 0, commands: 0, testRuns: 0, testFailures: 0 };
      let pendingTest = false;
      const trackAction = (activity: string | undefined, detail: string, error: string | undefined) => {
        const at = new Date().toISOString();
        if (activity === "reviewing") {
          if (pendingTest) {
            pendingTest = false;
            if (error?.trim()) tally.testFailures += 1;
          }
          liveAction = { kind: "thinking", detail: "Analisando o resultado", at };
          return;
        }
        const kind = liveActionKind(activity, detail);
        if (!kind) return;
        if (kind === "reading") tally.reads += 1;
        if (kind === "editing") tally.edits += 1;
        if (kind === "running") tally.commands += 1;
        if (kind === "testing") {
          tally.testRuns += 1;
          pendingTest = true;
        }
        liveAction = { kind, detail: compactActivityText(detail), at };
      };
      const activeAgentId = agentId;
      if (!input.disposable) workers.set(input.jobId, activeAgentId);
      const pauseForQuota = (error: QuotaExhaustedError) => {
        error.agentId = activeAgentId;
        return error;
      };
      let stopForQuota = (_error: QuotaExhaustedError) => {};
      const quotaWatch = input.disposable
        ? null
        : new QuotaWatch({
            startLevel: forced ? "fine" : (quotaAtStart?.level ?? "fine"),
            ignoreUntil: forced ? forced.resetsAt + QUOTA_RESET_DRIFT_MS : 0,
            read: () => readQuotaWindows(service, input.providerId, effectiveModel),
            deliver: (text) => steerIntoTurn(service, activeAgentId, text),
            onNotice: ({ level, left, week }, delivered) =>
              input.onQuotaNotice?.({ stopping: level === "stop", left, week, delivered }),
            stop: (state) => stopForQuota(quotaLowError(input.providerId, state, null)),
          });

      const updateRuntimeMetrics = (snapshot: AgentRuntimeSnapshot | null) => {
        const tokens = readRuntimeContextTokens(snapshot, activeAgentId);
        if (tokens > observedContextTokens) observedContextTokens = tokens;
        const workText = readRuntimeWorkText(snapshot, activeAgentId);
        if (workText) latestProgressText = workText;
        const planStep = readRuntimePlanStep(snapshot, activeAgentId);
        if (planStep) observedPlanStep = planStep;
      };

      const turnPromise = new Promise<TurnOutcome>((resolveTurn, rejectTurn) => {
        let settled = false;
        let sent = false;
        let turnStarted = false;
        let lastErrorMessage: string | null = null;
        let lastFailureCause: CauseCode | null = null;
        let usageLimitReached: { resetsAt: number | null } | null = null;
        let sawQueuedDelivery = false;
        let latestUsage: AccountUsage | null = null;
        let finishedStatus: "failed" | "interrupted" | null = null;
        let settleDelayTimer: ReturnType<typeof setTimeout> | null = null;

        const finish = (outcomeStatus: "completed" | "failed" | "interrupted") => {
          if (settled) return;
          settled = true;
          cleanup();
          resolveTurn({
            status: outcomeStatus,
            lastErrorMessage,
            lastFailureCause,
            usageLimitReached,
            sawQueuedDelivery,
            latestUsage,
          });
        };

        const fail = (error: Error) => {
          if (settled) return;
          settled = true;
          cleanup();
          rejectTurn(error);
        };

        const idleError = () =>
          new Error(
            `${label} ficou 15 minutos sem nenhuma atividade e a etapa foi encerrada. Clique em Retomar trabalho para tentar de novo.`,
          );
        let timer = setTimeout(() => fail(idleError()), LIVE_TURN_IDLE_TIMEOUT_MS);
        const waiting = new Map<AgentApproval["requestId"], JobPermission>();
        const reportPermissions = () => input.onPermissions?.([...waiting.values()]);
        const markActivity = () => {
          if (settled) return;
          clearTimeout(timer);
          if (waiting.size > 0) return;
          timer = setTimeout(() => fail(idleError()), LIVE_TURN_IDLE_TIMEOUT_MS);
        };
        markObservedActivity = markActivity;
        stopForQuota = (error) => fail(pauseForQuota(error));

        const onAbort = () => {
          fail(new Error("aborted"));
        };

        const onFailure = (failure: FailureSignal) => {
          if (failure.agentId && failure.agentId !== activeAgentId) return;
          if (!failure.agentId && failure.provider && failure.provider !== input.providerId) return;
          lastFailureCause = failure.causeCode;
        };

        const onEvent = (event: AgentEvent) => {
          if (event.type === "approval" && event.approval.agentId === activeAgentId) {
            const { requestId } = event.approval;
            if (input.disposable) {
              void respond(requestId, false);
              return;
            }
            const id = randomUUID();
            permissions.set(id, requestId);
            waiting.set(requestId, describePermission(id, label, event.approval));
            markActivity();
            reportPermissions();
            return;
          }
          if (event.type === "agent-input-resolved" && event.kind === "approval") {
            const answered = waiting.get(event.requestId);
            if (!answered) return;
            waiting.delete(event.requestId);
            permissions.delete(answered.id);
            markActivity();
            reportPermissions();
            return;
          }
          if (eventAgentId(event) === activeAgentId) markActivity();
          if (event.type === "runtime-snapshot") {
            updateRuntimeMetrics(event.snapshot);
            return;
          }
          if (event.type === "usage-changed") {
            latestUsage = event.usage;
            quotaWatch?.note(usageWindows(event.usage, input.providerId, effectiveModel));
            return;
          }
          if (event.type === "turn-started" && event.agentId === activeAgentId) {
            turnIds.add(event.turnId);
            turnStarted = true;
            return;
          }
          if (event.type === "queue-changed" && event.snapshot.agentId === activeAgentId) {
            if (event.snapshot.deliveries.some((delivery) => delivery.status === "queued")) {
              sawQueuedDelivery = true;
            }
            return;
          }
          if (
            event.type === "usage-limit-reached" &&
            (event.agentId === activeAgentId || event.provider === input.providerId)
          ) {
            usageLimitReached = { resetsAt: event.resetsAt };
            if (finishedStatus !== null) {
              finish(finishedStatus);
            } else if (sent && !turnStarted) {
              finish("interrupted");
            }
            return;
          }
          if (event.type === "error" && event.agentId === activeAgentId && event.message.trim().length > 0) {
            lastErrorMessage = event.message.trim();
            if (event.code === "delivery_start_failed" && !turnStarted) finish("failed");
            return;
          }
          if (event.type === "turn-progress" && event.agentId === activeAgentId) {
            const detail = event.detail.trim() || event.activity?.trim() || "";
            if (detail) {
              latestProgressText = detail;
            }
            trackAction(event.activity, event.detail.trim(), event.error);
            if (event.error?.trim()) {
              lastErrorMessage = event.error.trim();
            }
            return;
          }
          if (event.type === "turn-completed" && event.agentId === activeAgentId) {
            if (event.continues) return;
            if (event.status === "failed" || event.status === "interrupted") {
              if (finishedStatus !== null) return;
              const terminalStatus = event.status;
              finishedStatus = terminalStatus;
              if (usageLimitReached !== null) {
                finish(terminalStatus);
                return;
              }
              const shouldWaitForLimitEvent = terminalStatus === "interrupted" || lastFailureCause === "usage_limit";
              if (!shouldWaitForLimitEvent) {
                finish(terminalStatus);
                return;
              }
              settleDelayTimer = setTimeout(() => {
                finish(terminalStatus);
              }, POST_TURN_LIMIT_WAIT_MS);
            } else {
              finish("completed");
            }
          }
        };

        const cleanup = () => {
          quotaWatch?.end();
          clearTimeout(timer);
          for (const { id } of waiting.values()) permissions.delete(id);
          if (waiting.size > 0) {
            waiting.clear();
            reportPermissions();
          }
          if (settleDelayTimer !== null) {
            clearTimeout(settleDelayTimer);
            settleDelayTimer = null;
          }
          input.signal.removeEventListener("abort", onAbort);
          service.off("event", onEvent);
          service.off("failure", onFailure);
        };
        cleanupWait = cleanup;
        markSentAndCheckHeld = () => {
          sent = true;
          if (settled || turnStarted || finishedStatus !== null) return;
          const postSendLimit = readRuntimeUsageLimit(
            service,
            input.providerId,
            effectiveModel,
            activeAgentId,
            agentAccountId,
          );
          if (postSendLimit.limited && !postSendLimit.hasActiveTurn) {
            usageLimitReached = { resetsAt: postSendLimit.resetsAt };
            finish("interrupted");
          }
        };

        if (input.signal.aborted) {
          onAbort();
          return;
        }
        input.signal.addEventListener("abort", onAbort, { once: true });
        service.on("event", onEvent);
        service.on("failure", onFailure);
      });

      turnPromise.catch(() => undefined);
      let sentDeliveryIds: string[] = [];
      try {
        if (input.signal.aborted) throw new Error("aborted");
        const receipt = await runCauseEffect(
          service.sendMessage({
            agentId,
            text: prompt,
          }),
        );
        sentDeliveryIds = receipt.deliveries.map((delivery) => delivery.id);
        markSentAndCheckHeld();
      } catch (error) {
        cleanupWait();
        await cleanupFailedTurn(service, agentId, sentDeliveryIds, createdInThisCall);
        throw error;
      }

      const readUsage = (allowContextFallback: boolean): JobTurnUsage | null => {
        try {
          const recorded = turnUsageTotals(service, input.providerId, activeAgentId, turnIds, usageSince);
          if (recorded) return recorded;
          try {
            updateRuntimeMetrics(service.getRuntimeSnapshot());
          } catch {
            observedContextTokens = Math.max(0, observedContextTokens);
          }
          if (allowContextFallback && observedContextTokens > 0) {
            return {
              providerId: input.providerId,
              newTokens: observedContextTokens,
              cachedTokens: 0,
              outputTokens: 0,
              quota: null,
            };
          }
          return null;
        } catch {
          return null;
        }
      };
      let lastFootprint = 0;
      let lastActivitySignature = "";
      let pollingActivity = false;
      const pollLiveState = () => {
        const live = readUsage(true);
        if (live) input.onUsage?.(live);
        if (pollingActivity) return;
        pollingActivity = true;
        void runCauseEffect(service.readConversation(activeAgentId))
          .then((snapshot) => {
            const extracted = extractLiveActivity(
              snapshot.messages,
              seenMessageIds,
              isPromptEcho(latestProgressText, prompt) ? "" : latestProgressText,
            );
            if (extracted.footprint > lastFootprint) {
              lastFootprint = extracted.footprint;
              markObservedActivity();
            }
            const tasks = readLiveTasks(snapshot.messages, seenMessageIds) ?? extracted.tasks;
            const estimate = estimateActivityProgress(observedPlanStep, extracted.updates, extracted.summary, tasks);
            const taskSignature = tasks?.map((task) => `${task.status}:${task.text}`).join("\u0001") ?? "";
            const milestoneSignature = observedPlanStep ? `${observedPlanStep.current}/${observedPlanStep.total}` : "";
            const action: JobLiveAction | null = liveAction;
            const actionSignature = `${milestoneSignature}|${action ? `${action.kind}:${action.detail}:${JSON.stringify(tally)}` : ""}`;
            const signature = `${extracted.summary}\u0000${extracted.updates.join("\u0001")}\u0000${estimate.progressPercent ?? ""}\u0000${estimate.progressHint ?? ""}\u0000${taskSignature}\u0000${actionSignature}`;
            if (
              (extracted.summary || estimate.progressPercent !== null || action) &&
              signature !== lastActivitySignature
            ) {
              lastActivitySignature = signature;
              input.onActivity?.({
                summary: extracted.summary || (tasks ? "" : (estimate.progressHint ?? "")),
                updates: extracted.updates,
                updatedAt: new Date().toISOString(),
                progressPercent: estimate.progressPercent,
                progressHint: estimate.progressHint,
                tasks,
                current: action,
                tally: { ...tally },
                milestone: observedPlanStep?.current ?? null,
              });
            }
          })
          .catch(() => undefined)
          .finally(() => {
            pollingActivity = false;
          });
      };
      const liveTimer = setInterval(pollLiveState, LIVE_USAGE_INTERVAL_MS);

      let outcome: TurnOutcome;
      try {
        outcome = await turnPromise;
      } catch (error) {
        const keepsAgent = error instanceof QuotaExhaustedError;
        await cleanupFailedTurn(service, agentId, sentDeliveryIds, createdInThisCall && !keepsAgent);
        throw error;
      } finally {
        clearInterval(liveTimer);
      }

      if (outcome.status === "failed" || outcome.status === "interrupted") {
        const runtimeLimit = readRuntimeUsageLimit(service, input.providerId, effectiveModel, agentId, agentAccountId);
        const queuedNow = listQueuedDeliveryIds(service, agentId);
        const hasQueuedDelivery = outcome.sawQueuedDelivery || (queuedNow !== null && queuedNow.length > 0);
        let isUsageLimit =
          outcome.usageLimitReached !== null ||
          runtimeLimit.limited ||
          outcome.lastFailureCause === "usage_limit" ||
          (outcome.lastErrorMessage !== null && isUsageLimitDiagnostic(outcome.lastErrorMessage));

        const exhausted =
          isUsageLimit || (outcome.status === "interrupted" && hasQueuedDelivery)
            ? await readExhaustedWindow(service, input.providerId, effectiveModel, agentId, outcome.latestUsage)
            : null;
        if (!isUsageLimit && outcome.status === "interrupted" && hasQueuedDelivery && exhausted !== null) {
          isUsageLimit = true;
        }

        const keepsAgent = isUsageLimit && !input.disposable;
        await cleanupFailedTurn(service, agentId, sentDeliveryIds, createdInThisCall && !keepsAgent);

        if (isUsageLimit) {
          const resetsAt = outcome.usageLimitReached?.resetsAt ?? runtimeLimit.resetsAt ?? exhausted?.resetsAt ?? null;
          throw pauseForQuota(quotaExhausted(input.providerId, label, exhausted?.windowLabel ?? null, resetsAt));
        }

        if (outcome.lastFailureCause === "rate_limit") {
          const alternatives = alternativeProvidersText(input.providerId);
          throw new Error(
            `Limite temporário de requisições atingido em ${label}. Aguarde alguns instantes e clique em Retomar trabalho, ou troque este papel para ${alternatives} no painel Detalhes.`,
          );
        }

        if (outcome.status === "interrupted") {
          throw new Error(
            outcome.lastErrorMessage
              ? `A execução de ${label} foi interrompida antes de concluir: ${outcome.lastErrorMessage}`
              : `A execução de ${label} foi interrompida antes de concluir. Tente retomar o trabalho ou trocar o agente no painel Detalhes.`,
          );
        }

        throw new Error(
          outcome.lastErrorMessage
            ? `Falha ao executar ${label}: ${outcome.lastErrorMessage}`
            : `Falha ao executar ${label} sem detalhes retornados pelo provedor.`,
        );
      }

      const updatedSnapshot = await runCauseEffect(service.readConversation(agentId));
      const replyText = extractAssistantReply(updatedSnapshot.messages, seenMessageIds);
      const lowQuota = quotaWatch?.state ?? lowAtStart;
      const pauseNote = lowQuota ? readPauseNote(replyText) : null;
      if (lowQuota && pauseNote !== null) {
        await cleanupFailedTurn(service, agentId, [], false);
        throw pauseForQuota(quotaLowError(input.providerId, lowQuota, pauseNote));
      }

      const quota = (async (): Promise<JobQuotaSpend[] | null> => {
        if (!quotaBefore) return null;
        const wait = quotaBeforeAt + QUOTA_SETTLE_MS - Date.now();
        if (wait > 0) await new Promise((resolveWait) => setTimeout(resolveWait, wait));
        const quotaAfter = await readQuotaWindows(service, input.providerId, effectiveModel);
        return quotaAfter ? quotaSpent(quotaBefore, quotaAfter) : null;
      })();

      const usage = readUsage(true);
      if (input.disposable && createdInThisCall) await cleanupFailedTurn(service, agentId, [], true);

      return {
        agentId,
        replyText: replyText || `Etapa concluída por ${label}.`,
        usage,
        quota,
      };
    },
  };
}
