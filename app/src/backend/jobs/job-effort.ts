import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import type { AgentReasoningEffort } from "@openbot/contracts/ipc";
import {
  JOB_WORKFLOW_ROLES,
  type JobRoleAssignments,
  type JobRoleModelConfig,
  type JobRoleModelConfigs,
} from "@openbot/contracts/ipc-jobs";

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

export function keepChosenEfforts(before: JobRoleModelConfigs, edited: JobRoleModelConfigs): JobRoleModelConfigs {
  const next = { ...edited };
  for (const role of JOB_WORKFLOW_ROLES) {
    const { chosenEfforts: _sent, ...config } = edited[role];
    const previous = before[role];
    const isSame =
      config.reasoningEffort === previous.reasoningEffort &&
      (config.fallbackReasoningEffort ?? null) === (previous.fallbackReasoningEffort ?? null);
    next[role] = isSame && previous.chosenEfforts ? { ...config, chosenEfforts: previous.chosenEfforts } : config;
  }
  return next;
}
