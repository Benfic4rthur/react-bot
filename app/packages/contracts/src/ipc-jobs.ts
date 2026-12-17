import { type AgentProviderId, isAgentProvider } from "./agent-providers";
import { type DynamicRecord, isDynamicRecord, isString } from "./runtime-values";

export const JOB_STAGE_ORDER = [
  "gpt_plan",
  "claude_implement",
  "antigravity_review",
  "gpt_evaluate",
  "user_approval",
] as const;

export type JobStageId = (typeof JOB_STAGE_ORDER)[number];

export const JOB_WORKFLOW_ROLES = ["plan", "implement", "review", "evaluate"] as const;
export type JobWorkflowRole = (typeof JOB_WORKFLOW_ROLES)[number];

export interface JobRoleAssignments {
  plan: AgentProviderId;
  implement: AgentProviderId;
  review: AgentProviderId;
  evaluate: AgentProviderId;
}

export const DEFAULT_JOB_ROLE_ASSIGNMENTS: JobRoleAssignments = {
  plan: "codex",
  implement: "claude",
  review: "antigravity",
  evaluate: "codex",
};

export const JOB_PROVIDER_DISPLAY_NAMES: Readonly<Partial<Record<AgentProviderId, string>>> = {
  codex: "GPT (Codex)",
  claude: "Claude",
  antigravity: "Antigravity",
  grok: "Grok",
  opencode: "OpenCode",
  cursor: "Cursor",
  cline: "Cline",
  kimi: "Kimi",
  devin: "Devin",
  copilot: "GitHub Copilot",
  mistral: "Mistral Vibe",
  hermes: "Hermes",
  pi: "Pi",
  muse: "Muse",
  inception: "Inception",
  deepseek: "DeepSeek",
  openrouter: "OpenRouter",
  acp: "ACP Personalizado",
};

export function jobProviderDisplayName(providerId: AgentProviderId): string {
  return JOB_PROVIDER_DISPLAY_NAMES[providerId] ?? providerId;
}

export function roleForStage(stage: JobStageId): JobWorkflowRole | null {
  switch (stage) {
    case "gpt_plan":
      return "plan";
    case "claude_implement":
      return "implement";
    case "antigravity_review":
      return "review";
    case "gpt_evaluate":
      return "evaluate";
    case "user_approval":
      return null;
  }
}

export type JobStatus =
  | "awaiting_intake"
  | "awaiting_confirmation"
  | "running"
  | "paused_interrupted"
  | "awaiting_approval"
  | "approved"
  | "completed"
  | "failed"
  | "cancelled";

export type JobExecutionMode = "openbot_live" | "local_sandbox";

export type JobAgentRole = AgentProviderId | "gpt" | "claude" | "antigravity" | "user" | "system";

export type JobTimelineEventKind =
  | "user_message"
  | "agent_message"
  | "decision"
  | "agent_action"
  | "stage_started"
  | "stage_completed"
  | "stage_interrupted"
  | "files_changed"
  | "test_result"
  | "review_report"
  | "approval_request"
  | "approval_response"
  | "system_notice";

export interface JobProjectSummary {
  id: string;
  name: string;
  folderPath: string;
  githubRepoFullName: string | null;
  githubRepoPrivate: boolean | null;
  createdAt: string;
  updatedAt: string;
  jobCount: number;
  activeJobCount: number;
  awaitingApprovalCount: number;
  lastJobAt: string | null;
}

export type JobGitHubPublishStatus = "idle" | "publishing" | "published" | "failed";

export interface JobSummary {
  id: string;
  projectId: string | null;
  projectName: string | null;
  projectPath: string | null;
  title: string;
  taskDescription: string;
  draftTask: string;
  draftFolderPath: string | null;
  githubRepoFullName: string | null;
  githubRepoPrivate: boolean | null;
  githubPublishStatus: JobGitHubPublishStatus | null;
  githubPublishSummary: string | null;
  status: JobStatus;
  currentStage: JobStageId | null;
  interruptedStage: JobStageId | null;
  revisionRound: number;
  maxRevisionRounds: number;
  executionMode: JobExecutionMode;
  roleAssignments: JobRoleAssignments;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  completedAt: string | null;
  pendingApprovalId: string | null;
  lastEventPreview: string | null;
}

export interface JobStageRun {
  id: string;
  jobId: string;
  stage: JobStageId;
  actor: JobAgentRole;
  round: number;
  status: "running" | "completed" | "interrupted" | "failed";
  inputSummary: string;
  outputSummary: string;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface JobChangedFile {
  id: string;
  jobId: string;
  stageRunId: string | null;
  filePath: string;
  changeType: "added" | "modified" | "deleted";
  summary: string;
  diffPreview: string | null;
  createdAt: string;
}

export interface JobTestResult {
  id: string;
  jobId: string;
  stageRunId: string | null;
  command: string;
  status: "passed" | "failed" | "skipped";
  passedCount: number;
  failedCount: number;
  durationMs: number;
  output: string;
  createdAt: string;
}

export interface JobReviewFinding {
  id: string;
  severity: "blocking" | "warning" | "note";
  filePath: string | null;
  title: string;
  description: string;
}

export interface JobReviewReport {
  id: string;
  jobId: string;
  stageRunId: string | null;
  reviewer: string;
  round: number;
  verdict: "approved" | "changes_requested";
  summary: string;
  findings: JobReviewFinding[];
  regressionsChecked: string[];
  createdAt: string;
}

export interface JobApprovalRecord {
  id: string;
  jobId: string;
  kind: "final_result";
  status: "pending" | "approved" | "changes_requested";
  title: string;
  summary: string;
  requestedBy: string;
  decisionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface JobTimelineEvent {
  id: string;
  jobId: string;
  seq: number;
  kind: JobTimelineEventKind;
  actor: JobAgentRole;
  stage: JobStageId | "intake" | null;
  title: string;
  body: string;
  metadata: DynamicRecord;
  createdAt: string;
}

export interface JobProviderAvailability {
  role: "gpt" | "claude" | "antigravity" | "other";
  providerId: AgentProviderId;
  label: string;
  available: boolean;
  reason: string | null;
}

export interface JobWorkspaceOverview {
  projects: JobProjectSummary[];
  jobs: JobSummary[];
  providerStatus: JobProviderAvailability[];
  defaultRoleAssignments: JobRoleAssignments;
}

export interface JobDetail {
  job: JobSummary;
  project: JobProjectSummary | null;
  stageRuns: JobStageRun[];
  timeline: JobTimelineEvent[];
  changedFiles: JobChangedFile[];
  testResults: JobTestResult[];
  reviews: JobReviewReport[];
  approvals: JobApprovalRecord[];
  providerStatus: JobProviderAvailability[];
  defaultRoleAssignments: JobRoleAssignments;
}

export interface CreateJobInput {
  projectId?: string;
  executionMode?: JobExecutionMode;
  roleAssignments?: Partial<JobRoleAssignments>;
}

export interface ListJobsInput {
  projectId?: string;
}

export interface SendJobMessageInput {
  jobId: string;
  text: string;
}

export interface PickJobFolderInput {
  jobId: string;
}

export interface PickJobFolderResult {
  outcome: "selected" | "cancelled";
  folderPath: string | null;
  detail: JobDetail;
}

export interface SetJobFolderInput {
  jobId: string;
  folderPath: string;
}

export interface ConfirmJobStartInput {
  jobId: string;
  taskDescription?: string;
  folderPath?: string;
  executionMode?: JobExecutionMode;
  roleAssignments?: JobRoleAssignments;
  githubRepoFullName?: string | null;
  githubRepoPrivate?: boolean | null;
}

export interface DecideJobApprovalInput {
  jobId: string;
  approved: boolean;
  note?: string;
  publishToGitHub?: boolean;
  githubRepoFullName?: string | null;
  githubRepoPrivate?: boolean | null;
}

export interface SetProjectGitHubRepoInput {
  projectId: string;
  repoFullName: string | null;
  repoPrivate?: boolean | null;
}

export interface SetJobGitHubRepoInput {
  jobId: string;
  repoFullName: string | null;
  repoPrivate?: boolean | null;
}

export interface SetJobExecutionModeInput {
  jobId: string;
  executionMode: JobExecutionMode;
}

export interface SetJobRoleAssignmentsInput {
  jobId: string;
  roleAssignments: JobRoleAssignments;
}

export type ReactBotUpdatePhase =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "ready-to-install"
  | "installing"
  | "error";

export interface ReactBotUpdateState {
  phase: ReactBotUpdatePhase;
  currentVersion: string;
  latestVersion: string | null;
  releaseTitle: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  downloadPercent: number | null;
  assetKind: "zip" | "installer" | null;
  checkedAt: string | null;
  error: string | null;
}

export interface JobPushEvent {
  type: "workspace-updated" | "job-updated";
  jobId?: string;
}

function requireRecord(value: unknown, label: string): DynamicRecord {
  if (!isDynamicRecord(value)) throw new Error(`Expected ${label} object.`);
  return value;
}

function requireNonEmptyString(value: unknown, label: string): string {
  if (!isString(value) || value.trim().length === 0) throw new Error(`Expected non-empty ${label}.`);
  return value.trim();
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (!isString(value)) throw new Error(`Expected string ${label}.`);
  return value.trim();
}

function optionalExecutionMode(value: unknown): JobExecutionMode | undefined {
  if (value === undefined) return undefined;
  if (value === "openbot_live" || value === "local_sandbox") return value;
  throw new Error("Expected executionMode to be openbot_live or local_sandbox.");
}

function requireProviderId(value: unknown, label: string): AgentProviderId {
  if (!isAgentProvider(value)) throw new Error(`Expected valid provider for ${label}.`);
  return value;
}

export function parseJobRoleAssignments(value: unknown): JobRoleAssignments {
  const record = requireRecord(value, "JobRoleAssignments");
  return {
    plan: requireProviderId(record.plan, "plan"),
    implement: requireProviderId(record.implement, "implement"),
    review: requireProviderId(record.review, "review"),
    evaluate: requireProviderId(record.evaluate, "evaluate"),
  };
}

function optionalPartialRoleAssignments(value: unknown): Partial<JobRoleAssignments> | undefined {
  if (value === undefined) return undefined;
  const record = requireRecord(value, "Partial<JobRoleAssignments>");
  const result: Partial<JobRoleAssignments> = {};
  if (record.plan !== undefined) result.plan = requireProviderId(record.plan, "plan");
  if (record.implement !== undefined) result.implement = requireProviderId(record.implement, "implement");
  if (record.review !== undefined) result.review = requireProviderId(record.review, "review");
  if (record.evaluate !== undefined) result.evaluate = requireProviderId(record.evaluate, "evaluate");
  return result;
}

export function normalizeRoleAssignments(
  value: unknown,
  fallback: JobRoleAssignments = DEFAULT_JOB_ROLE_ASSIGNMENTS,
): JobRoleAssignments {
  if (!isDynamicRecord(value)) return { ...fallback };
  return {
    plan: isAgentProvider(value.plan) ? value.plan : fallback.plan,
    implement: isAgentProvider(value.implement) ? value.implement : fallback.implement,
    review: isAgentProvider(value.review) ? value.review : fallback.review,
    evaluate: isAgentProvider(value.evaluate) ? value.evaluate : fallback.evaluate,
  };
}

export function parseJobId(value: unknown): string {
  return requireNonEmptyString(value, "jobId");
}

export function parseCreateJobInput(value: unknown): CreateJobInput | undefined {
  if (value === undefined) return undefined;
  const record = requireRecord(value, "CreateJobInput");
  return {
    projectId: optionalString(record.projectId, "projectId"),
    executionMode: optionalExecutionMode(record.executionMode),
    roleAssignments: optionalPartialRoleAssignments(record.roleAssignments),
  };
}

export function parseListJobsInput(value: unknown): ListJobsInput | undefined {
  if (value === undefined) return undefined;
  const record = requireRecord(value, "ListJobsInput");
  return {
    projectId: optionalString(record.projectId, "projectId"),
  };
}

export function parseSendJobMessageInput(value: unknown): SendJobMessageInput {
  const record = requireRecord(value, "SendJobMessageInput");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    text: requireNonEmptyString(record.text, "text"),
  };
}

export function parsePickJobFolderInput(value: unknown): PickJobFolderInput {
  const record = requireRecord(value, "PickJobFolderInput");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
  };
}

export function parseSetJobFolderInput(value: unknown): SetJobFolderInput {
  const record = requireRecord(value, "SetJobFolderInput");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    folderPath: requireNonEmptyString(record.folderPath, "folderPath"),
  };
}

function optionalNullableRepoName(value: unknown, label: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isString(value)) throw new Error(`Expected string or null for ${label}.`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(trimmed)) {
    throw new Error(`Invalid GitHub repository format for ${label}: expected owner/repo.`);
  }
  return trimmed;
}

function optionalNullableBoolean(value: unknown, label: string): boolean | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "boolean") throw new Error(`Expected boolean or null for ${label}.`);
  return value;
}

export function parseConfirmJobStartInput(value: unknown): ConfirmJobStartInput {
  const record = requireRecord(value, "ConfirmJobStartInput");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    taskDescription: optionalString(record.taskDescription, "taskDescription"),
    folderPath: optionalString(record.folderPath, "folderPath"),
    executionMode: optionalExecutionMode(record.executionMode),
    roleAssignments: record.roleAssignments === undefined ? undefined : parseJobRoleAssignments(record.roleAssignments),
    githubRepoFullName: optionalNullableRepoName(record.githubRepoFullName, "githubRepoFullName"),
    githubRepoPrivate: optionalNullableBoolean(record.githubRepoPrivate, "githubRepoPrivate"),
  };
}

export function parseDecideJobApprovalInput(value: unknown): DecideJobApprovalInput {
  const record = requireRecord(value, "DecideJobApprovalInput");
  if (typeof record.approved !== "boolean") throw new Error("Expected boolean approved.");
  if (record.publishToGitHub !== undefined && typeof record.publishToGitHub !== "boolean") {
    throw new Error("Expected boolean publishToGitHub.");
  }
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    approved: record.approved,
    note: optionalString(record.note, "note"),
    publishToGitHub: record.publishToGitHub,
    githubRepoFullName: optionalNullableRepoName(record.githubRepoFullName, "githubRepoFullName"),
    githubRepoPrivate: optionalNullableBoolean(record.githubRepoPrivate, "githubRepoPrivate"),
  };
}

export function parseSetProjectGitHubRepoInput(value: unknown): SetProjectGitHubRepoInput {
  const record = requireRecord(value, "SetProjectGitHubRepoInput");
  const repoFullName = optionalNullableRepoName(record.repoFullName, "repoFullName");
  return {
    projectId: requireNonEmptyString(record.projectId, "projectId"),
    repoFullName: repoFullName ?? null,
    repoPrivate: optionalNullableBoolean(record.repoPrivate, "repoPrivate") ?? null,
  };
}

export function parseSetJobGitHubRepoInput(value: unknown): SetJobGitHubRepoInput {
  const record = requireRecord(value, "SetJobGitHubRepoInput");
  const repoFullName = optionalNullableRepoName(record.repoFullName, "repoFullName");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    repoFullName: repoFullName ?? null,
    repoPrivate: optionalNullableBoolean(record.repoPrivate, "repoPrivate") ?? null,
  };
}

export function parseSetJobExecutionModeInput(value: unknown): SetJobExecutionModeInput {
  const record = requireRecord(value, "SetJobExecutionModeInput");
  const mode = optionalExecutionMode(record.executionMode);
  if (!mode) throw new Error("Expected executionMode.");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    executionMode: mode,
  };
}

export function parseSetJobRoleAssignmentsInput(value: unknown): SetJobRoleAssignmentsInput {
  const record = requireRecord(value, "SetJobRoleAssignmentsInput");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    roleAssignments: parseJobRoleAssignments(record.roleAssignments),
  };
}
