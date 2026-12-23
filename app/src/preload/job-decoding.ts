import {
  JOB_DELIVERABLE_KINDS,
  JOB_FILE_PREVIEW_KINDS,
  type JobArchive,
  type JobDeliverableStatus,
  type JobDetail,
  type JobFilePreview,
  type JobImagePreview,
  type JobProjectSummary,
  type JobProviderAvailability,
  type JobPushEvent,
  type JobRoleAssignments,
  type JobRoleModelConfigs,
  type JobSummary,
  type JobWorkspaceOverview,
  type LaunchJobDeliverableResult,
  type ListGitHubReposResult,
  type OnboardingSourceInfo,
  type OpenJobLinkResult,
  type PickJobFolderResult,
  parseJobRoleAssignments,
  parseJobRoleModelConfigs,
  parseTestWindowState,
  type ReaderSpeechState,
  type SynthesizedReaderSpeech,
  type TestWindowState,
  type TunaBotUpdateState,
  UPDATE_FEED_RESULTS,
  type UpdateFeedCheck,
} from "@openbot/contracts/ipc";
import type { RemoteControlState } from "@openbot/contracts/phone-link";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { TrayPanelState } from "@openbot/contracts/tray-panel";

function requireRecord(value: unknown, label: string): DynamicRecord {
  if (!isDynamicRecord(value)) throw new Error(`Invalid ${label} from main.`);
  return value;
}

export function decodeJobRoleAssignments(value: unknown): JobRoleAssignments {
  return parseJobRoleAssignments(value);
}

export function decodeJobRoleModelConfigs(value: unknown): JobRoleModelConfigs {
  return parseJobRoleModelConfigs(value);
}

export function decodeJobBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Invalid boolean payload.");
  return value;
}

export function decodeJobWorkspaceOverview(value: unknown): JobWorkspaceOverview {
  const record = requireRecord(value, "JobWorkspaceOverview");
  if (!Array.isArray(record.projects) || !Array.isArray(record.jobs) || !Array.isArray(record.providerStatus)) {
    throw new Error("Invalid JobWorkspaceOverview payload.");
  }
  return validatedPayload<JobWorkspaceOverview>(value);
}

export function decodeJobSummaryList(value: unknown): JobSummary[] {
  if (!Array.isArray(value)) throw new Error("Invalid JobSummary[] payload.");
  return validatedPayload<JobSummary[]>(value);
}

export function decodeJobProjectSummary(value: unknown): JobProjectSummary {
  const record = requireRecord(value, "JobProjectSummary");
  if (!isString(record.id) || !isString(record.folderPath)) {
    throw new Error("Invalid JobProjectSummary payload.");
  }
  return validatedPayload<JobProjectSummary>(value);
}

export function decodeJobDetail(value: unknown): JobDetail {
  const record = requireRecord(value, "JobDetail");
  if (!isDynamicRecord(record.job) || !Array.isArray(record.timeline)) {
    throw new Error("Invalid JobDetail payload.");
  }
  return validatedPayload<JobDetail>(value);
}

export function decodeOptionalJobDetail(value: unknown): JobDetail | null {
  return value === null ? null : decodeJobDetail(value);
}

export function decodeOptionalJobString(value: unknown): string | null {
  if (value === null) return null;
  if (!isString(value)) throw new Error("Invalid string payload.");
  return value;
}

export function decodeOnboardingSourceInfo(value: unknown): OnboardingSourceInfo {
  const record = requireRecord(value, "OnboardingSourceInfo");
  if ((record.kind !== "local" && record.kind !== "github") || !Array.isArray(record.branches)) {
    throw new Error("Invalid OnboardingSourceInfo payload.");
  }
  return validatedPayload<OnboardingSourceInfo>(value);
}

export function decodeListGitHubReposResult(value: unknown): ListGitHubReposResult {
  const record = requireRecord(value, "ListGitHubReposResult");
  if (!Array.isArray(record.repos)) throw new Error("Invalid ListGitHubReposResult payload.");
  return validatedPayload<ListGitHubReposResult>(value);
}

export function decodePickJobFolderResult(value: unknown): PickJobFolderResult {
  const record = requireRecord(value, "PickJobFolderResult");
  if (record.outcome !== "selected" && record.outcome !== "cancelled") {
    throw new Error("Invalid PickJobFolderResult outcome.");
  }
  decodeJobDetail(record.detail);
  return validatedPayload<PickJobFolderResult>(value);
}

export function decodeJobProviderAvailabilityList(value: unknown): JobProviderAvailability[] {
  if (!Array.isArray(value)) throw new Error("Invalid JobProviderAvailability[] payload.");
  return validatedPayload<JobProviderAvailability[]>(value);
}

export function decodeTunaBotUpdateState(value: unknown): TunaBotUpdateState {
  const record = requireRecord(value, "TunaBotUpdateState");
  if (!isString(record.phase) || !isString(record.currentVersion)) {
    throw new Error("Invalid TunaBotUpdateState payload.");
  }
  return validatedPayload<TunaBotUpdateState>(value);
}

export function decodeJobPushEvent(value: unknown): JobPushEvent {
  const record = requireRecord(value, "JobPushEvent");
  if (record.type === "open-job" && (!isString(record.jobId) || !record.jobId.trim()))
    throw new Error("Missing jobId.");
  if (record.type !== "workspace-updated" && record.type !== "job-updated" && record.type !== "open-job") {
    throw new Error("Invalid JobPushEvent type.");
  }
  if (record.jobId !== undefined && !isString(record.jobId)) {
    throw new Error("Invalid JobPushEvent jobId.");
  }
  return validatedPayload<JobPushEvent>(value);
}

const SPEECH_PHASES = ["missing", "downloading", "ready", "error"] as const;

export function decodeReaderSpeechState(value: unknown): ReaderSpeechState {
  const record = requireRecord(value, "ReaderSpeechState");
  const phase = SPEECH_PHASES.find((candidate) => candidate === record.phase);
  if (!phase) throw new Error("Invalid ReaderSpeechState payload.");
  return {
    phase,
    progress: typeof record.progress === "number" ? record.progress : null,
    error: isString(record.error) ? record.error : null,
  };
}

export function decodeJobArchive(value: unknown): JobArchive {
  const record = requireRecord(value, "JobArchive");
  if (!Array.isArray(record.jobs) || !Array.isArray(record.projects)) throw new Error("Invalid JobArchive payload.");
  return validatedPayload<JobArchive>(value);
}

export function decodeRemoteControlState(value: unknown): RemoteControlState {
  const record = requireRecord(value, "RemoteControlState");
  if (typeof record.available !== "boolean" || !isString(record.connection) || !Array.isArray(record.phones)) {
    throw new Error("Invalid RemoteControlState payload.");
  }
  return validatedPayload<RemoteControlState>(value);
}

export function decodeTrayPanelState(value: unknown): TrayPanelState {
  if (!Array.isArray(requireRecord(value, "TrayPanelState").jobs)) throw new Error("Invalid TrayPanelState payload.");
  return validatedPayload<TrayPanelState>(value);
}

export function decodeSynthesizedReaderSpeech(value: unknown): SynthesizedReaderSpeech {
  const record = requireRecord(value, "SynthesizedReaderSpeech");
  if (!isString(record.wavBase64) || typeof record.seconds !== "number") {
    throw new Error("Invalid SynthesizedReaderSpeech payload.");
  }
  return { wavBase64: record.wavBase64, seconds: record.seconds };
}

function isValidatedPayload<T>(_value: unknown): _value is T {
  return true;
}

function validatedPayload<T>(value: unknown): T {
  if (!isValidatedPayload<T>(value)) throw new Error("Invalid payload from main.");
  return value;
}

const OPEN_LINK_RESULTS = ["opened", "revealed", "blocked", "missing"] as const;

export function decodeOpenJobLinkResult(value: unknown): OpenJobLinkResult {
  const result = OPEN_LINK_RESULTS.find((candidate) => candidate === value);
  if (!result) throw new Error("Invalid OpenJobLinkResult payload.");
  return result;
}

export function decodeTestWindow(value: unknown): TestWindowState | null {
  return value === null ? null : parseTestWindowState(value);
}

export function decodeUpdateFeedCheck(value: unknown): UpdateFeedCheck {
  const record = requireRecord(value, "UpdateFeedCheck");
  const result = UPDATE_FEED_RESULTS.find((candidate) => candidate === record.result);
  if (!result || (record.feedUrl !== null && !isString(record.feedUrl)))
    throw new Error("Invalid UpdateFeedCheck payload.");
  return { result, feedUrl: record.feedUrl };
}

export function decodeJobImagePreview(value: unknown): JobImagePreview {
  const record = requireRecord(value, "JobImagePreview");
  if (record.dataUrl !== null && (!isString(record.dataUrl) || !record.dataUrl.startsWith("data:image/"))) {
    throw new Error("Invalid JobImagePreview payload.");
  }
  return { dataUrl: record.dataUrl };
}

export function decodeJobFilePreview(value: unknown): JobFilePreview {
  const record = requireRecord(value, "JobFilePreview");
  const kinds: readonly unknown[] = JOB_FILE_PREVIEW_KINDS;
  const nullableString = (entry: unknown) => entry === null || isString(entry);
  if (
    !isString(record.name) ||
    !kinds.includes(record.kind) ||
    !nullableString(record.dataUrl) ||
    !nullableString(record.pageUrl) ||
    !nullableString(record.text) ||
    typeof record.truncated !== "boolean" ||
    (isString(record.dataUrl) && !record.dataUrl.startsWith("data:image/")) ||
    (isString(record.pageUrl) && !record.pageUrl.startsWith("openbot-visual://preview/"))
  ) {
    throw new Error("Invalid JobFilePreview payload.");
  }
  return validatedPayload<JobFilePreview>(value);
}

const DELIVERABLE_OUTCOMES = ["opened", "started", "missing", "failed"] as const;

export function decodeJobDeliverableStatus(value: unknown): JobDeliverableStatus {
  const record = requireRecord(value, "JobDeliverableStatus");
  const kinds: readonly unknown[] = JOB_DELIVERABLE_KINDS;
  const nullableString = (entry: unknown) => entry === null || isString(entry);
  if (
    !kinds.includes(record.kind) ||
    !isString(record.name) ||
    typeof record.installed !== "boolean" ||
    !nullableString(record.installedExecutablePath) ||
    !nullableString(record.installerPath) ||
    !nullableString(record.unpackedExecutablePath) ||
    !nullableString(record.webUrl) ||
    !nullableString(record.githubPagesUrl) ||
    typeof record.canStartLocalDev !== "boolean" ||
    !nullableString(record.devCommandLabel) ||
    typeof record.publishesUpdates !== "boolean" ||
    !nullableString(record.privateUpdatesRepo) ||
    !nullableString(record.updateVersion) ||
    !isString(record.summary)
  ) {
    throw new Error("Invalid JobDeliverableStatus payload.");
  }
  return validatedPayload<JobDeliverableStatus>(value);
}

export function decodeLaunchJobDeliverableResult(value: unknown): LaunchJobDeliverableResult {
  const record = requireRecord(value, "LaunchJobDeliverableResult");
  const outcome = DELIVERABLE_OUTCOMES.find((candidate) => candidate === record.outcome);
  if (!outcome || !isString(record.message) || (record.url !== null && !isString(record.url))) {
    throw new Error("Invalid LaunchJobDeliverableResult payload.");
  }
  return { outcome, message: record.message, url: record.url };
}

export function decodeAuditEligibility(value: unknown): import("@openbot/contracts/ipc-job-work").AuditEligibility {
  const data = requireRecord(value, "AuditEligibility");
  if (
    typeof data.project !== "boolean" ||
    typeof data.available !== "boolean" ||
    typeof data.reason !== "string" ||
    ![data.commits, data.local, data.untracked].every(Number.isSafeInteger)
  )
    throw new Error("Invalid audit eligibility");
  return validatedPayload<import("@openbot/contracts/ipc-job-work").AuditEligibility>(value);
}
