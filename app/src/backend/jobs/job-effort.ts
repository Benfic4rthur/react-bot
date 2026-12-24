import { AGENT_PROVIDER_DESCRIPTORS, type AgentProviderId } from "@openbot/contracts/agent-providers";
import { AGENT_REASONING_EFFORTS, type AgentReasoningEffort } from "@openbot/contracts/ipc";
import {
  JOB_WORKFLOW_ROLES,
  type JobRoleAssignments,
  type JobRoleModelConfig,
  type JobRoleModelConfigs,
  type JobSummary,
  type JobTimelineEvent,
} from "@openbot/contracts/ipc-jobs";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";

function setEffort(
  config: JobRoleModelConfig,
  assignedId: AgentProviderId,
  providerId: AgentProviderId,
  effort: AgentReasoningEffort,
): JobRoleModelConfig {
  return {
    ...config,
    ...(providerId === assignedId ? { reasoningEffort: effort } : {}),
    ...(providerId === config.fallbackProviderId ? { fallbackReasoningEffort: effort } : {}),
    ...(providerId === config.primaryProviderId ? { primaryReasoningEffort: effort } : {}),
  };
}

export function chosenEffort(config: JobRoleModelConfig, assignedId: AgentProviderId): JobRoleModelConfig {
  const { chosenEfforts, ...rest } = config;
  let next: JobRoleModelConfig = rest;
  for (const providerId of [assignedId, config.fallbackProviderId, config.primaryProviderId]) {
    const effort = providerId ? chosenEfforts?.[providerId] : undefined;
    if (providerId && effort) next = setEffort(next, assignedId, providerId, effort);
  }
  return next;
}

export function chosenEfforts(configs: JobRoleModelConfigs, assignments: JobRoleAssignments): JobRoleModelConfigs {
  return {
    plan: chosenEffort(configs.plan, assignments.plan),
    implement: chosenEffort(configs.implement, assignments.implement),
    review: chosenEffort(configs.review, assignments.review),
    evaluate: chosenEffort(configs.evaluate, assignments.evaluate),
  };
}

export function raisedEffort(
  config: JobRoleModelConfig,
  assignedId: AgentProviderId,
  providerId: AgentProviderId,
  previous: AgentReasoningEffort,
  next: AgentReasoningEffort,
): JobRoleModelConfig {
  return {
    ...setEffort(config, assignedId, providerId, next),
    chosenEfforts: { ...config.chosenEfforts, [providerId]: config.chosenEfforts?.[providerId] ?? previous },
  };
}

export function forgottenReviewRaise(
  job: JobSummary,
  timeline: readonly JobTimelineEvent[],
): { config: JobRoleModelConfig; returned: boolean } | null {
  const { review } = job.roleModelConfigs;
  const reviewer = job.roleAssignments.review;
  if (review.chosenEfforts) return null;
  const index = timeline.findLastIndex((event) => raiseOf(event)?.applied === true);
  const event = timeline[index];
  const raise = event ? raiseOf(event) : null;
  if (!raise || raise.reviewerProviderId !== reviewer || raise.nextEffort !== review.reasoningEffort) return null;
  const later = timeline.slice(index + 1);
  const edited = later.some((entry) => {
    const configs = entry.metadata.roleModelConfigs;
    const saved = isDynamicRecord(configs) ? configs.review : null;
    return isDynamicRecord(saved) && saved.reasoningEffort !== raise.nextEffort;
  });
  const chosen = AGENT_REASONING_EFFORTS.find((effort) => effort === raise.previousEffort);
  if (edited || !chosen) return null;
  const known = { ...review, chosenEfforts: { [reviewer]: chosen } };
  const returned = later.some((entry) => entry.metadata.followUp === true);
  return { config: returned ? chosenEffort(known, reviewer) : known, returned };
}

function raiseOf(event: JobTimelineEvent): DynamicRecord | null {
  const value = event.metadata.reviewEffortEscalation;
  return isDynamicRecord(value) ? value : null;
}

function effortsOf(config: JobRoleModelConfig, assignedId: AgentProviderId, providerId: AgentProviderId): string {
  return [
    providerId === assignedId ? config.reasoningEffort : null,
    providerId === config.fallbackProviderId ? config.fallbackReasoningEffort : null,
    providerId === config.primaryProviderId ? config.primaryReasoningEffort : null,
  ]
    .map((effort) => effort ?? "")
    .join("/");
}

export function withoutPrimary(config: JobRoleModelConfig): JobRoleModelConfig {
  const { primaryProviderId: _provider, primaryModel: _model, primaryReasoningEffort: _effort, ...own } = config;
  return own;
}

export function keepChosenEfforts(
  before: JobRoleModelConfigs,
  edited: JobRoleModelConfigs,
  assignments: JobRoleAssignments,
): JobRoleModelConfigs {
  const next = { ...edited };
  for (const role of JOB_WORKFLOW_ROLES) {
    const previous = before[role];
    const newReserve = (edited[role].fallbackProviderId ?? null) !== (previous.fallbackProviderId ?? null);
    const { chosenEfforts: _sent, ...config } = newReserve ? withoutPrimary(edited[role]) : edited[role];
    const kept: NonNullable<JobRoleModelConfig["chosenEfforts"]> = {};
    for (const { id: providerId } of AGENT_PROVIDER_DESCRIPTORS) {
      const chosen = previous.chosenEfforts?.[providerId];
      const assigned = assignments[role];
      if (chosen && effortsOf(config, assigned, providerId) === effortsOf(previous, assigned, providerId))
        kept[providerId] = chosen;
    }
    next[role] = Object.keys(kept).length > 0 ? { ...config, chosenEfforts: kept } : config;
  }
  return next;
}
