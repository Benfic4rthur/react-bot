import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";

const rendererPort = readRendererPort(process.env.TUNABOT_DEV_RENDERER_PORT);
const devWatch = { exclude: ["**/node_modules/**", "**/out-react/**"] };
const perfProbesDefine = {
  __OPENBOT_PERF_PROBES__: JSON.stringify(false),
  __TUNABOT_APP__: JSON.stringify(true),
};

export default defineConfig({
  main: {
    define: perfProbesDefine,
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          "@openbot/brand",
          "@openbot/contracts",
          "@openbot/i18n",
          "@openbot/logging",
          "@openbot/team-client",
          "@openbot/telemetry",
          "@openbot/user-errors",
          "@openbot/whatsapp",
        ],
      }),
    ],
    build: {
      outDir: resolve("out-react/main"),
      watch: devWatch,
      rollupOptions: {
        external: ["jimp", "sharp", "audio-decode", "link-preview-js"],
        input: {
          start: resolve("src/main/start.ts"),
          index: resolve("src/main/index.ts"),
          "agent-database-host": resolve("src/backend/agent-data/agent-database-host.ts"),
          "voice-transcription-host": resolve("src/main/voice-transcription-host.ts"),
          "voice-speech-host": resolve("src/main/voice-speech-host.ts"),
          "reader-speech-host": resolve("src/main/reader-speech-host.ts"),
          "process-launcher-host": resolve("src/main/process-launcher-host.ts"),
          "usage-report-worker": resolve("src/backend/database/usage-report-worker.ts"),
          "conversation-search-worker": resolve("src/backend/database/conversation-search-worker.ts"),
          "main-stall-stack-worker": resolve("src/main/main-stall-stack-worker.ts"),
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ["@openbot/contracts"] })],
    build: {
      outDir: resolve("out-react/preload"),
      watch: devWatch,
      rollupOptions: {
        input: {
          index: resolve("src/preload/index.ts"),
          teamWebrtc: resolve("src/preload/team-webrtc.ts"),
          browserPage: resolve("src/preload/browser-page.ts"),
          browserServiceWorker: resolve("src/preload/browser-service-worker.ts"),
        },
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    root: resolve("src/renderer-react"),
    define: perfProbesDefine,
    plugins: [react(), tailwindcss({ optimize: false })],
    ...(rendererPort ? { server: { port: rendererPort, strictPort: true } } : {}),
    build: {
      outDir: resolve("out-react/renderer"),
      rollupOptions: {
        input: {
          index: resolve("src/renderer-react/index.html"),
          tray: resolve("src/renderer-react/tray.html"),
        },
      },
    },
  },
});

function readRendererPort(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1_024 || port > 65_535) {
    throw new Error("TUNABOT_DEV_RENDERER_PORT must be an integer from 1024 to 65535.");
  }
  return port;
}
