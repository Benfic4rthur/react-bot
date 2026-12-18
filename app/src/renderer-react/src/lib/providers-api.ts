import type {
  AccountUsage,
  AccountUsageGroup,
  AccountUsageLimit,
  AccountUsageWindow,
  AgentProviderId,
  AgentProviderStatus,
  AgentStatus,
  ApprovalAutomationPreference,
  DownloadableProviderId,
  ProviderRuntimeSnapshot,
} from "@openbot/contracts/ipc";

export type CoreProviderId = "codex" | "claude" | "antigravity";

export interface ProviderQuotaWindow {
  key: string;
  label: string;
  shortLabel: string;
  usedPercent: number;
  remainingPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
  resetText: string;
}

export interface ProviderQuotaSummary {
  id: CoreProviderId;
  role: "gpt" | "claude" | "antigravity";
  name: string;
  roleLabel: string;
  accentHex: string;
  state: AgentProviderStatus["state"] | "unknown";
  available: boolean;
  off: boolean;
  version: string | null;
  email: string | null;
  message: string | null;
  downloadable: boolean;
  primary: AccountUsageWindow | null;
  secondary: AccountUsageWindow | null;
  tertiary: AccountUsageWindow | null;
  groups: AccountUsageGroup[];
  windows: ProviderQuotaWindow[];
  ringWindows: ProviderQuotaWindow[];
  readFailed: boolean;
  remainingPercent: number | null;
}

export interface ProvidersLiveUpdate {
  status?: AgentStatus;
  usage?: AccountUsage;
  reloadUsage?: boolean;
  reloadStatus?: boolean;
}

export interface ProvidersBridgeApi {
  getStatus(): Promise<AgentStatus | null>;
  getUsage(): Promise<AccountUsage | null>;
  refreshProviders(): Promise<AgentStatus | null>;
  connectProvider(provider: CoreProviderId): Promise<AgentStatus | null>;
  setProviderOn(provider: CoreProviderId, on: boolean): Promise<AgentStatus | null>;
  signOutProvider(provider: CoreProviderId): Promise<AgentStatus | null>;
  downloadRuntime(provider: DownloadableProviderId): Promise<ProviderRuntimeSnapshot | null>;
  subscribe(listener: (update: ProvidersLiveUpdate) => void): () => void;
}

export interface OpenBotProvidersWindow {
  openbot?: {
    agent?: {
      getStatus?: () => Promise<AgentStatus>;
      getUsage?: (accountId?: string) => Promise<AccountUsage>;
      onEvent?: (
        listener: (event: { type?: string; status?: AgentStatus; usage?: AccountUsage }) => void,
      ) => () => void;
    };
    connectProvider?: (provider: AgentProviderId) => Promise<AgentStatus>;
    setProviderOn?: (input: { provider: AgentProviderId; on: boolean }) => Promise<AgentStatus>;
    signOutProvider?: (provider: AgentProviderId) => Promise<AgentStatus>;
    refreshAgentProviders?: (input?: { automatic: boolean }) => Promise<AgentStatus>;
    providerRuntimes?: {
      getStatus?: () => Promise<ProviderRuntimeSnapshot>;
      download?: (provider: DownloadableProviderId) => Promise<ProviderRuntimeSnapshot>;
      onEvent?: (listener: (snapshot: ProviderRuntimeSnapshot) => void) => () => void;
    };
    app?: {
      getApprovalAutomation?: () => Promise<ApprovalAutomationPreference>;
    };
  };
}

export const CORE_PROVIDERS: ReadonlyArray<{
  id: CoreProviderId;
  role: "gpt" | "claude" | "antigravity";
  name: string;
  roleLabel: string;
  accentHex: string;
  downloadable: boolean;
}> = [
  {
    id: "codex",
    role: "gpt",
    name: "GPT · Codex",
    roleLabel: "Coordenador e Planejador",
    accentHex: "#3b82f6",
    downloadable: true,
  },
  {
    id: "claude",
    role: "claude",
    name: "Claude Code",
    roleLabel: "Implementação e Testes",
    accentHex: "#a855f7",
    downloadable: true,
  },
  {
    id: "antigravity",
    role: "antigravity",
    name: "Antigravity",
    roleLabel: "Revisão e Regressões",
    accentHex: "#2dd4bf",
    downloadable: false,
  },
] as const;

export function resolveDesktopProvidersApi(): ProvidersBridgeApi {
  const host: OpenBotProvidersWindow = window;

  return {
    async getStatus() {
      const fn = host.openbot?.agent?.getStatus;
      if (!fn) return null;
      return fn().catch(() => null);
    },
    async getUsage() {
      const fn = host.openbot?.agent?.getUsage;
      if (!fn) return null;
      return fn().catch(() => null);
    },
    async refreshProviders() {
      const fn = host.openbot?.refreshAgentProviders;
      if (!fn) return null;
      return fn({ automatic: false }).catch(() => null);
    },
    async connectProvider(provider) {
      const fn = host.openbot?.connectProvider;
      if (!fn) return null;
      return fn(provider);
    },
    async setProviderOn(provider, on) {
      const fn = host.openbot?.setProviderOn;
      if (!fn) return null;
      return fn({ provider, on });
    },
    async signOutProvider(provider) {
      const fn = host.openbot?.signOutProvider;
      if (!fn) return null;
      return fn(provider);
    },
    async downloadRuntime(provider) {
      const fn = host.openbot?.providerRuntimes?.download;
      if (!fn) return null;
      return fn(provider);
    },
    subscribe(listener) {
      const unsubs: Array<() => void> = [];
      const agentOnEvent = host.openbot?.agent?.onEvent;
      if (agentOnEvent) {
        unsubs.push(
          agentOnEvent((event) => {
            if (event.type === "status") {
              listener({ status: event.status, reloadUsage: true });
            } else if (event.type === "usage-changed") {
              listener({ usage: event.usage });
            } else if (event.type === "provider-accounts-changed" || event.type === "usage-credits-changed") {
              listener({ reloadStatus: true, reloadUsage: true });
            }
          }),
        );
      }
      const rtOnEvent = host.openbot?.providerRuntimes?.onEvent;
      if (rtOnEvent) {
        unsubs.push(rtOnEvent(() => listener({ reloadStatus: true, reloadUsage: true })));
      }
      return () => {
        for (const unsub of unsubs) unsub();
      };
    },
  };
}

export function mergeAccountUsage(current: AccountUsage | null, incoming: AccountUsage): AccountUsage {
  if (!current) return incoming;
  const merged = [...current.limits];
  for (const limit of incoming.limits) {
    const idx = merged.findIndex((item) => item.id === limit.id && item.accountId === limit.accountId);
    if (idx >= 0) {
      merged[idx] = limit;
    } else {
      merged.push(limit);
    }
  }
  return {
    ...current,
    ...incoming,
    limits: merged,
  };
}

export function buildProviderQuotaSummaries(
  status: AgentStatus | null,
  usage: AccountUsage | null,
): ProviderQuotaSummary[] {
  const providerList = status?.providers ?? [];
  const limits = usage?.limits ?? [];

  return CORE_PROVIDERS.map((meta) => {
    const found = providerList.find((entry) => entry.id === meta.id);
    const limit = pickLimitForProvider(limits, meta.id);
    const primary = limit?.primary ?? null;
    const secondary = limit?.secondary ?? null;
    const tertiary = limit?.tertiary ?? null;
    const groups = (limit?.groups ?? []).filter((group) => !isHiddenProviderGroup(meta.id, group));

    const windows = buildDisplayWindows(limit, groups);
    const ringWindows = buildRingWindows(windows, meta.id);
    const remainingSource = ringWindows.length > 0 ? ringWindows : windows;
    const remainingPercent =
      remainingSource.length > 0 ? Math.min(...remainingSource.map((window) => window.remainingPercent)) : null;

    return {
      id: meta.id,
      role: meta.role,
      name: meta.name,
      roleLabel: meta.roleLabel,
      accentHex: meta.accentHex,
      state: found?.state ?? "unknown",
      available: Boolean(found && !found.off && found.state === "available"),
      off: Boolean(found?.off),
      version: found?.version ?? null,
      email: found?.email ?? null,
      message: found?.message ?? null,
      downloadable: meta.downloadable,
      primary,
      secondary,
      tertiary,
      groups,
      windows,
      ringWindows,
      readFailed: Boolean(limit?.readFailed),
      remainingPercent,
    };
  });
}

function toDisplayWindow(
  key: string,
  window: AccountUsageWindow,
  overrideLabel?: { label: string; shortLabel: string },
): ProviderQuotaWindow {
  const used = Math.max(0, Math.min(100, window.usedPercent));
  const remaining = Math.max(0, Math.min(100, Math.round(100 - used)));
  const durationLabel = formatWindowDuration(window.windowDurationMins);
  const shortDuration = formatShortWindowDuration(window.windowDurationMins);
  return {
    key,
    label: overrideLabel?.label ?? durationLabel,
    shortLabel: overrideLabel?.shortLabel ?? shortDuration,
    usedPercent: used,
    remainingPercent: remaining,
    windowDurationMins: window.windowDurationMins,
    resetsAt: window.resetsAt,
    resetText: formatResetCountdown(window.resetsAt),
  };
}

function isHiddenProviderGroup(providerId: CoreProviderId, group: AccountUsageGroup): boolean {
  if (providerId !== "antigravity") return false;
  if (/gemini/iu.test(group.name)) return false;
  if (/claude|gpt/iu.test(group.name)) return true;
  return (
    Array.isArray(group.models) &&
    group.models.length > 0 &&
    group.models.every((model) => /claude|gpt/iu.test(model) && !/gemini/iu.test(model))
  );
}

function buildDisplayWindows(
  limit: AccountUsageLimit | null,
  visibleGroups: readonly AccountUsageGroup[],
): ProviderQuotaWindow[] {
  if (!limit) return [];
  const list: ProviderQuotaWindow[] = [];

  if (limit.groups && limit.groups.length > 0) {
    for (const group of visibleGroups) {
      if (group.primary) {
        const shortDuration = formatShortWindowDuration(group.primary.windowDurationMins);
        const suffix = group.secondary ? ` · ${shortDuration}` : "";
        list.push(
          toDisplayWindow(`group:${group.name}:primary`, group.primary, {
            label: `${group.name}${suffix}`,
            shortLabel: group.secondary ? `${group.name} (${shortDuration})` : group.name,
          }),
        );
      }
      if (group.secondary) {
        const shortDuration = formatShortWindowDuration(group.secondary.windowDurationMins);
        list.push(
          toDisplayWindow(`group:${group.name}:secondary`, group.secondary, {
            label: `${group.name} · ${shortDuration}`,
            shortLabel: `${group.name} (${shortDuration})`,
          }),
        );
      }
    }
    return list;
  }

  if (limit.primary) list.push(toDisplayWindow("primary", limit.primary));
  if (limit.secondary) list.push(toDisplayWindow("secondary", limit.secondary));
  if (limit.tertiary) list.push(toDisplayWindow("tertiary", limit.tertiary));
  return list;
}

function buildRingWindows(windows: readonly ProviderQuotaWindow[], provider: CoreProviderId): ProviderQuotaWindow[] {
  if (provider === "antigravity") {
    const gemini = windows.filter((entry) => /gemini/i.test(entry.shortLabel));
    if (gemini.length) {
      return gemini.sort((a, b) => (a.windowDurationMins ?? 0) - (b.windowDurationMins ?? 0)).slice(0, 2);
    }
  }
  if (windows.length <= 2) return [...windows];
  return [...windows].sort((a, b) => a.remainingPercent - b.remainingPercent).slice(0, 2);
}

export function windowRingCaption(window: Pick<ProviderQuotaWindow, "windowDurationMins" | "shortLabel">): string {
  const mins = window.windowDurationMins;
  if (mins !== null && mins > 0) {
    if (mins < 60) return `${Math.round(mins)}m`;
    if (mins <= 60 * 12) return `${Math.round(mins / 60)}h`;
    if (mins >= 60 * 24 * 6) return "Sem";
    if (mins >= 60 * 24) return `${Math.round(mins / (60 * 24))}d`;
  }
  if (/semanal|week/iu.test(window.shortLabel)) return "Sem";
  return window.shortLabel.slice(0, 6);
}

function pickLimitForProvider(
  limits: readonly AccountUsageLimit[],
  providerId: CoreProviderId,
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

export function formatWindowDuration(minutes: number | null): string {
  if (!minutes || minutes <= 0) return "Janela atual";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours === 5) return "Sessão (5h)";
  if (hours < 24) return `Janela ${hours}h`;
  const days = Math.round(hours / 24);
  return days === 7 ? "Semanal (7d)" : `${days} dias`;
}

export function formatShortWindowDuration(minutes: number | null): string {
  if (!minutes || minutes <= 0) return "Atual";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  return days === 7 ? "Semanal" : `${days}d`;
}

export function formatResetCountdown(resetsAt: number | null): string {
  if (!resetsAt) return "";
  const ms = resetsAt > 1e12 ? resetsAt : resetsAt * 1000;
  const diffMs = ms - Date.now();
  if (diffMs <= 0) return "renovando";
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) return `em ${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) return mins > 0 ? `em ${hours}h ${mins}m` : `em ${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `em ${days}d ${remHours}h` : `em ${days}d`;
}

export function quotaToneColor(remainingPercent: number, fallbackHex: string): string {
  if (remainingPercent <= 5) return "#f43f5e";
  if (remainingPercent <= 20) return "#f59e0b";
  return fallbackHex;
}

export function providerStateLabel(summary: ProviderQuotaSummary) {
  if (summary.off) return "Desativado";
  switch (summary.state) {
    case "available":
      return "Conectado";
    case "sign-in-required":
      return "Fazer login";
    case "not-installed":
      return "CLI não instalado";
    case "checking":
      return "Verificando";
    case "outdated":
      return "Atualizar CLI";
    case "error":
      return "Erro de conexão";
    default:
      return "Não configurado";
  }
}
