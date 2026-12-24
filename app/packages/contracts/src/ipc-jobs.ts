import { type AgentProviderId, isAgentProvider } from "./agent-providers";
import {
  type AgentModelListing,
  type AgentReasoningEffort,
  defaultProviderModel,
  isReasoningEffort,
} from "./ipc-agent-identity";
import type { JobWorkInfo } from "./ipc-job-work";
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

export interface JobRoleModelConfig {
  model: string | null;
  reasoningEffort: AgentReasoningEffort | null;
  fallbackProviderId?: AgentProviderId | null;
  fallbackModel?: string | null;
  fallbackReasoningEffort?: AgentReasoningEffort | null;
  primaryProviderId?: AgentProviderId | null;
  primaryModel?: string | null;
  primaryReasoningEffort?: AgentReasoningEffort | null;
  chosenEfforts?: Partial<Record<AgentProviderId, AgentReasoningEffort>>;
}

export interface JobRoleModelConfigs {
  plan: JobRoleModelConfig;
  implement: JobRoleModelConfig;
  review: JobRoleModelConfig;
  evaluate: JobRoleModelConfig;
}

export const DEFAULT_JOB_REASONING_EFFORT: AgentReasoningEffort = "medium";

export const REASONING_EFFORT_ORDER: readonly AgentReasoningEffort[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
];

const FALLBACK_ESCALATION_EFFORTS: readonly AgentReasoningEffort[] = ["low", "medium", "high", "xhigh", "max"];

export function reasoningEffortRank(effort: AgentReasoningEffort): number {
  return REASONING_EFFORT_ORDER.indexOf(effort);
}

export function nextSupportedReasoningEffort(
  current: AgentReasoningEffort | null | undefined,
  supported: readonly AgentReasoningEffort[] | null | undefined,
): AgentReasoningEffort | null {
  const effectiveCurrent: AgentReasoningEffort = current ?? DEFAULT_JOB_REASONING_EFFORT;
  const currentRank = reasoningEffortRank(effectiveCurrent);
  const pool = supported && supported.length > 0 ? [...new Set(supported)] : [...FALLBACK_ESCALATION_EFFORTS];
  pool.sort((a, b) => reasoningEffortRank(a) - reasoningEffortRank(b));
  for (const candidate of pool) {
    if (reasoningEffortRank(candidate) > currentRank) {
      return candidate;
    }
  }
  return null;
}

export type ReviewEffortEscalationReason = "escalated" | "kept_trivial" | "disabled" | "at_max_effort";

export interface ReviewEffortEscalationRecord {
  shouldEscalate: boolean;
  applied: boolean;
  reason: ReviewEffortEscalationReason;
  previousEffort: AgentReasoningEffort;
  nextEffort: AgentReasoningEffort;
  round: number;
  reviewerProviderId: AgentProviderId;
  reviewerModel: string | null;
  justification: string | null;
}

export const DEFAULT_JOB_ROLE_MODEL_CONFIGS: JobRoleModelConfigs = {
  plan: { model: null, reasoningEffort: DEFAULT_JOB_REASONING_EFFORT },
  implement: { model: null, reasoningEffort: DEFAULT_JOB_REASONING_EFFORT },
  review: { model: null, reasoningEffort: DEFAULT_JOB_REASONING_EFFORT },
  evaluate: { model: null, reasoningEffort: DEFAULT_JOB_REASONING_EFFORT },
};

export interface JobModelOption {
  provider: AgentProviderId;
  id: string;
  name: string;
  defaultReasoningEffort: AgentReasoningEffort;
  supportedReasoningEfforts: AgentReasoningEffort[];
  listing?: AgentModelListing;
}

function modelVersionTuple(id: string): number[] {
  const matches = id.match(/\d+(?:[.-]\d+)*/gu);
  if (!matches || matches.length === 0) return [];
  let best: number[] = [];
  for (const token of matches) {
    const parts = token.split(/[.-]/u).map((part) => Number.parseInt(part, 10));
    if (parts.some((part) => Number.isNaN(part) || part >= 2000)) continue;
    if (compareVersionTuples(parts, best) > 0) best = parts;
  }
  return best;
}

function compareVersionTuples(a: readonly number[], b: readonly number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function preferredFamilyRank(providerId: AgentProviderId, id: string): number {
  const lower = id.toLowerCase();
  if (providerId === "claude") {
    if (lower.includes("opus")) return 4;
    if (lower.includes("sonnet")) return 3;
    if (lower.includes("fable")) return 2;
    if (lower.includes("haiku")) return 1;
    return 0;
  }
  if (providerId === "codex") {
    if (lower.includes("mini") || lower.includes("nano") || lower.includes("spark")) return 0;
    if (lower.includes("astra")) return 4;
    if (lower.includes("sol")) return 3;
    if (lower.includes("luna")) return 2;
    if (lower.includes("terra")) return 1;
    return 2;
  }
  if (providerId === "antigravity") {
    if (lower.includes("neon")) return 4;
    if (lower.includes("gemini")) return 3;
    if (lower.includes("opus")) return 2;
    return 1;
  }
  return 0;
}

export function pickLatestProviderModel<
  T extends { provider: AgentProviderId; id: string; listing?: AgentModelListing },
>(providerId: AgentProviderId, models: readonly T[]): T | undefined {
  const forProvider = models.filter((entry) => entry.provider === providerId);
  if (forProvider.length === 0) return undefined;
  const active = forProvider.filter((entry) => entry.listing !== "older");
  const pool = active.length > 0 ? active : forProvider;
  const defaultId = defaultProviderModel(providerId);
  if (providerId !== "codex" && providerId !== "claude" && providerId !== "antigravity") {
    return (defaultId ? pool.find((entry) => entry.id === defaultId) : undefined) ?? pool[0];
  }
  let best = pool[0];
  if (!best) return undefined;
  for (const candidate of pool.slice(1)) {
    const candidateRank = preferredFamilyRank(providerId, candidate.id);
    const bestRank = preferredFamilyRank(providerId, best.id);
    const versionDiff = compareVersionTuples(modelVersionTuple(candidate.id), modelVersionTuple(best.id));
    const candidateIsNew = candidate.listing === "new" ? 1 : 0;
    const bestIsNew = best.listing === "new" ? 1 : 0;
    if (providerId === "claude" || providerId === "antigravity") {
      if (
        candidateRank > bestRank ||
        (candidateRank === bestRank && versionDiff > 0) ||
        (candidateRank === bestRank && versionDiff === 0 && candidateIsNew > bestIsNew)
      ) {
        best = candidate;
      }
    } else if (
      versionDiff > 0 ||
      (versionDiff === 0 && candidateRank > bestRank) ||
      (versionDiff === 0 && candidateRank === bestRank && candidateIsNew > bestIsNew)
    ) {
      best = candidate;
    }
  }
  return best;
}

export type JobKind = "task" | "maintenance" | "onboarding";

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

export function workingRole(job: { status: JobStatus; currentStage: JobStageId | null }): JobWorkflowRole | null {
  return job.status === "running" && job.currentStage ? roleForStage(job.currentStage) : null;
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
  | "awaiting_plan_approval"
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
  roleAssignments: JobRoleAssignments | null;
  roleModelConfigs: JobRoleModelConfigs | null;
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
  jobKind: JobKind;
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
  roleModelConfigs: JobRoleModelConfigs;
  reviewEffortManualOverride?: boolean;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  completedAt: string | null;
  pendingApprovalId: string | null;
  lastEventPreview: string | null;
  projectStage?: { number: number; total: number } | null;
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
  models?: JobModelOption[];
}

export interface JobArchive {
  jobs: string[];
  projects: string[];
}

export interface SetArchivedInput {
  kind: "job" | "project";
  ids: string[];
  archived: boolean;
}

export interface JobWorkspaceOverview {
  archive?: JobArchive;
  projects: JobProjectSummary[];
  jobs: JobSummary[];
  providerStatus: JobProviderAvailability[];
  defaultRoleAssignments: JobRoleAssignments;
  defaultRoleModelConfigs: JobRoleModelConfigs;
  autoEscalateReviewEffort?: boolean;
}

export interface JobPermission {
  id: string;
  agent: string;
  title: string;
  detail: string | null;
  askedAt: string;
}

export interface AnswerJobPermissionInput {
  jobId: string;
  permissionId: string;
  allow: boolean;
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
  defaultRoleModelConfigs: JobRoleModelConfigs;
  autoEscalateReviewEffort?: boolean;
  stageUsage?: JobStageUsage[];
  liveUsage?: JobLiveUsage | null;
  liveActivity?: JobLiveActivity | null;
  safePauseRequested?: boolean;
  permission?: JobPermission | null;
  answeringMessages?: number;
  quotaWait?: JobQuotaWait | null;
  work?: JobWorkInfo;
}

export interface CreateJobInput {
  projectId?: string;
  jobKind?: JobKind;
  executionMode?: JobExecutionMode;
  roleAssignments?: Partial<JobRoleAssignments>;
  roleModelConfigs?: Partial<JobRoleModelConfigs>;
}

export interface ListJobsInput {
  projectId?: string;
}

export interface JobMessageAttachment {
  name: string;
  dataBase64: string;
}

export interface SendJobMessageInput {
  jobId: string;
  text: string;
  attachments?: JobMessageAttachment[] | undefined;
  newBranch?: boolean;
  change?: boolean;
  forwardOf?: string;
}

export const JOB_ATTACHMENT_LIMITS = { files: 20, bytesPerFile: 60 * 1024 * 1024 } as const;

export const JOB_ATTACHMENT_EXTENSIONS: readonly string[] = [
  "pdf",
  "doc",
  "docx",
  "odt",
  "rtf",
  "txt",
  "md",
  "csv",
  "tsv",
  "json",
  "xml",
  "yaml",
  "yml",
  "html",
  "log",
  "xls",
  "xlsx",
  "ods",
  "ppt",
  "pptx",
  "odp",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "svg",
  "zip",
];

export const JOB_ATTACHMENTS_HEADER =
  "Anexos do usuário (arquivos salvos na pasta do projeto; leia-os antes de responder):";

export function jobAttachmentExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function splitJobMessageAttachments(text: string): { text: string; attachmentPaths: string[] } {
  const index = text.lastIndexOf(JOB_ATTACHMENTS_HEADER);
  if (index < 0) return { text, attachmentPaths: [] };
  const attachmentPaths = text
    .slice(index + JOB_ATTACHMENTS_HEADER.length)
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim());
  return { text: text.slice(0, index).trimEnd(), attachmentPaths };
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
  jobKind?: JobKind;
  title?: string;
  taskDescription?: string;
  folderPath?: string;
  executionMode?: JobExecutionMode;
  roleAssignments?: JobRoleAssignments;
  roleModelConfigs?: JobRoleModelConfigs;
  saveAsProjectDefault?: boolean;
  githubRepoFullName?: string | null;
  githubRepoPrivate?: boolean | null;
  attachments?: JobMessageAttachment[] | undefined;
}

export interface ApproveJobPlanInput {
  jobId: string;
  note?: string;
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

export interface RenameJobInput {
  jobId: string;
  title: string;
}

export interface SetJobExecutionModeInput {
  jobId: string;
  executionMode: JobExecutionMode;
}

export interface SetJobRoleAssignmentsInput {
  jobId: string;
  roleAssignments: JobRoleAssignments;
  saveAsProjectDefault?: boolean;
}

export interface SetJobRoleModelConfigsInput {
  jobId: string;
  roleModelConfigs: JobRoleModelConfigs;
  saveAsProjectDefault?: boolean;
}

export interface SetProjectAgentConfigInput {
  projectId: string;
  roleAssignments: JobRoleAssignments | null;
  roleModelConfigs: JobRoleModelConfigs | null;
}

export type TunaBotUpdatePhase =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "ready-to-install"
  | "installing"
  | "error";

export interface TunaBotUpdateState {
  phase: TunaBotUpdatePhase;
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
  type: "workspace-updated" | "job-updated" | "open-job";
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

function optionalJobKind(value: unknown): JobKind | undefined {
  if (value === undefined) return undefined;
  if (value === "task" || value === "maintenance" || value === "onboarding") return value;
  throw new Error("Expected jobKind to be task, maintenance or onboarding.");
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

function withFallback(
  base: JobRoleModelConfig,
  fallbackProviderId: AgentProviderId | null,
  fallbackModel: string | null,
  fallbackReasoningEffort: AgentReasoningEffort | null,
): JobRoleModelConfig {
  if (!fallbackProviderId) return base;
  return { ...base, fallbackProviderId, fallbackModel, fallbackReasoningEffort };
}

function withPrimary(
  base: JobRoleModelConfig,
  record: { primaryProviderId?: unknown; primaryModel?: unknown; primaryReasoningEffort?: unknown },
): JobRoleModelConfig {
  if (!isAgentProvider(record.primaryProviderId)) return base;
  return {
    ...base,
    primaryProviderId: record.primaryProviderId,
    primaryModel: isString(record.primaryModel) ? record.primaryModel.trim() || null : null,
    primaryReasoningEffort: isReasoningEffort(record.primaryReasoningEffort) ? record.primaryReasoningEffort : null,
  };
}

function withChosenEfforts(base: JobRoleModelConfig, value: unknown): JobRoleModelConfig {
  if (!isDynamicRecord(value)) return base;
  const chosenEfforts: Partial<Record<AgentProviderId, AgentReasoningEffort>> = {};
  for (const [providerId, effort] of Object.entries(value)) {
    if (isAgentProvider(providerId) && isReasoningEffort(effort)) chosenEfforts[providerId] = effort;
  }
  return Object.keys(chosenEfforts).length > 0 ? { ...base, chosenEfforts } : base;
}

function parseRoleModelConfig(value: unknown, label: string): JobRoleModelConfig {
  const record = requireRecord(value, label);
  let model: string | null = null;
  if (record.model !== undefined && record.model !== null) {
    if (!isString(record.model)) throw new Error(`Expected string or null for ${label}.model.`);
    const trimmed = record.model.trim();
    model = trimmed.length > 0 ? trimmed : null;
  }
  let reasoningEffort: AgentReasoningEffort | null = null;
  if (record.reasoningEffort !== undefined && record.reasoningEffort !== null) {
    if (!isReasoningEffort(record.reasoningEffort)) {
      throw new Error(`Expected valid reasoningEffort for ${label}.`);
    }
    reasoningEffort = record.reasoningEffort;
  }
  let fallbackProviderId: AgentProviderId | null = null;
  if (record.fallbackProviderId !== undefined && record.fallbackProviderId !== null) {
    if (!isAgentProvider(record.fallbackProviderId)) {
      throw new Error(`Expected valid fallbackProviderId for ${label}.`);
    }
    fallbackProviderId = record.fallbackProviderId;
  }
  let fallbackModel: string | null = null;
  if (record.fallbackModel !== undefined && record.fallbackModel !== null) {
    if (!isString(record.fallbackModel)) throw new Error(`Expected string or null for ${label}.fallbackModel.`);
    fallbackModel = record.fallbackModel.trim() || null;
  }
  let fallbackReasoningEffort: AgentReasoningEffort | null = null;
  if (record.fallbackReasoningEffort !== undefined && record.fallbackReasoningEffort !== null) {
    if (!isReasoningEffort(record.fallbackReasoningEffort)) {
      throw new Error(`Expected valid fallbackReasoningEffort for ${label}.`);
    }
    fallbackReasoningEffort = record.fallbackReasoningEffort;
  }
  const base = { model, reasoningEffort, ...(record.fallbackProviderId === null ? { fallbackProviderId: null } : {}) };
  return withPrimary(withFallback(base, fallbackProviderId, fallbackModel, fallbackReasoningEffort), record);
}

export function parseJobRoleModelConfigs(value: unknown): JobRoleModelConfigs {
  const record = requireRecord(value, "JobRoleModelConfigs");
  return {
    plan: parseRoleModelConfig(record.plan, "plan"),
    implement: parseRoleModelConfig(record.implement, "implement"),
    review: parseRoleModelConfig(record.review, "review"),
    evaluate: parseRoleModelConfig(record.evaluate, "evaluate"),
  };
}

function optionalPartialRoleModelConfigs(value: unknown): Partial<JobRoleModelConfigs> | undefined {
  if (value === undefined) return undefined;
  const record = requireRecord(value, "Partial<JobRoleModelConfigs>");
  const result: Partial<JobRoleModelConfigs> = {};
  if (record.plan !== undefined) result.plan = parseRoleModelConfig(record.plan, "plan");
  if (record.implement !== undefined) result.implement = parseRoleModelConfig(record.implement, "implement");
  if (record.review !== undefined) result.review = parseRoleModelConfig(record.review, "review");
  if (record.evaluate !== undefined) result.evaluate = parseRoleModelConfig(record.evaluate, "evaluate");
  return result;
}

function normalizeSingleRoleModelConfig(value: unknown, fallback: JobRoleModelConfig): JobRoleModelConfig {
  if (!isDynamicRecord(value)) return { ...fallback };
  const model =
    value.model === null
      ? null
      : isString(value.model)
        ? value.model.trim().length > 0
          ? value.model.trim()
          : null
        : fallback.model;
  const reasoningEffort =
    value.reasoningEffort === null
      ? null
      : isReasoningEffort(value.reasoningEffort)
        ? value.reasoningEffort
        : fallback.reasoningEffort;
  const fallbackProviderId =
    value.fallbackProviderId === null
      ? null
      : isAgentProvider(value.fallbackProviderId)
        ? value.fallbackProviderId
        : (fallback.fallbackProviderId ?? null);
  const fallbackModel =
    value.fallbackModel === null
      ? null
      : isString(value.fallbackModel)
        ? value.fallbackModel.trim() || null
        : (fallback.fallbackModel ?? null);
  const fallbackReasoningEffort =
    value.fallbackReasoningEffort === null
      ? null
      : isReasoningEffort(value.fallbackReasoningEffort)
        ? value.fallbackReasoningEffort
        : (fallback.fallbackReasoningEffort ?? null);
  return withChosenEfforts(
    withPrimary(
      withFallback({ model, reasoningEffort }, fallbackProviderId, fallbackModel, fallbackReasoningEffort),
      value,
    ),
    value.chosenEfforts,
  );
}

export function cloneRoleModelConfigs(configs: JobRoleModelConfigs): JobRoleModelConfigs {
  return {
    plan: { ...configs.plan },
    implement: { ...configs.implement },
    review: { ...configs.review },
    evaluate: { ...configs.evaluate },
  };
}

export function normalizeRoleModelConfigs(
  value: unknown,
  fallback: JobRoleModelConfigs = DEFAULT_JOB_ROLE_MODEL_CONFIGS,
): JobRoleModelConfigs {
  if (!isDynamicRecord(value)) return cloneRoleModelConfigs(fallback);
  return {
    plan: normalizeSingleRoleModelConfig(value.plan, fallback.plan),
    implement: normalizeSingleRoleModelConfig(value.implement, fallback.implement),
    review: normalizeSingleRoleModelConfig(value.review, fallback.review),
    evaluate: normalizeSingleRoleModelConfig(value.evaluate, fallback.evaluate),
  };
}

const GITHUB_REPO_FULL_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/u;

export function parseGitHubRepoFullName(value: unknown): string {
  const fullName = requireNonEmptyString(value, "githubRepoFullName");
  if (!GITHUB_REPO_FULL_NAME.test(fullName) || fullName.endsWith("/.") || fullName.endsWith("/.."))
    throw new Error("githubRepoFullName must be owner/repository.");
  return fullName;
}

export function parseJobId(value: unknown): string {
  return requireNonEmptyString(value, "jobId");
}

export function parseSetArchivedInput(value: unknown): SetArchivedInput {
  const record = requireRecord(value, "SetArchivedInput");
  if (record.kind !== "job" && record.kind !== "project") throw new Error("Invalid archive kind.");
  if (typeof record.archived !== "boolean" || !Array.isArray(record.ids)) throw new Error("Invalid archive request.");
  return {
    kind: record.kind,
    ids: record.ids.map((id) => requireNonEmptyString(id, "id")),
    archived: record.archived,
  };
}

export function parseCreateJobInput(value: unknown): CreateJobInput | undefined {
  if (value === undefined) return undefined;
  const record = requireRecord(value, "CreateJobInput");
  return {
    projectId: optionalString(record.projectId, "projectId"),
    jobKind: optionalJobKind(record.jobKind),
    executionMode: optionalExecutionMode(record.executionMode),
    roleAssignments: optionalPartialRoleAssignments(record.roleAssignments),
    roleModelConfigs: optionalPartialRoleModelConfigs(record.roleModelConfigs),
  };
}

export function parseListJobsInput(value: unknown): ListJobsInput | undefined {
  if (value === undefined) return undefined;
  const record = requireRecord(value, "ListJobsInput");
  return {
    projectId: optionalString(record.projectId, "projectId"),
  };
}

export function parseAnswerJobPermissionInput(value: unknown): AnswerJobPermissionInput {
  const record = requireRecord(value, "AnswerJobPermissionInput");
  if (typeof record.allow !== "boolean") throw new Error("Invalid permission answer.");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    permissionId: requireNonEmptyString(record.permissionId, "permissionId"),
    allow: record.allow,
  };
}

export function parseSendJobMessageInput(value: unknown): SendJobMessageInput {
  const record = requireRecord(value, "SendJobMessageInput");
  const attachments = parseJobMessageAttachments(record.attachments);
  const text = isString(record.text) ? record.text.trim() : "";
  if (!text && attachments.length === 0) throw new Error("Expected non-empty text.");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    text,
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(record.newBranch === true ? { newBranch: true } : {}),
    ...(record.change === true ? { change: true } : {}),
    ...(record.forwardOf === undefined ? {} : { forwardOf: requireNonEmptyString(record.forwardOf, "forwardOf") }),
  };
}

function parseJobMessageAttachments(value: unknown): JobMessageAttachment[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("Expected attachments array.");
  if (value.length > JOB_ATTACHMENT_LIMITS.files) {
    throw new Error(`Envie no máximo ${JOB_ATTACHMENT_LIMITS.files} anexos por mensagem.`);
  }
  return value.map((item: unknown) => {
    const record = requireRecord(item, "attachment");
    const name = requireNonEmptyString(record.name, "attachment name");
    if (name.length > 160 || /[\\/:*?"<>|\p{Cc}]/u.test(name) || name.startsWith(".")) {
      throw new Error(`Nome de anexo inválido: ${name.slice(0, 80)}`);
    }
    if (!JOB_ATTACHMENT_EXTENSIONS.includes(jobAttachmentExtension(name))) {
      throw new Error(`Tipo de arquivo não suportado: ${name}`);
    }
    const dataBase64 = requireNonEmptyString(record.dataBase64, "attachment data");
    if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(dataBase64)) throw new Error(`Conteúdo inválido no anexo ${name}.`);
    if (Math.floor((dataBase64.length * 3) / 4) > JOB_ATTACHMENT_LIMITS.bytesPerFile) {
      throw new Error(`O anexo ${name} passa de 60 MB.`);
    }
    return { name, dataBase64 };
  });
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
  const attachments = parseJobMessageAttachments(record.attachments);
  if (record.saveAsProjectDefault !== undefined && typeof record.saveAsProjectDefault !== "boolean") {
    throw new Error("Expected boolean saveAsProjectDefault.");
  }
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    jobKind: optionalJobKind(record.jobKind),
    title: optionalString(record.title, "title"),
    taskDescription: optionalString(record.taskDescription, "taskDescription"),
    folderPath: optionalString(record.folderPath, "folderPath"),
    executionMode: optionalExecutionMode(record.executionMode),
    roleAssignments: record.roleAssignments === undefined ? undefined : parseJobRoleAssignments(record.roleAssignments),
    roleModelConfigs:
      record.roleModelConfigs === undefined ? undefined : parseJobRoleModelConfigs(record.roleModelConfigs),
    saveAsProjectDefault: record.saveAsProjectDefault,
    githubRepoFullName: optionalNullableRepoName(record.githubRepoFullName, "githubRepoFullName"),
    githubRepoPrivate: optionalNullableBoolean(record.githubRepoPrivate, "githubRepoPrivate"),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

export function parseApproveJobPlanInput(value: unknown): ApproveJobPlanInput {
  const record = requireRecord(value, "ApproveJobPlanInput");
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    note: optionalString(record.note, "note"),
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

export function parseRenameJobInput(value: unknown): RenameJobInput {
  const record = requireRecord(value, "RenameJobInput");
  const title = requireNonEmptyString(record.title, "title");
  if (title.length > 120) {
    throw new Error("Expected title of at most 120 characters.");
  }
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    title,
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
  if (record.saveAsProjectDefault !== undefined && typeof record.saveAsProjectDefault !== "boolean") {
    throw new Error("Expected boolean saveAsProjectDefault.");
  }
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    roleAssignments: parseJobRoleAssignments(record.roleAssignments),
    saveAsProjectDefault: record.saveAsProjectDefault,
  };
}

export function parseSetJobRoleModelConfigsInput(value: unknown): SetJobRoleModelConfigsInput {
  const record = requireRecord(value, "SetJobRoleModelConfigsInput");
  if (record.saveAsProjectDefault !== undefined && typeof record.saveAsProjectDefault !== "boolean") {
    throw new Error("Expected boolean saveAsProjectDefault.");
  }
  return {
    jobId: requireNonEmptyString(record.jobId, "jobId"),
    roleModelConfigs: parseJobRoleModelConfigs(record.roleModelConfigs),
    saveAsProjectDefault: record.saveAsProjectDefault,
  };
}

export function parseSetProjectAgentConfigInput(value: unknown): SetProjectAgentConfigInput {
  const record = requireRecord(value, "SetProjectAgentConfigInput");
  return {
    projectId: requireNonEmptyString(record.projectId, "projectId"),
    roleAssignments:
      record.roleAssignments === null || record.roleAssignments === undefined
        ? null
        : parseJobRoleAssignments(record.roleAssignments),
    roleModelConfigs:
      record.roleModelConfigs === null || record.roleModelConfigs === undefined
        ? null
        : parseJobRoleModelConfigs(record.roleModelConfigs),
  };
}

export const READER_VOICES = ["alex", "santa", "douglas"] as const;
export type ReaderVoice = (typeof READER_VOICES)[number];
export const DEFAULT_READER_VOICE: ReaderVoice = "alex";
export const READER_TEXT_LIMIT = 2000;

export interface ReaderSpeechState {
  phase: "missing" | "downloading" | "ready" | "error";
  progress: number | null;
  error: string | null;
}

export const READER_STYLES = ["normal", "heading", "quote"] as const;
export type ReaderStyle = (typeof READER_STYLES)[number];

export interface SynthesizeReaderInput {
  text: string;
  voice: ReaderVoice;
  style: ReaderStyle;
  pauseMs: number;
}

export interface SynthesizedReaderSpeech {
  wavBase64: string;
  seconds: number;
}

export function isReaderVoice(value: unknown): value is ReaderVoice {
  return typeof value === "string" && READER_VOICES.some((voice) => voice === value);
}

export function parseSynthesizeReaderInput(value: unknown): SynthesizeReaderInput {
  const record = requireRecord(value, "SynthesizeReaderInput");
  const text = requireNonEmptyString(record.text, "text");
  if (text.length > READER_TEXT_LIMIT) throw new Error("Speech text is too long.");
  if (!isReaderVoice(record.voice)) throw new Error("Unknown speech voice.");
  const style = READER_STYLES.find((candidate) => candidate === record.style);
  if (!style) throw new Error("Unknown speech style.");
  const pauseMs = record.pauseMs;
  if (typeof pauseMs !== "number" || !Number.isInteger(pauseMs) || pauseMs < 0 || pauseMs > 2000) {
    throw new Error("Invalid speech pause.");
  }
  return { text, voice: record.voice, style, pauseMs };
}

export function parseReaderVoice(value: unknown): ReaderVoice {
  if (!isReaderVoice(value)) throw new Error("Unknown speech voice.");
  return value;
}

export interface UpdateFeedCheckInput {
  address: string;
  code: string;
  repoFullName: string;
}

export const UPDATE_FEED_RESULTS = ["ready", "no_key", "key_refused", "wrong_code", "unreachable", "invalid"] as const;

export interface UpdateFeedCheck {
  result: (typeof UPDATE_FEED_RESULTS)[number];
  feedUrl: string | null;
}

export function parseUpdateFeedCheckInput(value: unknown): UpdateFeedCheckInput {
  const record = requireRecord(value, "UpdateFeedCheckInput");
  const address = requireNonEmptyString(record.address, "address").trim();
  const code = requireNonEmptyString(record.code, "code");
  const repoFullName = requireNonEmptyString(record.repoFullName, "repoFullName");
  if (address.length > 300) throw new Error("Address is too long.");
  if (!/^[a-f0-9]{12,40}$/u.test(code)) throw new Error("Invalid update code.");
  if (!/^[\w.-]+\/[\w.-]+$/u.test(repoFullName)) throw new Error("Invalid repository.");
  return { address, code, repoFullName };
}

export const TEST_WINDOW_ACTIONS = ["show", "hide", "mute", "sound"] as const;
export type TestWindowAction = (typeof TEST_WINDOW_ACTIONS)[number];

export interface TestWindowState {
  windows: number;
  title: string;
  visible: boolean;
  audio: boolean;
  muted: boolean;
}

export function parseTestWindowAction(value: unknown): TestWindowAction {
  const action = TEST_WINDOW_ACTIONS.find((candidate) => candidate === value);
  if (!action) throw new Error("Invalid test window action.");
  return action;
}

export function parseTestWindowState(value: unknown): TestWindowState {
  const { windows, title, visible, audio, muted } = requireRecord(value, "TestWindowState");
  if (
    typeof windows !== "number" ||
    typeof title !== "string" ||
    typeof visible !== "boolean" ||
    typeof audio !== "boolean" ||
    typeof muted !== "boolean"
  ) {
    throw new Error("Invalid TestWindowState payload.");
  }
  return { windows, title, visible, audio, muted };
}

export interface OpenJobLinkInput {
  jobId: string;
  target: string;
}

export type OpenJobLinkResult = "opened" | "revealed" | "blocked" | "missing";

export function parseOpenJobLinkInput(value: unknown): OpenJobLinkInput {
  const record = requireRecord(value, "OpenJobLinkInput");
  const jobId = requireNonEmptyString(record.jobId, "jobId");
  const target = requireNonEmptyString(record.target, "target").trim();
  if (target.length > 2048) throw new Error("Link is too long.");
  return { jobId, target };
}

export interface JobImagePreview {
  dataUrl: string | null;
}

export interface JobQuotaSpend {
  windowMinutes: number;
  percent: number;
}

export interface JobTurnUsage {
  providerId: AgentProviderId;
  newTokens: number;
  cachedTokens: number;
  outputTokens: number;
  quota: JobQuotaSpend[] | null;
}

export interface JobStageUsage extends JobTurnUsage {
  stageRunId: string;
}

export interface JobLiveUsage extends JobTurnUsage {
  stage: JobStageId;
}

export interface JobLiveActivity {
  stage: JobStageId;
  summary: string;
  updates: string[];
  updatedAt: string;
  progressPercent?: number | null;
  progressHint?: string | null;
  tasks?: JobLiveTask[] | null;
  current?: JobLiveAction | null;
  tally?: JobLiveTally | null;
  milestone?: number | null;
}

export type JobLiveActionKind = "reading" | "editing" | "testing" | "running" | "searching" | "thinking";

export interface JobLiveAction {
  kind: JobLiveActionKind;
  detail: string;
  at: string;
}

export interface JobLiveTally {
  reads: number;
  edits: number;
  changedFiles?: number;
  commands: number;
  testRuns: number;
  testFailures: number;
}

export type JobLiveTaskStatus = "pending" | "inProgress" | "completed";

export interface JobLiveTask {
  text: string;
  status: JobLiveTaskStatus;
}

export interface JobQuotaWait {
  retryAt: string;
  resetKnown: boolean;
  early?: boolean;
}

export interface JobQuotaHandoff {
  providerId: AgentProviderId;
  tasks: JobLiveTask[];
  updates: string[];
}

const LIVE_TASK_STATUSES: readonly JobLiveTaskStatus[] = ["pending", "inProgress", "completed"];

function parseLiveTask(value: unknown): JobLiveTask | null {
  if (typeof value !== "object" || value === null || !("text" in value) || !("status" in value)) return null;
  const { text, status } = value;
  if (typeof text !== "string") return null;
  const known = LIVE_TASK_STATUSES.find((entry) => entry === status);
  return known ? { text, status: known } : null;
}

export function parseQuotaHandoff(value: unknown): JobQuotaHandoff | null {
  if (typeof value !== "object" || value === null || !("providerId" in value)) return null;
  const { providerId } = value;
  if (!isAgentProvider(providerId)) return null;
  const rawTasks = "tasks" in value && Array.isArray(value.tasks) ? value.tasks : [];
  const rawUpdates = "updates" in value && Array.isArray(value.updates) ? value.updates : [];
  return {
    providerId,
    tasks: rawTasks.map(parseLiveTask).filter((task): task is JobLiveTask => task !== null),
    updates: rawUpdates.filter((update): update is string => typeof update === "string"),
  };
}

export function addTurnUsage(total: JobTurnUsage | null, next: JobTurnUsage): JobTurnUsage {
  if (!total) return next;
  return {
    providerId: next.providerId,
    newTokens: total.newTokens + next.newTokens,
    cachedTokens: total.cachedTokens + next.cachedTokens,
    outputTokens: total.outputTokens + next.outputTokens,
    quota: mergeQuota(total.quota, next.quota),
  };
}

function mergeQuota(a: JobQuotaSpend[] | null, b: JobQuotaSpend[] | null): JobQuotaSpend[] | null {
  if (!a) return b;
  if (!b) return a;
  const merged = new Map<number, number>();
  for (const spend of [...a, ...b]) {
    merged.set(spend.windowMinutes, (merged.get(spend.windowMinutes) ?? 0) + spend.percent);
  }
  return [...merged].map(([windowMinutes, percent]) => ({ windowMinutes, percent }));
}

export const JOB_FILE_PREVIEW_KINDS = ["image", "pdf", "text", "external", "missing", "blocked"] as const;
export type JobFilePreviewKind = (typeof JOB_FILE_PREVIEW_KINDS)[number];

export interface JobFilePreview {
  name: string;
  kind: JobFilePreviewKind;
  dataUrl: string | null;
  pageUrl: string | null;
  text: string | null;
  truncated: boolean;
}

export interface JobFileSource {
  jobId: string;
  target: string | null;
  name: string | null;
  dataBase64: string | null;
}

export function parseJobFileSource(value: unknown): JobFileSource {
  const record = requireRecord(value, "JobFileSource");
  const jobId = requireNonEmptyString(record.jobId, "jobId");
  if (typeof record.target === "string" && record.target.trim().length > 0) {
    const target = record.target.trim();
    if (target.length > 2048) throw new Error("Path is too long.");
    return { jobId, target, name: null, dataBase64: null };
  }
  const name = requireNonEmptyString(record.name, "name").trim();
  if (name.length > 255) throw new Error("Name is too long.");
  if (typeof record.dataBase64 !== "string" || record.dataBase64.length === 0) {
    throw new Error("Missing attachment data.");
  }
  if (record.dataBase64.length > Math.ceil((JOB_ATTACHMENT_LIMITS.bytesPerFile * 4) / 3) + 4) {
    throw new Error("Attachment is too large.");
  }
  return { jobId, target: null, name, dataBase64: record.dataBase64 };
}

export const JOB_DELIVERABLE_KINDS = ["desktop_app", "web_app", "unknown"] as const;
export type JobDeliverableKind = (typeof JOB_DELIVERABLE_KINDS)[number];

export const JOB_DELIVERABLE_ACTIONS = [
  "open_installed",
  "run_installer",
  "open_unpacked",
  "open_web",
  "start_local_web",
] as const;
export type JobDeliverableAction = (typeof JOB_DELIVERABLE_ACTIONS)[number];

export function appReleaseFailed(detail: Pick<JobDetail, "timeline">): boolean {
  const last = detail.timeline.findLast((event) => typeof event.metadata.appRelease === "string");
  return last?.metadata.appRelease === "failed";
}

export interface JobDeliverableStatus {
  kind: JobDeliverableKind;
  name: string;
  installed: boolean;
  installedExecutablePath: string | null;
  installerPath: string | null;
  unpackedExecutablePath: string | null;
  webUrl: string | null;
  githubPagesUrl: string | null;
  canStartLocalDev: boolean;
  devCommandLabel: string | null;
  publishesUpdates: boolean;
  privateUpdatesRepo: string | null;
  updateVersion: string | null;
  summary: string;
}

export interface LaunchJobDeliverableInput {
  jobId: string;
  action: JobDeliverableAction;
}

export interface LaunchJobDeliverableResult {
  outcome: "opened" | "started" | "missing" | "failed";
  message: string;
  url: string | null;
}

export function parseLaunchJobDeliverableInput(value: unknown): LaunchJobDeliverableInput {
  const record = requireRecord(value, "LaunchJobDeliverableInput");
  const jobId = requireNonEmptyString(record.jobId, "jobId");
  const action = JOB_DELIVERABLE_ACTIONS.find((candidate) => candidate === record.action);
  if (!action) throw new Error("Invalid deliverable action.");
  return { jobId, action };
}
