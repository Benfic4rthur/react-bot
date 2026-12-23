import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobDetail, JobStageId, JobStatus } from "@openbot/contracts/ipc-jobs";
import { parseTrayPanelAction } from "@openbot/contracts/tray-panel";
import { afterEach, describe, expect, it } from "vitest";
import { readArchive } from "./job-archive";
import { JobService } from "./job-service";
import { JobTrayView } from "./job-tray-view";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const LONG = `Desenhar oceanos, nuvens e clima ${"em todos os planetas ".repeat(20)}`.trim();

function setup(extra: (detail: JobDetail) => Partial<JobDetail> = () => ({})) {
  const root = mkdtempSync(join(tmpdir(), "tunabot-tray-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const jobs = new JobService({ dbPath: join(root, "jobs.db"), defaultExecutionMode: "local_sandbox" });
  cleanups.push(() => jobs.dispose());
  const view = new JobTrayView({
    listJobs: () => jobs.listJobs(),
    listProjects: () => jobs.listProjects(),
    getJob: (id) => {
      const detail = jobs.getJob(id);
      return { ...detail, ...extra(detail) };
    },
    summary: (id) => jobs.db.getJobSummary(id),
    archive: () => readArchive(jobs.db.db),
  });
  const add = (title: string, status: JobStatus, currentStage: JobStageId = "claude_implement") => {
    const { job } = jobs.createJob({});
    jobs.db.updateJob(job.id, { title, status, currentStage, updatedAt: new Date().toISOString() });
    return job.id;
  };
  return { jobs, view, add };
}

const roadmap = {
  current: 2,
  activeJobId: null,
  lastJobId: "job",
  stages: Array.from({ length: 9 }, (_, index) => ({ title: `E${index}`, goal: "", done: index < 2 })),
};

describe("tray panel data", () => {
  it("shows the whole current task, the counts and the project stage of a running job", () => {
    const { view, add } = setup((detail) => ({
      ...(detail.work ? { work: { ...detail.work, roadmap } } : {}),
      liveActivity: {
        stage: "claude_implement",
        summary: "",
        updates: [],
        updatedAt: new Date().toISOString(),
        tasks: [
          { text: "Primeira", status: "completed" },
          { text: LONG, status: "inProgress" },
          { text: "Terceira", status: "pending" },
          { text: "Quarta", status: "pending" },
        ],
      },
    }));
    const id = add("AIternum", "running");
    const [job] = view.state().jobs;
    expect(job).toMatchObject({
      id,
      name: "AIternum",
      tone: "work",
      headline: "Claude está programando",
      now: `Tarefa 2: ${LONG}`,
      stage: { value: "1 de 4 tarefas", percent: 25 },
      whole: { label: "Projeto inteiro", value: "Etapa 3 de 9" },
      pause: "ready",
      open: null,
    });
    expect(job?.whole?.percent).toBeGreaterThanOrEqual(22);
    expect(job?.whole?.percent).toBeLessThan(33);
    expect(view.tooltip()).toBe("AIternum · Etapa 3 de 9\nClaude está programando · 1 de 4 tarefas");
  });

  it("follows the task count even after a short list had already finished", () => {
    let done = 2;
    let total = 2;
    const { view, add } = setup(() => ({
      liveActivity: {
        stage: "claude_implement",
        summary: "",
        updates: [],
        updatedAt: new Date().toISOString(),
        tasks: Array.from({ length: total }, (_, index) => ({
          text: `T${index}`,
          status: index < done ? "completed" : "pending",
        })),
      },
    }));
    add("AIternum", "running");
    expect(view.state().jobs[0]?.stage?.percent).toBe(99);
    done = 4;
    total = 10;
    expect(view.state().jobs[0]?.stage).toMatchObject({ value: "4 de 10 tarefas", percent: 40 });
  });

  it("puts what waits for the person first and offers the button that opens it", () => {
    const { view, add } = setup();
    add("Rodando", "running");
    add("Pronto", "awaiting_approval", "user_approval");
    const { jobs, last } = view.state();
    expect(jobs.map(({ name, tone, open }) => [name, tone, open])).toEqual([
      ["Pronto", "wait", "Ver e aprovar"],
      ["Rodando", "work", null],
    ]);
    expect(last).toBeNull();
    expect(view.tooltip()).toBe("TunaBot · 1 trabalhando · 1 espera por você");
  });

  it("says nothing runs and names the last job when everything is stopped", () => {
    const { view, add } = setup();
    expect(view.state()).toEqual({ jobs: [], last: null });
    add("AIternum", "paused_interrupted");
    const { jobs, last } = view.state();
    expect(jobs).toEqual([]);
    expect(last?.text).toMatch(/^Último: AIternum, pausado às? \d\d:\d\d$/);
    expect(view.tooltip()).toBeNull();
  });

  it("explains that a job waits for the quota", () => {
    const { view, add } = setup(({ job }) =>
      job.status === "paused_interrupted"
        ? { quotaWait: { retryAt: "2026-12-23T08:10:00.000Z", resetKnown: true } }
        : {},
    );
    add("AIternum", "paused_interrupted");
    const [job] = view.state().jobs;
    expect(job?.tone).toBe("pause");
    expect(job?.headline).toMatch(/^A franquia acabou\. Ele tenta de novo sozinho às \d\d:\d\d\.$/);
  });

  it("accepts only known actions from the page", () => {
    expect(parseTrayPanelAction({ type: "open", jobId: "a" })).toEqual({ type: "open", jobId: "a" });
    expect(parseTrayPanelAction({ type: "resize", height: 200.2 })).toEqual({ type: "resize", height: 201 });
    for (const bad of [null, {}, { type: "run" }, { type: "open", jobId: 3 }, { type: "resize", height: Infinity }])
      expect(() => parseTrayPanelAction(bad)).toThrow();
  });
});
