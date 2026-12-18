import { useEffect, useState } from "react";

export type JobViewMode = "minimal" | "detailed";

const STORAGE_KEY = "reactbot-job-view-mode";
const listeners = new Set<() => void>();

export function readJobViewMode(): JobViewMode {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "detailed" ? "detailed" : "minimal";
  } catch {
    return "minimal";
  }
}

export function setJobViewMode(mode: JobViewMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    return;
  }
  for (const listener of listeners) listener();
}

export function useJobViewMode(): JobViewMode {
  const [mode, setMode] = useState(readJobViewMode);
  useEffect(() => {
    const update = () => setMode(readJobViewMode());
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, []);
  return mode;
}
