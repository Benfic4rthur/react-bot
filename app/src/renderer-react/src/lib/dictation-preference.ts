import { useEffect, useState } from "react";

export type DictationSendMode = "manual" | "silence";

export const DICTATION_SILENCE_SECONDS = 3;

const STORAGE_KEY = "reactbot-dictation-send-mode";
const listeners = new Set<() => void>();

export function readDictationSendMode(): DictationSendMode {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "silence" ? "silence" : "manual";
  } catch {
    return "manual";
  }
}

export function setDictationSendMode(mode: DictationSendMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    return;
  }
  for (const listener of listeners) listener();
}

export function useDictationSendMode(): DictationSendMode {
  const [mode, setMode] = useState(readDictationSendMode);
  useEffect(() => {
    const update = () => setMode(readDictationSendMode());
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);
  return mode;
}
