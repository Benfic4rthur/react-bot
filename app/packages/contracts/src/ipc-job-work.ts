import { type DynamicRecord, isDynamicRecord } from "./runtime-values";

export const PROJECT_OWNERSHIPS = ["own", "collaborative"] as const;
export type ProjectOwnership = (typeof PROJECT_OWNERSHIPS)[number];

export const PROJECT_GIT_STRATEGIES = ["current_branch", "branch_push", "branch_pr", "local_only"] as const;
export type ProjectGitStrategy = (typeof PROJECT_GIT_STRATEGIES)[number];

export const PROJECT_GIT_STRATEGY_LABELS: Record<ProjectGitStrategy, string> = {
  current_branch: "Trabalhar direto na branch atual",
  branch_push: "Uma branch por tarefa, publicada nela",
  branch_pr: "Uma branch por tarefa, com pull request",
  local_only: "Somente local (sem repositório remoto)",
};

export interface ProjectGitPolicy {
  projectId: string;
  ownership: ProjectOwnership;
  strategy: ProjectGitStrategy;
  baseBranch: string | null;
  defaultBranch: string | null;
  remoteUrl: string | null;
  repoFullName: string | null;
  developmentBranches: string[];
  contributionNotes: string | null;
  updatedAt: string;
}

export const JOB_TASK_BRANCH_STATES = ["active", "published", "merged", "closed"] as const;
export type JobTaskBranchState = (typeof JOB_TASK_BRANCH_STATES)[number];

export interface JobTaskBranch {
  id: string;
  jobId: string;
  projectId: string;
  taskTitle: string;
  ticketRef: string | null;
  branch: string;
  baseBranch: string;
  baseRef: string;
  baseSha: string;
  worktreePath: string | null;
  repoFullName: string | null;
  state: JobTaskBranchState;
  lastCommitSha: string | null;
  createdAt: string;
  updatedAt: string;
}

export const JOB_PULL_REQUEST_STATUSES = [
  "awaiting_review",
  "changes_requested",
  "checks_failed",
  "approved",
  "merged",
  "closed",
] as const;
export type JobPullRequestStatus = (typeof JOB_PULL_REQUEST_STATUSES)[number];

export const JOB_PULL_REQUEST_STATUS_LABELS: Record<JobPullRequestStatus, string> = {
  awaiting_review: "Aguardando revisão",
  changes_requested: "Alterações solicitadas",
  checks_failed: "Verificações de CI com falha",
  approved: "Aprovado, aguardando merge",
  merged: "Integrado (merge feito)",
  closed: "Fechado sem merge",
};

export interface JobPullRequestFeedbackItem {
  id: string;
  kind: "review" | "inline" | "comment" | "check";
  author: string;
  body: string;
  path: string | null;
  line: number | null;
  url: string | null;
  createdAt: string;
}

export interface JobPullRequestChecks {
  passed: number;
  failed: number;
  pending: number;
}

export interface JobPullRequest {
  id: string;
  jobId: string;
  branchId: string;
  repoFullName: string;
  number: number;
  url: string;
  title: string;
  headBranch: string;
  baseBranch: string;
  status: JobPullRequestStatus;
  checks: JobPullRequestChecks;
  feedback: JobPullRequestFeedbackItem[];
  lastSyncedAt: string | null;
  syncError: string | null;
  notifiedKey: string | null;
  celebratedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const JOB_AUDIT_SCOPES = ["project", "changes"] as const;
export type JobAuditScope = (typeof JOB_AUDIT_SCOPES)[number];

export const JOB_AUDIT_SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type JobAuditSeverity = (typeof JOB_AUDIT_SEVERITIES)[number];

export const JOB_AUDIT_SEVERITY_LABELS: Record<JobAuditSeverity, string> = {
  critical: "Crítico",
  high: "Alto",
  medium: "Médio",
  low: "Baixo",
  info: "Informativo",
};

export type JobAuditConfidence = "confirmed" | "suspected" | "disputed";

export interface JobAuditFileRef {
  path: string;
  line: number | null;
}

export interface JobAuditFinding {
  id: string;
  title: string;
  severity: JobAuditSeverity;
  category: string;
  confidence: JobAuditConfidence;
  files: JobAuditFileRef[];
  evidence: string;
  impact: string;
  verification: string;
  recommendation: string;
  foundBy: string[];
  contestNote: string | null;
  fixedInJobRound: number | null;
}

export interface JobAuditReport {
  summary: string;
  coverage: string;
  limitations: string;
  testsRun: string[];
  findings: JobAuditFinding[];
  unresolved: string[];
}

export type JobAuditStatus = "running" | "completed" | "failed" | "cancelled";

export interface JobAudit {
  id: string;
  jobId: string;
  scope: JobAuditScope;
  branchId: string | null;
  baseRef: string | null;
  headSha: string | null;
  status: JobAuditStatus;
  report: JobAuditReport | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ProjectKnowledgeSection {
  id: string;
  title: string;
  markdown: string;
}

export interface ProjectKnowledge {
  id: string;
  projectId: string;
  commitSha: string | null;
  sourceJobId: string | null;
  reportMarkdown: string;
  sections: ProjectKnowledgeSection[];
  modules: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ProjectKnowledgeInfo {
  commitSha: string | null;
  currentSha: string | null;
  stale: boolean;
  updatedAt: string;
  sourceJobId: string | null;
  sections: ProjectKnowledgeSection[];
}

export type JobFlowKind = "onboarding" | "audit" | "knowledge";

export interface JobFlowPhaseInfo {
  id: string;
  label: string;
  state: "pending" | "running" | "done";
}

export interface JobFlowInfo {
  kind: JobFlowKind;
  auditId: string | null;
  phases: JobFlowPhaseInfo[];
}

export interface ProjectRoadmapStage {
  title: string;
  goal: string;
  done: boolean;
}

export interface ProjectRoadmapInfo {
  stages: ProjectRoadmapStage[];
  current: number | null;
  activeJobId: string | null;
  lastJobId: string;
}

/** A creation job can take a request between two stages. Only continueRoadmap starts the next stage. */
export function improvesBetweenStages(
  job: { id: string; jobKind: string },
  roadmap: ProjectRoadmapInfo | null | undefined,
): boolean {
  return Boolean(
    roadmap &&
      job.jobKind === "task" &&
      roadmap.activeJobId === null &&
      roadmap.current !== null &&
      roadmap.lastJobId === job.id &&
      roadmap.stages.some((stage) => stage.done),
  );
}

export interface JobWorkInfo {
  roadmap?: ProjectRoadmapInfo | null;
  policy: ProjectGitPolicy | null;
  branch: JobTaskBranch | null;
  branches: JobTaskBranch[];
  pullRequests: JobPullRequest[];
  audits: JobAudit[];
  knowledge: ProjectKnowledgeInfo | null;
  flow: JobFlowInfo | null;
  maintenanceJobId: string | null;
}

export type OnboardingSource = { kind: "local"; folderPath: string } | { kind: "github"; repo: string };

export interface OnboardingSourceInfo {
  kind: OnboardingSource["kind"];
  folderPath: string | null;
  isGitRepo: boolean;
  remoteUrl: string | null;
  repoFullName: string | null;
  repoPrivate: boolean | null;
  defaultBranch: string | null;
  currentBranch: string | null;
  branches: string[];
  developmentBranches: string[];
  hasLocalChanges: boolean;
  suggestedName: string;
  suggestedOwnership: ProjectOwnership;
  ownershipReason: string;
  viewerLogin: string | null;
  viewerCanPush: boolean | null;
  contributionFiles: string[];
  aiPolicyFiles: string[];
  warnings: string[];
}

export interface GitHubRepoListing {
  fullName: string;
  private: boolean;
  description: string | null;
  updatedAt: string | null;
}

export interface ListGitHubReposResult {
  repos: GitHubRepoListing[];
  error: string | null;
}

export interface StartOnboardingInput {
  jobId: string;
  name: string;
  source: OnboardingSource;
  destinationParent: string | null;
  ownership: ProjectOwnership;
  strategy: ProjectGitStrategy;
  baseBranch: string | null;
  aiPolicyConfirmed: boolean;
}

export interface ResolvePullInput {
  jobId: string;
  pullId: string;
}
export function parseResolvePullInput(value: unknown): ResolvePullInput {
  const input = record(value, "ResolvePullInput");
  return { jobId: text(input.jobId, "jobId"), pullId: text(input.pullId, "pullId") };
}
export interface SetProjectGitPolicyInput {
  ownership?: ProjectOwnership;
  aiPolicyConfirmed?: boolean;
  jobId: string;
  strategy: ProjectGitStrategy;
  baseBranch: string | null;
}

export interface StartJobAuditInput {
  jobId: string;
  scope: JobAuditScope;
}

export interface FixAuditFindingsInput {
  jobId: string;
  auditId: string;
  findingIds: string[];
  note?: string;
}

function record(value: unknown, label: string): DynamicRecord {
  if (!isDynamicRecord(value)) throw new Error(`Expected ${label} object.`);
  return value;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Expected non-empty ${label}.`);
  return value.trim();
}

function optionalText(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error(`Expected ${label} to be a string.`);
  return value.trim() || null;
}

function oneOf<T extends string>(value: unknown, options: readonly T[], label: string): T {
  const found = options.find((option) => option === value);
  if (!found) throw new Error(`Expected ${label} to be one of ${options.join(", ")}.`);
  return found;
}

export function isProjectGitStrategy(value: unknown): value is ProjectGitStrategy {
  return PROJECT_GIT_STRATEGIES.some((option) => option === value);
}

export function parseOnboardingSource(value: unknown): OnboardingSource {
  const input = record(value, "OnboardingSource");
  if (input.kind === "local") return { kind: "local", folderPath: text(input.folderPath, "folderPath") };
  if (input.kind === "github") return { kind: "github", repo: text(input.repo, "repo") };
  throw new Error("Expected OnboardingSource kind to be local or github.");
}

export function parseStartOnboardingInput(value: unknown): StartOnboardingInput {
  const input = record(value, "StartOnboardingInput");
  if (typeof input.aiPolicyConfirmed !== "boolean") throw new Error("Expected boolean aiPolicyConfirmed.");
  return {
    jobId: text(input.jobId, "jobId"),
    name: text(input.name, "name").slice(0, 120),
    source: parseOnboardingSource(input.source),
    destinationParent: optionalText(input.destinationParent, "destinationParent"),
    ownership: oneOf(input.ownership, PROJECT_OWNERSHIPS, "ownership"),
    strategy: oneOf(input.strategy, PROJECT_GIT_STRATEGIES, "strategy"),
    baseBranch: optionalText(input.baseBranch, "baseBranch"),
    aiPolicyConfirmed: input.aiPolicyConfirmed,
  };
}

export function parseSetProjectGitPolicyInput(value: unknown): SetProjectGitPolicyInput {
  const input = record(value, "SetProjectGitPolicyInput");
  return {
    ...(input.ownership === undefined ? {} : { ownership: oneOf(input.ownership, PROJECT_OWNERSHIPS, "ownership") }),
    aiPolicyConfirmed: input.aiPolicyConfirmed === true,
    jobId: text(input.jobId, "jobId"),
    strategy: oneOf(input.strategy, PROJECT_GIT_STRATEGIES, "strategy"),
    baseBranch: optionalText(input.baseBranch, "baseBranch"),
  };
}

export function parseStartJobAuditInput(value: unknown): StartJobAuditInput {
  const input = record(value, "StartJobAuditInput");
  return { jobId: text(input.jobId, "jobId"), scope: oneOf(input.scope, JOB_AUDIT_SCOPES, "scope") };
}

export function parseFixAuditFindingsInput(value: unknown): FixAuditFindingsInput {
  const input = record(value, "FixAuditFindingsInput");
  if (!Array.isArray(input.findingIds) || input.findingIds.length === 0) {
    throw new Error("Expected at least one finding id.");
  }
  const note = optionalText(input.note, "note");
  return {
    jobId: text(input.jobId, "jobId"),
    auditId: text(input.auditId, "auditId"),
    findingIds: input.findingIds.map((id) => text(id, "findingId")),
    ...(note ? { note } : {}),
  };
}

export interface AuditEligibility {
  project: boolean;
  available: boolean;
  commits: number;
  local: number;
  untracked: number;
  reason: string;
}
