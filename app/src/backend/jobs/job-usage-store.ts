import type { DatabaseSync } from "node:sqlite";
import { isAgentProvider } from "@openbot/contracts/agent-providers";
import type { JobQuotaSpend, JobStageUsage, JobTurnUsage } from "@openbot/contracts/ipc-jobs";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";

export class JobUsageStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS job_stage_usage (
        stage_run_id TEXT PRIMARY KEY REFERENCES job_stage_runs(id) ON DELETE CASCADE,
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        usage_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_job_stage_usage_job ON job_stage_usage(job_id);
    `);
  }

  save(jobId: string, stageRunId: string, usage: JobTurnUsage, now: string): void {
    this.#db
      .prepare(
        "INSERT INTO job_stage_usage VALUES (?, ?, ?, ?) ON CONFLICT(stage_run_id) DO UPDATE SET usage_json = excluded.usage_json, updated_at = excluded.updated_at",
      )
      .run(stageRunId, jobId, JSON.stringify(usage), now);
  }

  read(stageRunId: string): JobTurnUsage | null {
    const row = this.#db.prepare("SELECT usage_json FROM job_stage_usage WHERE stage_run_id = ?").get(stageRunId);
    return row ? parseUsage(row.usage_json) : null;
  }

  list(jobId: string): JobStageUsage[] {
    const rows = this.#db.prepare("SELECT stage_run_id, usage_json FROM job_stage_usage WHERE job_id = ?").all(jobId);
    const result: JobStageUsage[] = [];
    for (const row of rows) {
      const usage = parseUsage(row.usage_json);
      if (usage && typeof row.stage_run_id === "string") result.push({ ...usage, stageRunId: row.stage_run_id });
    }
    return result;
  }
}

function parseUsage(raw: unknown): JobTurnUsage | null {
  if (typeof raw !== "string") return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isDynamicRecord(value) || !isAgentProvider(value.providerId)) return null;
  const { newTokens, cachedTokens, outputTokens } = value;
  if (typeof newTokens !== "number" || typeof cachedTokens !== "number" || typeof outputTokens !== "number") {
    return null;
  }
  return { providerId: value.providerId, newTokens, cachedTokens, outputTokens, quota: parseQuota(value.quota) };
}

function parseQuota(value: unknown): JobQuotaSpend[] | null {
  if (!Array.isArray(value)) return null;
  const spends: JobQuotaSpend[] = [];
  for (const entry of value) {
    if (!isDynamicRecord(entry)) continue;
    const { windowMinutes, percent } = entry;
    if (typeof windowMinutes === "number" && typeof percent === "number") spends.push({ windowMinutes, percent });
  }
  return spends;
}
