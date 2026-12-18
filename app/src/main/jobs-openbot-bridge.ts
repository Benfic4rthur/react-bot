import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AgentEvent,
  type AgentModelOption,
  type AgentProviderId,
  type AgentProviderStatus,
  type AgentReasoningEffort,
  DEFAULT_JOB_REASONING_EFFORT,
  type JobModelOption,
  jobProviderDisplayName,
  pickLatestProviderModel,
} from "@openbot/contracts/ipc";
import type { AgentService } from "../backend/agent-service";
import { runCauseEffect } from "../backend/effect-boundary";
import type { OpenBotLiveBridge } from "../backend/jobs/job-executor";
import type { AgentFolders } from "./agent-folders";

const LIVE_TURN_TIMEOUT_MS = 10 * 60 * 1_000;

function buildAvatarSeed(jobId: string, role: string, providerId: string): string {
  const sanitized = `${jobId}-${role}-${providerId}`
    .toLowerCase()
    .replace(/[^a-z0-9:-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 128);
  return sanitized.length > 0 ? sanitized : "reactbot-agent";
}

const EFFORT_RANK: Record<AgentReasoningEffort, number> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
  ultra: 7,
  persistent: 8,
};

function closestSupportedEffort(
  requested: AgentReasoningEffort,
  supported: readonly AgentReasoningEffort[],
): AgentReasoningEffort {
  const first = supported[0];
  if (!first || supported.includes(requested)) return requested;
  const target = EFFORT_RANK[requested];
  let best = first;
  let bestDistance = Math.abs(EFFORT_RANK[best] - target);
  for (const candidate of supported.slice(1)) {
    const distance = Math.abs(EFFORT_RANK[candidate] - target);
    if (distance < bestDistance || (distance === bestDistance && EFFORT_RANK[candidate] < EFFORT_RANK[best])) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function resolveRequestedRuntime(
  models: readonly AgentModelOption[],
  providerId: AgentProviderId,
  requestedModel: string | null | undefined,
  requestedEffort: AgentReasoningEffort | null | undefined,
  fallbackModelId?: string | null,
): { model?: string; reasoningEffort?: AgentReasoningEffort } {
  const providerModels = models.filter((entry) => entry.provider === providerId);
  const chosenModel = requestedModel
    ? providerModels.find((entry) => entry.id === requestedModel)
    : pickLatestProviderModel(providerId, providerModels);
  const referenceModel =
    chosenModel ?? (fallbackModelId ? providerModels.find((entry) => entry.id === fallbackModelId) : undefined);
  const model = chosenModel ? chosenModel.id : undefined;
  const effectiveEffort = requestedEffort ?? DEFAULT_JOB_REASONING_EFFORT;
  const reasoningEffort = referenceModel
    ? closestSupportedEffort(effectiveEffort, referenceModel.supportedReasoningEfforts)
    : effectiveEffort;
  return {
    ...(model ? { model } : {}),
    reasoningEffort,
  };
}

export function createOpenBotLiveBridge(service: AgentService, folders: AgentFolders): OpenBotLiveBridge {
  return {
    getProviderStatuses(): AgentProviderStatus[] {
      return service.getStatus().providers ?? [];
    },

    getAvailableModels(): JobModelOption[] {
      return service.listModels().map((model) => ({
        provider: model.provider,
        id: model.id,
        name: model.name,
        defaultReasoningEffort: model.defaultReasoningEffort,
        supportedReasoningEfforts: [...model.supportedReasoningEfforts],
        ...(model.listing ? { listing: model.listing } : {}),
      }));
    },

    async runIsolatedProviderTurn(input): Promise<{ agentId: string; replyText: string }> {
      const providerStatuses = service.getStatus().providers ?? [];
      const status = providerStatuses.find((entry) => entry.id === input.providerId);
      const label = jobProviderDisplayName(input.providerId);
      if (!status || status.off || status.state !== "available") {
        throw new Error(
          `Provedor ${label} (${input.providerId}) indisponível no OpenBot (${status?.message ?? status?.state ?? "não configurado"}). Conecte o provedor em Provedores e Franquias ou escolha outro agente.`,
        );
      }

      const availableModels = service.listModels();
      const existingAgent = input.existingAgentId
        ? service.listAgents().find((agent) => agent.id === input.existingAgentId)
        : undefined;
      let agentId = existingAgent?.id;
      const runtime = resolveRequestedRuntime(
        availableModels,
        input.providerId,
        input.model,
        input.reasoningEffort,
        existingAgent?.model ?? null,
      );

      if (!agentId) {
        const shortJob = input.jobId.slice(0, 10);
        const agentName =
          `${label} · ${input.role} · ${input.projectName} · ${shortJob}`.slice(0, 48).trim() || "ReactBot";
        const agentDescription =
          `Agente isolado (${label}, papel ${input.role}) do trabalho ${input.jobId} no projeto ${input.projectName} (${input.projectPath}).`.slice(
            0,
            INPUT_LIMITS.agentDescription,
          );
        const created = await runCauseEffect(
          service.createAgentProfile({
            name: agentName,
            description: agentDescription,
            avatarSeed: buildAvatarSeed(input.jobId, input.role, input.providerId),
            avatarHue: null,
            provider: input.providerId,
            ...(runtime.model ? { model: runtime.model } : {}),
            ...(runtime.reasoningEffort ? { reasoningEffort: runtime.reasoningEffort } : {}),
          }),
        );
        agentId = created.id;
        const folderChange = await folders.add(agentId, input.projectPath);
        if (folderChange.outcome === "refused") {
          throw new Error(
            `Não foi possível vincular a pasta "${input.projectPath}" ao agente ${label} (${folderChange.refusal}).`,
          );
        }
      } else if (existingAgent) {
        const nextModel = runtime.model && runtime.model !== existingAgent.model ? runtime.model : undefined;
        const nextEffort =
          runtime.reasoningEffort && runtime.reasoningEffort !== existingAgent.reasoningEffort
            ? runtime.reasoningEffort
            : undefined;
        if (nextModel || nextEffort) {
          await runCauseEffect(
            service.updateAgent({
              agentId,
              provider: input.providerId,
              ...(nextModel ? { model: nextModel } : {}),
              ...(nextEffort ? { reasoningEffort: nextEffort } : {}),
            }),
          );
        }
      }

      const previousSnapshot = await runCauseEffect(service.readConversation(agentId));
      const seenMessageIds = new Set(previousSnapshot.messages.map((message) => message.id));

      let cleanupWait = () => {};
      const turnPromise = new Promise<void>((resolveTurn, rejectTurn) => {
        let lastErrorMessage: string | null = null;
        const timer = setTimeout(() => {
          cleanup();
          rejectTurn(new Error(`Tempo limite excedido aguardando resposta de ${label}.`));
        }, LIVE_TURN_TIMEOUT_MS);

        const onAbort = () => {
          cleanup();
          rejectTurn(new Error("aborted"));
        };

        const onEvent = (event: AgentEvent) => {
          if (event.type === "error" && event.agentId === agentId && event.message.trim().length > 0) {
            lastErrorMessage = event.message.trim();
            return;
          }
          if (event.type === "turn-progress" && event.agentId === agentId && event.error?.trim()) {
            lastErrorMessage = event.error.trim();
            return;
          }
          if (event.type === "turn-completed" && event.agentId === agentId) {
            if (event.continues) return;
            cleanup();
            if (event.status === "failed" || event.status === "interrupted") {
              rejectTurn(
                new Error(
                  lastErrorMessage
                    ? `Turno de ${label} terminou com status ${event.status}: ${lastErrorMessage}`
                    : `Turno de ${label} terminou com status ${event.status}.`,
                ),
              );
            } else {
              resolveTurn();
            }
          }
        };

        const cleanup = () => {
          clearTimeout(timer);
          input.signal.removeEventListener("abort", onAbort);
          service.off("event", onEvent);
        };
        cleanupWait = cleanup;

        if (input.signal.aborted) {
          onAbort();
          return;
        }
        input.signal.addEventListener("abort", onAbort, { once: true });
        service.on("event", onEvent);
      });

      try {
        await runCauseEffect(
          service.sendMessage({
            agentId,
            text: input.prompt,
          }),
        );
      } catch (error) {
        cleanupWait();
        void turnPromise.catch(() => {});
        throw error;
      }

      await turnPromise;

      const updatedSnapshot = await runCauseEffect(service.readConversation(agentId));
      const replies = updatedSnapshot.messages
        .filter((message) => !seenMessageIds.has(message.id) && message.author === "assistant")
        .map((message) => message.text.trim())
        .filter((text) => text.length > 0);

      return {
        agentId,
        replyText: replies.join("\n\n") || `Etapa concluída por ${label}.`,
      };
    },
  };
}
