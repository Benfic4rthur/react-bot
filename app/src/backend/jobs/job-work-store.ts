import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  JOB_AUDIT_SEVERITIES,
  JOB_PULL_REQUEST_STATUSES,
  JOB_TASK_BRANCH_STATES,
  type JobAudit,
  type JobAuditReport,
  type JobAuditScope,
  type JobAuditStatus,
  type JobFlowKind,
  type JobPullRequest,
  type JobPullRequestChecks,
  type JobPullRequestFeedbackItem,
  type JobPullRequestStatus,
  type JobTaskBranch,
  type JobTaskBranchState,
  PROJECT_GIT_STRATEGIES,
  PROJECT_OWNERSHIPS,
  type ProjectGitPolicy,
  type ProjectKnowledge,
  type ProjectKnowledgeSection,
} from "@openbot/contracts/ipc-job-work";
import type { JobStageId, JobStatus } from "@openbot/contracts/ipc-jobs";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { type ParsedJson, parseJsonText } from "./job-git";

type Row = DynamicRecord;

export interface JobFlowRecord {
  jobId: string;
  kind: JobFlowKind;
  auditId: string | null;
  phaseIndex: number;
  outputs: Record<string, string>;
  previousStatus: JobStatus | null;
  previousStage: JobStageId | null;
  workdir: string | null;
  worktreeToRemove: string | null;
  repoPath: string | null;
  startedAt: string;
  updatedAt: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS job_reviewed_trees(approval_id TEXT PRIMARY KEY REFERENCES job_approvals(id) ON DELETE CASCADE, branch_id TEXT NOT NULL, tree_sha TEXT NOT NULL, parent_sha TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS job_publish_grants (job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE, branch_id TEXT NOT NULL, approval_id TEXT NOT NULL, strategy TEXT NOT NULL, revision TEXT);
CREATE TABLE IF NOT EXISTS project_memory_state(project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, fingerprint TEXT NOT NULL, paths TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS project_git_policies (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  ownership TEXT NOT NULL,
  strategy TEXT NOT NULL,
  base_branch TEXT,
  default_branch TEXT,
  remote_url TEXT,
  repo_full_name TEXT,
  development_branches_json TEXT NOT NULL DEFAULT '[]',
  contribution_notes TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS job_task_branches (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  task_title TEXT NOT NULL,
  ticket_ref TEXT,
  branch TEXT NOT NULL,
  base_branch TEXT NOT NULL,
  base_ref TEXT NOT NULL,
  base_sha TEXT NOT NULL,
  worktree_path TEXT,
  repo_full_name TEXT,
  state TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 1,
  last_commit_sha TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS job_task_branches_project_branch ON job_task_branches(project_id, branch);
CREATE TABLE IF NOT EXISTS job_pull_requests (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  branch_id TEXT NOT NULL UNIQUE,
  repo_full_name TEXT NOT NULL,
  number INTEGER NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  head_branch TEXT NOT NULL,
  base_branch TEXT NOT NULL,
  status TEXT NOT NULL,
  checks_json TEXT NOT NULL DEFAULT '{}',
  feedback_json TEXT NOT NULL DEFAULT '[]',
  last_synced_at TEXT,
  sync_error TEXT,
  notified_key TEXT,
  celebrated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS job_pull_requests_repo_number ON job_pull_requests(repo_full_name, number);
CREATE TABLE IF NOT EXISTS job_audits (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  scope TEXT NOT NULL,
  branch_id TEXT,
  base_ref TEXT,
  head_sha TEXT,
  status TEXT NOT NULL,
  report_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE TABLE IF NOT EXISTS job_flows (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  audit_id TEXT,
  phase_index INTEGER NOT NULL DEFAULT 0,
  outputs_json TEXT NOT NULL DEFAULT '{}',
  previous_status TEXT,
  previous_stage TEXT,
  workdir TEXT,
  worktree_to_remove TEXT,
  repo_path TEXT,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project_knowledge (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  commit_sha TEXT,
  source_job_id TEXT,
  report_markdown TEXT NOT NULL,
  sections_json TEXT NOT NULL DEFAULT '[]',
  modules_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS job_relations (
  job_id TEXT PRIMARY KEY,
  related_job_id TEXT NOT NULL,
  relation TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

function str(row: Row, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
}

function optStr(row: Row, key: string): string | null {
  const value = row[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function num(row: Row, key: string): number {
  const value = row[key];
  return typeof value === "number" ? value : typeof value === "bigint" ? Number(value) : Number(value ?? 0);
}

function pick<T extends string>(value: string, options: readonly T[], fallback: T): T {
  return options.find((option) => option === value) ?? fallback;
}

function json(raw: string, fallback: ParsedJson): ParsedJson {
  try {
    return raw ? parseJsonText(raw) : fallback;
  } catch {
    return fallback;
  }
}

function stringList(raw: string): string[] {
  const parsed = json(raw, []);
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
}

function sections(raw: string): ProjectKnowledgeSection[] {
  const parsed = json(raw, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) =>
    isDynamicRecord(item) && typeof item.title === "string" && typeof item.markdown === "string"
      ? [{ id: typeof item.id === "string" ? item.id : item.title, title: item.title, markdown: item.markdown }]
      : [],
  );
}

function checks(raw: string): JobPullRequestChecks {
  const parsed = json(raw, {});
  const value = isDynamicRecord(parsed) ? parsed : {};
  const count = (key: string) => (typeof value[key] === "number" ? Number(value[key]) : 0);
  return { passed: count("passed"), failed: count("failed"), pending: count("pending") };
}

function feedback(raw: string): JobPullRequestFeedbackItem[] {
  const parsed = json(raw, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item): JobPullRequestFeedbackItem[] => {
    if (!isDynamicRecord(item) || typeof item.id !== "string" || typeof item.body !== "string") return [];
    const kind = item.kind === "review" || item.kind === "inline" || item.kind === "check" ? item.kind : "comment";
    return [
      {
        id: item.id,
        kind,
        author: typeof item.author === "string" ? item.author : "",
        body: item.body,
        path: typeof item.path === "string" ? item.path : null,
        line: typeof item.line === "number" ? item.line : null,
        url: typeof item.url === "string" ? item.url : null,
        createdAt: typeof item.createdAt === "string" ? item.createdAt : "",
      },
    ];
  });
}

export function parseAuditReport(raw: unknown): JobAuditReport | null {
  if (!isDynamicRecord(raw)) return null;
  const textOf = (value: unknown) => (typeof value === "string" ? value : "");
  const list = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  const findings = Array.isArray(raw.findings) ? raw.findings : [];
  return {
    summary: textOf(raw.summary),
    coverage: textOf(raw.coverage),
    limitations: textOf(raw.limitations),
    testsRun: list(raw.testsRun),
    unresolved: list(raw.unresolved),
    findings: findings.flatMap((item, index) => {
      if (!isDynamicRecord(item) || typeof item.title !== "string") return [];
      const files = Array.isArray(item.files) ? item.files : [];
      return [
        {
          id: typeof item.id === "string" && item.id ? item.id : `F${index + 1}`,
          title: item.title,
          severity: pick(textOf(item.severity), JOB_AUDIT_SEVERITIES, "medium"),
          category: textOf(item.category) || "geral",
          confidence: item.confidence === "confirmed" || item.confidence === "disputed" ? item.confidence : "suspected",
          files: files.flatMap((file) => {
            if (typeof file === "string") return [{ path: file, line: null }];
            if (isDynamicRecord(file) && typeof file.path === "string") {
              return [{ path: file.path, line: typeof file.line === "number" ? file.line : null }];
            }
            return [];
          }),
          evidence: textOf(item.evidence),
          impact: textOf(item.impact),
          verification: textOf(item.verification),
          recommendation: textOf(item.recommendation),
          foundBy: list(item.foundBy),
          contestNote: typeof item.contestNote === "string" && item.contestNote ? item.contestNote : null,
          fixedInJobRound: typeof item.fixedInJobRound === "number" ? item.fixedInJobRound : null,
        },
      ];
    }),
  };
}

export class JobWorkStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    this.#db.exec(SCHEMA);
  }

  #get(sql: string, ...params: SQLInputValue[]): Row | null {
    const row = this.#db.prepare(sql).get(...params);
    return row ?? null;
  }

  #all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.#db.prepare(sql).all(...params);
  }

  #run(sql: string, ...params: SQLInputValue[]): void {
    this.#db.prepare(sql).run(...params);
  }

  renameProject(projectId: string, name: string, now: string): void {
    this.#run("UPDATE projects SET name = ?, updated_at = ? WHERE id = ?", name, now, projectId);
  }

  jobKindOf(jobId: string): string | null {
    const row = this.#get("SELECT job_kind FROM jobs WHERE id = ?", jobId);
    return row ? optStr(row, "job_kind") : null;
  }

  onboardingJobIds(): Set<string> {
    return new Set(this.#all("SELECT id FROM jobs WHERE job_kind = 'onboarding'").map((row) => str(row, "id")));
  }

  getPolicy(projectId: string): ProjectGitPolicy | null {
    const row = this.#get("SELECT * FROM project_git_policies WHERE project_id = ?", projectId);
    if (!row) return null;
    return {
      projectId,
      ownership: pick(str(row, "ownership"), PROJECT_OWNERSHIPS, "own"),
      strategy: pick(str(row, "strategy"), PROJECT_GIT_STRATEGIES, "current_branch"),
      baseBranch: optStr(row, "base_branch"),
      defaultBranch: optStr(row, "default_branch"),
      remoteUrl: optStr(row, "remote_url"),
      repoFullName: optStr(row, "repo_full_name"),
      developmentBranches: stringList(str(row, "development_branches_json")),
      contributionNotes: optStr(row, "contribution_notes"),
      updatedAt: str(row, "updated_at"),
    };
  }

  savePolicy(policy: ProjectGitPolicy): ProjectGitPolicy {
    this.#run(
      `INSERT INTO project_git_policies (project_id, ownership, strategy, base_branch, default_branch, remote_url,
        repo_full_name, development_branches_json, contribution_notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET ownership = excluded.ownership, strategy = excluded.strategy,
        base_branch = excluded.base_branch, default_branch = excluded.default_branch, remote_url = excluded.remote_url,
        repo_full_name = excluded.repo_full_name, development_branches_json = excluded.development_branches_json,
        contribution_notes = excluded.contribution_notes, updated_at = excluded.updated_at`,
      policy.projectId,
      policy.ownership,
      policy.strategy,
      policy.baseBranch,
      policy.defaultBranch,
      policy.remoteUrl,
      policy.repoFullName,
      JSON.stringify(policy.developmentBranches),
      policy.contributionNotes,
      policy.updatedAt,
    );
    return policy;
  }

  #branch(row: Row): JobTaskBranch {
    return {
      id: str(row, "id"),
      jobId: str(row, "job_id"),
      projectId: str(row, "project_id"),
      taskTitle: str(row, "task_title"),
      ticketRef: optStr(row, "ticket_ref"),
      branch: str(row, "branch"),
      baseBranch: str(row, "base_branch"),
      baseRef: str(row, "base_ref"),
      baseSha: str(row, "base_sha"),
      worktreePath: optStr(row, "worktree_path"),
      repoFullName: optStr(row, "repo_full_name"),
      state: pick(str(row, "state"), JOB_TASK_BRANCH_STATES, "active"),
      lastCommitSha: optStr(row, "last_commit_sha"),
      createdAt: str(row, "created_at"),
      updatedAt: str(row, "updated_at"),
    };
  }

  listBranches(jobId: string): JobTaskBranch[] {
    return this.#all("SELECT * FROM job_task_branches WHERE job_id = ? ORDER BY created_at", jobId).map((row) =>
      this.#branch(row),
    );
  }

  currentBranch(jobId: string): JobTaskBranch | null {
    const row = this.#get(
      "SELECT * FROM job_task_branches WHERE job_id = ? AND is_current = 1 ORDER BY created_at DESC LIMIT 1",
      jobId,
    );
    return row ? this.#branch(row) : null;
  }

  getBranch(branchId: string): JobTaskBranch | null {
    const row = this.#get("SELECT * FROM job_task_branches WHERE id = ?", branchId);
    return row ? this.#branch(row) : null;
  }

  branchNameTaken(projectId: string, branch: string): boolean {
    return (
      this.#get("SELECT 1 AS found FROM job_task_branches WHERE project_id = ? AND branch = ?", projectId, branch) !==
      null
    );
  }

  createBranch(input: Omit<JobTaskBranch, "id" | "state" | "lastCommitSha" | "updatedAt">): JobTaskBranch {
    const id = randomUUID();
    this.#run("UPDATE job_task_branches SET is_current = 0 WHERE job_id = ?", input.jobId);
    this.#run(
      `INSERT INTO job_task_branches (id, job_id, project_id, task_title, ticket_ref, branch, base_branch, base_ref,
        base_sha, worktree_path, repo_full_name, state, is_current, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`,
      id,
      input.jobId,
      input.projectId,
      input.taskTitle,
      input.ticketRef,
      input.branch,
      input.baseBranch,
      input.baseRef,
      input.baseSha,
      input.worktreePath,
      input.repoFullName,
      input.createdAt,
      input.createdAt,
    );
    const created = this.getBranch(id);
    if (!created) throw new Error("A branch da tarefa não foi registrada.");
    return created;
  }

  makeBranchCurrent(jobId: string, branchId: string, now: string): void {
    this.#run(
      "UPDATE job_task_branches SET is_current = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE job_id = ?",
      branchId,
      jobId,
    );
    this.#run("UPDATE job_task_branches SET updated_at = ? WHERE id = ?", now, branchId);
  }

  releaseBranch(branchId: string): void {
    this.#run("UPDATE job_task_branches SET is_current = 0 WHERE id = ?", branchId);
  }

  releaseCurrentBranch(jobId: string): void {
    this.#run("UPDATE job_task_branches SET is_current = 0 WHERE job_id = ?", jobId);
  }

  setBranchState(branchId: string, state: JobTaskBranchState, now: string, lastCommitSha?: string | null): void {
    if (lastCommitSha !== undefined) {
      this.#run(
        "UPDATE job_task_branches SET state = ?, last_commit_sha = ?, updated_at = ? WHERE id = ?",
        state,
        lastCommitSha,
        now,
        branchId,
      );
      return;
    }
    this.#run("UPDATE job_task_branches SET state = ?, updated_at = ? WHERE id = ?", state, now, branchId);
  }

  setBranchWorktree(branchId: string, worktreePath: string | null, now: string): void {
    this.#run(
      "UPDATE job_task_branches SET worktree_path = ?, updated_at = ? WHERE id = ?",
      worktreePath,
      now,
      branchId,
    );
  }

  #pull(row: Row): JobPullRequest {
    return {
      id: str(row, "id"),
      jobId: str(row, "job_id"),
      branchId: str(row, "branch_id"),
      repoFullName: str(row, "repo_full_name"),
      number: num(row, "number"),
      url: str(row, "url"),
      title: str(row, "title"),
      headBranch: str(row, "head_branch"),
      baseBranch: str(row, "base_branch"),
      status: pick(str(row, "status"), JOB_PULL_REQUEST_STATUSES, "awaiting_review"),
      checks: checks(str(row, "checks_json")),
      feedback: feedback(str(row, "feedback_json")),
      lastSyncedAt: optStr(row, "last_synced_at"),
      syncError: optStr(row, "sync_error"),
      notifiedKey: optStr(row, "notified_key"),
      celebratedAt: optStr(row, "celebrated_at"),
      createdAt: str(row, "created_at"),
      updatedAt: str(row, "updated_at"),
    };
  }

  listPullRequests(jobId: string): JobPullRequest[] {
    return this.#all("SELECT * FROM job_pull_requests WHERE job_id = ? ORDER BY created_at", jobId).map((row) =>
      this.#pull(row),
    );
  }

  activePullRequests(): JobPullRequest[] {
    return this.#all("SELECT * FROM job_pull_requests WHERE status NOT IN ('merged', 'closed')").map((row) =>
      this.#pull(row),
    );
  }

  pullRequestForBranch(branchId: string): JobPullRequest | null {
    const row = this.#get("SELECT * FROM job_pull_requests WHERE branch_id = ?", branchId);
    return row ? this.#pull(row) : null;
  }

  savePullRequest(input: Omit<JobPullRequest, "id" | "updatedAt"> & { id?: string }, now: string): JobPullRequest {
    const existing = this.pullRequestForBranch(input.branchId);
    const id = existing?.id ?? input.id ?? randomUUID();
    this.#run(
      `INSERT INTO job_pull_requests (id, job_id, branch_id, repo_full_name, number, url, title, head_branch, base_branch,
        status, checks_json, feedback_json, last_synced_at, sync_error, notified_key, celebrated_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET number = excluded.number, url = excluded.url, title = excluded.title,
        status = excluded.status, checks_json = excluded.checks_json, feedback_json = excluded.feedback_json,
        last_synced_at = excluded.last_synced_at, sync_error = excluded.sync_error, notified_key = excluded.notified_key,
        celebrated_at = excluded.celebrated_at, updated_at = excluded.updated_at`,
      id,
      input.jobId,
      input.branchId,
      input.repoFullName,
      input.number,
      input.url,
      input.title,
      input.headBranch,
      input.baseBranch,
      input.status,
      JSON.stringify(input.checks),
      JSON.stringify(input.feedback),
      input.lastSyncedAt,
      input.syncError,
      input.notifiedKey,
      input.celebratedAt,
      existing?.createdAt ?? input.createdAt,
      now,
    );
    const saved = this.pullRequestForBranch(input.branchId);
    if (!saved) throw new Error("O pull request não foi registrado.");
    return saved;
  }

  #audit(row: Row): JobAudit {
    const status = str(row, "status");
    return {
      id: str(row, "id"),
      jobId: str(row, "job_id"),
      scope: str(row, "scope") === "changes" ? "changes" : "project",
      branchId: optStr(row, "branch_id"),
      baseRef: optStr(row, "base_ref"),
      headSha: optStr(row, "head_sha"),
      status: status === "completed" || status === "failed" || status === "cancelled" ? status : ("running" as const),
      report: parseAuditReport(json(str(row, "report_json"), null)),
      error: optStr(row, "error"),
      createdAt: str(row, "created_at"),
      completedAt: optStr(row, "completed_at"),
    };
  }

  listAudits(jobId: string): JobAudit[] {
    return this.#all("SELECT * FROM job_audits WHERE job_id = ? ORDER BY created_at", jobId).map((row) =>
      this.#audit(row),
    );
  }

  getAudit(auditId: string): JobAudit | null {
    const row = this.#get("SELECT * FROM job_audits WHERE id = ?", auditId);
    return row ? this.#audit(row) : null;
  }

  createAudit(input: {
    jobId: string;
    scope: JobAuditScope;
    branchId: string | null;
    baseRef: string | null;
    headSha: string | null;
    now: string;
  }): JobAudit {
    const id = randomUUID();
    this.#run(
      `INSERT INTO job_audits (id, job_id, scope, branch_id, base_ref, head_sha, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'running', ?)`,
      id,
      input.jobId,
      input.scope,
      input.branchId,
      input.baseRef,
      input.headSha,
      input.now,
    );
    const created = this.getAudit(id);
    if (!created) throw new Error("A auditoria não foi registrada.");
    return created;
  }

  finishAudit(
    auditId: string,
    status: JobAuditStatus,
    report: JobAuditReport | null,
    error: string | null,
    now: string,
  ): void {
    this.#run(
      "UPDATE job_audits SET status = ?, report_json = ?, error = ?, completed_at = ? WHERE id = ?",
      status,
      report ? JSON.stringify(report) : null,
      error,
      status === "running" ? null : now,
      auditId,
    );
  }

  saveAuditReport(auditId: string, report: JobAuditReport): void {
    this.#run("UPDATE job_audits SET report_json = ? WHERE id = ?", JSON.stringify(report), auditId);
  }

  getFlow(jobId: string): JobFlowRecord | null {
    const row = this.#get("SELECT * FROM job_flows WHERE job_id = ?", jobId);
    if (!row) return null;
    const outputs = json(str(row, "outputs_json"), {});
    const previousStatus = optStr(row, "previous_status");
    const previousStage = optStr(row, "previous_stage");
    return {
      jobId,
      kind: str(row, "kind") === "audit" ? "audit" : str(row, "kind") === "knowledge" ? "knowledge" : "onboarding",
      auditId: optStr(row, "audit_id"),
      phaseIndex: num(row, "phase_index"),
      outputs: isDynamicRecord(outputs)
        ? Object.fromEntries(
            Object.entries(outputs).flatMap(([key, value]) => (typeof value === "string" ? [[key, value]] : [])),
          )
        : {},
      previousStatus: isJobStatus(previousStatus) ? previousStatus : null,
      previousStage: isStageId(previousStage) ? previousStage : null,
      workdir: optStr(row, "workdir"),
      worktreeToRemove: optStr(row, "worktree_to_remove"),
      repoPath: optStr(row, "repo_path"),
      startedAt: str(row, "started_at"),
      updatedAt: str(row, "updated_at"),
    };
  }

  saveFlow(flow: JobFlowRecord): void {
    this.#run(
      `INSERT INTO job_flows (job_id, kind, audit_id, phase_index, outputs_json, previous_status, previous_stage, workdir,
        worktree_to_remove, repo_path, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(job_id) DO UPDATE SET kind = excluded.kind, audit_id = excluded.audit_id,
        phase_index = excluded.phase_index, outputs_json = excluded.outputs_json,
        previous_status = excluded.previous_status, previous_stage = excluded.previous_stage,
        workdir = excluded.workdir, worktree_to_remove = excluded.worktree_to_remove, repo_path = excluded.repo_path,
        updated_at = excluded.updated_at`,
      flow.jobId,
      flow.kind,
      flow.auditId,
      flow.phaseIndex,
      JSON.stringify(flow.outputs),
      flow.previousStatus,
      flow.previousStage,
      flow.workdir,
      flow.worktreeToRemove,
      flow.repoPath,
      flow.startedAt,
      flow.updatedAt,
    );
  }

  deleteFlow(jobId: string): void {
    this.#run("DELETE FROM job_flows WHERE job_id = ?", jobId);
  }

  latestKnowledge(projectId: string): ProjectKnowledge | null {
    const row = this.#get(
      "SELECT * FROM project_knowledge WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1",
      projectId,
    );
    if (!row) return null;
    return {
      id: str(row, "id"),
      projectId,
      commitSha: optStr(row, "commit_sha"),
      sourceJobId: optStr(row, "source_job_id"),
      reportMarkdown: str(row, "report_markdown"),
      sections: sections(str(row, "sections_json")),
      modules: stringList(str(row, "modules_json")),
      createdAt: str(row, "created_at"),
      updatedAt: str(row, "updated_at"),
    };
  }

  saveKnowledge(input: Omit<ProjectKnowledge, "id" | "createdAt" | "updatedAt">, now: string): ProjectKnowledge {
    const id = randomUUID();
    this.#run(
      `INSERT INTO project_knowledge (id, project_id, commit_sha, source_job_id, report_markdown, sections_json,
        modules_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.projectId,
      input.commitSha,
      input.sourceJobId,
      input.reportMarkdown,
      JSON.stringify(input.sections),
      JSON.stringify(input.modules),
      now,
      now,
    );
    const saved = this.latestKnowledge(input.projectId);
    if (!saved) throw new Error("A memória do projeto não foi registrada.");
    return saved;
  }

  relatedJob(jobId: string): string | null {
    const row = this.#get("SELECT related_job_id FROM job_relations WHERE job_id = ?", jobId);
    return row ? optStr(row, "related_job_id") : null;
  }

  relateJobs(jobId: string, relatedJobId: string, relation: string, now: string): void {
    this.#run(
      `INSERT INTO job_relations (job_id, related_job_id, relation, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(job_id) DO UPDATE SET related_job_id = excluded.related_job_id, relation = excluded.relation`,
      jobId,
      relatedJobId,
      relation,
      now,
    );
  }

  maintenanceJobFor(projectId: string): string | null {
    const row = this.#get(
      "SELECT id FROM jobs WHERE project_id = ? AND job_kind = 'maintenance' ORDER BY created_at LIMIT 1",
      projectId,
    );
    return row ? optStr(row, "id") : null;
  }
}

const JOB_STATUSES: readonly JobStatus[] = [
  "awaiting_intake",
  "awaiting_confirmation",
  "awaiting_plan_approval",
  "running",
  "paused_interrupted",
  "awaiting_approval",
  "approved",
  "completed",
  "failed",
  "cancelled",
];

const STAGE_IDS: readonly JobStageId[] = [
  "gpt_plan",
  "claude_implement",
  "antigravity_review",
  "gpt_evaluate",
  "user_approval",
];

function isJobStatus(value: string | null): value is JobStatus {
  return JOB_STATUSES.some((status) => status === value);
}

function isStageId(value: string | null): value is JobStageId {
  return STAGE_IDS.some((stage) => stage === value);
}

export function pullRequestStatusOf(value: string): JobPullRequestStatus {
  return pick(value, JOB_PULL_REQUEST_STATUSES, "awaiting_review");
}
