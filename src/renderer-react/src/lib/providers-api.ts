import type {
  AccountUsage,
  AccountUsageGroup,
  AccountUsageLimit,
  AccountUsageWindow,
  AgentProviderId,
  AgentProviderStatus,
  AgentStatus,
  DownloadableProviderId,
  ProviderRuntimeSnapshot,
} from "@openbot/contracts/ipc";

export type CoreProviderId = "codex" | "claude" | "antigravity";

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
  readFailed: boolean;
  remainingPercent: number | null;
}

export interface ProvidersBridgeApi {
  getStatus(): Promise<AgentStatus | null>;
  getUsage(): Promise<AccountUsage | null>;
  refreshProviders(): Promise<AgentStatus | null>;
  connectProvider(provider: CoreProviderId): Promise<AgentStatus | null>;
  setProviderOn(provider: CoreProviderId, on: boolean): Promise<AgentStatus | null>;
  signOutProvider(provider: CoreProviderId): Promise<AgentStatus | null>;
  downloadRuntime(provider: DownloadableProviderId): Promise<ProviderRuntimeSnapshot | null>;
  subscribe(listener: () => void): () => void;
}

interface OpenBotExtendedWindow {
  openbot?: {
    agent?: {
      getStatus?: () => Promise<AgentStatus>;
      getUsage?: () => Promise<AccountUsage>;
      onEvent?: (listener: (event: { type?: string }) => void) => () => void;
    };
    connectProvider?: (provider: AgentProviderId) => Promise<AgentStatus>;
    setProviderOn?: (input: { provider: AgentProviderId; on: boolean }) => Promise<AgentStatus>;
    signOutProvider?: (provider: AgentProviderId) => Promise<AgentStatus>;
    refreshAgentProviders?: (input?: { automatic: boolean }) => Promise<AgentStatus>;
    providerRuntimes?: {
      download?: (provider: DownloadableProviderId) => Promise<ProviderRuntimeSnapshot>;
      onEvent?: (listener: () => void) => () => void;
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
  const host = window as unknown as OpenBotExtendedWindow;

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
            if (
              event.type === "status-changed" ||
              event.type === "usage-changed" ||
              event.type === "provider-accounts-reloaded"
            ) {
              listener();
            }
          }),
        );
      }
      const rtOnEvent = host.openbot?.providerRuntimes?.onEvent;
      if (rtOnEvent) {
        unsubs.push(rtOnEvent(listener));
      }
      return () => {
        for (const unsub of unsubs) unsub();
      };
    },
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
    const primary = limit?.primary ?? limit?.groups?.[0]?.primary ?? null;
    const secondary = limit?.secondary ?? limit?.groups?.[0]?.secondary ?? null;
    const tertiary = limit?.tertiary ?? null;
    const groups = limit?.groups ?? [];

    const usedCandidates: number[] = [];
    if (primary) usedCandidates.push(primary.usedPercent);
    if (secondary) usedCandidates.push(secondary.usedPercent);
    for (const group of groups) {
      if (group.primary) usedCandidates.push(group.primary.usedPercent);
    }

    const maxUsed = usedCandidates.length > 0 ? Math.max(...usedCandidates) : null;
    const remainingPercent =
      maxUsed === null ? null : Math.max(0, Math.min(100, Math.round(100 - maxUsed)));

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
      readFailed: Boolean(limit?.readFailed),
      remainingPercent,
    };
  });
}

function pickLimitForProvider(limits: readonly AccountUsageLimit[], providerId: CoreProviderId): AccountUsageLimit | null {
  const direct = limits.find((entry) => entry.id === providerId || entry.id.startsWith(`${providerId}:`));
  if (direct) return direct;
  if (providerId === "codex") {
    return limits.find((entry) => entry.id.toLowerCase().includes("codex") || entry.id.toLowerCase().includes("gpt")) ?? null;
  }
  return limits.find((entry) => entry.id.toLowerCase().includes(providerId)) ?? null;
}

export function formatWindowDuration(minutes: number | null): string {
  if (!minutes || minutes <= 0) return "Janela atual";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Janela ${hours}h`;
  const days = Math.round(hours / 24);
  return days === 7 ? "Semanal (7d)" : `${days} dias`;
}

export function formatResetCountdown(resetsAt: number | null): string {
  if (!resetsAt) return "";
  const ms = resetsAt > 1e12 ? resetsAt : resetsAt * 1000;
  const diffMs = ms - Date.now();
  if (diffMs <= 0) return "renovando";
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) return `renova em ${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) return mins > 0 ? `renova em ${hours}h ${mins}m` : `renova em ${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `renova em ${days}d ${remHours}h` : `renova em ${days}d`;
}

export function providerStateLabel(summary: ProviderQuotaSummary): string {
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
