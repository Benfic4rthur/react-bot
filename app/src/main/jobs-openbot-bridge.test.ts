import { EventEmitter } from "node:events";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AgentEvent,
  type AgentModelOption,
  type AgentProviderStatus,
  type AgentSummary,
  type ConversationSnapshot,
  isAvatarSeed,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { AgentService } from "../backend/agent-service";
import type { AgentFolders } from "./agent-folders";
import { createOpenBotLiveBridge } from "./jobs-openbot-bridge";

function createFakeEnvironment(options?: {
  folderOutcome?: "added" | "refused";
  turnStatus?: "completed" | "failed";
  errorMessage?: string;
}) {
  const emitter = new EventEmitter();
  const callOrder: string[] = [];
  const agents: AgentSummary[] = [];
  const messagesByAgent = new Map<string, ConversationSnapshot["messages"]>();
  const sentPrompts: Array<{ agentId: string; text: string }> = [];
  const createdInputs: Array<{
    name: string;
    description?: string;
    avatarSeed?: string;
    provider?: string;
    model?: string;
    reasoningEffort?: string;
  }> = [];
  const updatedInputs: Array<{ agentId: string; model?: string; reasoningEffort?: string }> = [];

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
    } as AgentProviderStatus,
    {
      id: "claude",
      displayName: "Claude",
      state: "available",
      off: false,
      version: "2.1.0",
      message: null,
    } as AgentProviderStatus,
    {
      id: "antigravity",
      displayName: "Antigravity",
      state: "available",
      off: false,
      version: "1.6.0",
      message: null,
    } as AgentProviderStatus,
  ];

  const service = {
    getStatus: () => ({ providers }),
    listModels: () => [...models],
    listAgents: () => [...agents],
    createAgent: () => {
      callOrder.push("createAgent");
      return Effect.fail(new Error("Initial message is required."));
    },
    createAgentProfile: (input: {
      name: string;
      description?: string;
      avatarSeed: string;
      provider?: string;
      model?: string;
      reasoningEffort?: string;
    }) => {
      callOrder.push("createAgentProfile");
      if (!isAvatarSeed(input.avatarSeed)) {
        return Effect.fail(new Error("Invalid avatar seed."));
      }
      if ((input.description ?? "").length > INPUT_LIMITS.agentDescription) {
        return Effect.fail(new Error("Agent description is too long."));
      }
      createdInputs.push({ ...input });
      const id = `agent_${agents.length + 1}`;
      const summary = {
        id,
        name: input.name,
        provider: input.provider ?? "codex",
        model: input.model ?? "gpt-6.3-astra",
        reasoningEffort: input.reasoningEffort ?? "high",
      } as AgentSummary;
      agents.push(summary);
      messagesByAgent.set(id, []);
      return Effect.succeed(summary);
    },
    updateAgent: (input: { agentId: string; model?: string; reasoningEffort?: string }) => {
      callOrder.push("updateAgent");
      updatedInputs.push({ ...input });
      const existing = agents.find((entry) => entry.id === input.agentId);
      if (existing) {
        if (input.model) existing.model = input.model;
        if (input.reasoningEffort) {
          existing.reasoningEffort = input.reasoningEffort as AgentSummary["reasoningEffort"];
        }
      }
      return Effect.succeed(existing as AgentSummary);
    },
    readConversation: (agentId: string) =>
      Effect.succeed({
        agentId,
        threadId: null,
        activeTurnId: null,
        revision: 1,
        messages: [...(messagesByAgent.get(agentId) ?? [])],
      } as ConversationSnapshot),
    sendMessage: (input: { agentId: string; text: string }) => {
      callOrder.push("sendMessage");
      sentPrompts.push(input);
      const list = messagesByAgent.get(input.agentId) ?? [];
      const userId = `msg_user_${list.length + 1}`;
      const assistantId = `msg_assistant_${list.length + 2}`;
      list.push({
        id: userId,
        author: "user",
        text: input.text,
        createdAt: new Date().toISOString(),
      } as ConversationSnapshot["messages"][number]);
      queueMicrotask(() => {
        if (options?.errorMessage) {
          emitter.emit("event", {
            type: "error",
            agentId: input.agentId,
            code: "turn_error",
            message: options.errorMessage,
          } as AgentEvent);
        }
        if ((options?.turnStatus ?? "completed") === "completed") {
          list.push({
            id: assistantId,
            author: "assistant",
            text: "NADA A FAZER\nVersão validada com sucesso: 1.4.2.",
            createdAt: new Date().toISOString(),
          } as ConversationSnapshot["messages"][number]);
        }
        emitter.emit("event", {
          type: "turn-completed",
          agentId: input.agentId,
          threadId: "thread_1",
          turnId: "turn_1",
          status: options?.turnStatus ?? "completed",
        } as AgentEvent);
      });
      return Effect.succeed({ deliveries: [] });
    },
    on: (event: string, listener: (...args: unknown[]) => void) => emitter.on(event, listener),
    off: (event: string, listener: (...args: unknown[]) => void) => emitter.off(event, listener),
  } as unknown as AgentService;

  const folders = {
    add: async (agentId: string, path: string) => {
      callOrder.push(`folders.add:${agentId}:${path}`);
      if (options?.folderOutcome === "refused") {
        return {
          outcome: "refused" as const,
          path,
          refusal: "missing" as const,
          list: { workspace: path, shared: path, folders: [], excluded: [] },
        };
      }
      return {
        outcome: "added" as const,
        path,
        replaced: [],
        list: { workspace: path, shared: path, folders: [{ path, found: true }], excluded: [] },
      };
    },
  } as unknown as AgentFolders;

  return { service, folders, callOrder, sentPrompts, createdInputs, updatedInputs, emitter };
}

describe("createOpenBotLiveBridge", () => {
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

  it("fails clearly when the project folder cannot be attached", async () => {
    const { service, folders } = createFakeEnvironment({ folderOutcome: "refused" });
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
  });

  it("surfaces agent error details when a live turn fails", async () => {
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
    ).rejects.toThrow("Quota exceeded for provider");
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
});
