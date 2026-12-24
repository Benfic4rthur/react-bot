import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobLiveTask } from "@openbot/contracts/ipc";
import { afterEach, expect, it } from "vitest";
import { restoreClaudePlan } from "../agent/claude-task-store";
import { foldClaudePlanCall, newClaudePlanState } from "../agent/plan-updates";
import { continueTaskList } from "./job-task-list";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it("shows the agent's current list after the app reopens, without cancelled or older tasks", () => {
  const root = mkdtempSync(join(tmpdir(), "tunabot-tarefas-"));
  roots.push(root);
  const folder = join(root, "tasks", "sessao");
  mkdirSync(folder, { recursive: true });
  const save = (id: number, subject: string, status: string, changedAt: number) => {
    const path = join(folder, `${id}.json`);
    writeFileSync(path, JSON.stringify({ id: String(id), subject, status }));
    utimesSync(path, changedAt, changedAt);
  };
  save(9, "Etapa anterior", "completed", 1_000);
  save(10, "Ler o pedido", "completed", 2_050);
  save(11, "Correção 1", "completed", 2_090);
  save(12, "Correção 2", "in_progress", 2_100);
  save(20, "Testar", "pending", 2_000);

  const state = newClaudePlanState();
  restoreClaudePlan(state, root, "sessao");
  const steps = foldClaudePlanCall(state, {
    id: "chamada",
    name: "TaskUpdate",
    input: { taskId: "12", status: "completed" },
  });
  if (!Array.isArray(steps)) throw new Error("A lista não foi recuperada.");
  const live = steps.map(({ step, status }): JobLiveTask => ({ text: step, status }));
  expect(live.map((task) => task.text)).toEqual(["Ler o pedido", "Correção 1", "Correção 2", "Testar"]);

  const saved: JobLiveTask[] = [
    { text: "Ler o pedido", status: "completed" },
    { text: "Correção 1", status: "pending" },
    { text: "Correção 2", status: "pending" },
    { text: "Tempo relativo", status: "pending" },
    { text: "Testar", status: "pending" },
  ];
  expect(continueTaskList({ tasks: saved, regrouped: null }, live)).toEqual([
    { text: "Ler o pedido", status: "completed" },
    { text: "Correção 1", status: "completed" },
    { text: "Correção 2", status: "completed" },
    { text: "Testar", status: "pending" },
  ]);
});
