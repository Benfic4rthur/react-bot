import { EventEmitter } from "node:events";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AccountUsage,
  type AgentEvent,
  type AgentModelOption,
  type AgentProviderStatus,
  type AgentRuntimeSnapshot,
  type AgentSummary,
  type ConversationSnapshot,
  isAvatarSeed,
  type QueueSnapshot,
} from "@openbot/contracts/ipc";
import type { JobPermission } from "@openbot/contracts/ipc-jobs";
import { plainMarkdownPreview } from "@openbot/contracts/job-view";
import type { CauseCode } from "@openbot/telemetry";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { FailureSignal } from "../backend/agent/failure-signal";
import {
  createOpenBotLiveBridge,
  extractLiveActivity,
  isJobAgent,
  type LiveBridgeAgentFolders,
  type LiveBridgeAgentService,
} from "./jobs-openbot-bridge";

type BridgeListener = ((event: AgentEvent) => void) | ((failure: FailureSignal) => void);

function createFakeEnvironment(options?: {
  folderOutcome?: "added" | "refused";
  turnStatus?: "completed" | "failed" | "interrupted";
  errorMessage?: string;
  startFailure?: string;
  failureCause?: CauseCode;
  requeueOnTurnEnd?: boolean;
  emitUsageLimitAfterMs?: { delayMs: number; resetsAt: number | null; provider?: "codex" | "claude" | "antigravity" };
  runtimeSnapshot?: Partial<AgentRuntimeSnapshot>;
  runtimeSnapshotAfterTurn?: Partial<AgentRuntimeSnapshot>;
  usage?: AccountUsage;
  scopedUsage?: AccountUsage;
  emitUsageChanged?: AccountUsage;
  holdOnSend?: boolean;
  keepsWorking?: boolean;
  refusesNotices?: boolean;
  failOnlyOnSendIndex?: number;
  assistantReplies?: Array<{ text: string; itemType?: string }>;
}) {
  const emitter = new EventEmitter();
  const callOrder: string[] = [];
  const agents: AgentSummary[] = [];
  const messagesByAgent = new Map<string, ConversationSnapshot["messages"]>();
  const queuedByAgent = new Map<string, string[]>();
  const cancelledDeliveries: Array<{ agentId: string; deliveryId: string }> = [];
  const deletedAgents: string[] = [];
  const returnedQuotas: string[] = [];
  const interruptedTurns: Array<{ agentId: string; turnId: string }> = [];
  const notices: string[] = [];
  const sentPrompts: Array<{ agentId: string; text: string }> = [];
  let sendCount = 0;
  let currentRuntime: AgentRuntimeSnapshot = {
    agents: [],
    activeTurns: [],
    work: [],
    latestMessages: [],
    attentionComplete: true,
    pendingPrompts: [],
    pendingApprovals: [],
    pendingBrowserTakeovers: [],
    failedTurns: [],
    ...options?.runtimeSnapshot,
  };
  const permissionAnswers: Array<Parameters<LiveBridgeAgentService["respondToApproval"]>[0]> = [];
  const createdInputs: Array<{
    name: string;
    description?: string;
    avatarSeed?: string;
    provider?: string;
    model?: string;
    reasoningEffort?: string;
    workspaceOnly?: boolean;
  }> = [];
  const updatedInputs: Array<{ agentId: string; model?: string; reasoningEffort?: string; access?: string }> = [];

  const models: AgentModelOption[] = [
    {
      provider: "codex",
      id: "gpt-6.3-astra",
      name: "GPT-6.3-Astra",
      description: "Astra",
      defaultReasoningEffort: "high",
      supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
    },
    {
      provider: "codex",
      id: "gpt-6.1-sol",
      name: "GPT-6.1-Sol",
      description: "Sol",
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: ["low", "medium", "high"],
    },
    {
      provider: "claude",
      id: "claude-haiku-5-5",
      name: "Claude Haiku 5.5",
      description: "Haiku",
      defaultReasoningEffort: "medium",
      supportedReasoningEfforts: ["medium"],
    },
    {
      provider: "claude",
      id: "claude-opus-5-5",
      name: "Claude Opus 5.5",
      description: "Opus",
      defaultReasoningEffort: "high",
      supportedReasoningEfforts: ["low", "medium", "high", "xhigh"],
    },
    {
      provider: "antigravity",
      id: "gemini-4-neon",
      name: "Gemini 4 Neon",
      description: "Neon",
      defaultReasoningEffort: "high",
      supportedReasoningEfforts: ["low", "medium", "high"],
    },
  ];

  const providers: AgentProviderStatus[] = [
    {
      id: "codex",
      displayName: "GPT (Codex)",
      state: "available",
      off: false,
      version: "0.178.0",
      message: null,
    },
    {
      id: "claude",
      displayName: "Claude",
      state: "available",
      off: false,
      version: "2.1.0",
      message: null,
    },
    {
      id: "antigravity",
      displayName: "Antigravity",
      state: "available",
      off: false,
      version: "1.6.0",
      message: null,
    },
  ];

  const service: LiveBridgeAgentService = {
    getStatus: () => ({ providers }),
    getRuntimeSnapshot: () => currentRuntime,
    getTurnUsage: () => [],
    getUsage: (agentId?: string) =>
      Effect.succeed(agentId && options?.scopedUsage ? options.scopedUsage : (options?.usage ?? { limits: [] })),
    listQueue: (agentId: string): QueueSnapshot => ({
      agentId,
      deliveries: (queuedByAgent.get(agentId) ?? []).map((id, index) => ({
        id,
        recipientAgentId: agentId,
        messageId: id,
        text: "",
        attachments: [],
        replyToMessageId: null,
        status: "queued",
        position: index + 1,
        turnId: null,
        error: null,
        createdAt: new Date().toISOString(),
        sender: { kind: "user" },
      })),
    }),
    cancelQueuedMessage: (agentId: string, deliveryId: string) => {
      cancelledDeliveries.push({ agentId, deliveryId });
      const current = queuedByAgent.get(agentId) ?? [];
      queuedByAgent.set(
        agentId,
        current.filter((id) => id !== deliveryId),
      );
      return Effect.void;
    },
    sendQueuedMessage: (input: { agentId: string; text: string }) => {
      const id = `notice_${notices.length + 1}`;
      notices.push(input.text);
      queuedByAgent.set(input.agentId, [...(queuedByAgent.get(input.agentId) ?? []), id]);
      return Effect.succeed({
        messageId: id,
        deliveries: [{ id, recipientAgentId: input.agentId, status: "queued" as const, position: 1 }],
      });
    },
    steerQueuedMessage: ({ agentId, deliveryId }: { agentId: string; deliveryId: string }) => {
      if (options?.refusesNotices) return Effect.fail(lifecycleFailure("This agent cannot take a message now."));
      queuedByAgent.set(
        agentId,
        (queuedByAgent.get(agentId) ?? []).filter((id) => id !== deliveryId),
      );
      return Effect.void;
    },
    respondToApproval: (input: Parameters<LiveBridgeAgentService["respondToApproval"]>[0]) => {
      permissionAnswers.push(input);
      emitter.emit("event", {
        type: "agent-input-resolved",
        kind: "approval",
        requestId: input.requestId,
        agentId: "agent_1",
      });
      return Effect.void;
    },
    quotaReturned: (provider: string) => {
      returnedQuotas.push(provider);
      return Effect.void;
    },
    interrupt: (agentId: string, turnId: string) => {
      interruptedTurns.push({ agentId, turnId });
      currentRuntime = {
        ...currentRuntime,
        activeTurns: currentRuntime.activeTurns.filter((turn) => turn.turnId !== turnId),
      };
      return Effect.void;
    },
    deleteAgent: (agentId: string) => {
      if (currentRuntime.activeTurns.some((turn) => turn.agentId === agentId))
        return Effect.die(new Error("The agent is working."));
      deletedAgents.push(agentId);
      const idx = agents.findIndex((entry) => entry.id === agentId);
      if (idx >= 0) agents.splice(idx, 1);
      queuedByAgent.delete(agentId);
      return Effect.void;
    },
    listModels: () => [...models],
    listAgents: () => [...agents],
    createAgentProfile: (input: Parameters<LiveBridgeAgentService["createAgentProfile"]>[0]) => {
      callOrder.push("createAgentProfile");
      if (!isAvatarSeed(input.avatarSeed)) {
        return Effect.fail(lifecycleFailure("Invalid avatar seed."));
      }
      if ((input.description ?? "").length > INPUT_LIMITS.agentDescription) {
        return Effect.fail(lifecycleFailure("Agent description is too long."));
      }
      createdInputs.push({ ...input });
      const id = `agent_${agents.length + 1}`;
      const summary = {
        id,
        name: input.name,
        provider: input.provider ?? "codex",
        model: input.model ?? "gpt-6.3-astra",
        reasoningEffort: input.reasoningEffort ?? "high",
        title: "",
        description: input.description ?? "",
        notifications: false,
        threadId: null,
        workspacePath: "",
        preview: "",
        updatedAt: null,
        avatarSeed: input.avatarSeed,
        avatarHue: null,
        avatarUrl: null,
        ...(input.workspaceOnly ? { access: "workspace" as const } : {}),
        additionalFolders: [],
      } satisfies AgentSummary;
      agents.push(summary);
      messagesByAgent.set(id, []);
      return Effect.succeed(summary);
    },
    updateAgent: (input: Parameters<LiveBridgeAgentService["updateAgent"]>[0]) => {
      callOrder.push("updateAgent");
      updatedInputs.push({ ...input });
      const existing = agents.find((entry) => entry.id === input.agentId);
      if (existing) {
        if (input.model) existing.model = input.model;
        if (input.reasoningEffort) {
          existing.reasoningEffort = input.reasoningEffort;
        }
        if (input.access) existing.access = input.access;
      }
      if (!existing) throw new Error(`Unknown agent ${input.agentId}`);
      return Effect.succeed(existing);
    },
    readConversation: (agentId: string) =>
      Effect.succeed({
        agentId,
        threadId: null,
        activeTurnId: null,
        revision: 1,
        messages: [...(messagesByAgent.get(agentId) ?? [])],
      }),
    sendMessage: (input: { agentId: string; text: string }) => {
      callOrder.push("sendMessage");
      sentPrompts.push(input);
      sendCount += 1;
      const shouldFailThisSend =
        options?.failOnlyOnSendIndex === undefined || options.failOnlyOnSendIndex === sendCount;
      const list = messagesByAgent.get(input.agentId) ?? [];
      const deliveryId = `del_${sendCount}`;
      const userId = `msg_user_${list.length + 1}`;
      const assistantId = `msg_assistant_${list.length + 2}`;
      list.push({
        id: userId,
        author: "user",
        text: input.text,
        createdAt: new Date().toISOString(),
        status: "completed",
      });
      if (options?.keepsWorking && sendCount === 1) {
        const turn = { agentId: input.agentId, threadId: "thread_1", turnId: "turn_1" };
        currentRuntime = { ...currentRuntime, activeTurns: [turn] };
        queueMicrotask(() => emitter.emit("event", { type: "turn-started", ...turn }));
        return Effect.succeed({
          messageId: userId,
          deliveries: [
            { id: deliveryId, recipientAgentId: input.agentId, status: "starting" as const, position: null },
          ],
        });
      }
      if (shouldFailThisSend && options?.holdOnSend) {
        queuedByAgent.set(input.agentId, [...(queuedByAgent.get(input.agentId) ?? []), deliveryId]);
        if (options.runtimeSnapshotAfterTurn) {
          currentRuntime = { ...currentRuntime, ...options.runtimeSnapshotAfterTurn };
        }
        return Effect.succeed({
          messageId: userId,
          deliveries: [{ id: deliveryId, recipientAgentId: input.agentId, status: "queued" as const, position: 1 }],
        });
      }
      queueMicrotask(() => {
        if (options?.startFailure) {
          emitter.emit("event", {
            type: "error",
            agentId: input.agentId,
            code: "delivery_start_failed",
            message: options.startFailure,
          });
          return;
        }
        if (shouldFailThisSend && options?.emitUsageChanged) {
          emitter.emit("event", {
            type: "usage-changed",
            usage: options.emitUsageChanged,
          });
        }
        if (shouldFailThisSend && options?.failureCause) {
          emitter.emit("failure", {
            code: "agent_error",
            agentId: input.agentId,
            causeCode: options.failureCause,
            turnId: `turn_${sendCount}`,
            severity: "error",
          });
        }
        if (shouldFailThisSend && options?.errorMessage) {
          emitter.emit("event", {
            type: "error",
            agentId: input.agentId,
            code: "turn_error",
            message: options.errorMessage,
          });
        }
        const effectiveStatus = shouldFailThisSend ? (options?.turnStatus ?? "completed") : "completed";
        if (effectiveStatus === "completed") {
          const repliesToPush = options?.assistantReplies ?? [
            { text: "NADA A FAZER\nVersão validada com sucesso: 1.4.2." },
          ];
          repliesToPush.forEach((reply, idx) => {
            list.push({
              id: `${assistantId}_${idx}`,
              author: "assistant",
              text: reply.text,
              ...(reply.itemType ? { itemType: reply.itemType } : {}),
              createdAt: new Date().toISOString(),
              status: "completed",
            });
          });
        } else if (options?.requeueOnTurnEnd) {
          queuedByAgent.set(input.agentId, [...(queuedByAgent.get(input.agentId) ?? []), deliveryId]);
          emitter.emit("event", {
            type: "queue-changed",
            snapshot: {
              agentId: input.agentId,
              deliveries: [{ id: deliveryId, status: "queued" }],
            },
          });
        }
        if (shouldFailThisSend && options?.runtimeSnapshotAfterTurn) {
          currentRuntime = { ...currentRuntime, ...options.runtimeSnapshotAfterTurn };
        }
        emitter.emit("event", {
          type: "turn-completed",
          agentId: input.agentId,
          threadId: "thread_1",
          turnId: `turn_${sendCount}`,
          status: effectiveStatus,
        });
        if (shouldFailThisSend && options?.emitUsageLimitAfterMs) {
          const { delayMs, resetsAt, provider } = options.emitUsageLimitAfterMs;
          setTimeout(() => {
            emitter.emit("event", {
              type: "usage-limit-reached",
              agentId: input.agentId,
              provider: provider ?? "codex",
              resetsAt,
              agentCount: 1,
            });
          }, delayMs);
        }
      });
      return Effect.succeed({
        messageId: userId,
        deliveries: [{ id: deliveryId, recipientAgentId: input.agentId, status: "starting" as const, position: null }],
      });
    },
    on: (event: "event" | "failure", listener: BridgeListener) => emitter.on(event, listener),
    off: (event: "event" | "failure", listener: BridgeListener) => emitter.off(event, listener),
  };

  const attach = (kind: "add" | "addTaskFolder") => async (agentId: string, path: string) => {
    callOrder.push(`folders.${kind}:${agentId}:${path}`);
    if (options?.folderOutcome === "refused") {
      return {
        outcome: "refused" as const,
        path,
        refusal: "missing" as const,
        list: { workspace: path, shared: path, folders: [], excluded: [] },
      };
    }
    const targetAgent = agents.find((entry) => entry.id === agentId);
    if (targetAgent) {
      const nextFolders = [...(targetAgent.additionalFolders ?? [])];
      if (!nextFolders.includes(path)) nextFolders.push(path);
      targetAgent.additionalFolders = nextFolders;
    }
    return {
      outcome: "added" as const,
      path,
      replaced: [],
      list: { workspace: path, shared: path, folders: [{ path, found: true }], excluded: [] },
    };
  };
  const folders: LiveBridgeAgentFolders = { add: attach("add"), addTaskFolder: attach("addTaskFolder") };

  return {
    service,
    folders,
    callOrder,
    sentPrompts,
    notices,
    say: (agentId: string, text: string) =>
      messagesByAgent.get(agentId)?.push({
        id: `said_${text.length}`,
        author: "assistant",
        text,
        itemType: "final_answer",
        createdAt: new Date().toISOString(),
        status: "completed",
      }),
    createdInputs,
    updatedInputs,
    cancelledDeliveries,
    deletedAgents,
    interruptedTurns,
    permissionAnswers,
    returnedQuotas,
    emitter,
  };
}

describe("extractLiveActivity", () => {
  const said = (id: string, text: string, itemType?: string) => ({ id, author: "assistant", text, itemType });
  const list = "- [x] Criar a química - [~] Mostrar em 3D - [ ] Escrever os textos";

  it("never shows the task list as the note", () => {
    const messages = [said("1", "Continuo de onde parei."), said("2", list, "plan"), said("3", list)];
    const live = extractLiveActivity(messages, new Set(), "");
    expect(live.summary).toBe("Continuo de onde parei.");
    expect(live.updates).toEqual(["Continuo de onde parei."]);
    expect(live.tasks).toEqual([
      { text: "Criar a química", status: "completed" },
      { text: "Mostrar em 3D", status: "inProgress" },
      { text: "Escrever os textos", status: "pending" },
    ]);
    expect(extractLiveActivity([], new Set(), list).summary).toBe("");
  });

  it("keeps the whole message and separates a list written inside it", () => {
    const long = "Conferi o relevo e o mar no aplicativo aberto. ".repeat(12).trim();
    expect(extractLiveActivity([said("1", long)], new Set(), "").summary).toBe(long);
    const mixed = `Os mares funcionam.\n\nTarefas:\n1. [x] Mares\n2. [ ] Gelo\n\nAgora vou ao gelo.`;
    expect(extractLiveActivity([said("1", mixed)], new Set(), "").summary).toBe(
      "Os mares funcionam.\n\nAgora vou ao gelo.",
    );
    const formatted = "## Plano\n\n| Recurso | Ganho |\n|---|---|\n| Mapa | Busca |\n\n- Tempo\n- Mundos";
    expect(extractLiveActivity([said("1", formatted)], new Set(), "").summary).toBe(formatted);
    expect(plainMarkdownPreview(formatted)).toBe("Plano. Mapa: Busca. Tempo. Mundos.");
  });
});

describe("createOpenBotLiveBridge", () => {
  it("removes the agent of a side answer and keeps the agent of a stage", async () => {
    const { service, folders, deletedAgents } = createFakeEnvironment();
    const bridge = createOpenBotLiveBridge(service, folders);
    const turn = (disposable: boolean) =>
      bridge.runIsolatedProviderTurn({
        jobId: "job_test",
        role: "plan",
        providerId: "codex",
        projectName: "Demo",
        projectPath: "C:\\demo",
        disposable,
        prompt: "Pergunta",
        signal: new AbortController().signal,
      });
    await turn(false);
    expect(deletedAgents).toEqual([]);
    const answer = await turn(true);
    expect(answer.replyText.length).toBeGreaterThan(0);
    expect(deletedAgents).toEqual([answer.agentId]);
  });

  it.runIf(process.platform === "win32")(
    "blocks Antigravity and Claude when TunaBotConfine.exe is unavailable on Windows",
    async () => {
      const previous = process.env.TUNABOT_CONFINE_HELPER;
      process.env.TUNABOT_CONFINE_HELPER = "C:\\__missing_tunabot_confine__\\TunaBotConfine.exe";
      try {
        const { service, folders, callOrder, sentPrompts } = createFakeEnvironment();
        const bridge = createOpenBotLiveBridge(service, folders);
        await expect(
          bridge.runIsolatedProviderTurn({
            jobId: "job_test",
            role: "review",
            providerId: "antigravity",
            projectName: "Demo",
            projectPath: "C:\\demo",
            protectedWorkspace: true,
            prompt: "Revisão",
            signal: new AbortController().signal,
          }),
        ).rejects.toThrow(/TunaBotConfine\.exe/u);
        await expect(
          bridge.runIsolatedProviderTurn({
            jobId: "job_test",
            role: "implement",
            providerId: "claude",
            projectName: "Demo",
            projectPath: "C:\\demo",
            protectedWorkspace: true,
            prompt: "Implementação",
            signal: new AbortController().signal,
          }),
        ).rejects.toThrow(/TunaBotConfine\.exe/u);
        await expect(
          bridge.runIsolatedProviderTurn({
            jobId: "job_test",
            role: "plan",
            providerId: "codex",
            projectName: "Demo",
            projectPath: "C:\\demo",
            protectedWorkspace: true,
            prompt: "Planejamento",
            signal: new AbortController().signal,
          }),
        ).rejects.toThrow(/TunaBotConfine\.exe/u);
        expect(sentPrompts).toEqual([]);
        expect(callOrder).toEqual([]);
      } finally {
        if (previous === undefined) delete process.env.TUNABOT_CONFINE_HELPER;
        else process.env.TUNABOT_CONFINE_HELPER = previous;
      }
    },
  );

  it.runIf(process.platform === "win32")(
    "allows Antigravity with workspace access when TunaBotConfine.exe is available on Windows",
    async () => {
      const { service, folders, callOrder, updatedInputs, sentPrompts } = createFakeEnvironment();
      const bridge = createOpenBotLiveBridge(service, folders);
      const result = await bridge.runIsolatedProviderTurn({
        jobId: "job_test_confined",
        role: "review",
        providerId: "antigravity",
        projectName: "Demo",
        projectPath: "C:\\demo",
        protectedWorkspace: true,
        prompt: "Revisão isolada",
        signal: new AbortController().signal,
      });
      expect(result.agentId).toBe("agent_1");
      expect(updatedInputs[0]?.access).toBe("workspace");
      expect(callOrder).toContain("folders.addTaskFolder:agent_1:C:\\demo");
      expect(sentPrompts).toEqual([{ agentId: "agent_1", text: "Revisão isolada" }]);
    },
  );

  it("creates an agent profile, binds the folder first, and sends the prompt without empty initialMessage", async () => {
    const { service, folders, callOrder, sentPrompts } = createFakeEnvironment();
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    const result = await bridge.runIsolatedProviderTurn({
      jobId: "job_1234567890",
      role: "plan",
      providerId: "codex",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Valida a versão do projeto de exemplo.",
      signal: controller.signal,
    });

    expect(result.agentId).toBe("agent_1");
    expect(result.replyText).toContain("Versão validada com sucesso");
    expect(callOrder).toEqual(["createAgentProfile", "folders.add:agent_1:C:\\temp\\sample-app", "sendMessage"]);
    expect(sentPrompts).toEqual([{ agentId: "agent_1", text: "Valida a versão do projeto de exemplo." }]);
  });

  it("reuses existing agent without recreating profile or re-adding folder", async () => {
    const { service, folders, callOrder } = createFakeEnvironment();
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    const first = await bridge.runIsolatedProviderTurn({
      jobId: "job_1234567890",
      role: "plan",
      providerId: "codex",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Primeiro pedido.",
      signal: controller.signal,
    });

    callOrder.length = 0;

    const second = await bridge.runIsolatedProviderTurn({
      jobId: "job_1234567890",
      role: "plan",
      providerId: "codex",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      existingAgentId: first.agentId,
      prompt: "Segundo pedido.",
      signal: controller.signal,
    });

    expect(second.agentId).toBe(first.agentId);
    expect(callOrder).toEqual(["sendMessage"]);
  });

  it("fails clearly and deletes the freshly created agent when the project folder cannot be attached", async () => {
    const { service, folders, deletedAgents } = createFakeEnvironment({ folderOutcome: "refused" });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    await expect(
      bridge.runIsolatedProviderTurn({
        jobId: "job_1234567890",
        role: "plan",
        providerId: "codex",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\missing-folder",
        prompt: "Valida a versão.",
        signal: controller.signal,
      }),
    ).rejects.toThrow("Não foi possível vincular a pasta");
    expect(deletedAgents).toEqual(["agent_1"]);
  });

  it("ends the turn with the real reason when the agent cannot start", async () => {
    const { service, folders } = createFakeEnvironment({ startFailure: "Isolamento bloqueado: pasta do sistema." });
    const bridge = createOpenBotLiveBridge(service, folders);

    await expect(
      bridge.runIsolatedProviderTurn({
        jobId: "job_1234567890",
        role: "implement",
        providerId: "claude",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Estuda o projeto.",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("Isolamento bloqueado: pasta do sistema.");
  });

  it("surfaces agent error details when a live turn fails for a generic reason", async () => {
    const { service, folders } = createFakeEnvironment({
      turnStatus: "failed",
      errorMessage: "Connection reset by peer",
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    await expect(
      bridge.runIsolatedProviderTurn({
        jobId: "job_1234567890",
        role: "plan",
        providerId: "codex",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Valida a versão.",
        signal: controller.signal,
      }),
    ).rejects.toThrow("Connection reset by peer");
  });

  it("translates quota exhaustion errors reported as failed turns into a clear Portuguese message", async () => {
    const { service, folders } = createFakeEnvironment({
      turnStatus: "failed",
      errorMessage: "Quota exceeded for provider",
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    await expect(
      bridge.runIsolatedProviderTurn({
        jobId: "job_1234567890",
        role: "plan",
        providerId: "codex",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Valida a versão.",
        signal: controller.signal,
      }),
    ).rejects.toThrow(/Sem franquia disponível em GPT \(Codex\) no momento.*Claude Code ou Antigravity/u);
  });

  it("explains interrupted requeued usage-limit turns, includes reset window, cancels queued delivery, and keeps the agent to continue later", async () => {
    const resetsAt = Math.floor(Date.now() / 1_000) + 90 * 60;
    const { service, folders, cancelledDeliveries, deletedAgents } = createFakeEnvironment({
      turnStatus: "interrupted",
      failureCause: "usage_limit",
      requeueOnTurnEnd: true,
      usage: {
        limits: [
          {
            id: "codex",
            primary: { usedPercent: 100, windowDurationMins: 300, resetsAt },
            secondary: { usedPercent: 36, windowDurationMins: 10080, resetsAt: resetsAt + 86_400 },
          },
        ],
      },
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    let caught: Error | null = null;
    try {
      await bridge.runIsolatedProviderTurn({
        jobId: "job_quota_1",
        role: "plan",
        providerId: "codex",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Qual a última versão?",
        signal: controller.signal,
      });
    } catch (error) {
      caught = error instanceof Error ? error : new Error(String(error));
    }

    expect(caught?.message).toContain("Sem franquia disponível em GPT (Codex) no momento");
    expect(caught?.message).toContain("janela de 5h esgotada");
    expect(caught?.message).toMatch(/renova em 1h (?:29|30)m/u);
    expect(caught?.message).not.toContain("status interrupted");
    expect(cancelledDeliveries).toEqual([{ agentId: "agent_1", deliveryId: "del_1" }]);
    expect(deletedAgents).toEqual([]);
    expect(caught).toMatchObject({ agentId: "agent_1", early: false });
  });

  it("captures usage-limit-reached emitted shortly after turn-completed interrupted", async () => {
    const resetsAt = Math.floor(Date.now() / 1_000) + 25 * 60;
    const { service, folders } = createFakeEnvironment({
      turnStatus: "interrupted",
      requeueOnTurnEnd: true,
      emitUsageLimitAfterMs: { delayMs: 25, resetsAt, provider: "codex" },
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    await expect(
      bridge.runIsolatedProviderTurn({
        jobId: "job_quota_late",
        role: "plan",
        providerId: "codex",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Qual a última versão?",
        signal: controller.signal,
      }),
    ).rejects.toThrow(/Sem franquia disponível em GPT \(Codex\) no momento \(renova em (?:24|25) min\)/u);
  });

  it("fails immediately without creating an agent or sending when the runtime snapshot already marks the model usage-limited", async () => {
    const resetsAt = Math.floor(Date.now() / 1_000) + 45 * 60;
    const { service, folders, callOrder } = createFakeEnvironment({
      runtimeSnapshot: {
        usageLimitedModels: [{ provider: "codex", model: "gpt-6.3-astra" }],
      },
      usage: {
        limits: [
          {
            id: "codex",
            primary: { usedPercent: 100, windowDurationMins: 300, resetsAt },
            secondary: { usedPercent: 20, windowDurationMins: 10080, resetsAt: resetsAt + 86_400 },
          },
        ],
      },
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    await expect(
      bridge.runIsolatedProviderTurn({
        jobId: "job_preflight",
        role: "plan",
        providerId: "codex",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Planejar.",
        signal: controller.signal,
      }),
    ).rejects.toThrow(/Sem franquia disponível em GPT \(Codex\) no momento.*janela de 5h esgotada/u);
    expect(callOrder).toEqual([]);
  });

  it("cancels queued delivery without deleting a reused agent when a subsequent turn hits usage limit", async () => {
    const resetsAt = Math.floor(Date.now() / 1_000) + 60 * 60;
    const { service, folders, cancelledDeliveries, deletedAgents } = createFakeEnvironment({
      turnStatus: "interrupted",
      failureCause: "usage_limit",
      requeueOnTurnEnd: true,
      failOnlyOnSendIndex: 2,
      usage: {
        limits: [
          {
            id: "codex",
            primary: { usedPercent: 100, windowDurationMins: 300, resetsAt },
            secondary: null,
          },
        ],
      },
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    const first = await bridge.runIsolatedProviderTurn({
      jobId: "job_reuse_quota",
      role: "plan",
      providerId: "codex",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Primeiro pedido.",
      signal: controller.signal,
    });

    await expect(
      bridge.runIsolatedProviderTurn({
        jobId: "job_reuse_quota",
        role: "plan",
        providerId: "codex",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        existingAgentId: first.agentId,
        prompt: "Segundo pedido.",
        signal: controller.signal,
      }),
    ).rejects.toThrow("Sem franquia disponível em GPT (Codex)");

    expect(cancelledDeliveries).toEqual([{ agentId: "agent_1", deliveryId: "del_2" }]);
    expect(deletedAgents).toEqual([]);
  });

  it("does not misclassify an Antigravity Gemini interruption as quota exhaustion when only Claude and GPT models are at 0%", async () => {
    const resetsAt = Math.floor(Date.now() / 1_000) + 60 * 60;
    const { service, folders } = createFakeEnvironment({
      turnStatus: "interrupted",
      requeueOnTurnEnd: true,
      usage: {
        limits: [
          {
            id: "antigravity",
            primary: null,
            secondary: null,
            groups: [
              {
                name: "Gemini Models",
                models: ["gemini-4-neon"],
                primary: { usedPercent: 50, windowDurationMins: 300, resetsAt },
                secondary: null,
              },
              {
                name: "Claude and GPT models",
                models: ["claude-opus-5-5"],
                primary: { usedPercent: 100, windowDurationMins: 300, resetsAt },
                secondary: null,
              },
            ],
          },
        ],
      },
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    await expect(
      bridge.runIsolatedProviderTurn({
        jobId: "job_ag_interrupted",
        role: "review",
        providerId: "antigravity",
        model: "gemini-4-neon",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Revisar.",
        signal: controller.signal,
      }),
    ).rejects.toThrow("A execução de Antigravity foi interrompida antes de concluir.");
  });

  it("shows a friendly Portuguese message for non-quota interruptions and rate limits", async () => {
    const interruptedEnv = createFakeEnvironment({ turnStatus: "interrupted" });
    const interruptedBridge = createOpenBotLiveBridge(interruptedEnv.service, interruptedEnv.folders);
    await expect(
      interruptedBridge.runIsolatedProviderTurn({
        jobId: "job_int",
        role: "plan",
        providerId: "codex",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Oi",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("A execução de GPT (Codex) foi interrompida antes de concluir.");

    const rateEnv = createFakeEnvironment({ turnStatus: "failed", failureCause: "rate_limit" });
    const rateBridge = createOpenBotLiveBridge(rateEnv.service, rateEnv.folders);
    await expect(
      rateBridge.runIsolatedProviderTurn({
        jobId: "job_rate",
        role: "plan",
        providerId: "claude",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Oi",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("Limite temporário de requisições atingido em Claude.");
    expect(rateEnv.cancelledDeliveries).toEqual([]);
  });

  it("stops immediately instead of timing out if the agent becomes usage-limited while sending", async () => {
    const resetsAt = Math.floor(Date.now() / 1_000) + 120 * 60;
    const { service, folders, cancelledDeliveries, deletedAgents } = createFakeEnvironment({
      holdOnSend: true,
      runtimeSnapshotAfterTurn: {
        usageLimits: [{ agentId: "agent_1", resetsAt }],
      },
    });
    const bridge = createOpenBotLiveBridge(service, folders);

    await expect(
      bridge.runIsolatedProviderTurn({
        jobId: "job_hold_send",
        role: "plan",
        providerId: "codex",
        projectName: "SampleApp",
        projectPath: "C:\\temp\\sample-app",
        prompt: "Oi",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/Sem franquia disponível em GPT \(Codex\) no momento \(renova em (?:1h 59m|2h)\)/u);
    expect(cancelledDeliveries).toEqual([{ agentId: "agent_1", deliveryId: "del_1" }]);
    expect(deletedAgents).toEqual([]);
  });

  it("exposes available models, applies requested model/effort on creation, clamps unsupported effort, and updates reused agents", async () => {
    const { service, folders, createdInputs, updatedInputs } = createFakeEnvironment();
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    expect(bridge.getAvailableModels?.().map((model) => model.id)).toEqual([
      "gpt-6.3-astra",
      "gpt-6.1-sol",
      "claude-haiku-5-5",
      "claude-opus-5-5",
      "gemini-4-neon",
    ]);

    const first = await bridge.runIsolatedProviderTurn({
      jobId: "job_1234567890",
      role: "plan",
      providerId: "codex",
      model: "gpt-6.1-sol",
      reasoningEffort: "max",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Planejar ajuste.",
      signal: controller.signal,
    });

    expect(createdInputs[0]?.model).toBe("gpt-6.1-sol");
    expect(createdInputs[0]?.reasoningEffort).toBe("high");

    await bridge.runIsolatedProviderTurn({
      jobId: "job_1234567890",
      role: "plan",
      providerId: "codex",
      model: "gpt-6.3-astra",
      reasoningEffort: "low",
      existingAgentId: first.agentId,
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Revisar plano.",
      signal: controller.signal,
    });

    expect(updatedInputs).toHaveLength(1);
    expect(updatedInputs[0]?.model).toBe("gpt-6.3-astra");
    expect(updatedInputs[0]?.reasoningEffort).toBe("low");
  });

  it("defaults to each provider's latest flagship model and medium reasoning effort when unset", async () => {
    const { service, folders, createdInputs } = createFakeEnvironment();
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();

    await bridge.runIsolatedProviderTurn({
      jobId: "job_default_1",
      role: "plan",
      providerId: "codex",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Planejar",
      signal: controller.signal,
    });
    await bridge.runIsolatedProviderTurn({
      jobId: "job_default_1",
      role: "implement",
      providerId: "claude",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Implementar",
      signal: controller.signal,
    });
    await bridge.runIsolatedProviderTurn({
      jobId: "job_default_1",
      role: "review",
      providerId: "antigravity",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Revisar",
      signal: controller.signal,
    });

    expect(createdInputs.map((entry) => ({ model: entry.model, effort: entry.reasoningEffort }))).toEqual([
      { model: "gpt-6.3-astra", effort: "medium" },
      { model: "claude-opus-5-5", effort: "medium" },
      { model: "gemini-4-neon", effort: "medium" },
    ]);
  });

  it("ignores intermediate commentary messages when a final_answer message is present", async () => {
    const { service, folders } = createFakeEnvironment({
      assistantReplies: [
        { text: "Vou conferir a versão registrada nos arquivos.", itemType: "commentary" },
        { text: "NADA A FAZER\nA última versão local é v0.3.227.", itemType: "final_answer" },
      ],
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const result = await bridge.runIsolatedProviderTurn({
      jobId: "job_commentary_1",
      role: "plan",
      providerId: "codex",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Qual a última versão?",
      signal: new AbortController().signal,
    });
    expect(result.replyText).toBe("NADA A FAZER\nA última versão local é v0.3.227.");
  });

  it("reports runtime context tokens as fallback when turn usage records are absent", async () => {
    const { service, folders } = createFakeEnvironment({
      runtimeSnapshotAfterTurn: {
        contextStates: [
          {
            agentId: "agent_1",
            threadId: "thread_1",
            usage: {
              usedTokens: 14_250,
              windowTokens: 1_000_000,
              autoCompactAt: null,
              nativeManaged: true,
            },
            compaction: null,
          },
        ],
      },
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const result = await bridge.runIsolatedProviderTurn({
      jobId: "job_ctx_tokens_1",
      role: "implement",
      providerId: "antigravity",
      projectName: "SampleApp",
      projectPath: "C:\\temp\\sample-app",
      prompt: "Implementar módulo",
      signal: new AbortController().signal,
    });
    expect(result.usage?.newTokens).toBe(14_250);
    expect(result.usage?.providerId).toBe("antigravity");
  });

  it("reports what is left of the five hours and the week, with the renewal date", async () => {
    const { service, folders } = createFakeEnvironment({
      usage: {
        limits: [
          {
            id: "claude",
            primary: { usedPercent: 79.4, windowDurationMins: 300, resetsAt: 1_798_000_000 },
            secondary: { usedPercent: 94, windowDurationMins: 10_080, resetsAt: null },
          },
        ],
      },
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    expect(await bridge.readQuotaLeft?.("claude", null)).toEqual({
      fiveHours: { left: 21, renewsAt: new Date(1_798_000_000_000).toISOString() },
      week: { left: 6, renewsAt: null },
    });
    expect(await bridge.readQuotaLeft?.("codex", null)).toBeNull();
  });

  const work = {
    jobId: "job_pause",
    role: "implement" as const,
    providerId: "claude" as const,
    projectName: "SampleApp",
    projectPath: "C:\\temp\\sample-app",
    prompt: "Faça a etapa",
  };

  it.each([
    [0, ["claude"]],
    [97, []],
  ])("starts again when an old limit remains but only %i%% is used", async (usedPercent, returned) => {
    const { service, folders, returnedQuotas } = createFakeEnvironment({
      runtimeSnapshot: { usageLimitedModels: [{ provider: "claude", model: "claude-opus-5-5" }] },
      usage: {
        limits: [{ id: "claude", primary: { usedPercent, windowDurationMins: 300, resetsAt: null }, secondary: null }],
      },
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const turn = bridge.runIsolatedProviderTurn({ ...work, signal: new AbortController().signal });
    if (returned.length > 0) await expect(turn).resolves.toMatchObject({ agentId: "agent_1" });
    else await expect(turn).rejects.toThrow("Sem franquia disponível");
    expect(returnedQuotas).toEqual(returned);
  });

  it("really stops the agent when the job is paused", async () => {
    const { service, folders, interruptedTurns, deletedAgents, sentPrompts } = createFakeEnvironment({
      keepsWorking: true,
    });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();
    const turn = bridge.runIsolatedProviderTurn({ ...work, signal: controller.signal });
    const stopped = expect(turn).rejects.toThrow("aborted");
    await expect.poll(() => sentPrompts.length).toBe(1);
    controller.abort();
    await stopped;
    expect(interruptedTurns).toEqual([{ agentId: "agent_1", turnId: "turn_1" }]);
    expect(deletedAgents).toEqual(["agent_1"]);
  });

  describe("when the quota is about to end", () => {
    const RESET = Math.floor(Date.now() / 1_000) + 3_600;
    const used = (fiveHours: number, week = 10): AccountUsage => ({
      limits: [
        {
          id: "claude",
          primary: { usedPercent: fiveHours, windowDurationMins: 300, resetsAt: RESET },
          secondary: { usedPercent: week, windowDurationMins: 10_080, resetsAt: RESET + 86_400 },
        },
      ],
    });
    const startWork = async (options: Parameters<typeof createFakeEnvironment>[0] = {}, ignoreLowQuota = false) => {
      const env = createFakeEnvironment({ keepsWorking: true, ...options });
      const told: unknown[] = [];
      const turn = createOpenBotLiveBridge(env.service, env.folders).runIsolatedProviderTurn({
        ...work,
        ignoreLowQuota,
        signal: new AbortController().signal,
        onQuotaNotice: (notice) => told.push(notice),
      });
      const ended = turn.then(
        (value) => ({ value, error: null }),
        (error: unknown) => ({ value: null, error }),
      );
      await vi.waitFor(() => expect(env.sentPrompts).toHaveLength(1));
      const finish = (text: string) => {
        env.say("agent_1", text);
        const base = { agentId: "agent_1", threadId: "thread_1", turnId: "turn_1" };
        env.emitter.emit("event", { type: "turn-completed", ...base, status: "completed" });
      };
      const usage = (value: AccountUsage) => env.emitter.emit("event", { type: "usage-changed", usage: value });
      return { ...env, told, ended, finish, usage };
    };

    it("warns the agent once at 6% and again at 3%, and pauses with its note", async () => {
      const { usage, notices, told, ended, finish, deletedAgents } = await startWork();
      usage(used(93));
      expect(notices).toHaveLength(0);
      usage(used(94));
      usage(used(95));
      await vi.waitFor(() => expect(told).toHaveLength(1));
      usage(used(97));
      await vi.waitFor(() => expect(told).toHaveLength(2));
      expect(told).toEqual([
        { stopping: false, left: 6, week: false, delivered: true },
        { stopping: true, left: 3, week: false, delivered: true },
      ]);
      expect(notices).toHaveLength(2);
      finish(
        "PAUSA POR FRANQUIA\n\nMotor pronto. Falta a tela.\n\n**PAUSA POR FRANQUIA**\nMotor pronto. Falta a tela.",
      );
      expect((await ended).error).toMatchObject({
        early: true,
        note: "Motor pronto. Falta a tela.",
        agentId: "agent_1",
        resetsAt: RESET * 1_000,
      });
      expect(deletedAgents).toEqual([]);
    });

    it("delivers a message from the user to the agent that is working", async () => {
      const env = createFakeEnvironment({ keepsWorking: true });
      const bridge = createOpenBotLiveBridge(env.service, env.folders);
      await expect(bridge.tellWorker?.(work.jobId, "Só a parte 1.")).resolves.toBe(false);
      const controller = new AbortController();
      const turn = bridge.runIsolatedProviderTurn({ ...work, signal: controller.signal }).catch(() => null);
      await vi.waitFor(() => expect(env.sentPrompts).toHaveLength(1));
      await expect.poll(() => bridge.tellWorker?.(work.jobId, "Só a parte 1.")).toBe(true);
      expect(env.notices.length).toBeGreaterThan(0);
      expect(env.interruptedTurns).toHaveLength(0);
      controller.abort();
      await turn;
    });

    it("shows what the agent asks to do and waits for the user without giving up", async () => {
      const env = createFakeEnvironment({ keepsWorking: true });
      const bridge = createOpenBotLiveBridge(env.service, env.folders);
      const seen: JobPermission[][] = [];
      let failure: unknown = null;
      const controller = new AbortController();
      const turn = bridge
        .runIsolatedProviderTurn({
          ...work,
          signal: controller.signal,
          onPermissions: (waiting) => seen.push(waiting),
        })
        .catch((error) => {
          failure = error;
        });
      await vi.waitFor(() => expect(env.sentPrompts).toHaveLength(1));
      vi.useFakeTimers();
      try {
        const ask = (requestId: number) =>
          env.emitter.emit("event", {
            type: "approval",
            approval: {
              requestId,
              agentId: "agent_1",
              threadId: "thread_1",
              turnId: "turn_1",
              kind: "command",
              command: "Remove-Item -LiteralPath testes -Recurse -Force",
              cwd: null,
              reason: null,
              grantRoot: null,
              permissions: null,
            },
          });
        ask(7);
        expect(seen.at(-1)?.[0]?.title).toContain("pede permissão para apagar arquivos ou pastas");
        const id = seen.at(-1)?.[0]?.id ?? "";
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        expect(failure).toBeNull();
        await expect(bridge.answerPermission?.(id, true)).resolves.toBe(true);
        expect(env.permissionAnswers).toEqual([{ requestId: 7, decision: "accept" }]);
        expect(seen.at(-1)).toEqual([]);
        await expect(bridge.answerPermission?.(id, true)).resolves.toBe(false);
        vi.useRealTimers();
        ask(8);
        controller.abort();
        await turn;
        expect(seen.at(-1)).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("accepts the finished work when the agent ends everything in time", async () => {
      const { usage, ended, finish } = await startWork();
      usage(used(97));
      finish("Tudo pronto e testado.");
      expect((await ended).value).toMatchObject({ replyText: "Tudo pronto e testado." });
    });

    it("pauses for the agent that cannot be warned", async () => {
      const { usage, ended, interruptedTurns, cancelledDeliveries, deletedAgents } = await startWork({
        refusesNotices: true,
      });
      usage(used(98));
      expect((await ended).error).toMatchObject({ early: true, agentId: "agent_1" });
      expect(cancelledDeliveries).toContainEqual({ agentId: "agent_1", deliveryId: "notice_1" });
      expect(interruptedTurns).toEqual([{ agentId: "agent_1", turnId: "turn_1" }]);
      expect(deletedAgents).toEqual([]);
    });

    it.each([
      [97, 5 * 60_000],
      [99, 60_000],
    ])("pauses for the agent that does not stop at %i%% used", async (percent, grace) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
      try {
        const { usage, ended, interruptedTurns } = await startWork();
        usage(used(percent));
        await vi.advanceTimersByTimeAsync(grace - 1_000);
        expect(interruptedTurns).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(2_000);
        expect((await ended).error).toMatchObject({ early: true });
        expect(interruptedTurns).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("uses smaller limits for the week", async () => {
      const { usage, told, finish, ended } = await startWork();
      usage(used(10, 96));
      usage(used(10, 97));
      await vi.waitFor(() => expect(told).toHaveLength(1));
      usage(used(10, 99));
      await vi.waitFor(() => expect(told).toHaveLength(2));
      expect(told).toEqual([
        { stopping: false, left: 3, week: true, delivered: true },
        { stopping: true, left: 1, week: true, delivered: true },
      ]);
      finish("Pronto.");
      await ended;
    });

    it("does not start with less than the minimum, but still answers a question", async () => {
      const env = createFakeEnvironment({ usage: used(98) });
      const bridge = createOpenBotLiveBridge(env.service, env.folders);
      const signal = new AbortController().signal;
      await expect(bridge.runIsolatedProviderTurn({ ...work, signal })).rejects.toMatchObject({ early: true });
      expect(env.sentPrompts).toHaveLength(0);
      await expect(bridge.runIsolatedProviderTurn({ ...work, disposable: true, signal })).resolves.toBeTruthy();
    });

    it("keeps working when the user decided to continue, and protects the next window", async () => {
      const { usage, sentPrompts, told, ended, finish } = await startWork({ usage: used(97) }, true);
      expect(sentPrompts[0]?.text).toContain("o usuário decidiu continuar mesmo assim");
      usage(used(99));
      usage(used(96));
      expect(told).toHaveLength(0);
      const next = used(97);
      usage({
        limits: next.limits.map((limit) => ({
          ...limit,
          primary: { usedPercent: 97, windowDurationMins: 300, resetsAt: RESET + 18_000 },
        })),
      });
      await vi.waitFor(() => expect(told).toHaveLength(1));
      finish("PAUSA POR FRANQUIA\nFalta a tela.");
      expect((await ended).error).toMatchObject({ early: true, note: "Falta a tela." });
    });

    it("tells the agent from the start when little is left, and ignores a window that already renewed", async () => {
      const low = await startWork({ usage: used(95) });
      expect(low.sentPrompts[0]?.text).toContain("você tem 5% da franquia de 5 horas");
      low.finish("Pronto.");
      await low.ended;
      const old = used(99);
      const renewed = await startWork({
        usage: {
          limits: old.limits.map((limit) => ({
            ...limit,
            primary: { usedPercent: 99, windowDurationMins: 300, resetsAt: 1_700_000_000 },
          })),
        },
      });
      expect(renewed.sentPrompts[0]?.text).toBe(work.prompt);
      renewed.finish("Pronto.");
      await renewed.ended;
    });
  });

  it("stops an earlier agent of the same job before a new one starts", async () => {
    const { service, folders, interruptedTurns, callOrder } = createFakeEnvironment({ keepsWorking: true });
    const bridge = createOpenBotLiveBridge(service, folders);
    const first = bridge.runIsolatedProviderTurn({ ...work, signal: new AbortController().signal });
    first.catch(() => undefined);
    await expect.poll(() => callOrder.includes("sendMessage")).toBe(true);
    expect(service.listAgents().every(isJobAgent)).toBe(true);
    const second = await bridge.runIsolatedProviderTurn({ ...work, signal: new AbortController().signal });
    expect(interruptedTurns).toEqual([{ agentId: "agent_1", turnId: "turn_1" }]);
    expect(second.agentId).toBe("agent_2");
  });

  it("stops the agent of another stage of the same job, but not a side answer", async () => {
    const { service, folders, interruptedTurns, callOrder } = createFakeEnvironment({ keepsWorking: true });
    const bridge = createOpenBotLiveBridge(service, folders);
    const first = bridge.runIsolatedProviderTurn({ ...work, signal: new AbortController().signal });
    first.catch(() => undefined);
    await expect.poll(() => callOrder.includes("sendMessage")).toBe(true);
    await bridge.runIsolatedProviderTurn({ ...work, role: "review", signal: new AbortController().signal });
    expect(interruptedTurns).toEqual([{ agentId: "agent_1", turnId: "turn_1" }]);

    const answering = createFakeEnvironment({ keepsWorking: true });
    const other = createOpenBotLiveBridge(answering.service, answering.folders);
    const controller = new AbortController();
    const answer = other.runIsolatedProviderTurn({ ...work, disposable: true, signal: controller.signal });
    answer.catch(() => undefined);
    await expect.poll(() => answering.callOrder.includes("sendMessage")).toBe(true);
    await other.runIsolatedProviderTurn({ ...work, signal: new AbortController().signal });
    expect(answering.interruptedTurns).toEqual([]);
    controller.abort();
    await answer.catch(() => undefined);
  });

  it("does not send the work when the pause arrives while the agent is being prepared", async () => {
    const { service, folders, sentPrompts, deletedAgents } = createFakeEnvironment({ keepsWorking: true });
    const controller = new AbortController();
    const bridge = createOpenBotLiveBridge(service, {
      ...folders,
      add: async (...input) => {
        controller.abort();
        return await folders.add(...input);
      },
    });
    await expect(bridge.runIsolatedProviderTurn({ ...work, signal: controller.signal })).rejects.toThrow("aborted");
    expect(sentPrompts).toEqual([]);
    expect(deletedAgents).toEqual(["agent_1"]);
  });

  it("lets the agent work while another one answers a question", async () => {
    const { service, folders, interruptedTurns, callOrder } = createFakeEnvironment({ keepsWorking: true });
    const bridge = createOpenBotLiveBridge(service, folders);
    const controller = new AbortController();
    const first = bridge.runIsolatedProviderTurn({ ...work, signal: controller.signal });
    first.catch(() => undefined);
    await expect.poll(() => callOrder.includes("sendMessage")).toBe(true);
    await bridge.runIsolatedProviderTurn({ ...work, disposable: true, signal: new AbortController().signal });
    expect(interruptedTurns).toEqual([]);
    controller.abort();
    await first.catch(() => undefined);
  });
});

class FakeLifecycleFailure extends Error {
  override readonly cause: unknown = undefined;
}

function lifecycleFailure(message: string): FakeLifecycleFailure {
  return new FakeLifecycleFailure(message);
}
