import type { AgentProviderId } from "./agent-providers";
import { isDynamicRecord } from "./runtime-values";

export interface TrayMeter {
  label: string;
  value: string;
  percent: number;
}

export interface TrayJob {
  id: string;
  name: string;
  tone: "work" | "wait" | "bad" | "pause";
  provider: AgentProviderId | null;
  headline: string;
  since: string | null;
  now: string | null;
  stage: TrayMeter | null;
  whole: TrayMeter | null;
  quota: { agent: string; fiveHours: number | null; week: number | null } | null;
  pause: "ready" | "asked" | null;
  open: string | null;
}

export interface TrayPanelState {
  jobs: TrayJob[];
  last: { provider: AgentProviderId | null; text: string } | null;
}

export type TrayPanelAction =
  | { type: "open"; jobId?: string }
  | { type: "quit" }
  | { type: "close" }
  | { type: "resize"; height: number };

export function parseTrayPanelAction(value: unknown): TrayPanelAction {
  if (!isDynamicRecord(value)) throw new Error("Expected a tray panel action.");
  switch (value.type) {
    case "open":
      if (value.jobId === undefined) return { type: "open" };
      if (typeof value.jobId === "string" && value.jobId.trim()) return { type: "open", jobId: value.jobId };
      break;
    case "quit":
    case "close":
      return { type: value.type };
    case "resize":
      if (typeof value.height === "number" && Number.isFinite(value.height) && value.height > 0)
        return { type: "resize", height: Math.ceil(value.height) };
  }
  throw new Error("Invalid tray panel action.");
}
