import { spawn } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestWindows, type TestWindows } from "./test-windows";

const HELPER = `
const state = { windows: 1, title: "Jogo", visible: false, audio: true, muted: true };
const say = () => console.log(JSON.stringify(state));
say();
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  if (line === "show") Object.assign(state, { visible: true, muted: false, title: "Na tela" });
  say();
});
`;

describe("test windows of the agents", () => {
  let windows: TestWindows | null = null;
  afterEach(() => windows?.dispose());

  it("follows the open test only while a job is running and passes the buttons on", async () => {
    let running = false;
    const start = vi.fn(() => spawn(process.execPath, ["-e", HELPER]));
    windows = createTestWindows({
      working: () => running,
      onError: () => undefined,
      helper: "ajudante",
      start,
      checkMs: 10,
    });
    const current = windows;
    expect(current.control("show")).toBeNull();
    expect(start).not.toHaveBeenCalled();

    running = true;
    await vi.waitFor(() => expect(current.state()).toMatchObject({ windows: 1, visible: false, muted: true }), 5_000);
    expect(current.control("show")).toMatchObject({ visible: true });
    await vi.waitFor(() => expect(current.state()).toMatchObject({ title: "Na tela", muted: false }), 5_000);
    expect(start).toHaveBeenCalledTimes(1);

    running = false;
    await vi.waitFor(() => expect(current.state()).toBeNull(), 5_000);
  });
});
