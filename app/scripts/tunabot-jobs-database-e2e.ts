import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_JOB_ROLE_ASSIGNMENTS } from "@openbot/contracts/ipc-jobs";
import {
  adoptLegacyStateFile,
  JOB_ATTACHMENTS_FOLDER,
  JOBS_DATABASE_FILE,
  LEGACY_JOB_ATTACHMENTS_FOLDER,
  LEGACY_JOBS_DATABASE_FILE,
  resolveJobAttachmentsFolder,
  resolveJobsDatabase,
} from "../src/backend/jobs/job-data-files";
import { JobDatabase } from "../src/backend/jobs/job-database";

interface CaseResult {
  name: string;
  passed: boolean;
  detail: string;
}

const results: CaseResult[] = [];
const now = "2026-12-21T00:00:00.000Z";

function check(name: string, passed: boolean, detail: string): void {
  results.push({ name, passed, detail });
}

function seedLegacy(folder: string, jobs: number): void {
  const db = new JobDatabase(join(folder, LEGACY_JOBS_DATABASE_FILE));
  const project = db.upsertProjectByFolder(join(folder, "project"), now);
  for (let index = 0; index < jobs; index += 1) {
    db.createJob({
      projectId: project.id,
      draftFolderPath: null,
      title: `Job ${index}`,
      executionMode: "local_sandbox",
      roleAssignments: DEFAULT_JOB_ROLE_ASSIGNMENTS,
      maxRevisionRounds: 3,
      now,
    });
  }
  db.close();
}

function jobTitles(path: string): string[] {
  const db = new JobDatabase(path);
  try {
    return db
      .listJobs()
      .map((job) => job.title)
      .sort();
  } finally {
    db.close();
  }
}

function withFolder(run: (folder: string) => void): void {
  const folder = mkdtempSync(join(tmpdir(), "tunabot-jobs-e2e-"));
  try {
    run(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

withFolder((folder) => {
  seedLegacy(folder, 25);
  const before = jobTitles(join(folder, LEGACY_JOBS_DATABASE_FILE));
  const result = resolveJobsDatabase(folder);
  const after = jobTitles(result.databasePath);
  const leftovers = readdirSync(folder).filter((name) => name.startsWith("reactbot-") || name.endsWith(".migrating"));
  check(
    "legacy database moves to tunabot-jobs.db with every job",
    result.migratedFromLegacy &&
      result.databasePath === join(folder, JOBS_DATABASE_FILE) &&
      JSON.stringify(before) === JSON.stringify(after) &&
      after.length === 25 &&
      leftovers.length === 0,
    `jobs ${before.length} -> ${after.length}, leftovers ${JSON.stringify(leftovers)}`,
  );
  const second = resolveJobsDatabase(folder);
  check(
    "second start keeps the migrated database",
    !second.migratedFromLegacy && jobTitles(second.databasePath).length === 25,
    second.databasePath,
  );
});

withFolder((folder) => {
  seedLegacy(folder, 3);
  const open = new DatabaseSync(join(folder, LEGACY_JOBS_DATABASE_FILE));
  open.exec("PRAGMA journal_mode = WAL");
  open.exec("PRAGMA wal_autocheckpoint = 0");
  open.exec("UPDATE jobs SET title = title || ' (wal)'");
  const result = resolveJobsDatabase(folder);
  open.close();
  const titles = jobTitles(result.databasePath);
  check(
    "rows that are only in the WAL file are kept",
    titles.length === 3 && titles.every((title) => title.endsWith("(wal)")),
    JSON.stringify(titles),
  );
});

withFolder((folder) => {
  seedLegacy(folder, 4);
  mkdirSync(join(folder, `${JOBS_DATABASE_FILE}.migrating`));
  const warnings: string[] = [];
  const result = resolveJobsDatabase(folder, (message) => warnings.push(message));
  check(
    "a failed copy keeps the legacy database in use",
    result.databasePath === join(folder, LEGACY_JOBS_DATABASE_FILE) &&
      !existsSync(join(folder, JOBS_DATABASE_FILE)) &&
      jobTitles(result.databasePath).length === 4 &&
      warnings.length === 1,
    `${result.databasePath} warnings=${warnings.length}`,
  );
});

withFolder((folder) => {
  const result = resolveJobsDatabase(folder);
  check(
    "a new install uses tunabot-jobs.db",
    !result.migratedFromLegacy && result.databasePath === join(folder, JOBS_DATABASE_FILE),
    result.databasePath,
  );
});

withFolder((folder) => {
  seedLegacy(folder, 2);
  const current = new JobDatabase(join(folder, JOBS_DATABASE_FILE));
  current.close();
  const result = resolveJobsDatabase(folder);
  check(
    "an existing tunabot-jobs.db is never replaced",
    !result.migratedFromLegacy &&
      jobTitles(result.databasePath).length === 0 &&
      existsSync(join(folder, LEGACY_JOBS_DATABASE_FILE)),
    result.databasePath,
  );
});

withFolder((folder) => {
  mkdirSync(join(folder, LEGACY_JOB_ATTACHMENTS_FOLDER, "job-1"), { recursive: true });
  writeFileSync(join(folder, LEGACY_JOB_ATTACHMENTS_FOLDER, "job-1", "a.txt"), "a");
  writeFileSync(join(folder, "reactbot-tray-unread.json"), "[]");
  const attachments = resolveJobAttachmentsFolder(folder);
  const tray = adoptLegacyStateFile(folder, "reactbot-tray-unread.json", "tunabot-tray-unread.json");
  check(
    "attachments folder and tray state file move to the TunaBot names",
    attachments === join(folder, JOB_ATTACHMENTS_FOLDER) &&
      existsSync(join(attachments, "job-1", "a.txt")) &&
      existsSync(tray) &&
      !existsSync(join(folder, LEGACY_JOB_ATTACHMENTS_FOLDER)) &&
      !existsSync(join(folder, "reactbot-tray-unread.json")),
    `${attachments} ${tray}`,
  );
});

const reportFolder = join(process.cwd(), ".openbot-build", "tunabot-jobs-database-e2e");
mkdirSync(reportFolder, { recursive: true });
writeFileSync(join(reportFolder, "report.json"), `${JSON.stringify(results, null, 2)}\n`);
for (const result of results)
  process.stdout.write(`${result.passed ? "PASS" : "FAIL"}  ${result.name} (${result.detail})\n`);
if (results.some((result) => !result.passed)) process.exit(1);
