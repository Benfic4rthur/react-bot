import {
  type JobDetail,
  type JobProjectSummary,
  type JobProviderAvailability,
  type JobPushEvent,
  type JobRoleAssignments,
  type JobRoleModelConfigs,
  type JobSummary,
  type JobWorkspaceOverview,
  type PickJobFolderResult,
  parseJobRoleAssignments,
  parseJobRoleModelConfigs,
  type ReactBotUpdateState,
} from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isDynamicRecord(value)) throw new Error(`Invalid ${label} from main.`);
  return value;
}

export function decodeJobRoleAssignments(value: unknown): JobRoleAssignments {
  return parseJobRoleAssignments(value);
}

export function decodeJobRoleModelConfigs(value: unknown): JobRoleModelConfigs {
  return parseJobRoleModelConfigs(value);
}

export function decodeJobWorkspaceOverview(value: unknown): JobWorkspaceOverview {
  const record = requireRecord(value, "JobWorkspaceOverview");
  if (!Array.isArray(record.projects) || !Array.isArray(record.jobs) || !Array.isArray(record.providerStatus)) {
    throw new Error("Invalid JobWorkspaceOverview payload.");
  }
  return value as JobWorkspaceOverview;
}

export function decodeJobSummaryList(value: unknown): JobSummary[] {
  if (!Array.isArray(value)) throw new Error("Invalid JobSummary[] payload.");
  return value as JobSummary[];
}

export function decodeJobProjectSummary(value: unknown): JobProjectSummary {
  const record = requireRecord(value, "JobProjectSummary");
  if (!isString(record.id) || !isString(record.folderPath)) {
    throw new Error("Invalid JobProjectSummary payload.");
  }
  return value as JobProjectSummary;
}

export function decodeJobDetail(value: unknown): JobDetail {
  const record = requireRecord(value, "JobDetail");
  if (!isDynamicRecord(record.job) || !Array.isArray(record.timeline)) {
    throw new Error("Invalid JobDetail payload.");
  }
  return value as JobDetail;
}

export function decodePickJobFolderResult(value: unknown): PickJobFolderResult {
  const record = requireRecord(value, "PickJobFolderResult");
  if (record.outcome !== "selected" && record.outcome !== "cancelled") {
    throw new Error("Invalid PickJobFolderResult outcome.");
  }
  decodeJobDetail(record.detail);
  return value as PickJobFolderResult;
}

export function decodeJobProviderAvailabilityList(value: unknown): JobProviderAvailability[] {
  if (!Array.isArray(value)) throw new Error("Invalid JobProviderAvailability[] payload.");
  return value as JobProviderAvailability[];
}

export function decodeReactBotUpdateState(value: unknown): ReactBotUpdateState {
  const record = requireRecord(value, "ReactBotUpdateState");
  if (!isString(record.phase) || !isString(record.currentVersion)) {
    throw new Error("Invalid ReactBotUpdateState payload.");
  }
  return value as ReactBotUpdateState;
}

export function decodeJobPushEvent(value: unknown): JobPushEvent {
  const record = requireRecord(value, "JobPushEvent");
  if (record.type !== "workspace-updated" && record.type !== "job-updated") {
    throw new Error("Invalid JobPushEvent type.");
  }
  if (record.jobId !== undefined && !isString(record.jobId)) {
    throw new Error("Invalid JobPushEvent jobId.");
  }
  return value as JobPushEvent;
}
