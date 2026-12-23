import type { JobQuotaWait, JobTimelineEvent } from "@openbot/contracts/ipc-jobs";

const UNKNOWN_RESET_WAIT_MS = 15 * 60_000;

export const QUOTA_WAIT_POLL_MS = 60_000;
export const QUOTA_BLIND_RETRY_MS = 60 * 60_000;

export class QuotaExhaustedError extends Error {
  readonly early: boolean;
  readonly note: string | null;
  agentId: string | null = null;

  constructor(
    message: string,
    readonly resetsAt: number | null,
    pause: { early: boolean; note: string | null } = { early: false, note: null },
  ) {
    super(message);
    this.name = "QuotaExhaustedError";
    this.early = pause.early;
    this.note = pause.note;
  }
}

export const QUOTA_PAUSE_MARKER = "PAUSA POR FRANQUIA";

export function quotaPauseText({ message, note }: QuotaExhaustedError): string {
  return [
    `${message} O trabalho foi pausado antes de ela acabar, para não perder nada. O progresso ficou salvo e ele continua sozinho quando a franquia renovar.`,
    note ? `Onde parou:\n\n${note}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export interface QuotaRetry {
  at: number;
  resetKnown: boolean;
}

export function quotaRetry(error: unknown, now: number, marginMs: number): QuotaRetry {
  const resetsAt = error instanceof QuotaExhaustedError ? error.resetsAt : null;
  return resetsAt !== null && resetsAt > now
    ? { at: resetsAt + marginMs, resetKnown: true }
    : { at: now + UNKNOWN_RESET_WAIT_MS, resetKnown: false };
}

export function readQuotaWait(timeline: readonly JobTimelineEvent[]): (JobQuotaWait & { since: string }) | null {
  const last = timeline.findLast(
    (event) => event.kind === "stage_interrupted" || "quotaWait" in event.metadata || event.metadata.quotaWaitCancelled,
  );
  const wait = last?.metadata.quotaWait;
  if (!last || typeof wait !== "object" || wait === null) return null;
  if (!("retryAt" in wait) || typeof wait.retryAt !== "string" || !Number.isFinite(Date.parse(wait.retryAt)))
    return null;
  return {
    retryAt: wait.retryAt,
    resetKnown: "resetKnown" in wait && wait.resetKnown === true,
    ...("early" in wait && wait.early === true ? { early: true } : {}),
    since: last.createdAt,
  };
}
