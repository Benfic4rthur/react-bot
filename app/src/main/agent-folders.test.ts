import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSummary } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { createAgentFolders } from "./agent-folders";

const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

async function computer() {
  const base = await realpath(await mkdtemp(join(tmpdir(), "tunabot-teste-pastas-")));
  created.push(base);
  const userDataPath = join(base, "dados");
  const sharedRoot = join(base, "openbot", "shared");
  const taskFolders = join(userDataPath, "tunabot-worktrees");
  const task = join(taskFolders, "analise", "snapshot-abc123");
  const vault = join(userDataPath, "provider-state");
  const workspacePath = join(base, "openbot", "agente");
  await Promise.all([task, vault, sharedRoot, workspacePath].map((folder) => mkdir(folder, { recursive: true })));
  const agent: AgentSummary = {
    id: "agente",
    provider: "codex",
    name: "Agente",
    title: "",
    description: "",
    notifications: false,
    model: "gpt-6-luna",
    reasoningEffort: "medium",
    threadId: null,
    workspacePath,
    preview: "",
    updatedAt: null,
    avatarSeed: "agente",
    avatarHue: null,
    avatarUrl: null,
    additionalFolders: [],
  };
  const folders = createAgentFolders({
    service: {
      sharedRoot,
      listAgents: () => [agent],
      updateAgent: (input) => {
        agent.additionalFolders = input.additionalFolders ?? agent.additionalFolders;
        return Effect.succeed(agent);
      },
    },
    userDataPath,
    taskFolders,
  });
  return { agent, folders, task, taskFolders, userDataPath, vault };
}

describe("the folders an agent can work in", () => {
  it("lets a task use its own folder inside the TunaBot data folder", async () => {
    const { agent, folders, task } = await computer();
    expect(await folders.addTaskFolder(agent.id, task)).toMatchObject({ outcome: "added", path: task });
    expect(agent.additionalFolders).toEqual([task]);
  });

  it("keeps the rest of the TunaBot data folder closed, also for a task", async () => {
    const { agent, folders, task, taskFolders, userDataPath, vault } = await computer();
    for (const path of [vault, userDataPath, taskFolders])
      expect(await folders.addTaskFolder(agent.id, path)).toMatchObject({ outcome: "refused", refusal: "protected" });
    expect(await folders.add(agent.id, task)).toMatchObject({ outcome: "refused", refusal: "protected" });
    expect(agent.additionalFolders).toEqual([]);
  });
});
