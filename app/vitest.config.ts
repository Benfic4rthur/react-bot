import { configDefaults, defineConfig } from "vitest/config";
import { TEST_TIMEOUT_MS } from "./src/backend/test-deadlines";

export default defineConfig({
  test: {
    execArgv: ["--disable-warning=ExperimentalWarning"],
    globals: true,
    restoreMocks: true,
    vmMemoryLimit: "1GiB",
    forceRerunTriggers: [],
    onConsoleLog(log) {
      if (log.includes("[STRICT_READ_UNTRACKED]")) return false;
    },
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          environment: "node",
          testTimeout: TEST_TIMEOUT_MS,
          setupFiles: ["./tools/vitest/hermetic-setup.ts"],
          include: [
            "src/backend/**/*.test.ts",
            "src/main/**/*.test.ts",
            "src/preload/**/*.test.ts",
            "scripts/**/*.test.ts",
            "packages/logging/**/*.test.ts",
          ],
          exclude: [...configDefaults.exclude],
        },
      },
    ],
    exclude: [
      ...configDefaults.exclude,
      "tests/visual/**",
      ".openbot-build/**",
      "**/.worktrees/**",
      "**/.claude/worktrees/**",
      "**/.codex/**",
    ],
  },
});
