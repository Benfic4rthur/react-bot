import { type AgentEvent, type AgentProviderStatus, jobProviderDisplayName } from "@openbot/contracts/ipc";
import type { AgentService } from "../backend/agent-service";
import { runCauseEffect } from "../backend/effect-boundary";
import type { OpenBotLiveBridge } from "../backend/jobs/job-executor";
import type { AgentFolders } from "./agent-folders";

const LIVE_TURN_TIMEOUT_MS = 10 * 60 * 1_000;

export function createOpenBotLiveBridge(service: AgentService, folders: AgentFolders): OpenBotLiveBridge {
  return {
    getProviderStatuses(): AgentProviderStatus[] {
      return service.getStatus().providers ?? [];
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

      let agentId = input.existingAgentId;
      if (agentId && !service.listAgents().some((agent) => agent.id === agentId)) {
        agentId = undefined;
      }

      if (!agentId) {
        const shortJob = input.jobId.slice(0, 10);
        const created = await runCauseEffect(
          service.createAgent({
            name: `${label} · ${input.role} · ${input.projectName} · ${shortJob}`.slice(0, 48),
            description: `Agente isolado (${label}, papel ${input.role}) do trabalho ${input.jobId} no projeto ${input.projectName} (${input.projectPath}).`,
            avatarSeed: `${input.jobId}-${input.role}-${input.providerId}`,
            avatarHue: null,
            initialMessage: "",
            provider: input.providerId,
          }),
        );
        agentId = created.id;
        await folders.add(agentId, input.projectPath);
      }

      const previousSnapshot = await runCauseEffect(service.readConversation(agentId));
      const seenMessageIds = new Set(previousSnapshot.messages.map((message) => message.id));

      const turnPromise = new Promise<void>((resolveTurn, rejectTurn) => {
        const timer = setTimeout(() => {
          cleanup();
          rejectTurn(new Error(`Tempo limite excedido aguardando resposta de ${label}.`));
        }, LIVE_TURN_TIMEOUT_MS);

        const onAbort = () => {
          cleanup();
          rejectTurn(new Error("aborted"));
        };

        const onEvent = (event: AgentEvent) => {
          if (event.type === "turn-completed" && event.agentId === agentId) {
            cleanup();
            if (event.status === "failed" || event.status === "interrupted") {
              rejectTurn(new Error(`Turno de ${label} terminou com status ${event.status}.`));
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

        if (input.signal.aborted) {
          onAbort();
          return;
        }
        input.signal.addEventListener("abort", onAbort, { once: true });
        service.on("event", onEvent);
      });

      await runCauseEffect(
        service.sendMessage({
          agentId,
          text: input.prompt,
        }),
      );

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
