import type { JobDetail } from "@openbot/contracts/ipc-jobs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { usageForTimelineEvent, usageSummary } from "../lib/usage-format";
import { JobUsageSummaryCard } from "./JobUsageSummaryCard";

afterEach(() => {
  cleanup();
});

function makeFinishedDetail(): JobDetail {
  return {
    job: {
      id: "job_1",
      projectId: "proj_1",
      projectName: "Busca-vagas",
      projectPath: "C:\\projetos\\Busca-vagas",
      title: "Busca Vagas",
      jobKind: "task",
      taskDescription: "Criar MVP",
      draftTask: "",
      draftFolderPath: null,
      status: "approved",
      currentStage: "user_approval",
      interruptedStage: null,
      executionMode: "openbot_live",
      roleAssignments: {
        plan: "codex",
        implement: "antigravity",
        review: "claude",
        evaluate: "codex",
      },
      roleModelConfigs: {
        plan: { model: "gpt-6.3-astra", reasoningEffort: "medium" },
        implement: { model: "gemini-4-neon", reasoningEffort: "high" },
        review: { model: "claude-opus-5-5", reasoningEffort: "medium" },
        evaluate: { model: "gpt-6.3-astra", reasoningEffort: "medium" },
      },
      githubRepoFullName: null,
      githubRepoPrivate: null,
      githubPublishStatus: "idle",
      githubPublishSummary: null,
      revisionRound: 1,
      maxRevisionRounds: 3,
      createdAt: "2026-12-19T13:00:00.000Z",
      updatedAt: "2026-12-19T14:05:00.000Z",
      confirmedAt: "2026-12-19T13:00:00.000Z",
      completedAt: "2026-12-19T14:05:00.000Z",
      lastEventPreview: null,
      pendingApprovalId: null,
    },
    project: null,
    stageRuns: [
      {
        id: "run_plan",
        jobId: "job_1",
        stage: "gpt_plan",
        actor: "codex",
        round: 1,
        status: "completed",
        inputSummary: "Planejar",
        outputSummary: "Plano pronto",
        errorMessage: null,
        startedAt: "2026-12-19T13:00:00.000Z",
        completedAt: "2026-12-19T13:05:00.000Z",
      },
      {
        id: "run_impl",
        jobId: "job_1",
        stage: "claude_implement",
        actor: "antigravity",
        round: 1,
        status: "completed",
        inputSummary: "Implementar",
        outputSummary: "Implementado",
        errorMessage: null,
        startedAt: "2026-12-19T13:05:00.000Z",
        completedAt: "2026-12-19T13:45:00.000Z",
      },
      {
        id: "run_rev",
        jobId: "job_1",
        stage: "antigravity_review",
        actor: "claude",
        round: 1,
        status: "completed",
        inputSummary: "Revisar",
        outputSummary: "Revisado",
        errorMessage: null,
        startedAt: "2026-12-19T13:45:00.000Z",
        completedAt: "2026-12-19T13:55:00.000Z",
      },
      {
        id: "run_eval",
        jobId: "job_1",
        stage: "gpt_evaluate",
        actor: "codex",
        round: 1,
        status: "completed",
        inputSummary: "Avaliar",
        outputSummary: "Aprovado",
        errorMessage: null,
        startedAt: "2026-12-19T13:55:00.000Z",
        completedAt: "2026-12-19T14:00:00.000Z",
      },
    ],
    timeline: [],
    changedFiles: [],
    testResults: [],
    reviews: [],
    approvals: [
      {
        id: "apr_1",
        jobId: "job_1",
        kind: "final_result",
        status: "approved",
        title: "Aprovar entrega",
        summary: "Pronto",
        requestedBy: "codex",
        decisionNote: null,
        createdAt: "2026-12-19T14:00:00.000Z",
        resolvedAt: "2026-12-19T14:05:00.000Z",
      },
    ],
    providerStatus: [],
    defaultRoleAssignments: {
      plan: "codex",
      implement: "claude",
      review: "antigravity",
      evaluate: "codex",
    },
    defaultRoleModelConfigs: {
      plan: { model: null, reasoningEffort: "medium" },
      implement: { model: null, reasoningEffort: "medium" },
      review: { model: null, reasoningEffort: "medium" },
      evaluate: { model: null, reasoningEffort: "medium" },
    },
    stageUsage: [
      {
        stageRunId: "run_plan",
        providerId: "codex",
        newTokens: 80_000,
        cachedTokens: 20_000,
        outputTokens: 20_000,
        quota: [{ windowMinutes: 300, percent: 4 }],
      },
      {
        stageRunId: "run_impl",
        providerId: "antigravity",
        newTokens: 900_000,
        cachedTokens: 100_000,
        outputTokens: 100_000,
        quota: [
          { windowMinutes: 300, percent: 50 },
          { windowMinutes: 10_080, percent: 15 },
        ],
      },
      {
        stageRunId: "run_rev",
        providerId: "claude",
        newTokens: 250_000,
        cachedTokens: 50_000,
        outputTokens: 50_000,
        quota: [{ windowMinutes: 300, percent: 12 }],
      },
      {
        stageRunId: "run_eval",
        providerId: "codex",
        newTokens: 90_000,
        cachedTokens: 10_000,
        outputTokens: 10_000,
        quota: [{ windowMinutes: 300, percent: 3 }],
      },
    ],
    liveUsage: null,
    liveActivity: null,
  };
}

describe("JobUsageSummaryCard", () => {
  it("exibe resumo final com tempo total, tokens e detalhamento separado por provedor", () => {
    render(<JobUsageSummaryCard detail={makeFinishedDetail()} />);

    const section = screen.getByRole("region", { name: "Resumo de consumo e tempo" });
    expect(section).toHaveTextContent("1h 05min");
    expect(section).toHaveTextContent("1,5 mi tokens");
    expect(section).toHaveTextContent("4 etapas · 3 agentes");
    expect(section).toHaveTextContent("Antigravity");
    expect(section).toHaveTextContent("1 mi tokens");
    expect(section).toHaveTextContent("~50% da franquia de 5h · ~15% da semanal");
    expect(section).toHaveTextContent("Claude");
    expect(section).toHaveTextContent("300 mil tokens");
    expect(section).toHaveTextContent("~12% da franquia de 5h");
    expect(section).toHaveTextContent("GPT (Codex)");
    expect(section).toHaveTextContent("200 mil tokens");
    expect(section).toHaveTextContent("~7% da franquia de 5h");
  });
});

describe("tempo de cada etapa", () => {
  it("soma os trechos da mesma rodada sem contar a pausa", () => {
    const detail = makeFinishedDetail();
    const run = detail.stageRuns[0];
    if (!run) throw new Error("Falta a etapa do teste.");
    const part = (id: string, round: number, status: "completed" | "interrupted", from: string, to: string) => ({
      ...run,
      id,
      stage: "claude_implement" as const,
      round,
      status,
      startedAt: `2026-12-19T${from}:00.000Z`,
      completedAt: `2026-12-19T${to}:00.000Z`,
    });
    detail.stageRuns = [
      part("r1", 1, "completed", "10:00", "11:00"),
      part("r2a", 2, "interrupted", "12:00", "13:00"),
      part("r2b", 2, "completed", "15:00", "15:08"),
    ];
    detail.stageUsage = ["r1", "r2b"].map((stageRunId) => ({
      stageRunId,
      providerId: "claude",
      newTokens: 2_000,
      cachedTokens: 0,
      outputTokens: 0,
      quota: null,
    }));
    detail.timeline = ["r1", "r2b"].map((stageRunId, seq) => ({
      id: stageRunId,
      jobId: "job_1",
      seq,
      kind: "stage_completed",
      actor: "claude",
      stage: "claude_implement",
      title: "",
      body: "",
      metadata: { stageRunId },
      createdAt: "2026-12-19T16:00:00.000Z",
    }));
    const shown = [0, 1].map((index) => {
      const usage = usageForTimelineEvent(detail, index);
      return usage && usageSummary(usage);
    });
    expect(shown).toEqual(["Levou 1h 00min · 2 mil tokens", "Levou 1h 08min · 2 mil tokens"]);
  });
});
