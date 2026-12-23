import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import type { JobStageId, JobStatus } from "@openbot/contracts/ipc-jobs";
import { afterEach, describe, expect, it } from "vitest";
import { readArchive } from "./job-archive";
import { JobPhoneNotices, JobPhoneView } from "./job-phone-view";
import { JobService } from "./job-service";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "tunabot-phone-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const jobs = new JobService({ dbPath: join(root, "jobs.db"), defaultExecutionMode: "local_sandbox" });
  cleanups.push(() => jobs.dispose());
  const { job } = jobs.createJob({});
  const source = {
    listJobs: () => jobs.listJobs(),
    listProjects: () => jobs.listProjects(),
    getJob: (id: string) => jobs.getJob(id),
    summary: (id: string) => jobs.db.getJobSummary(id),
    archive: () => readArchive(jobs.db.db),
  };
  const move = (status: JobStatus, currentStage: JobStageId = "claude_implement") =>
    jobs.db.updateJob(job.id, { status, currentStage, updatedAt: new Date().toISOString() });
  const round = (revisionRound: number) =>
    jobs.db.updateJob(job.id, { revisionRound, updatedAt: new Date().toISOString() });
  const upload = (githubPublishStatus: "publishing" | "published" | "failed") =>
    jobs.db.updateJob(job.id, { githubPublishStatus, updatedAt: new Date().toISOString() });
  const ask = (createdAt: string) =>
    jobs.db.appendTimelineEvent({
      jobId: job.id,
      kind: "user_message",
      actor: "user",
      stage: "gpt_plan",
      title: "Pedido",
      body: "Pedido",
      metadata: {},
      createdAt,
    });
  const say = (kind: "stage_interrupted" | "agent_message", title: string, metadata: Record<string, string | object>) =>
    jobs.db.appendTimelineEvent({
      jobId: job.id,
      kind,
      actor: "system",
      stage: "claude_implement",
      title,
      body: title,
      metadata,
      createdAt: new Date().toISOString(),
    });
  const live = (implement: AgentProviderId) =>
    jobs.db.updateJob(job.id, {
      executionMode: "openbot_live",
      roleAssignments: { ...job.roleAssignments, implement },
      updatedAt: new Date().toISOString(),
    });
  return { source, id: job.id, move, round, upload, ask, say, live };
}

describe("phone view", () => {
  it("never moves the progress back and limits what goes to the phone", () => {
    const { source, id, move, say } = setup();
    move("running");
    let now = Date.now() + 600_000;
    const view = new JobPhoneView(source, () => now);
    const before = view.job(id).view.whole?.percent ?? 0;
    now -= 600_000;
    expect(view.job(id).view.whole?.percent).toBe(before);
    expect(view.job(id).view.steps.map((step) => step.state)).toEqual(["done", "now", "next", "next", "next"]);
    for (let index = 0; index < 60; index += 1)
      say("agent_message", `${index} ${"x".repeat(9_000)}`, { liveAnswer: "sim" });
    const { messages } = view.job(id);
    expect(messages.at(-1)?.text.startsWith("59 ")).toBe(true);
    expect(JSON.stringify(messages).length).toBeLessThan(120_000);
  });

  it("gives each round its own progress that follows the tasks", () => {
    const { source, id, move, round } = setup();
    let done = 0;
    const view = new JobPhoneView({
      ...source,
      getJob: (jobId) => ({
        ...source.getJob(jobId),
        liveActivity: {
          stage: "claude_implement",
          summary: "",
          updates: [],
          updatedAt: new Date().toISOString(),
          tasks: Array.from({ length: 12 }, (_, index) => ({
            text: `Tarefa ${index}`,
            status: index < done ? "completed" : "pending",
          })),
        },
      }),
    });
    const whole = () => view.job(id).view.whole;
    done = 12;
    move("running", "gpt_evaluate");
    expect(whole()).toEqual({ percent: 100, note: "Rodada 1" });
    done = 0;
    round(2);
    move("running", "claude_implement");
    expect(whole()).toEqual({ percent: 0, note: "Rodada 2" });
    const seen = Array.from({ length: 12 }, (_, index) => {
      done = index + 1;
      return whole()?.percent ?? 0;
    });
    expect(new Set(seen).size).toBe(12);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    move("running", "antigravity_review");
    done = 0;
    expect(whole()?.percent).toBeGreaterThanOrEqual(seen.at(-1) ?? 0);
  });

  it("starts the progress again when a new request begins in the same job", () => {
    const { source, id, move, ask } = setup();
    const view = new JobPhoneView(source);
    const at = (stage: "gpt_plan" | "gpt_evaluate") => {
      move("running", stage);
      return view.job(id).view.whole?.percent ?? 0;
    };
    ask("2026-12-22T10:00:00.000Z");
    const late = at("gpt_evaluate");
    expect(late).toBeGreaterThanOrEqual(60);
    expect(at("gpt_plan")).toBe(late);
    ask("2026-12-22T11:00:00.000Z");
    expect(at("gpt_plan")).toBeLessThan(late);
  });
});

describe("quota of the working agent", () => {
  it("follows the agent of the running stage stays while it is paused and disappears when the job ends", () => {
    const { source, id, move, live } = setup();
    const asked: string[] = [];
    const quota = (providerId: string) => {
      asked.push(providerId);
      return { fiveHours: { left: 21, renewsAt: null }, week: { left: 6, renewsAt: null } };
    };
    const view = new JobPhoneView({ ...source, quota });
    move("running");
    expect(view.cards()[0]?.agentQuota).toBeNull();
    live("claude");
    expect(view.cards()[0]?.agentQuota?.fiveHours?.left).toBe(21);
    live("codex");
    expect(view.job(id).view.agentQuota?.week?.left).toBe(6);
    expect(asked).toEqual(["claude", "codex"]);
    move("paused_interrupted");
    expect(view.cards()[0]?.agentQuota?.week?.left).toBe(6);
    move("completed");
    expect(view.cards()[0]?.agentQuota).toBeNull();
  });
});

describe("phone notices", () => {
  it("alerts once when the job starts waiting for the user", () => {
    const { source, id, move } = setup();
    const notices = new JobPhoneNotices(source);
    move("running");
    expect(notices.changed(id)).toBeNull();
    move("awaiting_plan_approval");
    expect(notices.changed(id)).toMatchObject({ jobId: id, body: "O plano está pronto para sua aprovação." });
    expect(notices.changed(id)).toBeNull();
  });

  it("tells when the approved result reached GitHub or not", () => {
    const { source, id, move, upload } = setup();
    const notices = new JobPhoneNotices(source);
    move("approved", "user_approval");
    upload("publishing");
    expect(notices.changed(id)).toBeNull();
    upload("failed");
    expect(notices.changed(id)?.body).toContain("não subiu para o GitHub");
    upload("publishing");
    expect(notices.changed(id)).toBeNull();
    upload("published");
    expect(notices.changed(id)?.body).toBe("O resultado aprovado subiu para o GitHub.");
    expect(notices.changed(id)).toBeNull();
  });

  it("stays quiet when the user paused and explains the quota", () => {
    const { source, id, move, say } = setup();
    const notices = new JobPhoneNotices(source);
    move("running");
    notices.changed(id);
    say("stage_interrupted", "Pausado com segurança", {});
    move("paused_interrupted");
    expect(notices.changed(id)).toBeNull();
    move("running");
    notices.changed(id);
    const retryAt = new Date(Date.now() + 3_600_000).toISOString();
    say("stage_interrupted", "Franquia esgotada", { quotaWait: { retryAt, resetKnown: true } });
    move("paused_interrupted");
    expect(notices.changed(id)?.body).toMatch(/^A franquia acabou\. Ele tenta de novo às \d\d:\d\d\.$/u);
    move("running");
    expect(notices.changed(id)?.body).toBe("A franquia renovou e o trabalho continuou.");
    move("paused_interrupted");
    notices.changed(id);
    say("agent_message", "Espera cancelada", { quotaWaitCancelled: "sim" });
    expect(notices.changed(id)).toBeNull();
  });
});
