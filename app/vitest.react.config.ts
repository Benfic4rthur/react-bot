import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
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
            "src/main/job-deliverables.test.ts",
            "src/main/jobs-openbot-bridge.test.ts",
            "src/main/reactbot-tray.test.ts",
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
