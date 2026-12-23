import type { DatabaseSync } from "node:sqlite";
import type { JobArchive } from "@openbot/contracts/ipc-jobs";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";

const ARCHIVE_SETTING_KEY = "archive";

export function markOnce(db: DatabaseSync, key: string, now: string): boolean {
  const saved = db
    .prepare("INSERT OR IGNORE INTO job_settings(key, value_json, updated_at) VALUES (?, 'true', ?)")
    .run(key, now);
  return Number(saved.changes) > 0;
}

export function restoreCutReplies(db: DatabaseSync, now: string): void {
  if (!markOnce(db, "cut_replies_restored", now)) return;
  db.exec(`
    UPDATE job_timeline_events AS cut
    SET body = full.body
    FROM job_timeline_events AS full
    WHERE full.job_id = cut.job_id
      AND length(cut.body) <= 220
      AND length(full.body) > length(cut.body)
      AND instr(full.body, cut.body) > 0
      AND (
        (
          cut.kind = 'stage_completed' AND cut.stage = 'claude_implement' AND full.kind = 'test_result'
          AND json_extract(full.metadata_json, '$.stageRunId') = json_extract(cut.metadata_json, '$.stageRunId')
        )
        OR (
          cut.kind = 'decision' AND cut.stage = 'gpt_evaluate' AND full.kind = 'approval_request'
          AND full.created_at = cut.created_at
        )
      )
  `);
}

export function readArchive(db: DatabaseSync): JobArchive {
  const row = db.prepare("SELECT value_json FROM job_settings WHERE key = ?").get(ARCHIVE_SETTING_KEY);
  try {
    const saved = JSON.parse(String(row?.value_json ?? "{}"));
    return isDynamicRecord(saved)
      ? { jobs: savedIds(saved, "jobs"), projects: savedIds(saved, "projects") }
      : { jobs: [], projects: [] };
  } catch {
    return { jobs: [], projects: [] };
  }
}

export function saveArchive(db: DatabaseSync, archive: JobArchive, updatedAt: string): void {
  db.prepare(`
    INSERT INTO job_settings(key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(ARCHIVE_SETTING_KEY, JSON.stringify(archive), updatedAt);
}

function savedIds(saved: DynamicRecord, kind: keyof JobArchive): string[] {
  const ids = saved[kind];
  return Array.isArray(ids) ? ids.filter(isString) : [];
}
