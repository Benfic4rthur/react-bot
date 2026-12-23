import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "vitest-node-sqlite",
      enforce: "pre",
      resolveId(id) {
        if (id === "node:sqlite") return "\0test-sqlite";
      },
      load(id) {
        if (id === "\0test-sqlite") return "export const {DatabaseSync}=process.getBuiltinModule('node:sqlite')";
      },
    },
  ],
  test: {
    execArgv: ["--disable-warning=ExperimentalWarning"],
    globals: true,
    restoreMocks: true,
    projects: [
      {
        extends: true,
        test: {
          name: "jobs-backend",
          environment: "node",
          include: [
            "src/backend/jobs/**/*.test.ts",
            "src/backend/windows-process-confinement.test.ts",
            "src/main/job-deliverables.test.ts",
            "src/main/jobs-openbot-bridge.test.ts",
            "src/main/tunabot-tray.test.ts",
            "src/main/test-windows.test.ts",
            "src/main/remote-control/**/*.test.ts",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "react-ui",
          environment: "jsdom",
          include: ["src/renderer-react/src/**/*.test.tsx"],
          setupFiles: ["./src/renderer-react/src/setupTests.ts"],
        },
      },
    ],
  },
});
