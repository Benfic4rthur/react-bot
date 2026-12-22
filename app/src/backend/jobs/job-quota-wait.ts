import type { JobQuotaWait, JobTimelineEvent } from "@openbot/contracts/ipc-jobs";

const UNKNOWN_RESET_WAIT_MS = 15 * 60_000;

export const QUOTA_WAIT_POLL_MS = 60_000;
export const QUOTA_BLIND_RETRY_MS = 60 * 60_000;

export class QuotaExhaustedError extends Error {
  constructor(
    message: string,
    readonly resetsAt: number | null,
  ) {
    super(message);
    this.name = "QuotaExhaustedError";
  }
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
    since: last.createdAt,
  };
}
