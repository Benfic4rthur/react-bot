import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import type { PhoneAgentQuota } from "@openbot/contracts/phone-link";

const FRESH_MS = 60_000;

interface Entry {
  quota: PhoneAgentQuota | null;
  askedAt: number;
}

export class AgentQuotas {
  readonly #read: (providerId: AgentProviderId, model: string | null) => Promise<PhoneAgentQuota | null>;
  readonly #changed: () => void;
  readonly #entries = new Map<string, Entry>();

  constructor(
    read: (providerId: AgentProviderId, model: string | null) => Promise<PhoneAgentQuota | null>,
    changed: () => void,
  ) {
    this.#read = read;
    this.#changed = changed;
  }

  latest(providerId: AgentProviderId, model: string | null, now = Date.now()): PhoneAgentQuota | null {
    const key = `${providerId}:${model ?? ""}`;
    const known = this.#entries.get(key);
    if (known && now - known.askedAt < FRESH_MS) return known.quota;
    const entry: Entry = { quota: known?.quota ?? null, askedAt: now };
    this.#entries.set(key, entry);
    void this.#read(providerId, model)
      .then((quota) => {
        if (!quota || JSON.stringify(quota) === JSON.stringify(entry.quota)) return;
        entry.quota = quota;
        this.#changed();
      })
      .catch(() => undefined);
    return entry.quota;
  }
}
