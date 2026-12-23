import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PhoneWorkAction } from "@openbot/contracts/phone-link";
import { afterEach, describe, expect, it } from "vitest";
import { readArchive } from "./job-archive";
import { LocalSandboxStageExecutor } from "./job-executor";
import { phoneControls, phoneEfforts, runPhoneAction } from "./job-phone-actions";
import { JobPhoneView } from "./job-phone-view";
import { JobService } from "./job-service";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup() {
  const root = mkdtempSync(join(tmpdir(), "tunabot-phone-actions-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const folderPath = join(root, "Loja");
  mkdirSync(folderPath);
  writeFileSync(join(folderPath, "README.md"), "# Loja");
  const open = () =>
    new JobService({
      dbPath: join(root, "data", "jobs.db"),
      protectedRoots: [join(root, "data")],
      defaultExecutionMode: "local_sandbox",
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 1 }),
    });
  const jobs = open();
  cleanups.push(() => jobs.dispose());
  const jobId = jobs.createJob({}).job.id;
  await jobs.setJobFolder({ jobId, folderPath });
  await jobs.confirmJobStart({ jobId, taskDescription: "Página de vendas" });
  await jobs.waitForIdle(jobId);
  const controls = () => phoneControls(jobs.getJob(jobId));
  const act = async (action: PhoneWorkAction) => {
    await runPhoneAction(jobs, action);
    await jobs.waitForIdle(jobId);
  };
  return { jobs, jobId, controls, act, open };
}

describe("phone commands", () => {
  it("approves only what the phone was showing", async () => {
    const { jobs, jobId, controls, act } = await setup();
    const first = controls().approval;
    expect(first).toMatchObject({ kind: "plan" });
    if (!first) throw new Error("Missing plan.");
    await act({ type: "write", jobId, mode: "plan", seen: first.id, text: "Use azul." });
    const second = controls().approval;
    expect(second?.id).not.toBe(first.id);
    await expect(act({ type: "approve", jobId, seen: first.id, publish: false })).rejects.toThrow("Isto mudou");
    expect(jobs.getJob(jobId).job.status).toBe("awaiting_plan_approval");
    await act({ type: "approve", jobId, seen: second?.id ?? "", publish: false });

    const delivery = controls().approval;
    expect(delivery).toMatchObject({ kind: "delivery", choices: [{ label: "Aprovar resultado", publish: false }] });
    await expect(act({ type: "approve", jobId, seen: delivery?.id ?? "", publish: true })).rejects.toThrow();
    await act({ type: "write", jobId, mode: "adjust", seen: delivery?.id ?? "", text: "Falta o rodapé." });
    expect(jobs.getJob(jobId).job.revisionRound).toBe(2);
    await expect(act({ type: "approve", jobId, seen: delivery?.id ?? "", publish: false })).rejects.toThrow();
    await act({ type: "approve", jobId, seen: controls().approval?.id ?? "", publish: false });
    expect(jobs.getJob(jobId).job.status).toBe("approved");
    expect(controls()).toMatchObject({ approval: null, write: null, pause: null, resume: null, nextStage: null });
  });

  it("offers GitHub only with a repository and never skips it on a stage", async () => {
    const { jobs, jobId, controls, act } = await setup();
    await act({ type: "approve", jobId, seen: controls().approval?.id ?? "", publish: false });
    jobs.setJobGitHubRepo({ jobId, repoFullName: "dono/loja", repoPrivate: true });
    expect(controls().approval?.choices.map((choice) => choice.publish)).toEqual([true, false]);
    const detail = jobs.getJob(jobId);
    if (!detail.work) throw new Error("Missing work.");
    const stages = ["Base", "Vendas"].map((title) => ({ title, goal: "", done: false }));
    const roadmap = { stages, current: 0, activeJobId: jobId, lastJobId: jobId };
    const choices = phoneControls({ ...detail, work: { ...detail.work, roadmap } }).approval?.choices;
    expect(choices).toMatchObject([{ publish: true, label: "Aprovar e subir no GitHub" }]);
    expect(choices?.[0]?.warning).toContain("A etapa 2 só começa quando você mandar.");
  });

  it("changes the effort of idle agents and locks the one at work", async () => {
    const { jobs, jobId, act } = await setup();
    const shown = (role: string) => phoneEfforts(jobs.getJob(jobId)).find((entry) => entry.role === role);
    expect(shown("review")).toMatchObject({ label: "Revisão", effort: "medium", working: false });
    expect(shown("review")?.options).toContainEqual({ id: "high", label: "Alto" });
    await act({ type: "effort", jobId, role: "review", effort: "high" });
    expect(shown("review")?.effort).toBe("high");
    await expect(act({ type: "effort", jobId, role: "review", effort: "gigante" })).rejects.toThrow("Isto mudou");
    await expect(act({ type: "effort", jobId, role: "chefe", effort: "high" })).rejects.toThrow("Isto mudou");
    jobs.db.updateJob(jobId, {
      status: "running",
      currentStage: "antigravity_review",
      updatedAt: new Date().toISOString(),
    });
    expect(shown("review")?.working).toBe(true);
    await expect(runPhoneAction(jobs, { type: "effort", jobId, role: "review", effort: "low" })).rejects.toThrow(
      "está trabalhando agora",
    );
    const view = new JobPhoneView({
      listJobs: () => jobs.listJobs(),
      listProjects: () => jobs.listProjects(),
      getJob: (id) => jobs.getJob(id),
      summary: (id) => jobs.db.getJobSummary(id),
      archive: () => readArchive(jobs.db.db),
    });
    const { startedAt } = view.job(jobId).view;
    await runPhoneAction(jobs, { type: "effort", jobId, role: "implement", effort: "high" });
    expect(view.job(jobId).view.startedAt).toBe(startedAt);
    expect([shown("review")?.effort, shown("implement")?.effort]).toEqual(["high", "high"]);
  });

  it("archives and restores for the computer and the phone", async () => {
    const { jobs, jobId, act, open } = await setup();
    const view = new JobPhoneView({
      listJobs: () => jobs.listJobs(),
      listProjects: () => jobs.listProjects(),
      getJob: (id) => jobs.getJob(id),
      summary: (id) => jobs.db.getJobSummary(id),
      archive: () => readArchive(jobs.db.db),
    });
    await act({ type: "archive-project", jobId });
    expect(view.cards()[0]?.archived).toBe("project");
    await jobs.dispose();
    const reopened = open();
    cleanups.push(() => reopened.dispose());
    expect(reopened.getWorkspace().archive?.jobs).toEqual([jobId]);
    await runPhoneAction(reopened, { type: "restore-project", jobId });
    expect(reopened.getWorkspace().archive).toEqual({ jobs: [], projects: [] });
  });

  it("starts a job in a project, waits for the plan and leaves nothing behind when it cannot start", async () => {
    const { jobs, jobId, act } = await setup();
    const { projectId } = jobs.getJob(jobId).job;
    if (!projectId) throw new Error("Missing project.");
    await act({ type: "start", projectId, text: "Criar o rodapé" });
    const created = jobs.listJobs().find((job) => job.id !== jobId);
    if (!created) throw new Error("Missing job.");
    await jobs.waitForIdle(created.id);
    expect(jobs.getJob(created.id).job).toMatchObject({ projectId, status: "awaiting_plan_approval" });
    await act({ type: "rename", jobId: created.id, title: "Rodapé" });
    expect(jobs.getJob(created.id).job.title).toBe("Rodapé");
    await expect(act({ type: "start", projectId, text: " " })).rejects.toThrow();
    expect(jobs.listJobs()).toHaveLength(2);
  });

  it("deletes a stopped job and then its empty project, never the files", async () => {
    const { jobs, jobId, act } = await setup();
    const { projectId, projectPath } = jobs.getJob(jobId).job;
    if (!projectId || !projectPath) throw new Error("Missing project.");
    jobs.db.updateJob(jobId, { status: "running", updatedAt: new Date().toISOString() });
    await expect(runPhoneAction(jobs, { type: "delete-job", jobId })).rejects.toThrow("Pause o trabalho");
    jobs.db.updateJob(jobId, { status: "paused_interrupted", updatedAt: new Date().toISOString() });
    await expect(act({ type: "project", projectId, move: "delete" })).rejects.toThrow("tem trabalhos");
    await act({ type: "project", projectId, move: "archive" });
    expect(readArchive(jobs.db.db)).toEqual({ jobs: [jobId], projects: [projectId] });
    await act({ type: "project", projectId, move: "restore" });
    expect(readArchive(jobs.db.db)).toEqual({ jobs: [], projects: [] });
    await act({ type: "delete-job", jobId });
    expect(jobs.listJobs()).toEqual([]);
    await act({ type: "project", projectId, move: "archive" });
    expect(readArchive(jobs.db.db).projects).toEqual([projectId]);
    await act({ type: "project", projectId, move: "restore" });
    await act({ type: "project", projectId, move: "delete" });
    expect(jobs.listProjects()).toEqual([]);
    expect(existsSync(join(projectPath, "README.md"))).toBe(true);
  });
});

describe("review effort raised by an old version", () => {
  it("returns once to the chosen effort when a new request already started", async () => {
    const { jobs, jobId } = await setup();
    const { job } = jobs.getJob(jobId);
    const now = new Date().toISOString();
    const raised = {
      ...job.roleModelConfigs,
      review: { ...job.roleModelConfigs.review, reasoningEffort: "xhigh" },
    } as const;
    jobs.db.updateJob(jobId, { roleModelConfigs: raised, updatedAt: now });
    const say = (metadata: Parameters<typeof jobs.db.appendTimelineEvent>[0]["metadata"]) =>
      jobs.db.appendTimelineEvent({
        jobId,
        kind: "system_notice",
        actor: "system",
        stage: null,
        title: "x",
        body: "x",
        metadata,
        createdAt: now,
      });
    say({
      reviewEffortEscalation: {
        applied: true,
        previousEffort: "high",
        nextEffort: "xhigh",
        reviewerProviderId: job.roleAssignments.review,
      },
    });
    say({ followUp: true });
    jobs.recoverOnBoot();
    expect(jobs.getJob(jobId).job.roleModelConfigs.review.reasoningEffort).toBe("high");
    jobs.db.updateJob(jobId, { roleModelConfigs: raised, updatedAt: now });
    jobs.recoverOnBoot();
    expect(jobs.getJob(jobId).job.roleModelConfigs.review.reasoningEffort).toBe("xhigh");
  });
});
