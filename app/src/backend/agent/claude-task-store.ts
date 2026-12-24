import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isString } from "@openbot/contracts/runtime-values";
import { isRecord } from "../protocol";
import { type ClaudePlanState, planStepStatus } from "./plan-updates";

export function restoreClaudePlan(state: ClaudePlanState, configFolder: string, sessionId: string): void {
  const folder = join(configFolder, "tasks", sessionId);
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return;
  }
  const saved = names.flatMap((name) => {
    if (!/^\d+\.json$/u.test(name)) return [];
    try {
      const path = join(folder, name);
      const task = JSON.parse(readFileSync(path, "utf8"));
      if (!isRecord(task) || !isString(task.subject)) return [];
      return [
        {
          id: Number.parseInt(name, 10),
          changedAt: statSync(path).mtimeMs,
          step: {
            step: task.subject,
            status: planStepStatus(task.status),
            ...(isString(task.activeForm) ? { activeText: task.activeForm } : {}),
          },
        },
      ];
    } catch {
      return [];
    }
  });
  const open = saved.filter((task) => task.step.status !== "completed");
  const listStart = Math.min(...open.map((task) => task.changedAt));
  const known = state.steps;
  state.steps = new Map(
    saved
      .filter((task) => task.step.status !== "completed" || task.changedAt >= listStart)
      .sort((left, right) => left.id - right.id)
      .map((task) => [String(task.id), task.step]),
  );
  for (const [id, step] of known) state.steps.set(id, step);
}
