import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseTestWindowState, type TestWindowAction, type TestWindowState } from "@openbot/contracts/ipc-jobs";

const HELPER = "TunaBotWindows.exe";
const CHECK_MS = 3_000;

export interface TestWindows {
  state: () => TestWindowState | null;
  control: (action: TestWindowAction) => TestWindowState | null;
  dispose: () => void;
}

interface TestWindowsOptions {
  working: () => boolean;
  onError: (error: unknown) => void;
  helper?: string | null;
  checkMs?: number;
  start?: (helper: string) => ChildProcessWithoutNullStreams;
}

function findHelper(): string | null {
  if (process.platform !== "win32") return null;
  const places = [
    join(process.resourcesPath ?? "", HELPER),
    join(process.cwd(), "out-react", HELPER),
    resolve(__dirname, "..", "..", "out-react", HELPER),
  ];
  return places.find((place) => existsSync(place)) ?? null;
}

export function createTestWindows({
  working,
  onError,
  helper = findHelper(),
  checkMs = CHECK_MS,
  start = (file) => spawn(file, [String(process.pid)], { windowsHide: true }),
}: TestWindowsOptions): TestWindows {
  let child: ChildProcessWithoutNullStreams | null = null;
  let latest: TestWindowState | null = null;
  let broken = false;

  function stop() {
    child?.stdin.end();
    child = null;
    latest = null;
  }

  function open(file: string) {
    const started = start(file);
    child = started;
    const failed = (error: unknown) => {
      if (child !== started) return;
      broken = true;
      child = null;
      latest = null;
      onError(error);
    };
    started.once("error", failed);
    started.once("exit", (code) => failed(new Error(`${HELPER} exited with ${code}`)));
    started.stdin.on("error", failed);
    createInterface({ input: started.stdout }).on("line", (line) => {
      if (child !== started) return;
      try {
        latest = parseTestWindowState(JSON.parse(line));
      } catch (error) {
        onError(error);
      }
    });
  }

  function check() {
    if (!helper || broken) return;
    try {
      const needed = working();
      if (needed && !child) open(helper);
      else if (!needed && child) stop();
    } catch (error) {
      onError(error);
    }
  }

  const timer = setInterval(check, checkMs);
  timer.unref();
  return {
    state: () => latest,
    control(action) {
      child?.stdin.write(`${action}\n`);
      if (latest && (action === "show" || action === "hide")) latest = { ...latest, visible: action === "show" };
      if (latest && (action === "mute" || action === "sound")) latest = { ...latest, muted: action === "mute" };
      return latest;
    },
    dispose() {
      clearInterval(timer);
      stop();
    },
  };
}
