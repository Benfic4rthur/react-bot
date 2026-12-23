import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { badgeText, drawBadge, panelBounds, popupBounds, TrayQueue } from "./tunabot-tray";

describe("TunaBot tray", () => {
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
  it("restores unread conversations without replaying balloons or saving message text", () => {
    const dir = mkdtempSync(join(tmpdir(), "tunabot-tray-test-"));
    try {
      const storage = {
        file: join(dir, "alerts.json"),
        lookup: (id: string) => (id === "deleted" ? null : done),
        changed: () => {},
        onError: (e: unknown) => {
          throw e;
        },
      };
      const first = new TrayQueue(storage);
      for (const id of ["a", "b", "deleted"]) {
        first.update(id, running, true);
        first.update(id, done, true);
        first.pending.clear();
        first.update(id, done, true);
      }
      expect(first.unread.size).toBe(3);
      expect(readFileSync(storage.file, "utf8")).not.toContain(done.title);
      const next = new TrayQueue(storage);
      expect(next.pending.size).toBe(0);
      expect([...next.unread.keys()]).toEqual(["a", "b"]);
      next.viewed("b");
      expect([...new TrayQueue(storage).unread.keys()]).toEqual(["a"]);
      next.update("a", running, true);
      expect(new TrayQueue(storage).unread.size).toBe(0);
      writeFileSync(storage.file, "invalid");
      const errors: unknown[] = [];
      expect(new TrayQueue({ ...storage, onError: (e) => errors.push(e) }).unread.size).toBe(0);
      expect(errors).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it.each([1, 2])("renders distinct 1 through 9 and caps the badge at 9+ at scale %i", (scale) => {
    const draw = (count: number) => {
      const pixels = Buffer.alloc(16 * 16 * scale * scale * 4);
      drawBadge(pixels, scale, count);
      return pixels.toString("hex");
    };
    expect(draw(0)).toMatch(/^0+$/);
    expect(new Set(Array.from({ length: 11 }, (_, i) => draw(i))).size).toBe(11);
    expect(badgeText(10)).toBe("9+");
    expect(draw(10)).toBe(draw(500));
  });
  it("keeps the panel next to the icon, inside the screen and never taller than it", () => {
    const area = { x: 0, y: 0, width: 1920, height: 1040 };
    const icon = { x: 1700, y: 1050, width: 20, height: 20 };
    expect(panelBounds(area, 500, icon)).toEqual({ x: 1524, y: 532, width: 372, height: 500 });
    expect(panelBounds(area, 5_000)).toEqual({ x: 1540, y: 8, width: 372, height: 1024 });
    expect(panelBounds({ ...area, y: 40 }, 300, { ...icon, y: 10 })).toMatchObject({ y: 48 });
  });
  it("keeps the popup on a secondary display and handles a hidden tray icon", () => {
    const area = { x: -1280, y: 0, width: 1280, height: 720 };
    expect(popupBounds(area)).toMatchObject({ x: -390, y: 582 });
    expect(popupBounds(area, { x: -530, y: 724, width: 20, height: 20 })).toMatchObject({ x: -861, y: 582 });
  });
});
