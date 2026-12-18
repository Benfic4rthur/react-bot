import { describe, expect, it } from "vitest";
import { popupBounds, TrayQueue } from "./reactbot-tray";

describe("ReactBot tray", () => {
  const running = { status: "running", title: "Revisar", projectName: "Demo" } as const;
  const done = { ...running, status: "completed" } as const;
  it.each(["completed", "failed", "paused_interrupted", "awaiting_plan_approval", "awaiting_approval"] as const)(
    "shows %s once per run",
    (status) => {
      const queue = new TrayQueue();
      const job = { ...running, status };
      queue.update("a", job, true);
      expect(queue.pending.size).toBe(0);
      queue.update("a", running, false);
      queue.update("a", job, true);
      expect(queue.pending.get("a")?.status).toBe(status);
      queue.pending.clear();
      queue.update("a", job, true);
      expect(queue.pending.size).toBe(0);
    },
  );
  it("ignores foreground completion and cancellation", () => {
    const queue = new TrayQueue();
    queue.update("a", running, false);
    queue.update("a", done, false);
    queue.update("a", done, true);
    queue.update("b", running, true);
    queue.update("b", { ...running, status: "cancelled" }, true);
    expect(queue.pending.size).toBe(0);
  });
  it("preserves job IDs and drops stale alerts on resume or deletion", () => {
    const queue = new TrayQueue();
    for (const id of ["b", "a"]) {
      queue.update(id, running, true);
      queue.update(id, done, true);
    }
    expect([...queue.pending.keys()]).toEqual(["b", "a"]);
    queue.update("b", running, true);
    expect([...queue.pending.keys()]).toEqual(["a"]);
    queue.update("a", null, true);
    expect(queue.pending.size).toBe(0);
  });
  it("keeps the popup on a secondary display and handles a hidden tray icon", () => {
    const area = { x: -1280, y: 0, width: 1280, height: 720 };
    expect(popupBounds(area)).toMatchObject({ x: -390, y: 582 });
    expect(popupBounds(area, { x: -530, y: 724, width: 20, height: 20 })).toMatchObject({ x: -861, y: 582 });
  });
});
