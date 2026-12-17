import { spawn } from "node:child_process";
import { resolve } from "node:path";

const mode = process.argv[2] === "start" ? "start" : "dev";
const env = {
  ...process.env,
  REACTBOT_UI: "1",
  OPENBOT_DEV_INSTANCE_ID: process.env.OPENBOT_DEV_INSTANCE_ID ?? "47321",
};

const entry = resolve("out-react/main/start.js");
const args =
  mode === "start"
    ? ["x", "electron-vite", "preview", "--config", "electron.vite.react.config.ts", "--entry", entry]
    : ["x", "electron-vite", "dev", "--config", "electron.vite.react.config.ts", "--entry", entry];

const child = spawn("bun", args, {
  stdio: "inherit",
  shell: process.platform === "win32",
  env,
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
