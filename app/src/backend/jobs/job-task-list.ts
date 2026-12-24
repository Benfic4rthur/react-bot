import type { JobLiveTask } from "@openbot/contracts/ipc";

export interface ResumedTaskList {
  readonly tasks: readonly JobLiveTask[];
  regrouped: ReadonlySet<string> | null;
}

export function continueTaskList(resumed: ResumedTaskList, live: readonly JobLiveTask[] | null): JobLiveTask[] {
  if (!live || live.length === 0) return [...resumed.tasks];
  const finished = resumed.tasks.filter((task) => task.status === "completed");
  const finishedKeys = new Set(finished.map(taskKey));
  const liveKeys = new Set(live.map(taskKey));
  if (resumed.tasks.every((task) => liveKeys.has(taskKey(task))))
    return live.map((task) => (finishedKeys.has(taskKey(task)) ? { ...task, status: "completed" } : task));
  const savedKeys = new Set(resumed.tasks.map(taskKey));
  resumed.regrouped ??= new Set(
    finished.length > 0
      ? live
          .filter((task) => task.status === "completed")
          .map(taskKey)
          .filter((key) => !savedKeys.has(key))
      : [],
  );
  const { regrouped } = resumed;
  return [
    ...finished,
    ...live.filter((task) => {
      const key = taskKey(task);
      return !finishedKeys.has(key) && !(task.status === "completed" && regrouped.has(key));
    }),
  ];
}

export function taskKey(task: JobLiveTask): string {
  return task.text
    .toLocaleLowerCase("pt-BR")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
