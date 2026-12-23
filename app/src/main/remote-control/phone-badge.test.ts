import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

function openWorker() {
  const listeners = new Map<string, (event: unknown) => void>();
  const store = new Map<string, Response>();
  const badges: number[] = [];
  const shown: string[] = [];
  const windows: Array<{ visibilityState: string }> = [];
  const cache = {
    match: async (key: string) => store.get(key)?.clone(),
    put: async (key: string, value: Response) => void store.set(key, value),
  };
  const worker = {
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    clients: { matchAll: async () => windows },
    navigator: { setAppBadge: async (count: number) => void badges.push(count) },
    registration: { showNotification: async (title: string) => void shown.push(title) },
  };
  runInNewContext(readFileSync("phone/panel/public/sw.js", "utf8"), {
    self: worker,
    caches: { open: async () => cache },
    Response,
  });
  const push = async (count = 1) => {
    const work: Promise<unknown>[] = [];
    for (let index = 0; index < count; index += 1)
      listeners.get("push")?.({
        data: { json: () => ({ title: "Meu Jogo", body: "Plano pronto", jobId: "a" }) },
        waitUntil: (task: Promise<unknown>) => work.push(task),
      });
    await Promise.all(work);
  };
  return { push, badges, shown, windows, store, worker };
}

describe("phone icon badge", () => {
  it("counts every notice, even when they arrive together, and starts over once seen", async () => {
    const { push, badges, shown, store } = openWorker();
    await push();
    await push(2);
    expect(badges).toEqual([1, 2, 3]);
    store.clear();
    await push();
    expect(badges.at(-1)).toBe(1);
    expect(shown).toHaveLength(4);
  });

  it("does not count while the panel is on screen", async () => {
    const { push, badges, shown, windows } = openWorker();
    windows.push({ visibilityState: "visible" });
    await push();
    expect(badges).toEqual([]);
    expect(shown).toHaveLength(1);
  });

  it("still shows the notice when the phone cannot draw the number", async () => {
    const { push, shown, worker } = openWorker();
    worker.navigator.setAppBadge = async () => {
      throw new Error("Not allowed");
    };
    await push(2);
    expect(shown).toHaveLength(2);
  });
});
