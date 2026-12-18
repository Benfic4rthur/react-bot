import type { ProviderRuntimeSnapshot } from "@openbot/contracts/ipc";
import { useSyncExternalStore } from "react";
import type { OpenBotVoiceWindow } from "./dictation";
import { DICTATION_MODEL } from "./dictation";
import type { OpenBotProvidersWindow } from "./providers-api";
import { resolveDesktopProvidersApi } from "./providers-api";
import { ensureReaderVoice } from "./reader-player";

export type SetupItemId = "dictation" | "codex" | "claude";

export interface SetupItem {
  id: SetupItemId;
  label: string;
  percent: number | null;
}

const LABELS: Record<SetupItemId, string> = {
  dictation: "motor do ditado",
  codex: "GPT (Codex)",
  claude: "Claude Code",
};

const RUNTIMES = ["codex", "claude"] as const;
const START_DELAY_MS = 4_000;

let items: readonly SetupItem[] = [];
const listeners = new Set<() => void>();
let started = false;

function setItem(id: SetupItemId, percent: number | null): void {
  const next = items.filter((item) => item.id !== id);
  items = [...next, { id, label: LABELS[id], percent }];
  emit();
}

function clearItem(id: SetupItemId): void {
  if (!items.some((item) => item.id === id)) return;
  items = items.filter((item) => item.id !== id);
  emit();
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function useBackgroundSetup(): readonly SetupItem[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => items,
  );
}

export function startBackgroundSetup(): void {
  if (started) return;
  started = true;
  setTimeout(() => {
    void (async () => {
      await ensureReaderVoice();
      await prepareDictation();
      for (const id of RUNTIMES) await prepareRuntime(id);
    })();
  }, START_DELAY_MS);
}

async function prepareDictation(): Promise<void> {
  const host: OpenBotVoiceWindow = window;
  const voice = host.openbot?.voice;
  if (!voice) return;
  try {
    const settings = await voice.getSettings();
    if (settings.modelId !== DICTATION_MODEL) {
      await voice.setSettings({
        modelId: DICTATION_MODEL,
        language: settings.language,
        preferredLanguages: settings.preferredLanguages,
      });
    }
    const status = await voice.getModelStatus();
    if (status.phase === "ready") return;
    setItem("dictation", status.progress);
    const unsubscribe = voice.onModelStatus((next) => {
      if (next.modelId === DICTATION_MODEL) setItem("dictation", next.progress);
    });
    await voice.downloadModel({ modelId: DICTATION_MODEL }).finally(unsubscribe);
  } catch {
    return;
  } finally {
    clearItem("dictation");
  }
}

async function prepareRuntime(id: (typeof RUNTIMES)[number]): Promise<void> {
  const host: OpenBotProvidersWindow = window;
  const runtimes = host.openbot?.providerRuntimes;
  if (!runtimes?.download || !runtimes.getStatus) return;
  let unsubscribe: (() => void) | undefined;
  try {
    const snapshot = await runtimes.getStatus();
    if (snapshot.providers[id].phase !== "not-downloaded") return;
    const status = await resolveDesktopProvidersApi().getStatus();
    if (status?.providers?.find((entry) => entry.id === id)?.state === "available") return;
    setItem(id, 0);
    await new Promise<void>((resolve) => {
      const follow = (snapshot: ProviderRuntimeSnapshot) => {
        const runtime = snapshot.providers[id];
        if (runtime.phase === "downloading" || runtime.phase === "finishing") setItem(id, runtime.progress);
        else resolve();
      };
      unsubscribe = runtimes.onEvent?.(follow);
      runtimes.download?.(id).then(follow, () => resolve());
    });
  } catch {
    return;
  } finally {
    unsubscribe?.();
    clearItem(id);
  }
}
