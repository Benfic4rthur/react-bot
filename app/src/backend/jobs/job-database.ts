import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { basename, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  cloneRoleModelConfigs,
  DEFAULT_JOB_ROLE_ASSIGNMENTS,
  DEFAULT_JOB_ROLE_MODEL_CONFIGS,
  type JobAgentRole,
  type JobApprovalRecord,
  type JobChangedFile,
  type JobExecutionMode,
  type JobGitHubPublishStatus,
  type JobKind,
  type JobProjectSummary,
  type JobReviewFinding,
  type JobReviewReport,
  type JobRoleAssignments,
  type JobRoleModelConfigs,
  type JobStageId,
  type JobStageRun,
  type JobStatus,
  type JobSummary,
  type JobTestResult,
  type JobTimelineEvent,
  type JobTimelineEventKind,
  normalizeRoleAssignments,
  normalizeRoleModelConfigs,
} from "@openbot/contracts/ipc-jobs";
import { withTransaction } from "../database/sqlite-transaction";

interface ProjectRow {
  id: string;
  name: string;
  folder_path: string;
  github_repo_full_name: string | null;
  github_repo_private: number | null;
  role_assignments_json: string | null;
  role_model_configs_json: string | null;
  created_at: string;
  updated_at: string;
  job_count: number;
  active_job_count: number;
  awaiting_approval_count: number;
  last_job_at: string | null;
}

interface JobRow {
  id: string;
  project_id: string | null;
  project_name: string | null;
  project_path: string | null;
  title: string;
  job_kind: JobKind | null;
  task_description: string;
  draft_task: string;
  draft_folder_path: string | null;
  github_repo_full_name: string | null;
  github_repo_private: number | null;
  github_publish_status: JobGitHubPublishStatus | null;
  github_publish_summary: string | null;
  status: JobStatus;
  current_stage: JobStageId | null;
  interrupted_stage: JobStageId | null;
  revision_round: number;
  max_revision_rounds: number;
  execution_mode: JobExecutionMode;
  role_assignments_json: string | null;
  role_model_configs_json: string | null;
  review_effort_manual_override: number | null;
  openbot_session_map_json: string;
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
  completed_at: string | null;
  pending_approval_id: string | null;
  last_event_preview: string | null;
}

interface StageRunRow {
  id: string;
  job_id: string;
  stage: JobStageId;
  actor: JobAgentRole;
  round: number;
  status: "running" | "completed" | "interrupted" | "failed";
  input_summary: string;
  output_summary: string;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
}

interface TimelineRow {
  id: string;
  job_id: string;
  seq: number;
  kind: JobTimelineEventKind;
  actor: JobAgentRole;
  stage: JobStageId | "intake" | null;
  title: string;
  body: string;
  metadata_json: string;
  created_at: string;
}

interface ChangedFileRow {
  id: string;
  job_id: string;
  stage_run_id: string | null;
  file_path: string;
  change_type: "added" | "modified" | "deleted";
  summary: string;
  diff_preview: string | null;
  created_at: string;
}

interface TestResultRow {
  id: string;
  job_id: string;
  stage_run_id: string | null;
  command: string;
  status: "passed" | "failed" | "skipped";
  passed_count: number;
  failed_count: number;
  duration_ms: number;
  output: string;
  created_at: string;
}

interface ReviewReportRow {
  id: string;
  job_id: string;
  stage_run_id: string | null;
  reviewer: string;
  round: number;
  verdict: "approved" | "changes_requested";
  summary: string;
  findings_json: string;
  regressions_checked_json: string;
  created_at: string;
}

interface ApprovalRow {
  id: string;
  job_id: string;
  kind: "final_result";
  status: "pending" | "approved" | "changes_requested";
  title: string;
  summary: string;
  requested_by: string;
  decision_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface AppendTimelineEventInput {
  jobId: string;
  kind: JobTimelineEventKind;
  actor: JobAgentRole;
  stage: JobStageId | "intake" | null;
  title: string;
  body: string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

export interface CreateJobRecordInput {
  projectId: string | null;
  draftFolderPath: string | null;
  githubRepoFullName?: string | null;
  githubRepoPrivate?: boolean | null;
  title: string;
  jobKind?: JobKind;
  executionMode: JobExecutionMode;
  roleAssignments: JobRoleAssignments;
  roleModelConfigs?: JobRoleModelConfigs;
  maxRevisionRounds: number;
  now: string;
}

export type JobSessionMap = Record<string, string>;

const DEFAULT_ROLES_SETTING_KEY = "default_role_assignments";
const DEFAULT_ROLE_MODELS_SETTING_KEY = "default_role_model_configs";
const AUTO_ESCALATE_REVIEW_EFFORT_SETTING_KEY = "auto_escalate_review_effort";

export class JobDatabase {
  readonly db: DatabaseSync;
  readonly dbPath: string;
  #closed = false;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL");
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA synchronous = NORMAL");
    this.db.exec("PRAGMA busy_timeout = 5000");
    this.#initSchema();
  }

  #initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS job_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        folder_path TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        task_description TEXT NOT NULL DEFAULT '',
        draft_task TEXT NOT NULL DEFAULT '',
        draft_folder_path TEXT,
        status TEXT NOT NULL,
        current_stage TEXT,
        interrupted_stage TEXT,
        revision_round INTEGER NOT NULL DEFAULT 1,
        max_revision_rounds INTEGER NOT NULL DEFAULT 3,
        execution_mode TEXT NOT NULL DEFAULT 'local_sandbox',
        role_assignments_json TEXT NOT NULL DEFAULT '${JSON.stringify(DEFAULT_JOB_ROLE_ASSIGNMENTS)}',
        openbot_session_map_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        confirmed_at TEXT,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS job_stage_runs (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        stage TEXT NOT NULL,
        actor TEXT NOT NULL,
        round INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL,
        input_summary TEXT NOT NULL DEFAULT '',
        output_summary TEXT NOT NULL DEFAULT '',
        error_message TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS job_timeline_events (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        kind TEXT NOT NULL,
        actor TEXT NOT NULL,
        stage TEXT,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        UNIQUE(job_id, seq)
      );

      CREATE TABLE IF NOT EXISTS job_changed_files (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        stage_run_id TEXT REFERENCES job_stage_runs(id) ON DELETE SET NULL,
        file_path TEXT NOT NULL,
        change_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        diff_preview TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS job_test_results (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        stage_run_id TEXT REFERENCES job_stage_runs(id) ON DELETE SET NULL,
        command TEXT NOT NULL,
        status TEXT NOT NULL,
        passed_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        output TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS job_review_reports (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        stage_run_id TEXT REFERENCES job_stage_runs(id) ON DELETE SET NULL,
        reviewer TEXT NOT NULL DEFAULT 'antigravity',
        round INTEGER NOT NULL DEFAULT 1,
        verdict TEXT NOT NULL,
        summary TEXT NOT NULL,
        findings_json TEXT NOT NULL DEFAULT '[]',
        regressions_checked_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS job_approvals (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        kind TEXT NOT NULL DEFAULT 'final_result',
        status TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        requested_by TEXT NOT NULL DEFAULT 'codex',
        decision_note TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_project_updated ON jobs(project_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
      CREATE INDEX IF NOT EXISTS idx_timeline_job_seq ON job_timeline_events(job_id, seq ASC);
      CREATE INDEX IF NOT EXISTS idx_stage_runs_job_started ON job_stage_runs(job_id, started_at ASC);
      CREATE INDEX IF NOT EXISTS idx_changed_files_job ON job_changed_files(job_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_test_results_job ON job_test_results(job_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_reviews_job ON job_review_reports(job_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_approvals_job ON job_approvals(job_id, created_at DESC);
    `);

    const projectColumns = this.db.prepare("PRAGMA table_info(projects)").all() as Array<{ name: string }>;
    if (!projectColumns.some((col) => col.name === "github_repo_full_name")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN github_repo_full_name TEXT");
    }
    if (!projectColumns.some((col) => col.name === "github_repo_private")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN github_repo_private INTEGER");
    }
    if (!projectColumns.some((col) => col.name === "role_assignments_json")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN role_assignments_json TEXT");
    }
    if (!projectColumns.some((col) => col.name === "role_model_configs_json")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN role_model_configs_json TEXT");
    }

    const jobColumns = this.db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>;
    if (!jobColumns.some((col) => col.name === "role_assignments_json")) {
      this.db.exec(
        `ALTER TABLE jobs ADD COLUMN role_assignments_json TEXT NOT NULL DEFAULT '${JSON.stringify(DEFAULT_JOB_ROLE_ASSIGNMENTS)}'`,
      );
    }
    if (!jobColumns.some((col) => col.name === "role_model_configs_json")) {
      this.db.exec(
        `ALTER TABLE jobs ADD COLUMN role_model_configs_json TEXT NOT NULL DEFAULT '${JSON.stringify(DEFAULT_JOB_ROLE_MODEL_CONFIGS)}'`,
      );
    }
    if (!jobColumns.some((col) => col.name === "job_kind")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN job_kind TEXT NOT NULL DEFAULT 'task'");
    }
    if (!jobColumns.some((col) => col.name === "github_repo_full_name")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN github_repo_full_name TEXT");
    }
    if (!jobColumns.some((col) => col.name === "github_repo_private")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN github_repo_private INTEGER");
    }
    if (!jobColumns.some((col) => col.name === "github_publish_status")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN github_publish_status TEXT");
    }
    if (!jobColumns.some((col) => col.name === "github_publish_summary")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN github_publish_summary TEXT");
    }
    if (!jobColumns.some((col) => col.name === "review_effort_manual_override")) {
      this.db.exec("ALTER TABLE jobs ADD COLUMN review_effort_manual_override INTEGER NOT NULL DEFAULT 0");
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.db.close();
  }

  transaction<T>(work: () => T): T {
    return withTransaction(this.db, work);
  }

  getDefaultRoleAssignments(): JobRoleAssignments {
    const row = this.db.prepare("SELECT value_json FROM job_settings WHERE key = ?").get(DEFAULT_ROLES_SETTING_KEY) as
      | { value_json: string }
      | undefined;
    if (!row) return { ...DEFAULT_JOB_ROLE_ASSIGNMENTS };
    try {
      return normalizeRoleAssignments(JSON.parse(row.value_json), DEFAULT_JOB_ROLE_ASSIGNMENTS);
    } catch {
      return { ...DEFAULT_JOB_ROLE_ASSIGNMENTS };
    }
  }

  setDefaultRoleAssignments(assignments: JobRoleAssignments, updatedAt: string): JobRoleAssignments {
    const normalized = normalizeRoleAssignments(assignments, DEFAULT_JOB_ROLE_ASSIGNMENTS);
    this.db
      .prepare(`
        INSERT INTO job_settings(key, value_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
      `)
      .run(DEFAULT_ROLES_SETTING_KEY, JSON.stringify(normalized), updatedAt);
    return normalized;
  }

  getDefaultRoleModelConfigs(): JobRoleModelConfigs {
    const row = this.db
      .prepare("SELECT value_json FROM job_settings WHERE key = ?")
      .get(DEFAULT_ROLE_MODELS_SETTING_KEY) as { value_json: string } | undefined;
    if (!row) return cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS);
    try {
      return normalizeRoleModelConfigs(JSON.parse(row.value_json), DEFAULT_JOB_ROLE_MODEL_CONFIGS);
    } catch {
      return cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS);
    }
  }

  setDefaultRoleModelConfigs(configs: JobRoleModelConfigs, updatedAt: string): JobRoleModelConfigs {
    const normalized = normalizeRoleModelConfigs(configs, DEFAULT_JOB_ROLE_MODEL_CONFIGS);
    this.db
      .prepare(`
        INSERT INTO job_settings(key, value_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
      `)
      .run(DEFAULT_ROLE_MODELS_SETTING_KEY, JSON.stringify(normalized), updatedAt);
    return normalized;
  }

  getAutoEscalateReviewEffort(): boolean {
    const row = this.db
      .prepare("SELECT value_json FROM job_settings WHERE key = ?")
      .get(AUTO_ESCALATE_REVIEW_EFFORT_SETTING_KEY) as { value_json: string } | undefined;
    if (!row) return true;
    try {
      const parsed: unknown = JSON.parse(row.value_json);
      return typeof parsed === "boolean" ? parsed : true;
    } catch {
      return true;
    }
  }

  setAutoEscalateReviewEffort(enabled: boolean, updatedAt: string): boolean {
    this.db
      .prepare(`
        INSERT INTO job_settings(key, value_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
      `)
      .run(AUTO_ESCALATE_REVIEW_EFFORT_SETTING_KEY, JSON.stringify(Boolean(enabled)), updatedAt);
    return Boolean(enabled);
  }

  upsertProjectByFolder(folderPath: string, now: string): JobProjectSummary {
    const existing = this.db.prepare("SELECT id FROM projects WHERE folder_path = ?").get(folderPath) as
      | { id: string }
      | undefined;
    if (existing) {
      this.db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, existing.id);
      const summary = this.getProjectById(existing.id);
      if (summary) return summary;
    }
    const id = `proj_${randomUUID()}`;
    const name = basename(folderPath) || folderPath;
    this.db
      .prepare("INSERT INTO projects(id, name, folder_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, name, folderPath, now, now);
    const created = this.getProjectById(id);
    if (!created) throw new Error("Failed to read created project.");
    return created;
  }

  setProjectGitHubRepo(
    projectId: string,
    repoFullName: string | null,
    repoPrivate: boolean | null,
    updatedAt: string,
  ): JobProjectSummary | null {
    const privateVal = repoFullName ? (repoPrivate === null ? null : repoPrivate ? 1 : 0) : null;
    this.db
      .prepare("UPDATE projects SET github_repo_full_name = ?, github_repo_private = ?, updated_at = ? WHERE id = ?")
      .run(repoFullName, privateVal, updatedAt, projectId);
    return this.getProjectById(projectId);
  }

  setProjectAgentConfig(
    projectId: string,
    roleAssignments: JobRoleAssignments | null,
    roleModelConfigs: JobRoleModelConfigs | null,
    updatedAt: string,
  ): JobProjectSummary | null {
    const assignmentsJson = roleAssignments
      ? JSON.stringify(normalizeRoleAssignments(roleAssignments, DEFAULT_JOB_ROLE_ASSIGNMENTS))
      : null;
    const modelConfigsJson = roleModelConfigs
      ? JSON.stringify(normalizeRoleModelConfigs(roleModelConfigs, DEFAULT_JOB_ROLE_MODEL_CONFIGS))
      : null;
    this.db
      .prepare(
        "UPDATE projects SET role_assignments_json = ?, role_model_configs_json = ?, updated_at = ? WHERE id = ?",
      )
      .run(assignmentsJson, modelConfigsJson, updatedAt, projectId);
    return this.getProjectById(projectId);
  }

  getProjectById(projectId: string): JobProjectSummary | null {
    const row = this.db
      .prepare(`
        SELECT
          p.id,
          p.name,
          p.folder_path,
          p.github_repo_full_name,
          p.github_repo_private,
          p.role_assignments_json,
          p.role_model_configs_json,
          p.created_at,
          p.updated_at,
          COUNT(j.id) AS job_count,
          SUM(CASE WHEN j.status IN ('awaiting_intake', 'awaiting_confirmation', 'awaiting_plan_approval', 'running', 'paused_interrupted', 'awaiting_approval') THEN 1 ELSE 0 END) AS active_job_count,
          SUM(CASE WHEN j.status IN ('awaiting_approval', 'awaiting_plan_approval') THEN 1 ELSE 0 END) AS awaiting_approval_count,
          MAX(j.updated_at) AS last_job_at
        FROM projects p
        LEFT JOIN jobs j ON j.project_id = p.id
        WHERE p.id = ?
        GROUP BY p.id
      `)
      .get(projectId) as ProjectRow | undefined;
    return row ? mapProjectRow(row) : null;
  }

  listProjects(): JobProjectSummary[] {
    const rows = this.db
      .prepare(`
        SELECT
          p.id,
          p.name,
          p.folder_path,
          p.github_repo_full_name,
          p.github_repo_private,
          p.role_assignments_json,
          p.role_model_configs_json,
          p.created_at,
          p.updated_at,
          COUNT(j.id) AS job_count,
          SUM(CASE WHEN j.status IN ('awaiting_intake', 'awaiting_confirmation', 'awaiting_plan_approval', 'running', 'paused_interrupted', 'awaiting_approval') THEN 1 ELSE 0 END) AS active_job_count,
          SUM(CASE WHEN j.status IN ('awaiting_approval', 'awaiting_plan_approval') THEN 1 ELSE 0 END) AS awaiting_approval_count,
          MAX(j.updated_at) AS last_job_at
        FROM projects p
        LEFT JOIN jobs j ON j.project_id = p.id
        GROUP BY p.id
        ORDER BY COALESCE(MAX(j.updated_at), p.updated_at) DESC, p.name ASC
      `)
      .all() as unknown as ProjectRow[];
    return rows.map(mapProjectRow);
  }

  createJob(input: CreateJobRecordInput): JobSummary {
    const id = `job_${randomUUID()}`;
    const repoPrivateVal =
      input.githubRepoFullName && input.githubRepoPrivate !== undefined && input.githubRepoPrivate !== null
        ? input.githubRepoPrivate
          ? 1
          : 0
        : null;
    const roleModelConfigs = input.roleModelConfigs
      ? normalizeRoleModelConfigs(input.roleModelConfigs, DEFAULT_JOB_ROLE_MODEL_CONFIGS)
      : cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS);
    const jobKind: JobKind = input.jobKind ?? "task";
    this.db
      .prepare(`
        INSERT INTO jobs(
          id, project_id, title, job_kind, task_description, draft_task, draft_folder_path,
          github_repo_full_name, github_repo_private,
          status, current_stage, interrupted_stage, revision_round, max_revision_rounds,
          execution_mode, role_assignments_json, role_model_configs_json, openbot_session_map_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, '', '', ?, ?, ?, 'awaiting_intake', NULL, NULL, 1, ?, ?, ?, ?, '{}', ?, ?)
      `)
      .run(
        id,
        input.projectId,
        input.title,
        jobKind,
        input.draftFolderPath,
        input.githubRepoFullName ?? null,
        repoPrivateVal,
        input.maxRevisionRounds,
        input.executionMode,
        JSON.stringify(input.roleAssignments),
        JSON.stringify(roleModelConfigs),
        input.now,
        input.now,
      );
    const created = this.getJobSummary(id);
    if (!created) throw new Error("Failed to read created job.");
    return created;
  }

  getJobSummary(jobId: string): JobSummary | null {
    const row = this.db
      .prepare(`
        SELECT
          j.*,
          p.name AS project_name,
          p.folder_path AS project_path,
          (SELECT a.id FROM job_approvals a WHERE a.job_id = j.id AND a.status = 'pending' ORDER BY a.created_at DESC LIMIT 1) AS pending_approval_id,
          (SELECT t.title FROM job_timeline_events t WHERE t.job_id = j.id ORDER BY t.seq DESC LIMIT 1) AS last_event_preview
        FROM jobs j
        LEFT JOIN projects p ON p.id = j.project_id
        WHERE j.id = ?
      `)
      .get(jobId) as JobRow | undefined;
    return row ? mapJobRow(row) : null;
  }

  listJobs(projectId?: string): JobSummary[] {
    const sql = `
      SELECT
        j.*,
        p.name AS project_name,
        p.folder_path AS project_path,
        (SELECT a.id FROM job_approvals a WHERE a.job_id = j.id AND a.status = 'pending' ORDER BY a.created_at DESC LIMIT 1) AS pending_approval_id,
        (SELECT t.title FROM job_timeline_events t WHERE t.job_id = j.id ORDER BY t.seq DESC LIMIT 1) AS last_event_preview
      FROM jobs j
      LEFT JOIN projects p ON p.id = j.project_id
      ${projectId ? "WHERE j.project_id = ?" : ""}
      ORDER BY j.updated_at DESC, j.created_at DESC
    `;
    const rows = (projectId ? this.db.prepare(sql).all(projectId) : this.db.prepare(sql).all()) as unknown as JobRow[];
    return rows.map(mapJobRow);
  }

  listRunningJobs(): JobSummary[] {
    const rows = this.db
      .prepare(`
        SELECT
          j.*,
          p.name AS project_name,
          p.folder_path AS project_path,
          NULL AS pending_approval_id,
          NULL AS last_event_preview
        FROM jobs j
        LEFT JOIN projects p ON p.id = j.project_id
        WHERE j.status = 'running'
        ORDER BY j.updated_at DESC
      `)
      .all() as unknown as JobRow[];
    return rows.map(mapJobRow);
  }

  updateJob(
    jobId: string,
    patch: {
      projectId?: string | null;
      title?: string;
      jobKind?: JobKind;
      taskDescription?: string;
      draftTask?: string;
      draftFolderPath?: string | null;
      githubRepoFullName?: string | null;
      githubRepoPrivate?: boolean | null;
      githubPublishStatus?: JobGitHubPublishStatus | null;
      githubPublishSummary?: string | null;
      status?: JobStatus;
      currentStage?: JobStageId | null;
      interruptedStage?: JobStageId | null;
      revisionRound?: number;
      executionMode?: JobExecutionMode;
      roleAssignments?: JobRoleAssignments;
      roleModelConfigs?: JobRoleModelConfigs;
      reviewEffortManualOverride?: boolean;
      confirmedAt?: string | null;
      completedAt?: string | null;
      updatedAt: string;
    },
  ): void {
    const assignments: string[] = ["updated_at = ?"];
    const values: (string | number | null)[] = [patch.updatedAt];

    if (patch.projectId !== undefined) {
      assignments.push("project_id = ?");
      values.push(patch.projectId);
    }
    if (patch.title !== undefined) {
      assignments.push("title = ?");
      values.push(patch.title);
    }
    if (patch.jobKind !== undefined) {
      assignments.push("job_kind = ?");
      values.push(patch.jobKind);
    }
    if (patch.taskDescription !== undefined) {
      assignments.push("task_description = ?");
      values.push(patch.taskDescription);
    }
    if (patch.draftTask !== undefined) {
      assignments.push("draft_task = ?");
      values.push(patch.draftTask);
    }
    if (patch.draftFolderPath !== undefined) {
      assignments.push("draft_folder_path = ?");
      values.push(patch.draftFolderPath);
    }
    if (patch.githubRepoFullName !== undefined) {
      assignments.push("github_repo_full_name = ?");
      values.push(patch.githubRepoFullName);
    }
    if (patch.githubRepoPrivate !== undefined) {
      assignments.push("github_repo_private = ?");
      values.push(patch.githubRepoPrivate === null ? null : patch.githubRepoPrivate ? 1 : 0);
    }
    if (patch.githubPublishStatus !== undefined) {
      assignments.push("github_publish_status = ?");
      values.push(patch.githubPublishStatus);
    }
    if (patch.githubPublishSummary !== undefined) {
      assignments.push("github_publish_summary = ?");
      values.push(patch.githubPublishSummary);
    }
    if (patch.status !== undefined) {
      assignments.push("status = ?");
      values.push(patch.status);
    }
    if (patch.currentStage !== undefined) {
      assignments.push("current_stage = ?");
      values.push(patch.currentStage);
    }
    if (patch.interruptedStage !== undefined) {
      assignments.push("interrupted_stage = ?");
      values.push(patch.interruptedStage);
    }
    if (patch.revisionRound !== undefined) {
      assignments.push("revision_round = ?");
      values.push(patch.revisionRound);
    }
    if (patch.executionMode !== undefined) {
      assignments.push("execution_mode = ?");
      values.push(patch.executionMode);
    }
    if (patch.roleAssignments !== undefined) {
      assignments.push("role_assignments_json = ?");
      values.push(JSON.stringify(patch.roleAssignments));
    }
    if (patch.roleModelConfigs !== undefined) {
      assignments.push("role_model_configs_json = ?");
      values.push(JSON.stringify(patch.roleModelConfigs));
    }
    if (patch.reviewEffortManualOverride !== undefined) {
      assignments.push("review_effort_manual_override = ?");
      values.push(patch.reviewEffortManualOverride ? 1 : 0);
    }
    if (patch.confirmedAt !== undefined) {
      assignments.push("confirmed_at = ?");
      values.push(patch.confirmedAt);
    }
    if (patch.completedAt !== undefined) {
      assignments.push("completed_at = ?");
      values.push(patch.completedAt);
    }

    values.push(jobId);
    this.db.prepare(`UPDATE jobs SET ${assignments.join(", ")} WHERE id = ?`).run(...values);
  }

  getSessionMap(jobId: string): JobSessionMap {
    const row = this.db.prepare("SELECT openbot_session_map_json FROM jobs WHERE id = ?").get(jobId) as
      | { openbot_session_map_json: string }
      | undefined;
    if (!row) return {};
    return parseJsonObject<JobSessionMap>(row.openbot_session_map_json, {});
  }

  setSessionMap(jobId: string, map: JobSessionMap, updatedAt: string): void {
    this.db
      .prepare("UPDATE jobs SET openbot_session_map_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(map), updatedAt, jobId);
  }

  deleteJob(jobId: string): void {
    this.db.prepare("DELETE FROM jobs WHERE id = ?").run(jobId);
  }

  appendTimelineEvent(input: AppendTimelineEventInput): JobTimelineEvent {
    const createdAt = input.createdAt ?? new Date().toISOString();
    const id = `evt_${randomUUID()}`;
    return this.transaction(() => {
      const next = this.db
        .prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM job_timeline_events WHERE job_id = ?")
        .get(input.jobId) as { next_seq: number };
      const metadata = input.metadata ?? {};
      this.db
        .prepare(`
          INSERT INTO job_timeline_events(id, job_id, seq, kind, actor, stage, title, body, metadata_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          id,
          input.jobId,
          next.next_seq,
          input.kind,
          input.actor,
          input.stage,
          input.title,
          input.body,
          JSON.stringify(metadata),
          createdAt,
        );
      this.db.prepare("UPDATE jobs SET updated_at = ? WHERE id = ?").run(createdAt, input.jobId);
      return {
        id,
        jobId: input.jobId,
        seq: next.next_seq,
        kind: input.kind,
        actor: input.actor,
        stage: input.stage,
        title: input.title,
        body: input.body,
        metadata,
        createdAt,
      };
    });
  }

  listTimelineEvents(jobId: string): JobTimelineEvent[] {
    const rows = this.db
      .prepare("SELECT * FROM job_timeline_events WHERE job_id = ? ORDER BY seq ASC")
      .all(jobId) as unknown as TimelineRow[];
    return rows.map((row) => ({
      id: row.id,
      jobId: row.job_id,
      seq: row.seq,
      kind: row.kind,
      actor: row.actor,
      stage: row.stage,
      title: row.title,
      body: row.body,
      metadata: parseJsonObject<Record<string, unknown>>(row.metadata_json, {}),
      createdAt: row.created_at,
    }));
  }

  startStageRun(input: {
    jobId: string;
    stage: JobStageId;
    actor: JobAgentRole;
    round: number;
    inputSummary: string;
    startedAt: string;
  }): JobStageRun {
    const id = `run_${randomUUID()}`;
    this.db
      .prepare(`
        INSERT INTO job_stage_runs(id, job_id, stage, actor, round, status, input_summary, output_summary, error_message, started_at, completed_at)
        VALUES (?, ?, ?, ?, ?, 'running', ?, '', NULL, ?, NULL)
      `)
      .run(id, input.jobId, input.stage, input.actor, input.round, input.inputSummary, input.startedAt);
    return {
      id,
      jobId: input.jobId,
      stage: input.stage,
      actor: input.actor,
      round: input.round,
      status: "running",
      inputSummary: input.inputSummary,
      outputSummary: "",
      errorMessage: null,
      startedAt: input.startedAt,
      completedAt: null,
    };
  }

  finishStageRun(
    stageRunId: string,
    status: "completed" | "interrupted" | "failed",
    outputSummary: string,
    completedAt: string,
    errorMessage: string | null = null,
  ): void {
    this.db
      .prepare(`
        UPDATE job_stage_runs
        SET status = ?, output_summary = ?, error_message = ?, completed_at = ?
        WHERE id = ?
      `)
      .run(status, outputSummary, errorMessage, completedAt, stageRunId);
  }

  interruptOpenStageRuns(jobId: string, completedAt: string): void {
    this.db
      .prepare(`
        UPDATE job_stage_runs
        SET status = 'interrupted', completed_at = ?
        WHERE job_id = ? AND status = 'running'
      `)
      .run(completedAt, jobId);
  }

  listStageRuns(jobId: string): JobStageRun[] {
    const rows = this.db
      .prepare("SELECT * FROM job_stage_runs WHERE job_id = ? ORDER BY started_at ASC, rowid ASC")
      .all(jobId) as unknown as StageRunRow[];
    return rows.map((row) => ({
      id: row.id,
      jobId: row.job_id,
      stage: row.stage,
      actor: row.actor,
      round: row.round,
      status: row.status,
      inputSummary: row.input_summary,
      outputSummary: row.output_summary,
      errorMessage: row.error_message,
      startedAt: row.started_at,
      completedAt: row.completed_at,
    }));
  }

  addChangedFiles(
    jobId: string,
    stageRunId: string | null,
    files: ReadonlyArray<{
      filePath: string;
      changeType: "added" | "modified" | "deleted";
      summary: string;
      diffPreview?: string | null;
    }>,
    createdAt: string,
  ): JobChangedFile[] {
    return this.transaction(() => {
      const inserted: JobChangedFile[] = [];
      const stmt = this.db.prepare(`
        INSERT INTO job_changed_files(id, job_id, stage_run_id, file_path, change_type, summary, diff_preview, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const file of files) {
        const id = `file_${randomUUID()}`;
        const diffPreview = file.diffPreview ?? null;
        stmt.run(id, jobId, stageRunId, file.filePath, file.changeType, file.summary, diffPreview, createdAt);
        inserted.push({
          id,
          jobId,
          stageRunId,
          filePath: file.filePath,
          changeType: file.changeType,
          summary: file.summary,
          diffPreview,
          createdAt,
        });
      }
      return inserted;
    });
  }

  listChangedFiles(jobId: string): JobChangedFile[] {
    const rows = this.db
      .prepare("SELECT * FROM job_changed_files WHERE job_id = ? ORDER BY created_at ASC, rowid ASC")
      .all(jobId) as unknown as ChangedFileRow[];
    return rows.map((row) => ({
      id: row.id,
      jobId: row.job_id,
      stageRunId: row.stage_run_id,
      filePath: row.file_path,
      changeType: row.change_type,
      summary: row.summary,
      diffPreview: row.diff_preview,
      createdAt: row.created_at,
    }));
  }

  addTestResult(input: {
    jobId: string;
    stageRunId: string | null;
    command: string;
    status: "passed" | "failed" | "skipped";
    passedCount: number;
    failedCount: number;
    durationMs: number;
    output: string;
    createdAt: string;
  }): JobTestResult {
    const id = `test_${randomUUID()}`;
    this.db
      .prepare(`
        INSERT INTO job_test_results(id, job_id, stage_run_id, command, status, passed_count, failed_count, duration_ms, output, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        input.jobId,
        input.stageRunId,
        input.command,
        input.status,
        input.passedCount,
        input.failedCount,
        input.durationMs,
        input.output,
        input.createdAt,
      );
    return { id, ...input };
  }

  listTestResults(jobId: string): JobTestResult[] {
    const rows = this.db
      .prepare("SELECT * FROM job_test_results WHERE job_id = ? ORDER BY created_at ASC, rowid ASC")
      .all(jobId) as unknown as TestResultRow[];
    return rows.map((row) => ({
      id: row.id,
      jobId: row.job_id,
      stageRunId: row.stage_run_id,
      command: row.command,
      status: row.status,
      passedCount: row.passed_count,
      failedCount: row.failed_count,
      durationMs: row.duration_ms,
      output: row.output,
      createdAt: row.created_at,
    }));
  }

  addReviewReport(input: {
    jobId: string;
    stageRunId: string | null;
    reviewer: string;
    round: number;
    verdict: "approved" | "changes_requested";
    summary: string;
    findings: JobReviewFinding[];
    regressionsChecked: string[];
    createdAt: string;
  }): JobReviewReport {
    const id = `rev_${randomUUID()}`;
    this.db
      .prepare(`
        INSERT INTO job_review_reports(id, job_id, stage_run_id, reviewer, round, verdict, summary, findings_json, regressions_checked_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        input.jobId,
        input.stageRunId,
        input.reviewer,
        input.round,
        input.verdict,
        input.summary,
        JSON.stringify(input.findings),
        JSON.stringify(input.regressionsChecked),
        input.createdAt,
      );
    return {
      id,
      jobId: input.jobId,
      stageRunId: input.stageRunId,
      reviewer: input.reviewer,
      round: input.round,
      verdict: input.verdict,
      summary: input.summary,
      findings: input.findings,
      regressionsChecked: input.regressionsChecked,
      createdAt: input.createdAt,
    };
  }

  listReviewReports(jobId: string): JobReviewReport[] {
    const rows = this.db
      .prepare("SELECT * FROM job_review_reports WHERE job_id = ? ORDER BY created_at ASC, rowid ASC")
      .all(jobId) as unknown as ReviewReportRow[];
    return rows.map((row) => ({
      id: row.id,
      jobId: row.job_id,
      stageRunId: row.stage_run_id,
      reviewer: row.reviewer,
      round: row.round,
      verdict: row.verdict,
      summary: row.summary,
      findings: parseJsonArray<JobReviewFinding>(row.findings_json),
      regressionsChecked: parseJsonArray<string>(row.regressions_checked_json),
      createdAt: row.created_at,
    }));
  }

  createApproval(input: {
    jobId: string;
    title: string;
    summary: string;
    requestedBy: string;
    createdAt: string;
  }): JobApprovalRecord {
    const id = `appr_${randomUUID()}`;
    this.db
      .prepare(`
        INSERT INTO job_approvals(id, job_id, kind, status, title, summary, requested_by, decision_note, created_at, resolved_at)
        VALUES (?, ?, 'final_result', 'pending', ?, ?, ?, NULL, ?, NULL)
      `)
      .run(id, input.jobId, input.title, input.summary, input.requestedBy, input.createdAt);
    return {
      id,
      jobId: input.jobId,
      kind: "final_result",
      status: "pending",
      title: input.title,
      summary: input.summary,
      requestedBy: input.requestedBy,
      decisionNote: null,
      createdAt: input.createdAt,
      resolvedAt: null,
    };
  }

  getPendingApproval(jobId: string): JobApprovalRecord | null {
    const row = this.db
      .prepare("SELECT * FROM job_approvals WHERE job_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1")
      .get(jobId) as ApprovalRow | undefined;
    return row ? mapApprovalRow(row) : null;
  }

  resolveApproval(
    approvalId: string,
    status: "approved" | "changes_requested",
    decisionNote: string | null,
    resolvedAt: string,
  ): void {
    this.db
      .prepare("UPDATE job_approvals SET status = ?, decision_note = ?, resolved_at = ? WHERE id = ?")
      .run(status, decisionNote, resolvedAt, approvalId);
  }

  listApprovals(jobId: string): JobApprovalRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM job_approvals WHERE job_id = ? ORDER BY created_at DESC, rowid DESC")
      .all(jobId) as unknown as ApprovalRow[];
    return rows.map(mapApprovalRow);
  }
}

function mapProjectRow(row: ProjectRow): JobProjectSummary {
  const roleAssignments = row.role_assignments_json
    ? normalizeRoleAssignments(parseJsonObject(row.role_assignments_json, {}), DEFAULT_JOB_ROLE_ASSIGNMENTS)
    : null;
  const roleModelConfigs = row.role_model_configs_json
    ? normalizeRoleModelConfigs(parseJsonObject(row.role_model_configs_json, {}), DEFAULT_JOB_ROLE_MODEL_CONFIGS)
    : null;
  return {
    id: row.id,
    name: row.name,
    folderPath: row.folder_path,
    githubRepoFullName: row.github_repo_full_name ?? null,
    githubRepoPrivate:
      row.github_repo_private === null || row.github_repo_private === undefined ? null : row.github_repo_private === 1,
    roleAssignments,
    roleModelConfigs,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    jobCount: Number(row.job_count ?? 0),
    activeJobCount: Number(row.active_job_count ?? 0),
    awaitingApprovalCount: Number(row.awaiting_approval_count ?? 0),
    lastJobAt: row.last_job_at ?? null,
  };
}

function mapJobRow(row: JobRow): JobSummary {
  const roleAssignments = row.role_assignments_json
    ? normalizeRoleAssignments(parseJsonObject(row.role_assignments_json, {}), DEFAULT_JOB_ROLE_ASSIGNMENTS)
    : { ...DEFAULT_JOB_ROLE_ASSIGNMENTS };
  const roleModelConfigs = row.role_model_configs_json
    ? normalizeRoleModelConfigs(parseJsonObject(row.role_model_configs_json, {}), DEFAULT_JOB_ROLE_MODEL_CONFIGS)
    : cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS);

  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    projectPath: row.project_path,
    title: row.title,
    jobKind: row.job_kind === "maintenance" ? "maintenance" : "task",
    taskDescription: row.task_description,
    draftTask: row.draft_task,
    draftFolderPath: row.draft_folder_path,
    githubRepoFullName: row.github_repo_full_name ?? null,
    githubRepoPrivate:
      row.github_repo_private === null || row.github_repo_private === undefined ? null : row.github_repo_private === 1,
    githubPublishStatus: row.github_publish_status ?? null,
    githubPublishSummary: row.github_publish_summary ?? null,
    status: row.status,
    currentStage: row.current_stage,
    interruptedStage: row.interrupted_stage,
    revisionRound: Number(row.revision_round),
    maxRevisionRounds: Number(row.max_revision_rounds),
    executionMode: row.execution_mode,
    roleAssignments,
    roleModelConfigs,
    reviewEffortManualOverride: Number(row.review_effort_manual_override ?? 0) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    confirmedAt: row.confirmed_at,
    completedAt: row.completed_at,
    pendingApprovalId: row.pending_approval_id ?? null,
    lastEventPreview: row.last_event_preview ?? null,
  };
}

function mapApprovalRow(row: ApprovalRow): JobApprovalRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    kind: row.kind,
    status: row.status,
    title: row.title,
    summary: row.summary,
    requestedBy: row.requested_by,
    decisionNote: row.decision_note,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

function parseJsonObject<T>(raw: string, fallback: T): T {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as T;
    return fallback;
  } catch {
    return fallback;
  }
}

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}
