import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readArchive } from "./job-archive";
import { OpenBotLiveStageExecutor } from "./job-executor";
import { describePermission } from "./job-permission";
import { phoneControls, runPhoneAction } from "./job-phone-actions";
import { JobPhoneNotices } from "./job-phone-view";
import { JobService } from "./job-service";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

it("asks on the computer and on the phone, and accepts one answer", async () => {
  const root = mkdtempSync(join(tmpdir(), "tunabot-permissao-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const folderPath = join(root, "projeto");
  mkdirSync(folderPath);
  writeFileSync(join(folderPath, "package.json"), "{}");
  const asked = describePermission("pedido-1", "GPT (Codex)", {
    requestId: 1,
    agentId: "agente",
    threadId: "conversa",
    turnId: "vez",
    kind: "command",
    command: "npm install",
    cwd: null,
    reason: null,
    grantRoot: null,
    permissions: null,
  });
  const answers: Array<[string, boolean]> = [];
  let answered = () => {};
  const notices: string[] = [];
  const jobs = new JobService({
    dbPath: join(root, "jobs.db"),
    onNotice: (notice) => notices.push(notice.body),
    liveExecutor: new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        (["codex", "claude", "antigravity"] as const).map((id) => ({
          id,
          displayName: id,
          state: "available",
          version: null,
          message: null,
        })),
      answerPermission: async (id, allow) => {
        answers.push([id, allow]);
        answered();
        return true;
      },
      runIsolatedProviderTurn: async ({ role, onPermissions }) => {
        if (role !== "implement") return { agentId: role, replyText: "Veredicto: Aprovado. Feito." };
        const done = new Promise<void>((resolve) => {
          answered = resolve;
        });
        onPermissions?.([asked]);
        await done;
        onPermissions?.([]);
        return { agentId: role, replyText: "Feito." };
      },
    }),
  });
  cleanups.push(() => jobs.dispose());
  const phone = new JobPhoneNotices({
    listJobs: () => jobs.listJobs(),
    listProjects: () => jobs.listProjects(),
    getJob: (id) => jobs.getJob(id),
    summary: (id) => jobs.db.getJobSummary(id),
    archive: () => readArchive(jobs.db.db),
    permission: (id) => jobs.permission(id),
  });
  const jobId = jobs.createJob({ executionMode: "openbot_live" }).job.id;
  await jobs.setJobFolder({ jobId, folderPath });
  await jobs.confirmJobStart({ jobId, taskDescription: "Instalar" });
  await jobs.waitForIdle(jobId);
  jobs.approveJobPlan({ jobId });
  await expect.poll(() => jobs.permission(jobId)).toMatchObject({ id: "pedido-1", detail: "npm install" });

  const title = "GPT (Codex) pede permissão para rodar um comando";
  expect(notices).toEqual([`${title}.`]);
  expect(phone.changed(jobId)?.body).toBe(`${title}.`);
  expect(phone.changed(jobId)).toBeNull();
  expect(phoneControls(jobs.getJob(jobId)).permission).toEqual({ id: "pedido-1", title, detail: "npm install" });

  const answer = (seen: string) => runPhoneAction(jobs, { type: "permission", jobId, seen, allow: true });
  await expect(answer("outro")).rejects.toThrow("Isto mudou");
  await answer("pedido-1");
  await jobs.waitForIdle(jobId);
  expect(answers).toEqual([["pedido-1", true]]);
  const finished = jobs.getJob(jobId);
  expect(finished.permission).toBeNull();
  expect(finished.job.status).toBe("awaiting_approval");
  expect(finished.timeline.some((event) => event.title === "Você permitiu")).toBe(true);
  await expect(jobs.answerPermission({ jobId, permissionId: "pedido-1", allow: false })).rejects.toThrow(
    "já foi respondido",
  );
});
