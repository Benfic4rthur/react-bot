import { existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";

export const JOBS_DATABASE_FILE = "tunabot-jobs.db";
export const JOB_ATTACHMENTS_FOLDER = "tunabot-anexos";
export const LEGACY_JOBS_DATABASE_FILE = "reactbot-jobs.db";
export const LEGACY_JOB_ATTACHMENTS_FOLDER = "reactbot-anexos";

const SQLITE_SIDE_FILES = ["-wal", "-shm"] as const;

export interface JobDataFiles {
  databasePath: string;
  migratedFromLegacy: boolean;
}

type Logger = (message: string, error: unknown) => void;

function columnOf(row: Record<string, SQLOutputValue> | undefined, column: string): SQLOutputValue | undefined {
  return row?.[column];
}

function tableRowCounts(db: DatabaseSync): Map<string, number> {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => String(columnOf(row, "name")));
  const counts = new Map<string, number>();
  for (const name of tables) {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`).get();
    counts.set(name, Number(columnOf(row, "n")));
  }
  return counts;
}

function sameCounts(a: Map<string, number>, b: Map<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [table, count] of a) if (b.get(table) !== count) return false;
  return true;
}

function removeDatabaseFiles(path: string): void {
  for (const suffix of ["", ...SQLITE_SIDE_FILES]) rmSync(path + suffix, { force: true });
}

export function resolveJobsDatabase(userDataPath: string, warn: Logger = () => {}): JobDataFiles {
  const current = join(userDataPath, JOBS_DATABASE_FILE);
  const legacy = join(userDataPath, LEGACY_JOBS_DATABASE_FILE);
  if (existsSync(current) || !existsSync(legacy)) return { databasePath: current, migratedFromLegacy: false };

  const staging = `${current}.migrating`;
  try {
    removeDatabaseFiles(staging);
    const source = new DatabaseSync(legacy);
    let expected: Map<string, number>;
    try {
      source.exec("PRAGMA busy_timeout = 5000");
      expected = tableRowCounts(source);
      source.prepare("VACUUM INTO ?").run(staging);
    } finally {
      source.close();
    }

    const copy = new DatabaseSync(staging);
    try {
      const integrity = String(columnOf(copy.prepare("PRAGMA integrity_check").get(), "integrity_check"));
      if (integrity !== "ok") throw new Error(`integrity_check: ${integrity}`);
      if (!sameCounts(expected, tableRowCounts(copy))) throw new Error("the copy has different row counts");
    } finally {
      copy.close();
    }

    renameSync(staging, current);
  } catch (error) {
    try {
      removeDatabaseFiles(staging);
    } catch {}
    warn("The ReactBot jobs database could not be moved to tunabot-jobs.db; the old file stays in use.", error);
    return { databasePath: legacy, migratedFromLegacy: false };
  }

  try {
    removeDatabaseFiles(legacy);
  } catch (error) {
    warn("The old reactbot-jobs.db could not be removed after it was copied.", error);
  }
  return { databasePath: current, migratedFromLegacy: true };
}

export function resolveJobAttachmentsFolder(dataFolder: string, warn: Logger = () => {}): string {
  const current = join(dataFolder, JOB_ATTACHMENTS_FOLDER);
  const legacy = join(dataFolder, LEGACY_JOB_ATTACHMENTS_FOLDER);
  if (existsSync(current) || !existsSync(legacy)) return current;
  try {
    renameSync(legacy, current);
    return current;
  } catch (error) {
    warn("The ReactBot attachments folder could not be renamed; the old folder stays in use.", error);
    return legacy;
  }
}

export function adoptLegacyStateFile(dataFolder: string, legacyName: string, currentName: string): string {
  const current = join(dataFolder, currentName);
  const legacy = join(dataFolder, legacyName);
  if (existsSync(current) || !existsSync(legacy)) return current;
  try {
    renameSync(legacy, current);
    return current;
  } catch {
    return legacy;
  }
}
