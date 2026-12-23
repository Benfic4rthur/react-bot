import type { JobLiveTask } from "@openbot/contracts/ipc";
import { describe, expect, it } from "vitest";
import { continueTaskList, type ResumedTaskList } from "./job-task-list";

const done = (text: string): JobLiveTask => ({ text, status: "completed" });
const now = (text: string): JobLiveTask => ({ text, status: "inProgress" });
const next = (text: string): JobLiveTask => ({ text, status: "pending" });
const resumed = (): ResumedTaskList => ({
  tasks: [done("Criar a química"), done("Criar a geologia"), now("Mostrar em 3D"), next("Testar")],
  regrouped: null,
});

describe("continueTaskList", () => {
  it("keeps showing the saved list until the agent sends one", () => {
    expect(continueTaskList(resumed(), null)).toEqual(resumed().tasks);
  });

  it("uses the agent's list when nothing was dropped and never reopens a finished task", () => {
    const live = [
      now("Criar a química."),
      done("Criar a geologia"),
      done("Mostrar em 3D"),
      now("Testar"),
      next("Medir"),
    ];
    expect(continueTaskList(resumed(), live).map((task) => task.status)).toEqual([
      "completed",
      "completed",
      "completed",
      "inProgress",
      "pending",
    ]);
  });

  it("keeps the finished tasks when the agent regroups the list, and still counts new ones", () => {
    const list = resumed();
    const first = [done("Criar química e geologia"), now("Escrever os textos"), next("Testar")];
    expect(continueTaskList(list, first)).toEqual([
      done("Criar a química"),
      done("Criar a geologia"),
      now("Escrever os textos"),
      next("Testar"),
    ]);
    const second = [done("Criar química e geologia"), done("Escrever os textos"), now("Testar")];
    expect(continueTaskList(list, second)).toEqual([
      done("Criar a química"),
      done("Criar a geologia"),
      done("Escrever os textos"),
      now("Testar"),
    ]);
  });
});
