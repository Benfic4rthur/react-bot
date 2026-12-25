import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  appReleaseFailed,
  cloneRoleModelConfigs,
  DEFAULT_JOB_ROLE_ASSIGNMENTS,
  DEFAULT_JOB_ROLE_MODEL_CONFIGS,
  type JobRoleModelConfig,
  nextSupportedReasoningEffort,
  normalizeRoleModelConfigs,
  parseJobRoleModelConfigs,
  parseSetJobRoleModelConfigsInput,
} from "@openbot/contracts/ipc-jobs";
import { pendingIssues } from "@openbot/contracts/job-view";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isTrustedGitHubDownloadUrl,
  isVersionNewer,
  pickWindowsReleaseAsset,
  TunaBotUpdater,
} from "../../main/tunabot-updater";
import { readArchive } from "./job-archive";
import { chosenEffort, keepChosenEfforts, raisedEffort } from "./job-effort";
import {
  type JobStageContext,
  type JobStageExecutor,
  LocalSandboxStageExecutor,
  OpenBotLiveStageExecutor,
  parseImplementEffortReason,
  parseImplementKeepReason,
  parseNothingToDoReply,
  parsePendingIssues,
  parseReviewEscalationDecision,
  startsWithNothingToDoMarker,
} from "./job-executor";
import { confirmPublished, countFilesChangedSince } from "./job-git";
import { phoneControls } from "./job-phone-actions";
import { JobPhoneView } from "./job-phone-view";
import { QuotaExhaustedError } from "./job-quota-wait";
import { JobService } from "./job-service";

const tempRoots: string[] = [];

function createTempWorkspace(): {
  root: string;
  dbPath: string;
  protectedDir: string;
  glintFolder: string;
  natContFolder: string;
} {
  const root = mkdtempSync(join(tmpdir(), "tunabot-test-"));
  tempRoots.push(root);
  const dbPath = join(root, "data", "reactbot-jobs.db");
  const protectedDir = join(root, "data");
  const glintFolder = join(root, "sample-glint");
  const natContFolder = join(root, "sample-natcont");

  mkdirSync(join(glintFolder, "src"), { recursive: true });
  writeFileSync(
    join(glintFolder, "package.json"),
    JSON.stringify({ name: "sample-glint", scripts: { test: "vitest" } }),
  );
  writeFileSync(join(glintFolder, "src", "glint-app.ts"), "export const app = 'glint';\n");

  mkdirSync(join(natContFolder, "src"), { recursive: true });
  writeFileSync(
    join(natContFolder, "package.json"),
    JSON.stringify({ name: "sample-natcont", scripts: { test: "vitest" } }),
  );
  writeFileSync(join(natContFolder, "src", "natcont-ledger.ts"), "export const app = 'natcont';\n");

  return { root, dbPath, protectedDir, glintFolder, natContFolder };
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("JobService — isolamento, pausa inicial, retomada, agentes configuráveis e aprovação", () => {
  it("entrega um pedido maior que o limite por arquivo temporário, em todas as etapas", async () => {
    const env = createTempWorkspace();
    const task = `# Projeto grande\n${"Requisito com $& e detalhes.\n".repeat(5_000)}FIM DO PEDIDO`;
    const deliveredTo: string[] = [];
    const replies = { plan: "Plano pronto.", implement: "Feito.", review: "Revisado.", evaluate: "Aprovado." };
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        (["codex", "claude", "antigravity"] as const).map((id) => ({
          id,
          displayName: id,
          state: "available",
          version: null,
          message: null,
        })),
      runIsolatedProviderTurn: async ({ role, prompt }) => {
        expect(prompt.length).toBeLessThanOrEqual(INPUT_LIMITS.messageText);
        const path = /no arquivo (.+?tarefa\.md) \(/u.exec(prompt)?.[1] ?? "";
        expect(readFileSync(path, "utf8")).toBe(task);
        expect(readFileSync(join(path, "..", ".gitignore"), "utf8")).toBe("*\n");
        deliveredTo.push(role);
        return { agentId: role, replyText: replies[role] };
      },
    });
    const service = new JobService({ dbPath: env.dbPath, liveExecutor });
    try {
      const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
      await service.setJobFolder({ jobId, folderPath: env.glintFolder });
      await service.confirmJobStart({ jobId, taskDescription: task });
      await service.waitForIdle(jobId);
      expect(service.getJob(jobId).job).toMatchObject({ status: "awaiting_plan_approval", title: "Projeto grande" });
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      expect(deliveredTo).toEqual(["plan", "implement", "review", "evaluate"]);
      expect(service.getJob(jobId).job.status).toBe("awaiting_approval");
      const leftovers = join(env.glintFolder, ".tunabot");
      expect(existsSync(leftovers) ? readdirSync(leftovers) : []).toEqual([]);
    } finally {
      await service.dispose();
    }
  });

  describe("franquia esgotada", () => {
    const quotaSetup = (options: {
      claudeBackIn: number;
      reserveBackIn: number | null;
      reserveWorksFor?: number;
      early?: boolean;
    }) => {
      const claude = { reset: false };
      const env = createTempWorkspace();
      const calls: Array<{ role: string; providerId: string; prompt: string; existingAgentId?: string }> = [];
      const forced: Array<boolean | undefined> = [];
      let claudeBackAt = 0;
      const liveExecutor = new OpenBotLiveStageExecutor({
        getProviderStatuses: () =>
          (["codex", "claude", "antigravity"] as const).map((id) => ({
            id,
            displayName: id,
            state: "available",
            version: null,
            message: null,
          })),
        quotaCameBack: async (providerId) => {
          if (providerId !== "claude" || !claude.reset) return false;
          claudeBackAt = 1;
          return true;
        },
        hasQuota: (providerId) => providerId !== "claude" || Date.now() >= claudeBackAt,
        runIsolatedProviderTurn: async ({ role, providerId, prompt, existingAgentId, ignoreLowQuota, onActivity }) => {
          calls.push({ role, providerId, prompt, existingAgentId });
          if (role === "implement") forced.push(ignoreLowQuota);
          if (role === "implement") {
            onActivity?.({
              summary: "Trabalhando",
              updates: [],
              updatedAt: new Date().toISOString(),
              tasks:
                providerId === "claude"
                  ? [
                      { text: "Montar o motor", status: "completed" },
                      { text: "Desenhar os planetas", status: "inProgress" },
                    ]
                  : null,
            });
            if (claudeBackAt === 0) claudeBackAt = Date.now() + options.claudeBackIn;
            if (providerId === "claude" && Date.now() < claudeBackAt && !(options.early && ignoreLowQuota))
              throw options.early
                ? Object.assign(
                    new QuotaExhaustedError("Claude está com 3% da franquia de 5 horas.", claudeBackAt, {
                      early: true,
                      note: "Motor pronto. Falta desenhar os planetas.",
                    }),
                    { agentId: "conversa-do-claude" },
                  )
                : new QuotaExhaustedError("Sem franquia disponível em Claude no momento.", claudeBackAt);
            if (providerId === "antigravity" && options.reserveBackIn !== null)
              throw new QuotaExhaustedError(
                "Sem franquia disponível em Antigravity no momento.",
                Date.now() + options.reserveBackIn,
              );
            if (providerId === "antigravity" && options.reserveWorksFor) {
              for (const updates of [["Li o projeto"], ["Li o projeto", "Editei a tela"]]) {
                onActivity?.({ summary: "Trabalhando", updates, updatedAt: new Date().toISOString(), tasks: null });
                await new Promise((done) => setTimeout(done, options.reserveWorksFor));
              }
            }
          }
          return { agentId: `${role}-${providerId}`, replyText: "Veredicto: Aprovado. Feito." };
        },
      });
      const open = (quotaPollMs?: number) =>
        new JobService({ dbPath: env.dbPath, liveExecutor, quotaMarginMs: 0, ...(quotaPollMs ? { quotaPollMs } : {}) });
      const start = async (service: JobService, fallbackProviderId: "antigravity" | null = "antigravity") => {
        const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
        const configs = service.getJob(jobId).job.roleModelConfigs;
        service.setJobRoleModelConfigs({
          jobId,
          roleModelConfigs: { ...configs, implement: { ...configs.implement, fallbackProviderId } },
        });
        await service.setJobFolder({ jobId, folderPath: env.glintFolder });
        await service.confirmJobStart({ jobId, taskDescription: "Criar o aplicativo" });
        await service.waitForIdle(jobId);
        service.approveJobPlan({ jobId });
        await expect.poll(() => service.getJob(jobId).job.status, { timeout: 5_000 }).not.toBe("running");
        return jobId;
      };
      const quotaIsBack = () => Date.now() > claudeBackAt + 200;
      return {
        open,
        start,
        quotaIsBack,
        claude,
        calls,
        forced,
        implementers: () => calls.filter((call) => call.role === "implement"),
      };
    };
    const status = (service: JobService, jobId: string) => service.getJob(jobId).job.status;

    it("espera a primeira franquia que voltar e continua sozinho com o agente principal", async () => {
      const { open, start, implementers, calls } = quotaSetup({ claudeBackIn: 700, reserveBackIn: 60_000 });
      const service = open();
      try {
        const jobId = await start(service);
        const waiting = service.getJob(jobId);
        expect(waiting.job.status).toBe("paused_interrupted");
        expect(waiting.quotaWait?.resetKnown).toBe(true);
        expect(implementers().map((call) => call.providerId)).toEqual(["claude", "antigravity"]);
        await expect.poll(() => status(service, jobId), { timeout: 5_000 }).toBe("awaiting_approval");
        expect(implementers().map((call) => call.providerId)).toEqual(["claude", "antigravity", "claude"]);
        expect(implementers()[2]?.prompt).toContain("Continuação: Antigravity começou esta etapa");
        const done = service.getJob(jobId);
        expect(done.quotaWait).toBeNull();
        expect(done.job.roleAssignments.implement).toBe("claude");
        expect(implementers()[2]?.prompt).toContain("Lista de tarefas ao retomar:");
        expect(implementers()[2]?.prompt).toContain('lista "Para o revisor testar"');
        expect(implementers()[2]?.prompt).not.toContain("O teste mais completo é seu");
        const reviewer = calls.find((call) => call.role === "review");
        expect(reviewer?.prompt).toContain("O teste mais completo é seu");
        expect(reviewer?.prompt).toContain("Resposta de quem implementou:");
        expect(implementers()[2]?.prompt).toContain("1. [x] Montar o motor");
        expect(implementers()[2]?.prompt).toContain("exatamente a lista acima");
        expect(implementers()[2]?.prompt).toContain("se uma delas cancelou, adiou ou mudou algum item");
        expect(implementers()[2]?.prompt).not.toContain("crie uma nova");
        expect(done.timeline.filter((event) => event.title.endsWith(": Montar o motor"))).toHaveLength(1);
        expect(done.timeline.some((event) => event.metadata.quotaResumed === true && event.actor === "system")).toBe(
          true,
        );
      } finally {
        await service.dispose();
      }
    });

    it("pausa antes de a franquia acabar e continua com a mesma conversa e o recado de onde parou", async () => {
      const { open, start, implementers } = quotaSetup({ claudeBackIn: 700, reserveBackIn: 60_000, early: true });
      const service = open();
      try {
        const jobId = await start(service);
        expect(implementers()[1]?.prompt).toContain("Motor pronto. Falta desenhar os planetas.");
        await expect.poll(() => status(service, jobId), { timeout: 5_000 }).toBe("awaiting_approval");
        expect(implementers().map((call) => [call.providerId, call.existingAgentId])).toEqual([
          ["claude", undefined],
          ["antigravity", undefined],
          ["claude", "conversa-do-claude"],
        ]);
      } finally {
        await service.dispose();
      }
    });

    it("continua com a franquia no fim quando o usuário manda, sem voltar para a pausa", async () => {
      const { open, start, implementers, forced } = quotaSetup({
        claudeBackIn: 60_000,
        reserveBackIn: null,
        early: true,
      });
      const service = open();
      try {
        const jobId = await start(service, null);
        expect(status(service, jobId)).toBe("paused_interrupted");
        service.resumeJob(jobId);
        await expect.poll(() => status(service, jobId), { timeout: 5_000 }).toBe("awaiting_approval");
        expect(forced).toEqual([false, true]);
        expect(implementers()[1]?.existingAgentId).toBe("conversa-do-claude");
        expect(implementers()[1]?.prompt).not.toContain("Ela renovou.");
        expect(service.getJob(jobId).timeline.some((event) => event.title.includes("Você mandou continuar"))).toBe(
          true,
        );
      } finally {
        await service.dispose();
      }
    });

    it("mostra que a pausa foi para não perder nada quando não há agente reserva", async () => {
      const { open, start, implementers } = quotaSetup({ claudeBackIn: 700, reserveBackIn: null, early: true });
      const service = open();
      try {
        const jobId = await start(service, null);
        const waiting = service.getJob(jobId);
        expect(waiting).toMatchObject({
          job: { status: "paused_interrupted" },
          quotaWait: { resetKnown: true, early: true },
        });
        const notice = waiting.timeline.findLast((event) => event.metadata.quotaEarly === true);
        expect(notice?.title).toContain("Pausado antes de a franquia acabar");
        expect(notice?.body).toContain("Falta desenhar os planetas.");
        await expect.poll(() => status(service, jobId), { timeout: 5_000 }).toBe("awaiting_approval");
        expect(implementers()[1]?.prompt).toContain("Falta desenhar os planetas.");
        expect(implementers()[1]?.prompt).toContain("a sua franquia estava no fim. Ela renovou.");
      } finally {
        await service.dispose();
      }
    });

    it("mostra a mesma lista de tarefas para quem assume o trabalho", async () => {
      const { open, start } = quotaSetup({ claudeBackIn: 60_000, reserveBackIn: null, reserveWorksFor: 400 });
      const service = open();
      const lists: unknown[] = [];
      service.subscribe(() => {
        const [job] = service.listJobs();
        const live = job ? service.getJob(job.id).liveActivity : null;
        if (job?.roleAssignments.implement === "antigravity" && live) lists.push(live.tasks);
      });
      try {
        await start(service);
        expect(lists.length).toBeGreaterThan(0);
        for (const list of lists)
          expect(list).toEqual([
            { text: "Montar o motor", status: "completed" },
            { text: "Desenhar os planetas", status: "inProgress" },
          ]);
      } finally {
        await service.dispose();
      }
    });

    it("continua antes da hora quando a franquia é redefinida", async () => {
      const { open, start, claude, implementers } = quotaSetup({ claudeBackIn: 3_600_000, reserveBackIn: 7_200_000 });
      const service = open(50);
      try {
        const jobId = await start(service);
        expect(status(service, jobId)).toBe("paused_interrupted");
        expect(implementers()).toHaveLength(2);
        claude.reset = true;
        await expect.poll(() => status(service, jobId), { timeout: 5_000 }).toBe("awaiting_approval");
        expect(implementers().map((call) => call.providerId)).toEqual(["claude", "antigravity", "claude"]);
      } finally {
        await service.dispose();
      }
    });

    it("não continua sozinho depois que o usuário cancela a espera", async () => {
      const { open, start, quotaIsBack, implementers } = quotaSetup({ claudeBackIn: 400, reserveBackIn: 60_000 });
      const service = open();
      try {
        const jobId = await start(service);
        expect(service.cancelQuotaWait(jobId).quotaWait).toBeNull();
        await expect.poll(quotaIsBack, { timeout: 5_000 }).toBe(true);
        expect(status(service, jobId)).toBe("paused_interrupted");
        expect(implementers()).toHaveLength(2);
        service.resumeJob(jobId);
        await service.waitForIdle(jobId);
        expect(status(service, jobId)).toBe("awaiting_approval");
        expect(implementers().at(-1)?.providerId).toBe("claude");
      } finally {
        await service.dispose();
      }
    });

    it("continua sozinho quando o aplicativo é aberto de novo durante a espera", async () => {
      const { open, start } = quotaSetup({ claudeBackIn: 900, reserveBackIn: 60_000 });
      const first = open();
      const jobId = await start(first);
      await first.dispose();
      const second = open();
      try {
        second.recoverOnBoot();
        expect(second.getJob(jobId).quotaWait).not.toBeNull();
        await expect.poll(() => status(second, jobId), { timeout: 5_000 }).toBe("awaiting_approval");
      } finally {
        await second.dispose();
      }
    });

    it("devolve o papel ao agente principal na etapa seguinte à renovação", async () => {
      const { open, start, implementers } = quotaSetup({
        claudeBackIn: 200,
        reserveBackIn: null,
        reserveWorksFor: 400,
      });
      const service = open();
      try {
        const jobId = await start(service);
        expect(status(service, jobId)).toBe("awaiting_approval");
        expect(implementers().map((call) => call.providerId)).toEqual(["claude", "antigravity"]);
        expect(service.getJob(jobId).job.roleAssignments.implement).toBe("claude");
      } finally {
        await service.dispose();
      }
    });

    it("para na hora para desligar o computador e continua de onde estava depois de reabrir", async () => {
      const { open, start, implementers } = quotaSetup({
        claudeBackIn: 60_000,
        reserveBackIn: null,
        reserveWorksFor: 400,
      });
      const first = open();
      const started = start(first);
      await expect.poll(() => implementers().at(-1)?.providerId, { timeout: 5_000 }).toBe("antigravity");
      expect(first.stopAllNow()).toBe(1);
      const jobId = await started;
      expect(status(first, jobId)).toBe("paused_interrupted");
      expect(first.runningJobIds()).toEqual([]);
      await first.dispose();
      const second = open();
      try {
        second.recoverOnBoot();
        expect(second.getJob(jobId).job).toMatchObject({
          status: "paused_interrupted",
          interruptedStage: "claude_implement",
        });
      } finally {
        await second.dispose();
      }
    });

    it("fica pausado quando foi o usuário que pausou, e retomar devolve o trabalho ao principal", async () => {
      const { open, start, quotaIsBack, implementers } = quotaSetup({
        claudeBackIn: 300,
        reserveBackIn: null,
        reserveWorksFor: 200,
      });
      const service = open();
      try {
        const stop = service.subscribe((event) => {
          if (!("jobId" in event) || !event.jobId) return;
          const { job, safePauseRequested } = service.getJob(event.jobId);
          if (job.status === "running" && job.roleAssignments.implement === "antigravity" && !safePauseRequested) {
            stop();
            service.requestSafePause(event.jobId);
          }
        });
        const jobId = await start(service);
        expect(service.getJob(jobId)).toMatchObject({ job: { status: "paused_interrupted" }, quotaWait: null });
        await expect.poll(quotaIsBack, { timeout: 5_000 }).toBe(true);
        expect(status(service, jobId)).toBe("paused_interrupted");
        service.resumeJob(jobId);
        await service.waitForIdle(jobId);
        expect(implementers().at(-1)?.providerId).toBe("claude");
        expect(implementers().at(-1)?.prompt).toContain("Antigravity começou esta etapa");
      } finally {
        await service.dispose();
      }
    });
  });

  it("pausa no fim do passo atual quando o agente não fez a lista de tarefas", async () => {
    const env = createTempWorkspace();
    let report = (_updates: string[]) => {};
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        (["codex", "claude", "antigravity"] as const).map((id) => ({
          id,
          displayName: id,
          state: "available",
          version: null,
          message: null,
        })),
      runIsolatedProviderTurn: async ({ role, signal, onActivity }) => {
        if (role !== "implement") return { agentId: role, replyText: "Plano pronto" };
        report = (updates) =>
          onActivity?.({ summary: updates.at(-1) ?? "", updates, updatedAt: new Date().toISOString(), tasks: null });
        return await new Promise((_done, stop) => {
          signal.addEventListener("abort", () => stop(new Error("aborted")), { once: true });
        });
      },
    });
    const service = new JobService({ dbPath: env.dbPath, liveExecutor });
    try {
      const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
      await service.setJobFolder({ jobId, folderPath: env.glintFolder });
      await service.confirmJobStart({ jobId, taskDescription: "Criar o aplicativo" });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await expect.poll(() => service.getJob(jobId).job.currentStage).toBe("claude_implement");
      const change = (role: "implement" | "review", patch: Partial<JobRoleModelConfig>) => {
        const configs = cloneRoleModelConfigs(service.getJob(jobId).job.roleModelConfigs);
        configs[role] = { ...configs[role], ...patch };
        return service.setJobRoleModelConfigs({ jobId, roleModelConfigs: configs }).job.roleModelConfigs[role];
      };
      expect(change("review", { reasoningEffort: "xhigh" }).reasoningEffort).toBe("xhigh");
      expect(() => change("implement", { reasoningEffort: "max" })).toThrow("está trabalhando agora");
      expect(() => change("review", { model: "outro" })).toThrow("alterar o modelo");
      report(["Lendo o projeto"]);
      service.requestSafePause(jobId);
      report(["Lendo o projeto"]);
      await Promise.resolve();
      expect(service.getJob(jobId).job.status).toBe("running");
      report(["Lendo o projeto", "Li tudo, agora edito"]);
      await service.waitForIdle(jobId);
      expect(service.getJob(jobId).job.status).toBe("paused_interrupted");
    } finally {
      await service.dispose();
    }
  });

  describe("depois de uma pausa pedida", () => {
    const setup = async (options: { checkNetwork?: () => Promise<unknown> } = {}) => {
      const env = createTempWorkspace();
      const roles: string[] = [];
      let settle = { done: () => {}, fail: (_error: Error) => {} };
      const liveExecutor = new OpenBotLiveStageExecutor({
        getProviderStatuses: () =>
          (["codex", "claude", "antigravity"] as const).map((id) => ({
            id,
            displayName: id,
            state: "available",
            version: null,
            message: null,
          })),
        runIsolatedProviderTurn: async ({ role, signal }) => {
          roles.push(role);
          if (role === "plan") return { agentId: role, replyText: "Plano pronto" };
          return await new Promise((resolve, reject) => {
            settle = {
              done: () => resolve({ agentId: role, replyText: "Veredicto: Aprovado. Feito." }),
              fail: reject,
            };
            signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
          });
        },
      });
      const service = new JobService({
        dbPath: env.dbPath,
        liveExecutor,
        quotaMarginMs: 0,
        quotaPollMs: 20,
        networkPollMs: 20,
        checkNetwork: options.checkNetwork ?? (async () => undefined),
      });
      const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
      await service.setJobFolder({ jobId, folderPath: env.glintFolder });
      await service.confirmJobStart({ jobId, taskDescription: "Criar o aplicativo" });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await expect.poll(() => roles.at(-1)).toBe("implement");
      const later = () => new Promise((done) => setTimeout(done, 150));
      return { service, jobId, roles, later, done: () => settle.done(), fail: (error: Error) => settle.fail(error) };
    };
    const quotaEnded = () => new QuotaExhaustedError("Sem franquia disponível em Claude no momento.", Date.now() + 40);

    it("não continua sozinho quando a franquia acaba antes de a pausa acontecer", async () => {
      const { service, jobId, roles, later, fail } = await setup();
      try {
        service.requestSafePause(jobId);
        fail(quotaEnded());
        await service.waitForIdle(jobId);
        await later();
        expect(service.getJob(jobId)).toMatchObject({
          job: { status: "paused_interrupted", interruptedStage: "claude_implement" },
          quotaWait: null,
          safePauseRequested: false,
        });
        expect(roles).toEqual(["plan", "implement"]);
      } finally {
        await service.dispose();
      }
    });

    it("não continua sozinho quando a internet cai antes de a pausa acontecer", async () => {
      const { service, jobId, roles, later, fail } = await setup();
      try {
        service.requestSafePause(jobId);
        fail(new Error("fetch failed"));
        await service.waitForIdle(jobId);
        await later();
        expect(service.getJob(jobId).job.status).toBe("paused_interrupted");
        expect(roles).toEqual(["plan", "implement"]);
      } finally {
        await service.dispose();
      }
    });

    it("esquece o pedido de pausa quando o trabalho termina ou falha antes", async () => {
      const { service, jobId, fail } = await setup();
      try {
        service.requestSafePause(jobId);
        fail(new Error("quebrou"));
        await service.waitForIdle(jobId);
        expect(service.getJob(jobId)).toMatchObject({ job: { status: "failed" }, safePauseRequested: false });
      } finally {
        await service.dispose();
      }
    });

    it("a volta da internet não desfaz uma pausa pedida depois de retomar à mão", async () => {
      let answer = () => {};
      let asked = 0;
      const { service, jobId, roles, later, done, fail } = await setup({
        checkNetwork: () =>
          new Promise<void>((resolve) => {
            asked += 1;
            answer = resolve;
          }),
      });
      try {
        fail(new Error("fetch failed"));
        await service.waitForIdle(jobId);
        await expect.poll(() => asked).toBe(1);
        service.resumeJob(jobId);
        await expect.poll(() => roles.length).toBe(3);
        service.requestSafePause(jobId);
        done();
        await service.waitForIdle(jobId);
        expect(service.getJob(jobId).job.status).toBe("paused_interrupted");
        answer();
        await later();
        expect(service.getJob(jobId).job.status).toBe("paused_interrupted");
        expect(roles).toHaveLength(3);
      } finally {
        await service.dispose();
      }
    });

    it("volta sozinho quando a internet cai e volta sem ninguém pedir pausa", async () => {
      const { service, jobId, roles, fail } = await setup();
      try {
        fail(new Error("fetch failed"));
        await expect.poll(() => roles).toEqual(["plan", "implement", "implement"]);
        expect(service.getJob(jobId).job.status).toBe("running");
      } finally {
        await service.dispose();
      }
    });

    it("arquivar cancela a espera pela franquia e pela internet", async () => {
      for (const error of [quotaEnded(), new Error("fetch failed")]) {
        const { service, jobId, roles, later, fail } = await setup();
        try {
          const paused = new Promise<void>((done) => {
            const stop = service.subscribe(() => {
              if (service.getJob(jobId).job.status !== "paused_interrupted") return;
              stop();
              done();
            });
          });
          fail(error);
          await paused;
          service.setArchived({ kind: "job", ids: [jobId], archived: true });
          await later();
          expect(service.getJob(jobId).job.status).toBe("paused_interrupted");
          expect(roles).toEqual(["plan", "implement"]);
        } finally {
          await service.dispose();
        }
      }
    });
  });

  it("ao retomar segue para a revisão quando a implementação já tinha terminado", async () => {
    const env = createTempWorkspace();
    const roles: string[] = [];
    let finish = () => {};
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        (["codex", "claude", "antigravity"] as const).map((id) => ({
          id,
          displayName: id,
          state: "available",
          version: null,
          message: null,
        })),
      runIsolatedProviderTurn: async ({ role, signal }) => {
        roles.push(role);
        if (role === "plan") return { agentId: role, replyText: "Plano pronto" };
        return await new Promise((done, stop) => {
          finish = () => done({ agentId: role, replyText: "Tudo implementado" });
          signal.addEventListener("abort", () => stop(new Error("aborted")), { once: true });
        });
      },
    });
    const service = new JobService({ dbPath: env.dbPath, liveExecutor });
    try {
      const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
      await service.setJobFolder({ jobId, folderPath: env.glintFolder });
      await service.confirmJobStart({ jobId, taskDescription: "Criar o aplicativo" });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await expect.poll(() => roles.at(-1)).toBe("implement");
      service.requestSafePause(jobId);
      finish();
      await service.waitForIdle(jobId);
      expect(service.getJob(jobId).job).toMatchObject({
        status: "paused_interrupted",
        interruptedStage: "claude_implement",
      });
      service.resumeJob(jobId);
      await expect.poll(() => roles.at(-1)).toBe("review");
      expect(roles.filter((role) => role === "implement")).toHaveLength(1);
      expect(service.getJob(jobId).job.currentStage).toBe("antigravity_review");
    } finally {
      await service.dispose();
    }
  });

  it("responde uma pergunta sem parar quem trabalha e entrega a mensagem a quem vem depois", async () => {
    const env = createTempWorkspace();
    const prompts: Record<string, string[]> = { implement: [], review: [], evaluate: [], answer: [] };
    const answerFolders: string[] = [];
    const told: string[] = [];
    let finishWork = () => {};
    let workAborted = false;
    let answerFails = false;
    let workerListens = true;
    let decision = "PEDIDO: NÃO";
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        (["codex", "claude", "antigravity"] as const).map((id) => ({
          id,
          displayName: id,
          state: "available",
          version: null,
          message: null,
        })),
      hasQuota: (providerId) => providerId !== "codex",
      tellWorker: async (_jobId, text) => {
        told.push(text);
        return workerListens;
      },
      runIsolatedProviderTurn: async ({
        role,
        prompt,
        disposable,
        projectPath,
        protectedWorkspace,
        signal,
        onActivity,
      }) => {
        if (disposable) {
          if (answerFails) throw new Error("Sem resposta do provedor.");
          prompts.answer?.push(prompt);
          answerFolders.push(projectPath);
          expect(protectedWorkspace).toBe(true);
          expect(existsSync(join(projectPath, "src", "glint-app.ts"))).toBe(true);
          expect(existsSync(join(projectPath, "dist"))).toBe(false);
          return { agentId: "resposta", replyText: `Era o teste em ${join(projectPath, "src")}.\n\n${decision}` };
        }
        if (role === "plan") return { agentId: role, replyText: "Plano pronto." };
        prompts[role]?.push(prompt);
        if (role === "implement" && prompts.implement?.length === 1) {
          onActivity?.({
            summary: "Testando a instalação",
            updates: ["Abri o aplicativo"],
            updatedAt: new Date().toISOString(),
            tasks: [{ text: "Testar janelas", status: "inProgress" }],
          });
          signal.addEventListener("abort", () => {
            workAborted = true;
          });
          await new Promise<void>((done) => {
            finishWork = done;
          });
        }
        return { agentId: role, replyText: "Veredicto: Aprovado. Feito." };
      },
    });
    mkdirSync(join(env.glintFolder, "dist"));
    writeFileSync(join(env.glintFolder, "dist", "app.exe"), "x");
    const service = new JobService({ dbPath: env.dbPath, liveExecutor, worktreeRoot: join(env.root, "copias") });
    const answers = (jobId: string) =>
      service.getJob(jobId).timeline.filter((event) => event.metadata.liveAnswer === true);
    try {
      const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
      await service.setJobFolder({ jobId, folderPath: env.glintFolder });
      await service.confirmJobStart({ jobId, taskDescription: "Criar o aplicativo" });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await expect.poll(() => prompts.implement?.length).toBe(1);

      const asked = service.sendMessage({ jobId, text: "Por que abriu um monte de janela?" });
      expect(asked.job).toMatchObject({ status: "running", currentStage: "claude_implement" });
      expect(asked.answeringMessages).toBe(1);
      await expect.poll(() => answers(jobId).length).toBe(1);
      const during = service.getJob(jobId);
      expect(during.job).toMatchObject({ status: "running", currentStage: "claude_implement" });
      expect(during.liveActivity?.summary).toBe("Testando a instalação");
      expect(workAborted).toBe(false);
      expect(answers(jobId)[0]).toMatchObject({ actor: "antigravity", kind: "agent_message" });
      expect(answers(jobId)[0]?.body).toBe(`Era o teste em ${join(env.glintFolder, "src")}.`);
      expect(told).toHaveLength(0);
      expect(during.timeline.some((event) => event.metadata.receiptFor)).toBe(false);
      expect(prompts.answer?.[0]).toContain("Testar janelas");
      expect(prompts.answer?.[0]).toContain("não abra programas nem janelas");
      expect(prompts.answer?.[0]).not.toContain("crie sua lista de tarefas");
      expect(existsSync(answerFolders[0] ?? "")).toBe(false);

      const receipts = () => service.getJob(jobId).timeline.filter((event) => event.metadata.receiptFor);
      decision = "**PEDIDO: SIM**";
      const title = service.sendMessage({ jobId, text: "Troque o título." }).timeline.at(-1)?.id ?? "";
      await expect.poll(() => answers(jobId).length).toBe(2);
      expect(told).toHaveLength(0);
      expect(answers(jobId)[1]?.body).not.toContain("PEDIDO");
      expect(answers(jobId)[1]?.metadata.suggestsChange).toBe(true);
      service.sendMessage({ jobId, text: "", forwardOf: title });
      service.sendMessage({ jobId, text: "", forwardOf: title });
      await expect.poll(() => receipts().length).toBe(1);
      expect(told).toHaveLength(1);
      expect(told[0]).toContain("Troque o título.");
      expect(receipts()[0]).toMatchObject({ title: "Claude recebeu sua mensagem", metadata: { delivered: true } });

      workerListens = false;
      service.sendMessage({ jobId, text: "Use azul nos botões.", change: true });
      await expect.poll(() => receipts().length).toBe(2);
      expect(told[1]).toContain("Use azul nos botões.");
      expect(receipts()[1]?.metadata.delivered).toBe(false);
      expect(answers(jobId)).toHaveLength(2);

      answerFails = true;
      service.sendMessage({ jobId, text: "Já terminou?" });
      await expect.poll(() => answers(jobId).length).toBe(3);
      expect(answers(jobId)[2]?.metadata).toMatchObject({ failed: true, suggestsChange: true });
      expect(answers(jobId)[2]?.body).toContain("Sem resposta do provedor.");
      expect(told).toHaveLength(2);
      await expect.poll(() => service.getJob(jobId).answeringMessages).toBe(0);
      expect(service.getJob(jobId).job.status).toBe("running");

      finishWork();
      await service.waitForIdle(jobId);
      expect(service.getJob(jobId).job.status).toBe("awaiting_approval");
      expect(prompts.implement?.[0]).toContain("feche tudo o que você abrir para testar");
      expect(prompts.implement?.[0]).not.toContain("Use azul nos botões.");
      for (const prompt of [prompts.review?.[0], prompts.evaluate?.[0]]) {
        expect(prompt).toContain("Use azul nos botões.");
        expect(prompt).toContain("Troque o título.");
        expect(prompt).not.toContain("Por que abriu um monte de janela?");
      }
      const late = service.sendMessage({ jobId, text: "Tudo certo." });
      expect(late.timeline.at(-1)?.body).toContain("Solicitar ajustes");

      service.decideApproval({ jobId, approved: true });
      service.sendMessage({ jobId, text: "Outro pedido." });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      expect(prompts.implement?.at(-1)).not.toContain("Use azul nos botões.");
    } finally {
      finishWork();
      await service.dispose();
    }
  });

  it("sobe cada etapa para o GitHub, confere o envio e só depois começa a próxima", async () => {
    const env = createTempWorkspace();
    const folder = env.glintFolder;
    const remote = join(env.root, "remoto.git");
    const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
    execFileSync("git", ["init", "--bare", "-b", "main", remote]);
    git("init", "-b", "main");
    git("config", "user.name", "Teste");
    git("config", "user.email", "teste@example.com");
    git("config", `url.${remote.replaceAll("\\", "/")}.insteadOf`, "https://github.com/dono/etapas.git");
    git("remote", "add", "origin", "https://github.com/dono/etapas.git");
    const titles = ["Fundação", "Motor 3D"];
    const block = (current: number) =>
      [
        "Plano",
        "ETAPAS DO PROJETO",
        ...titles.map((title, index) => {
          const state = index < current ? "FEITA" : index === current ? "AGORA" : "DEPOIS";
          return `${index + 1}. [${state}] ${title} — entrega`;
        }),
      ].join("\n");
    const plans = [block(0), block(1)];
    const publishPrompts: string[] = [];
    const prompts: string[] = [];
    const isolated: (boolean | undefined)[] = [];
    let pushes = false;
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        (["codex", "claude", "antigravity"] as const).map((id) => ({
          id,
          displayName: id,
          state: "available",
          version: null,
          message: null,
        })),
      runIsolatedProviderTurn: async ({ role, prompt, protectedWorkspace }) => {
        if (prompt.includes("publicar as atualizações no GitHub")) {
          publishPrompts.push(prompt);
          git("add", "-A");
          git("commit", "--allow-empty", "-m", "Etapa");
          if (pushes) git("push", "origin", "main");
          return { agentId: role, replyText: "Enviado." };
        }
        prompts.push(prompt);
        isolated.push(protectedWorkspace);
        if (role === "plan") return { agentId: role, replyText: plans.shift() ?? "" };
        if (role === "implement") writeFileSync(join(folder, `etapa-${plans.length}.txt`), "pronto");
        return { agentId: role, replyText: "Veredicto: Aprovado. Feito." };
      },
    });
    const service = new JobService({ dbPath: env.dbPath, liveExecutor });
    try {
      const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
      await service.setJobFolder({ jobId, folderPath: folder });
      service.setJobGitHubRepo({ jobId, repoFullName: "dono/etapas", repoPrivate: true });
      await service.confirmJobStart({ jobId, taskDescription: "Projeto em etapas" });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);

      expect(service.decideApproval({ jobId, approved: true }).job.githubPublishStatus).toBe("publishing");
      await service.waitForIdle(jobId);
      const failed = service.getJob(jobId);
      expect(failed.job).toMatchObject({ status: "approved", githubPublishStatus: "failed", projectStage: null });
      expect(failed.job.githubPublishSummary).toContain("ainda não está no GitHub");
      expect(failed.work?.roadmap).toMatchObject({ current: 0, activeJobId: jobId });
      expect(service.listJobs()).toHaveLength(1);
      await expect(service.continueRoadmap(jobId)).rejects.toThrow("ainda não subiu para o GitHub");

      pushes = true;
      expect(service.retryTaskPublish(jobId).job.githubPublishStatus).toBe("publishing");
      await service.waitForIdle(jobId);
      expect(publishPrompts[1]).toContain("não crie outra branch");
      expect(publishPrompts[1]).toContain("A tentativa anterior de envio falhou");
      expect(service.getJob(jobId).timeline.filter((event) => event.metadata.githubPublish)).toHaveLength(1);
      expect(git("ls-remote", "origin", "refs/heads/main")).toContain(git("rev-parse", "HEAD"));

      expect(service.getJob(jobId).job).toMatchObject({
        status: "approved",
        githubPublishStatus: "published",
        projectStage: { number: 2, total: 2 },
      });
      expect(plans).toHaveLength(1);

      plans.unshift(block(1));
      prompts.length = 0;
      service.sendMessage({ jobId, text: "Melhore a água antes da etapa 2." });
      await service.waitForIdle(jobId);
      const waiting = { current: 1, activeJobId: null, lastJobId: jobId };
      expect(service.getJob(jobId).work?.roadmap).toMatchObject(waiting);
      expect(prompts[0]).toContain("Ele não é uma etapa");
      expect(prompts[0]).toContain("0.5.0 vira 0.5.1");
      expect(prompts[0]).not.toContain("termine o plano com este bloco");
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      expect(prompts[1]).toContain("não rode git add, commit");
      expect(prompts[1]).toContain("0.5.0 vira 0.5.1");
      expect(prompts[1]).not.toContain("vira 0.6.0");
      expect(prompts[1]).toContain("não comece nenhuma etapa pendente");
      expect(prompts.every((prompt) => !prompt.includes("SOMENTE a etapa"))).toBe(true);
      expect(isolated.at(-1)).toBe(true);
      expect(phoneControls(service.getJob(jobId)).approval?.choices.map((choice) => choice.publish)).toEqual([true]);
      pushes = false;
      service.decideApproval({ jobId, approved: true });
      await service.waitForIdle(jobId);
      expect(service.getJob(jobId).job.githubPublishStatus).toBe("failed");
      expect(publishPrompts.at(-1)).toContain("0.5.0 vira 0.5.1");
      expect(phoneControls(service.getJob(jobId))).toMatchObject({ nextStage: null, write: null, sendAgain: true });
      await expect(service.continueRoadmap(jobId)).rejects.toThrow("melhoria aprovada ainda não subiu");
      pushes = true;
      service.retryTaskPublish(jobId);
      await service.waitForIdle(jobId);
      const improved = service.getJob(jobId);
      expect(improved.job).toMatchObject({ githubPublishStatus: "published", projectStage: { number: 2, total: 2 } });
      expect(improved.work?.roadmap).toMatchObject(waiting);
      expect(improved.work?.roadmap?.stages.map((stage) => stage.done)).toEqual([true, false]);
      expect(phoneControls(improved)).toMatchObject({ nextStage: "Continuar para a etapa 2", write: "request" });

      const next = (await service.continueRoadmap(jobId)).job;
      expect(service.listJobs()).toHaveLength(1);
      expect(next.taskDescription).toContain("Etapa 2 de 2: Motor 3D");
      await service.waitForIdle(next.id);
      expect(service.getJob(next.id).job.status).toBe("awaiting_plan_approval");
      expect(prompts.at(-1)).toContain("0.5.0 ou 0.5.2 vira 0.6.0");
      prompts.length = 0;
      service.approveJobPlan({ jobId: next.id });
      await service.waitForIdle(next.id);
      expect(prompts[0]).toContain("0.5.0 ou 0.5.2 vira 0.6.0");
      expect(prompts[0]).not.toContain("0.5.0 vira 0.5.1");
      service.decideApproval({ jobId: next.id, approved: true });
      await service.waitForIdle(next.id);
      const last = service.getJob(next.id);
      expect(last.job).toMatchObject({ status: "approved", githubPublishStatus: "published", projectStage: null });
      expect(last.work?.roadmap?.stages.every((stage) => stage.done)).toBe(true);
      expect(execFileSync("git", ["ls-tree", "--name-only", "main"], { cwd: remote, encoding: "utf8" })).toContain(
        "etapa-0.txt",
      );

      writeFileSync(join(folder, "esquecido.txt"), "novo");
      writeFileSync(join(folder, ".env"), "segredo");
      await expect(confirmPublished(folder, [join(folder, "esquecido.txt"), ".env"])).rejects.toThrow("esquecido.txt");
      expect(await confirmPublished(folder, [])).toEqual([".env", "esquecido.txt"]);
    } finally {
      await service.dispose();
    }
  }, 60_000);

  it("lê o que ficou pendente na última rodada", () => {
    const listed =
      "Decisão: Pronto para aprovação\n**Pendências:** Sim\n\n- **Mapa:** aparece virado. Leve.\n- Salvar demora. Grave.\n\nResumo\n- Testes: 10 passaram";
    expect(parsePendingIssues(listed, true)).toEqual(["Mapa: aparece virado. Leve.", "Salvar demora. Grave."]);
    expect(parsePendingIssues("Pendências: Nenhuma\n- Testes passaram", true)).toEqual([]);
    expect(parsePendingIssues("Pendências: Sim", false)).toHaveLength(1);
    expect(parsePendingIssues("Decisão: Pronto para aprovação", true)).toHaveLength(1);
    expect(parsePendingIssues("Decisão: Solicitar correções", false)).toHaveLength(1);
    expect(parsePendingIssues("Decisão: Pronto para aprovação", false)).toEqual([]);
  });

  it("avisa o que ficou pendente quando as rodadas acabam e leva isso para os ajustes", async () => {
    const env = createTempWorkspace();
    const base = new LocalSandboxStageExecutor({ stepDelayMs: 0 });
    const notes: string[][] = [];
    const executor: JobStageExecutor = {
      getProviderAvailability: () => base.getProviderAvailability(),
      runGptPlan: (ctx) => base.runGptPlan(ctx),
      runClaudeImplement: (ctx) => {
        notes.push([...ctx.correctionNotes]);
        return base.runClaudeImplement(ctx);
      },
      runGptEvaluate: (ctx) => base.runGptEvaluate(ctx),
      runAntigravityReview: async (ctx) => ({
        verdict: ctx.round < 3 ? "changes_requested" : "approved",
        summary: "Revisão",
        findings:
          ctx.round < 3
            ? [{ id: "f", severity: "blocking", filePath: "a.ts", title: "Mapa", description: "aparece virado" }]
            : [],
        regressionsChecked: [],
      }),
    };
    const service = new JobService({ dbPath: env.dbPath, sandboxExecutor: executor, maxRevisionRounds: 2 });
    try {
      const jobId = service.createJob().job.id;
      await service.confirmJobStart({ jobId, folderPath: env.glintFolder, taskDescription: "Pendências" });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      const detail = service.getJob(jobId);
      expect(detail.job.status).toBe("awaiting_approval");
      expect(pendingIssues(detail)).toEqual(["Mapa: aparece virado"]);
      expect(detail.timeline.findLast((event) => event.kind === "decision")?.title).toContain("sobrou 1 problema");
      const phone = new JobPhoneView({
        listJobs: () => service.listJobs(),
        listProjects: () => service.listProjects(),
        getJob: (id) => service.getJob(id),
        summary: (id) => service.db.getJobSummary(id),
        archive: () => readArchive(service.db.db),
      });
      expect(phone.job(jobId).view.waitingFor).toContain("sobrou 1 problema");

      service.db.db
        .prepare("UPDATE job_timeline_events SET metadata_json = json_remove(metadata_json, '$.pendingIssues')")
        .run();
      expect(pendingIssues(service.getJob(jobId))).toHaveLength(1);

      service.decideApproval({ jobId, approved: false });
      await service.waitForIdle(jobId);
      expect(notes.at(-1)?.join("\n")).toContain("pendente na rodada anterior");
      expect(pendingIssues(service.getJob(jobId))).toEqual([]);
    } finally {
      await service.dispose();
    }
  }, 60_000);

  it("conta os arquivos que mudaram na etapa, mesmo quando o agente edita por comando", async () => {
    const env = createTempWorkspace();
    const folder = env.glintFolder;
    const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "ignore" });
    git("init", "-b", "main");
    git("config", "user.name", "Teste");
    git("config", "user.email", "teste@example.com");
    writeFileSync(join(folder, ".gitignore"), "dist\n");
    writeFileSync(join(folder, "antigo.ts"), "1");
    git("add", "-A");
    git("commit", "-m", "Base");
    const past = new Date(Date.now() - 3_600_000);
    writeFileSync(join(folder, "antigo.ts"), "mudou antes da etapa");
    utimesSync(join(folder, "antigo.ts"), past, past);

    const counts = async (service: JobService, jobId: string, wanted: number) => {
      await vi.waitFor(() =>
        expect(service.getJob(jobId).liveActivity?.tally).toMatchObject({ edits: 0, changedFiles: wanted }),
      );
    };
    const base = new LocalSandboxStageExecutor({ stepDelayMs: 0 });
    let service: JobService | null = null;
    const executor: JobStageExecutor = {
      getProviderAvailability: () => base.getProviderAvailability(),
      runGptPlan: (ctx) => base.runGptPlan(ctx),
      runAntigravityReview: (ctx) => base.runAntigravityReview(ctx),
      runGptEvaluate: (ctx) => base.runGptEvaluate(ctx),
      async runClaudeImplement(ctx) {
        writeFileSync(join(folder, "acentuação nova.ts"), "2");
        mkdirSync(join(folder, "dist"), { recursive: true });
        writeFileSync(join(folder, "dist", "gerado.js"), "3");
        ctx.reportLiveActivity?.({
          summary: "Mudando por comando",
          updates: [],
          updatedAt: new Date().toISOString(),
          tally: { reads: 0, edits: 0, commands: 1, testRuns: 0, testFailures: 0 },
        });
        if (service) await counts(service, ctx.job.id, 1);
        return base.runClaudeImplement(ctx);
      },
    };
    service = new JobService({ dbPath: env.dbPath, sandboxExecutor: executor });
    try {
      const jobId = service.createJob().job.id;
      await service.confirmJobStart({ jobId, folderPath: folder, taskDescription: "Contar arquivos" });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      expect(service.getJob(jobId).job.status).toBe("awaiting_approval");
      expect(await countFilesChangedSince(folder, 0)).toBe(2);
      expect(await countFilesChangedSince(env.natContFolder, 0)).toBeNull();
    } finally {
      await service.dispose();
    }
  }, 60_000);

  it("guarda inteiras as respostas do implementador e do avaliador e recupera as antigas cortadas", async () => {
    const env = createTempWorkspace();
    const work = `${"A etapa está pronta e os testes passaram. ".repeat(8)}**Falta a instalação.**\n\n## Testes\n| Verificação | Resultado |\n|---|---|\n| Unidade | 655 |\n\nFim da resposta.`;
    const verdict = "Decisão: Pronto para aprovação\n\nA entrega está completa.\n\nFim da avaliação.";
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        (["codex", "claude", "antigravity"] as const).map((id) => ({
          id,
          displayName: id,
          state: "available",
          version: null,
          message: null,
        })),
      runIsolatedProviderTurn: async ({ role }) => ({
        agentId: role,
        replyText:
          role === "plan"
            ? "Plano"
            : role === "implement"
              ? work
              : role === "evaluate"
                ? verdict
                : "Veredicto: Aprovado",
      }),
    });
    const replies = (service: JobService, jobId: string) => {
      const { timeline } = service.getJob(jobId);
      return {
        implement: timeline.findLast((event) => event.kind === "stage_completed" && event.stage === "claude_implement"),
        evaluate: timeline.findLast((event) => event.kind === "decision" && event.stage === "gpt_evaluate"),
      };
    };
    const service = new JobService({ dbPath: env.dbPath, liveExecutor });
    const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
    await service.setJobFolder({ jobId, folderPath: env.glintFolder });
    await service.confirmJobStart({ jobId, taskDescription: "Respostas longas" });
    await service.waitForIdle(jobId);
    service.approveJobPlan({ jobId });
    await service.waitForIdle(jobId);
    const saved = replies(service, jobId);
    expect(saved.implement?.body).toBe(work);
    expect(saved.evaluate?.body).toContain("Fim da avaliação.");

    const { db } = service.db;
    const cut = db.prepare("UPDATE job_timeline_events SET body = ? WHERE id = ?");
    cut.run(work.slice(0, 220), saved.implement?.id ?? "");
    cut.run(String(saved.evaluate?.body).split("\n")[0] ?? "", saved.evaluate?.id ?? "");
    db.prepare("DELETE FROM job_settings WHERE key = 'cut_replies_restored'").run();
    const others = service.getJob(jobId).timeline.length;
    await service.dispose();

    const reopened = new JobService({ dbPath: env.dbPath, liveExecutor });
    try {
      expect(replies(reopened, jobId).implement?.body).toBe(work);
      expect(replies(reopened, jobId).evaluate?.body).toBe(saved.evaluate?.body);
      expect(reopened.getJob(jobId).timeline).toHaveLength(others);
    } finally {
      await reopened.dispose();
    }
  }, 60_000);

  it("publica a versão do aplicativo junto com a etapa e deixa tentar só a versão de novo", async () => {
    const env = createTempWorkspace();
    const folder = env.glintFolder;
    const remote = join(env.root, "remoto.git");
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    execFileSync("git", ["init", "--bare", "-b", "main", remote]);
    git("init", "-b", "main");
    git("config", "user.name", "Teste");
    git("config", "user.email", "teste@example.com");
    git("config", `url.${remote.replaceAll("\\", "/")}.insteadOf`, "https://github.com/dono/jogo.git");
    git("remote", "add", "origin", "https://github.com/dono/jogo.git");
    writeFileSync(join(folder, ".gitignore"), "dist\n");
    writeFileSync(
      join(folder, "package.json"),
      JSON.stringify({ name: "jogo", version: "0.3.0", dependencies: { "electron-updater": "1.0.0" } }),
    );
    writeFileSync(join(folder, "electron-builder.yml"), "publish:\n  provider: github\n  owner: dono\n  repo: jogo\n");
    const build = () => {
      mkdirSync(join(folder, "dist"), { recursive: true });
      writeFileSync(join(folder, "dist", "Jogo-0.3.0.exe"), "instalador");
      const sha = createHash("sha512").update("instalador").digest("base64");
      writeFileSync(
        join(folder, "dist", "latest.yml"),
        `version: 0.3.0\nfiles:\n  - url: Jogo-0.3.0.exe\n    sha512: ${sha}\n`,
      );
    };
    const releases: Array<{ tag_name: string; draft: boolean; assets: Array<{ name: string; size: number }> }> = [];
    let online = false;
    const publishPrompts: string[] = [];
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        (["codex", "claude", "antigravity"] as const).map((id) => ({
          id,
          displayName: id,
          state: "available",
          version: null,
          message: null,
        })),
      runIsolatedProviderTurn: async ({ role, prompt }) => {
        if (prompt.includes("publicar as atualizações no GitHub")) {
          publishPrompts.push(prompt);
          if (prompt.includes("ainda não foi gerado")) build();
          git("add", "-A");
          git("commit", "--allow-empty", "-m", "Etapa");
          git("push", "origin", "main");
          return { agentId: role, replyText: "Enviado." };
        }
        if (role === "plan")
          return {
            agentId: role,
            replyText: "Plano\nETAPAS DO PROJETO\n1. [AGORA] Base — entrega\n2. [DEPOIS] Vida — entrega",
          };
        return { agentId: role, replyText: "Veredicto: Aprovado. Feito." };
      },
    });
    const service = new JobService({
      dbPath: env.dbPath,
      liveExecutor,
      releaseGh: async (args) => {
        const [command, action = "", tag = ""] = args;
        if (command === "api")
          return {
            code: 0,
            stderr: "",
            stdout: JSON.stringify(
              action.includes("/releases") ? releases : { private: false, default_branch: "main" },
            ),
          };
        if (!online) return { code: 1, stdout: "", stderr: "sem internet" };
        if (action === "create") releases.push({ tag_name: tag, draft: true, assets: [] });
        const release = releases.find((entry) => entry.tag_name === tag);
        if (action === "upload" && release)
          release.assets = args
            .slice(3, args.indexOf("--repo"))
            .map((path) => ({ name: basename(path), size: statSync(path).size }));
        if (args.includes("--draft=false") && release) release.draft = false;
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    try {
      const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
      await service.setJobFolder({ jobId, folderPath: folder });
      service.setJobGitHubRepo({ jobId, repoFullName: "dono/jogo", repoPrivate: false });
      await service.confirmJobStart({ jobId, taskDescription: "Jogo em etapas" });
      await service.waitForIdle(jobId);
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      expect(phoneControls(service.getJob(jobId)).approval?.choices[0]?.warning).toContain("versão nova do aplicativo");

      service.decideApproval({ jobId, approved: true });
      await service.waitForIdle(jobId);
      expect(publishPrompts).toHaveLength(2);
      expect(publishPrompts[0]).toContain("não crie a release nem a tag");
      expect(publishPrompts[1]).toContain("ainda não foi gerado");
      const missed = service.getJob(jobId);
      expect(missed.job).toMatchObject({ githubPublishStatus: "published", projectStage: { number: 2, total: 2 } });
      expect(appReleaseFailed(missed)).toBe(true);
      expect(missed.timeline.findLast((event) => event.metadata.appRelease === "failed")?.body).toContain(
        "sem internet",
      );

      online = true;
      expect(service.retryTaskPublish(jobId).job.githubPublishStatus).toBe("publishing");
      await service.waitForIdle(jobId);
      const done = service.getJob(jobId);
      expect(done.job).toMatchObject({ githubPublishStatus: "published", projectStage: { number: 2, total: 2 } });
      expect(appReleaseFailed(done)).toBe(false);
      expect(releases).toMatchObject([{ tag_name: "v0.3.0", draft: false }]);
      expect(releases[0]?.assets.map((asset) => asset.name)).toEqual(["latest.yml", "Jogo-0.3.0.exe"]);
      expect(() => service.retryTaskPublish(jobId)).toThrow("Não há publicação pendente");
    } finally {
      await service.dispose();
    }
  }, 60_000);

  it("lembra das etapas do projeto e puxa a próxima, com o pedido original, até acabar", async () => {
    const env = createTempWorkspace();
    const stages = ["Fundação", "Motor 3D", "Vida"];
    const block = (current: number) =>
      [
        "## Plano",
        "Detalhe da etapa.",
        "",
        "**ETAPAS DO PROJETO**",
        "",
        ...stages.map((title, index) => {
          const state = index < current ? "FEITA" : index === current ? "AGORA" : "DEPOIS";
          return `${index + 1}. **[${state}]** ${title} — entrega ${title}`;
        }),
      ].join("\n");
    const task = `Pedido original completo.\n${"Regra geral do projeto.\n".repeat(400)}FIM`;
    const planReplies = ["Primeiro plano, sem lista.", block(0), block(1), "Só um ajuste, sem etapas.", block(2)];
    const planPrompts: string[] = [];
    const implementPrompts: string[] = [];
    const briefs: string[] = [];
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        (["codex", "claude", "antigravity"] as const).map((id) => ({
          id,
          displayName: id,
          state: "available",
          version: null,
          message: null,
        })),
      runIsolatedProviderTurn: async ({ role, prompt }) => {
        const briefPath = /no arquivo (.+?pedido-original\.md) \(/u.exec(prompt)?.[1];
        if (briefPath) briefs.push(readFileSync(briefPath, "utf8"));
        if (role === "implement") implementPrompts.push(prompt);
        if (role !== "plan") return { agentId: role, replyText: "Veredicto: Aprovado. Feito." };
        planPrompts.push(prompt);
        return { agentId: role, replyText: planReplies.shift() ?? "" };
      },
    });
    const service = new JobService({ dbPath: env.dbPath, liveExecutor });
    const deliver = async (jobId: string) => {
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      expect(service.getJob(jobId).job.status).toBe("awaiting_approval");
      return service.decideApproval({ jobId, approved: true });
    };
    try {
      const creationId = service.createJob({ executionMode: "openbot_live" }).job.id;
      await service.setJobFolder({ jobId: creationId, folderPath: env.glintFolder });
      await service.confirmJobStart({ jobId: creationId, taskDescription: task });
      await service.waitForIdle(creationId);
      expect(service.getJob(creationId).work?.roadmap).toBeNull();
      service.sendMessage({ jobId: creationId, text: "Divida em etapas e faça só a primeira." });
      await service.waitForIdle(creationId);
      expect(planPrompts[1]).toContain("Primeiro plano, sem lista.");
      expect(service.getJob(creationId).work?.roadmap).toMatchObject({ current: 0, activeJobId: creationId });
      await expect(service.continueRoadmap(creationId)).rejects.toThrow("etapa em andamento");

      planReplies.unshift("Plano inteiro.\n\n**ETAPAS DO PROJETO: NENHUMA**", block(0));
      service.sendMessage({ jobId: creationId, text: "Faz tudo de uma vez." });
      await service.waitForIdle(creationId);
      expect(service.getJob(creationId).work?.roadmap).toBeNull();
      service.sendMessage({ jobId: creationId, text: "Mudei de ideia, volte às etapas." });
      await service.waitForIdle(creationId);

      const first = await deliver(creationId);
      expect(implementPrompts[0]).toContain("SOMENTE a etapa 1 de 3: Fundação");
      expect(first.job).toMatchObject({ status: "approved", projectStage: { number: 2, total: 3 } });
      expect(first.work?.roadmap?.stages.map((stage) => stage.done)).toEqual([true, false, false]);
      expect(briefs).toEqual([]);

      const second = await service.continueRoadmap(creationId);
      expect(second.job).toMatchObject({ id: creationId, jobKind: "task", status: "running" });
      expect(service.listJobs()).toHaveLength(1);
      expect(second.job.taskDescription).toContain("Etapa 2 de 3: Motor 3D");
      await service.waitForIdle(creationId);
      expect(service.getJob(creationId).work?.roadmap).toMatchObject({ current: 1, activeJobId: creationId });
      expect(briefs.at(-1)).toContain(task);
      expect(briefs.at(-1)).toContain("Divida em etapas e faça só a primeira.");
      expect(planPrompts.at(-1)).toContain("2. [AGORA] Motor 3D");
      await deliver(creationId);
      expect(briefs).toHaveLength(4);

      service.sendMessage({ jobId: creationId, text: "Mude a cor do botão." });
      await service.waitForIdle(creationId);
      await deliver(creationId);
      expect(briefs).toHaveLength(4);
      expect(service.getJob(creationId).job.projectStage).toEqual({ number: 3, total: 3 });

      const old = service.createJob({ jobKind: "maintenance" }).job.id;
      service.db.db.prepare("UPDATE project_roadmaps SET active_job_id = ?, last_job_id = ?").run(old, old);
      await expect(service.continueRoadmap(creationId)).rejects.toThrow("etapa em andamento");
      service.deleteJob(old);
      expect(service.getJob(creationId).job.projectStage).toEqual({ number: 3, total: 3 });

      await service.continueRoadmap(creationId);
      await service.waitForIdle(creationId);
      service.dismissJobPlan(creationId);
      expect(service.getJob(creationId).job.projectStage).toEqual({ number: 3, total: 3 });
      planReplies.push("Plano da etapa, sem repetir a lista.");
      await service.continueRoadmap(creationId);
      await service.waitForIdle(creationId);
      const last = await deliver(creationId);
      expect(last.job.projectStage).toBeNull();
      expect(last.work?.roadmap?.stages.every((stage) => stage.done)).toBe(true);
      await expect(service.continueRoadmap(creationId)).rejects.toThrow("Não há etapas pendentes");
      service.stopRoadmap(creationId);
      expect(service.getJob(creationId).work?.roadmap).toBeNull();
      expect(readdirSync(join(env.glintFolder, ".tunabot"))).toEqual([]);
    } finally {
      await service.dispose();
    }
  });

  it("pausa para aprovação do plano, permite conversar e passa o plano ao implementador após aprovar", async () => {
    const env = createTempWorkspace();
    const turns: string[] = [];
    const seenRuntime: Array<{ role: string; model?: string | null; reasoningEffort?: string | null }> = [];
    const replies = {
      plan: "Criar um relatório mensal em CSV.",
      implement: "Implementei a exportação mensal.",
      review: "VEREDICTO: APROVADO\nExportação revisada.",
      evaluate: "DECISAO: PRONTO_PARA_APROVACAO\nRelatório pronto.",
    };
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        Object.values(DEFAULT_JOB_ROLE_ASSIGNMENTS).map((id) => ({
          id,
          state: "available",
          version: null,
          message: null,
        })),
      runIsolatedProviderTurn: async ({ providerId, role, prompt, model, reasoningEffort }) => {
        turns.push(providerId);
        seenRuntime.push({ role, model, reasoningEffort });
        if (role === "implement") expect(prompt).toContain(replies.plan);
        if (role === "evaluate") expect(prompt).toContain("Exportação revisada.");
        return { agentId: role, replyText: replies[role] };
      },
    });
    const service = new JobService({ dbPath: env.dbPath, liveExecutor });
    try {
      const models = cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS);
      models.plan = { model: "gpt-6.1-sol", reasoningEffort: "low" };
      models.implement = { model: "claude-sonnet", reasoningEffort: "medium" };
      const jobId = service.createJob({ executionMode: "openbot_live", roleModelConfigs: models }).job.id;
      await service.setJobFolder({ jobId, folderPath: env.glintFolder });
      await service.confirmJobStart({ jobId, taskDescription: "Implementar exportação mensal" });
      await service.waitForIdle(jobId);
      expect(turns).toEqual(["codex"]);
      expect(service.getJob(jobId).job.status).toBe("awaiting_plan_approval");

      service.sendMessage({ jobId, text: "Inclua também a coluna de data" });
      await service.waitForIdle(jobId);
      expect(turns).toEqual(["codex", "codex"]);
      expect(service.getJob(jobId).job.status).toBe("awaiting_plan_approval");

      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      expect(turns).toEqual(["codex", "codex", "claude", "antigravity", "codex"]);
      expect(service.getJob(jobId).job.status).toBe("awaiting_approval");
      expect(seenRuntime[0]).toEqual({ role: "plan", model: "gpt-6.1-sol", reasoningEffort: "low" });
      expect(seenRuntime[2]).toEqual({ role: "implement", model: "claude-sonnet", reasoningEffort: "medium" });
    } finally {
      await service.dispose();
    }
  });

  it.each([
    ["mostra a resposta de análise sem chamar a implementação", "A configuração está em package.json.", "completed"],
    [
      "aguarda a aprovação quando a resposta marcada traz um plano",
      "Plano para aprovação:\n1. Validar o e-mail.\nA execução fica pausada até você aprová-lo.",
      "awaiting_plan_approval",
    ],
  ])("%s", async (_name, answer, status) => {
    const env = createTempWorkspace();
    const roles: string[] = [];
    const liveExecutor = new OpenBotLiveStageExecutor({
      getProviderStatuses: () =>
        Object.values(DEFAULT_JOB_ROLE_ASSIGNMENTS).map((id) => ({
          id,
          state: "available",
          version: null,
          message: null,
        })),
      runIsolatedProviderTurn: async ({ role }) => {
        roles.push(role);
        return { agentId: "planner", replyText: `NADA A FAZER\n${answer}` };
      },
    });
    const service = new JobService({ dbPath: env.dbPath, liveExecutor });
    try {
      const jobId = service.createJob({ executionMode: "openbot_live" }).job.id;
      await service.setJobFolder({ jobId, folderPath: env.glintFolder });
      await service.confirmJobStart({ jobId, taskDescription: "Onde está a configuração?" });
      await service.waitForIdle(jobId);
      const result = service.getJob(jobId);
      expect(roles).toEqual(["plan"]);
      expect(result.job.status).toBe(status);
      expect(result.timeline.some((event) => event.body === answer)).toBe(true);
    } finally {
      await service.dispose();
    }
  });

  it("só encerra quando o marcador ocupa a primeira linha inteira", () => {
    expect(startsWithNothingToDoMarker("  NADA A FAZER\r\nSó acompanhar.")).toBe(true);
    expect(startsWithNothingToDoMarker("Nada a fazer aqui, mas há ajustes em outro arquivo")).toBe(false);
  });

  it("encerra no planejamento e aceita novos pedidos após conclusão e aprovação", async () => {
    const env = createTempWorkspace();
    const executor = new LocalSandboxStageExecutor({ stepDelayMs: 1 });
    const plan = executor.runGptPlan.bind(executor);
    executor.runGptPlan = async (ctx) => {
      expect(ctx.changedFiles).toEqual([]);
      expect(ctx.testResults).toEqual([]);
      expect(ctx.latestReview).toBeNull();
      return plan(ctx);
    };
    const service = new JobService({ dbPath: env.dbPath, sandboxExecutor: executor });
    try {
      const jobId = service.createJob().job.id;
      await service.setJobFolder({ jobId, folderPath: env.glintFolder });
      await service.confirmJobStart({ jobId, taskDescription: "Só acompanhar" });
      await service.waitForIdle(jobId);
      const initial = service.getJob(jobId);
      expect(initial.job.status).toBe("completed");
      expect(initial.stageRuns).toHaveLength(1);
      expect(initial.approvals).toHaveLength(0);
      const reopened = service.sendMessage({ jobId, text: "Adicionar testes" });
      expect(reopened.job.completedAt).toBeNull();
      await service.waitForIdle(jobId);
      expect(service.getJob(jobId).job.status).toBe("awaiting_plan_approval");
      service.approveJobPlan({ jobId });
      await service.waitForIdle(jobId);
      expect(service.getJob(jobId).job.status).toBe("awaiting_approval");
      service.decideApproval({ jobId, approved: true });
      service.sendMessage({ jobId, text: "Só acompanhar" });
      await service.waitForIdle(jobId);
      const final = service.getJob(jobId);
      expect(final.job.status).toBe("completed");
      expect(final.approvals).toHaveLength(1);
      expect(final.testResults.length).toBeGreaterThan(0);
    } finally {
      await service.dispose();
    }
  });

  it("isola projetos diferentes e mantém histórico independente para trabalhos na mesma pasta", async () => {
    const env = createTempWorkspace();
    const service = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 5 }),
    });

    try {
      const glintJob1 = service.createJob();
      await service.setJobFolder({ jobId: glintJob1.job.id, folderPath: env.glintFolder });
      service.sendMessage({ jobId: glintJob1.job.id, text: "Corrigir exportação de relatórios do Glint" });
      await service.confirmJobStart({ jobId: glintJob1.job.id });
      await service.waitForIdle(glintJob1.job.id);

      const glintJob2 = service.createJob();
      await service.setJobFolder({ jobId: glintJob2.job.id, folderPath: env.glintFolder });
      service.sendMessage({ jobId: glintJob2.job.id, text: "Adicionar filtro de período no painel do Glint" });
      await service.confirmJobStart({ jobId: glintJob2.job.id });
      await service.waitForIdle(glintJob2.job.id);

      const natContJob = service.createJob();
      await service.setJobFolder({ jobId: natContJob.job.id, folderPath: env.natContFolder });
      service.sendMessage({ jobId: natContJob.job.id, text: "Validar lançamentos fiscais no NatCont" });
      await service.confirmJobStart({ jobId: natContJob.job.id });
      await service.waitForIdle(natContJob.job.id);

      const workspace = service.getWorkspace();
      expect(workspace.projects).toHaveLength(2);

      const glintProject = workspace.projects.find((project) => project.name === "sample-glint");
      const natContProject = workspace.projects.find((project) => project.name === "sample-natcont");
      expect(glintProject?.jobCount).toBe(2);
      expect(natContProject?.jobCount).toBe(1);

      const glintJobs = service.listJobs({ projectId: glintProject?.id });
      const natContJobs = service.listJobs({ projectId: natContProject?.id });
      expect(glintJobs.map((item) => item.id).sort()).toEqual([glintJob1.job.id, glintJob2.job.id].sort());
      expect(natContJobs.map((item) => item.id)).toEqual([natContJob.job.id]);

      const detail1 = service.getJob(glintJob1.job.id);
      const detail2 = service.getJob(glintJob2.job.id);
      const detailNat = service.getJob(natContJob.job.id);

      expect(detail1.job.projectId).toBe(detail2.job.projectId);
      expect(detail1.job.projectId).not.toBe(detailNat.job.projectId);
      expect(detail1.timeline.every((event) => event.jobId === glintJob1.job.id)).toBe(true);
      expect(detail2.timeline.every((event) => event.jobId === glintJob2.job.id)).toBe(true);
      expect(detail1.timeline.some((event) => event.body.includes("filtro de período"))).toBe(false);
      expect(detail2.timeline.some((event) => event.body.includes("exportação de relatórios"))).toBe(false);
      expect(detailNat.timeline.some((event) => event.body.includes("Glint"))).toBe(false);
    } finally {
      await service.dispose();
    }
  });

  it("mantém o fluxo pausado antes do início até receber tarefa, pasta e confirmação explícita", async () => {
    const env = createTempWorkspace();
    const service = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 5 }),
    });

    try {
      const created = service.createJob();
      expect(created.job.status).toBe("awaiting_intake");
      expect(created.job.roleAssignments).toEqual(DEFAULT_JOB_ROLE_ASSIGNMENTS);
      expect(created.stageRuns).toHaveLength(0);
      expect(created.timeline[0]?.actor).toBe("codex");
      expect(created.timeline[0]?.body).toContain("pasta local");

      await expect(service.confirmJobStart({ jobId: created.job.id })).rejects.toThrow();
      expect(service.getJob(created.job.id).stageRuns).toHaveLength(0);

      const afterTask = service.sendMessage({
        jobId: created.job.id,
        text: "Refatorar cálculo de saldo mensal",
      });
      expect(afterTask.job.status).toBe("awaiting_intake");
      expect(afterTask.stageRuns).toHaveLength(0);

      await expect(service.confirmJobStart({ jobId: created.job.id })).rejects.toThrow();

      const afterFolder = await service.setJobFolder({
        jobId: created.job.id,
        folderPath: env.natContFolder,
      });
      expect(afterFolder.job.status).toBe("awaiting_confirmation");
      expect(afterFolder.stageRuns).toHaveLength(0);

      await service.confirmJobStart({ jobId: created.job.id });
      await service.waitForIdle(created.job.id);
      expect(service.getJob(created.job.id).job.status).toBe("awaiting_plan_approval");
      service.approveJobPlan({ jobId: created.job.id });
      await service.waitForIdle(created.job.id);

      const afterConfirm = service.getJob(created.job.id);
      expect(afterConfirm.job.confirmedAt).not.toBeNull();
      expect(afterConfirm.job.status).toBe("awaiting_approval");
      expect(afterConfirm.stageRuns.map((run) => run.stage)).toEqual([
        "gpt_plan",
        "claude_implement",
        "antigravity_review",
        "gpt_evaluate",
      ]);
    } finally {
      await service.dispose();
    }
  });

  it("retoma trabalhos após fechar e reabrir preservando etapa interrompida e agentes personalizados", async () => {
    const env = createTempWorkspace();
    let implementStartedResolve!: () => void;
    const implementStarted = new Promise<void>((resolve) => {
      implementStartedResolve = resolve;
    });

    const customRoles = {
      plan: "claude" as const,
      implement: "codex" as const,
      review: "claude" as const,
      evaluate: "antigravity" as const,
    };

    const baseExecutor = new LocalSandboxStageExecutor({ stepDelayMs: 5 });
    const pausingExecutor: JobStageExecutor = {
      getProviderAvailability: () => baseExecutor.getProviderAvailability(),
      runGptPlan: (ctx) => baseExecutor.runGptPlan(ctx),
      runClaudeImplement: (ctx: JobStageContext) =>
        new Promise((_resolve, reject) => {
          implementStartedResolve();
          ctx.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        }),
      runAntigravityReview: (ctx) => baseExecutor.runAntigravityReview(ctx),
      runGptEvaluate: (ctx) => baseExecutor.runGptEvaluate(ctx),
    };

    const instance1 = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: baseExecutor,
    });

    const preStartJob = instance1.createJob();
    await instance1.setJobFolder({ jobId: preStartJob.job.id, folderPath: env.glintFolder });
    instance1.sendMessage({ jobId: preStartJob.job.id, text: "Trabalho pausado antes do início" });

    const awaitingApprovalJob = instance1.createJob();
    await instance1.setJobFolder({ jobId: awaitingApprovalJob.job.id, folderPath: env.natContFolder });
    await instance1.confirmJobStart({
      jobId: awaitingApprovalJob.job.id,
      taskDescription: "Trabalho pronto aguardando aprovação",
    });
    await instance1.waitForIdle(awaitingApprovalJob.job.id);
    instance1.approveJobPlan({ jobId: awaitingApprovalJob.job.id });
    await instance1.waitForIdle(awaitingApprovalJob.job.id);
    await instance1.dispose();

    const instanceMidRun = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: pausingExecutor,
    });
    const midRunJob = instanceMidRun.createJob({ roleAssignments: customRoles });
    await instanceMidRun.setJobFolder({ jobId: midRunJob.job.id, folderPath: env.glintFolder });
    await instanceMidRun.confirmJobStart({
      jobId: midRunJob.job.id,
      taskDescription: "Trabalho interrompido durante a implementação",
    });
    await instanceMidRun.waitForIdle(midRunJob.job.id);
    instanceMidRun.approveJobPlan({ jobId: midRunJob.job.id });
    await implementStarted;
    await instanceMidRun.dispose();

    const instance2 = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 5 }),
    });

    try {
      const recovered = instance2.recoverOnBoot();
      expect(recovered.map((item) => item.id)).toEqual([midRunJob.job.id]);

      expect(instance2.getJob(preStartJob.job.id).job.status).toBe("awaiting_confirmation");
      expect(instance2.getJob(awaitingApprovalJob.job.id).job.status).toBe("awaiting_approval");

      const pausedDetail = instance2.getJob(midRunJob.job.id);
      expect(pausedDetail.job.status).toBe("paused_interrupted");
      expect(pausedDetail.job.interruptedStage).toBe("claude_implement");
      expect(pausedDetail.job.roleAssignments).toEqual(customRoles);
      expect(pausedDetail.timeline.some((event) => event.kind === "stage_interrupted")).toBe(true);

      instance2.resumeJob(midRunJob.job.id);
      await instance2.waitForIdle(midRunJob.job.id);

      const resumedDetail = instance2.getJob(midRunJob.job.id);
      expect(resumedDetail.job.status).toBe("awaiting_approval");
      expect(
        resumedDetail.stageRuns.filter((run) => run.stage === "gpt_plan" && run.status === "completed"),
      ).toHaveLength(1);
      expect(
        resumedDetail.stageRuns.find((run) => run.stage === "claude_implement" && run.status === "completed")?.actor,
      ).toBe("codex");
      expect(
        resumedDetail.stageRuns.find((run) => run.stage === "antigravity_review" && run.status === "completed")?.actor,
      ).toBe("claude");
      expect(
        resumedDetail.stageRuns.find((run) => run.stage === "gpt_evaluate" && run.status === "completed")?.actor,
      ).toBe("antigravity");
      expect(resumedDetail.reviews.at(-1)?.reviewer).toBe("claude");
      expect(resumedDetail.approvals[0]?.requestedBy).toBe("antigravity");
    } finally {
      await instance2.dispose();
    }
  });

  it("executa ciclo de correção usando os agentes escolhidos e conclui somente com aprovação final", async () => {
    const env = createTempWorkspace();
    const service = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({
        stepDelayMs: 5,
        simulateReviewFindingOnRound: 1,
      }),
    });

    try {
      const customRoles = {
        plan: "antigravity" as const,
        implement: "codex" as const,
        review: "claude" as const,
        evaluate: "antigravity" as const,
      };
      const created = service.createJob();
      service.setJobRoleAssignments({ jobId: created.job.id, roleAssignments: customRoles });
      await service.setJobFolder({ jobId: created.job.id, folderPath: env.glintFolder });
      await service.confirmJobStart({
        jobId: created.job.id,
        taskDescription: "Implementar validação de importação com testes",
      });
      await service.waitForIdle(created.job.id);
      service.approveJobPlan({ jobId: created.job.id });
      await service.waitForIdle(created.job.id);

      const awaiting = service.getJob(created.job.id);
      expect(awaiting.job.status).toBe("awaiting_approval");
      expect(awaiting.job.revisionRound).toBe(2);
      expect(awaiting.stageRuns.map((run) => `${run.stage}:${run.actor}:r${run.round}`)).toEqual([
        "gpt_plan:antigravity:r1",
        "claude_implement:codex:r1",
        "antigravity_review:claude:r1",
        "gpt_evaluate:antigravity:r1",
        "claude_implement:codex:r2",
        "antigravity_review:claude:r2",
        "gpt_evaluate:antigravity:r2",
      ]);
      expect(awaiting.reviews.map((review) => `${review.reviewer}:${review.verdict}`)).toEqual([
        "claude:changes_requested",
        "claude:approved",
      ]);

      service.decideApproval({
        jobId: created.job.id,
        approved: false,
        note: "Ajustar mensagem de erro antes de aprovar",
      });
      await service.waitForIdle(created.job.id);

      const afterAdjustments = service.getJob(created.job.id);
      expect(afterAdjustments.job.status).toBe("awaiting_approval");
      expect(afterAdjustments.job.revisionRound).toBe(3);
      expect(afterAdjustments.stageRuns.at(-1)?.actor).toBe("antigravity");

      const approved = service.decideApproval({
        jobId: created.job.id,
        approved: true,
        note: "Aprovado por Arthur",
      });
      expect(approved.job.status).toBe("approved");
      expect(approved.job.completedAt).not.toBeNull();
      expect(
        approved.approvals.some((entry) => entry.status === "approved" && entry.decisionNote === "Aprovado por Arthur"),
      ).toBe(true);
    } finally {
      await service.dispose();
    }
  });

  it("salva snapshot de agentes por trabalho sem alterar trabalhos antigos quando o padrão global muda", async () => {
    const env = createTempWorkspace();
    const service = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 5 }),
    });

    const oldJob = service.createJob();
    await service.setJobFolder({ jobId: oldJob.job.id, folderPath: env.glintFolder });
    await service.confirmJobStart({ jobId: oldJob.job.id, taskDescription: "Trabalho com padrão original" });
    await service.waitForIdle(oldJob.job.id);

    const newDefaults = {
      plan: "claude" as const,
      implement: "antigravity" as const,
      review: "codex" as const,
      evaluate: "claude" as const,
    };
    service.setDefaultRoleAssignments(newDefaults);

    const newJob = service.createJob();
    expect(newJob.job.roleAssignments).toEqual(newDefaults);
    expect(service.getJob(oldJob.job.id).job.roleAssignments).toEqual(DEFAULT_JOB_ROLE_ASSIGNMENTS);
    await service.dispose();

    const reopened = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 5 }),
    });
    try {
      expect(reopened.getDefaultRoleAssignments()).toEqual(newDefaults);
      expect(reopened.getJob(oldJob.job.id).job.roleAssignments).toEqual(DEFAULT_JOB_ROLE_ASSIGNMENTS);
      expect(reopened.getJob(newJob.job.id).job.roleAssignments).toEqual(newDefaults);
    } finally {
      await reopened.dispose();
    }
  });

  it("impede o início quando um provedor escolhido está indisponível e libera após troca", async () => {
    const env = createTempWorkspace();
    const service = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({
        stepDelayMs: 5,
        unavailableProviders: ["antigravity"],
      }),
    });

    try {
      const created = service.createJob();
      await service.setJobFolder({ jobId: created.job.id, folderPath: env.glintFolder });
      service.sendMessage({ jobId: created.job.id, text: "Testar bloqueio de provedor indisponível" });

      await expect(service.confirmJobStart({ jobId: created.job.id })).rejects.toThrow(/indisponível/iu);
      expect(service.getJob(created.job.id).stageRuns).toHaveLength(0);
      expect(service.getJob(created.job.id).job.status).toBe("awaiting_confirmation");

      service.setJobRoleAssignments({
        jobId: created.job.id,
        roleAssignments: {
          plan: "codex",
          implement: "claude",
          review: "claude",
          evaluate: "codex",
        },
      });

      await service.confirmJobStart({ jobId: created.job.id });
      await service.waitForIdle(created.job.id);
      expect(service.getJob(created.job.id).job.status).toBe("awaiting_plan_approval");
      service.approveJobPlan({ jobId: created.job.id });
      await service.waitForIdle(created.job.id);

      const done = service.getJob(created.job.id);
      expect(done.job.status).toBe("awaiting_approval");
      expect(done.reviews[0]?.reviewer).toBe("claude");
    } finally {
      await service.dispose();
    }
  });

  it("recusa pastas protegidas ou inexistentes", async () => {
    const env = createTempWorkspace();
    const service = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 5 }),
    });

    try {
      const created = service.createJob();
      await expect(service.setJobFolder({ jobId: created.job.id, folderPath: env.protectedDir })).rejects.toThrow();
      await expect(
        service.setJobFolder({ jobId: created.job.id, folderPath: join(env.root, "nao-existe") }),
      ).rejects.toThrow();
    } finally {
      await service.dispose();
    }
  });

  it("salva repositório GitHub privado por projeto, herda nos trabalhos e executa publicação segura após aprovação", async () => {
    const env = createTempWorkspace();
    const service = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 5 }),
    });

    try {
      const first = service.createJob();
      await service.setJobFolder({ jobId: first.job.id, folderPath: env.glintFolder });
      const projectId = service.getJob(first.job.id).job.projectId;
      if (!projectId) throw new Error("Projeto de teste não encontrado");

      const updatedProject = service.setProjectGitHubRepo({
        projectId,
        repoFullName: "Benfic4rthur/glint-private",
        repoPrivate: true,
      });
      expect(updatedProject.githubRepoFullName).toBe("Benfic4rthur/glint-private");
      expect(updatedProject.githubRepoPrivate).toBe(true);

      const inherited = service.createJob({ projectId });
      expect(inherited.job.githubRepoFullName).toBe("Benfic4rthur/glint-private");
      expect(inherited.job.githubRepoPrivate).toBe(true);

      await service.confirmJobStart({
        jobId: inherited.job.id,
        taskDescription: "Implementar módulo e preparar envio ao GitHub",
      });
      await service.waitForIdle(inherited.job.id);
      service.approveJobPlan({ jobId: inherited.job.id });
      await service.waitForIdle(inherited.job.id);

      const approved = service.decideApproval({
        jobId: inherited.job.id,
        approved: true,
        note: "Pode subir da melhor forma",
        publishToGitHub: true,
      });
      expect(approved.job.status).toBe("approved");
      expect(approved.job.githubPublishStatus).toBe("publishing");

      await service.waitForIdle(inherited.job.id);

      const published = service.getJob(inherited.job.id);
      expect(published.job.githubPublishStatus).toBe("published");
      expect(published.job.githubPublishSummary).toContain("Benfic4rthur/glint-private");
      expect(
        published.timeline.some((evt) => evt.kind === "stage_completed" && evt.title.includes("Publicado no GitHub")),
      ).toBe(true);
    } finally {
      await service.dispose();
    }
  });

  it("exige o instalador em Arquivos de Programas e mantém o ZIP para instalações do usuário", () => {
    const repo = "Benfic4rthur/react-bot";
    const base = "https://github.com/Benfic4rthur/react-bot/releases/download/v0.91.5/";
    const assets = ["TunaBot-Update-0.91.5-x64.zip", "TunaBot-Setup-0.91.5-x64.exe"].map((name) => ({
      name,
      browser_download_url: base + name,
    }));
    const machine = "C:/Program Files/TunaBot/TunaBot.exe";
    expect(pickWindowsReleaseAsset(assets, repo, machine)?.kind).toBe("installer");
    expect(pickWindowsReleaseAsset(assets.slice(0, 1), repo, machine)).toBeNull();
    expect(pickWindowsReleaseAsset(assets, repo, "C:/Users/test/TunaBot.exe")?.kind).toBe("zip");
  });

  it("aceita a versão TunaBot publicada no repositório renomeado", () => {
    const base = "https://github.com/Benfic4rthur/tunabot/releases/download/v0.92.0";
    const assets = [
      { name: "TunaBot-Update-0.92.0-x64.zip", browser_download_url: `${base}/TunaBot-Update-0.92.0-x64.zip` },
      { name: "TunaBot-Setup-0.92.0-x64.exe", browser_download_url: `${base}/TunaBot-Setup-0.92.0-x64.exe` },
    ];
    expect(
      pickWindowsReleaseAsset(assets, "Benfic4rthur/react-bot", "C:/Program Files/TunaBot/TunaBot.exe")?.asset.name,
    ).toBe("TunaBot-Setup-0.92.0-x64.exe");
    expect(pickWindowsReleaseAsset(assets, "Benfic4rthur/react-bot", "C:/Users/test/TunaBot.exe")?.asset.name).toBe(
      "TunaBot-Update-0.92.0-x64.zip",
    );
    expect(isTrustedGitHubDownloadUrl(`${base}/x.zip`, "Benfic4rthur/react-bot")).toBe(true);
    expect(
      isTrustedGitHubDownloadUrl(
        "https://github.com/outro/tunabot/releases/download/v1/x.zip",
        "Benfic4rthur/react-bot",
      ),
    ).toBe(false);
  });

  it("detecta nova versão no GitHub Releases, prioriza pacote .zip seguro e recusa URLs externas", async () => {
    expect(isVersionNewer("v0.91.2", "0.91.1")).toBe(true);
    expect(isVersionNewer("0.91.1", "0.91.1")).toBe(false);
    expect(isVersionNewer("0.90.9", "0.91.1")).toBe(false);
    expect(
      isTrustedGitHubDownloadUrl(
        "https://github.com/Benfic4rthur/react-bot/releases/download/v0.91.2/TunaBot-Update-0.91.2-x64.zip",
        "Benfic4rthur/react-bot",
      ),
    ).toBe(true);
    expect(isTrustedGitHubDownloadUrl("https://evil.example.com/TunaBot.exe", "Benfic4rthur/react-bot")).toBe(false);

    const picked = pickWindowsReleaseAsset(
      [
        {
          name: "TunaBot-Setup-0.91.2-x64.exe",
          browser_download_url:
            "https://github.com/Benfic4rthur/react-bot/releases/download/v0.91.2/TunaBot-Setup-0.91.2-x64.exe",
        },
        {
          name: "TunaBot-Update-0.91.2-x64.zip",
          browser_download_url:
            "https://github.com/Benfic4rthur/react-bot/releases/download/v0.91.2/TunaBot-Update-0.91.2-x64.zip",
        },
      ],
      "Benfic4rthur/react-bot",
    );
    expect(picked?.kind).toBe("zip");

    const fakeFetch = async () =>
      new Response(
        JSON.stringify({
          tag_name: "v0.91.2",
          name: "TunaBot v0.91.2",
          body: "Melhorias",
          html_url: "https://github.com/Benfic4rthur/react-bot/releases/tag/v0.91.2",
          assets: [
            {
              name: "TunaBot-Update-0.91.2-x64.zip",
              browser_download_url:
                "https://github.com/Benfic4rthur/react-bot/releases/download/v0.91.2/TunaBot-Update-0.91.2-x64.zip",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const updater = new TunaBotUpdater({
      currentVersion: "0.91.1",
      enabled: true,
      isPackaged: true,
      execPath: "C:\\Users\\test\\AppData\\Local\\Programs\\TunaBot\\TunaBot.exe",
      fetchImpl: Object.assign(fakeFetch, { preconnect: fetch.preconnect }),
    });
    const state = await updater.checkForUpdates();
    expect(state.phase).toBe("available");
    expect(state.latestVersion).toBe("0.91.2");
    expect(state.assetKind).toBe("zip");
    updater.dispose();
  });

  it("cria projeto de manutenção sem tarefa inicial e salva modelo/esforço por projeto herdado por novos trabalhos", async () => {
    const env = createTempWorkspace();
    const service = new JobService({
      dbPath: env.dbPath,
      protectedRoots: [env.protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 5 }),
    });

    try {
      const maint = service.createJob({ jobKind: "maintenance" });
      await service.setJobFolder({ jobId: maint.job.id, folderPath: env.glintFolder });
      const opened = await service.confirmJobStart({
        jobId: maint.job.id,
        jobKind: "maintenance",
      });
      expect(opened.job.status).toBe("completed");
      expect(opened.job.jobKind).toBe("maintenance");
      expect(opened.job.title).toBe("Manutenção sample-glint");
      expect(opened.stageRuns).toHaveLength(0);

      const projectId = opened.job.projectId;
      if (!projectId) throw new Error("Projeto não criado");

      const glintModels = cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS);
      glintModels.plan = { model: "gpt-6.3-astra", reasoningEffort: "high" };
      service.setProjectAgentConfig({
        projectId,
        roleAssignments: DEFAULT_JOB_ROLE_ASSIGNMENTS,
        roleModelConfigs: glintModels,
      });

      const globalModels = cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS);
      globalModels.plan = { model: "gpt-6.1-sol", reasoningEffort: "low" };
      service.setDefaultRoleModelConfigs(globalModels);

      const inheritedGlint = service.createJob({ projectId });
      expect(inheritedGlint.job.roleModelConfigs.plan).toEqual({ model: "gpt-6.3-astra", reasoningEffort: "high" });

      const natContJob = service.createJob();
      expect(natContJob.job.roleModelConfigs.plan).toEqual({ model: "gpt-6.1-sol", reasoningEffort: "low" });
      expect(service.getJob(maint.job.id).job.roleModelConfigs.plan).toEqual({
        model: null,
        reasoningEffort: "medium",
      });

      service.sendMessage({ jobId: maint.job.id, text: "Só acompanhar" });
      await service.waitForIdle(maint.job.id);
      expect(service.getJob(maint.job.id).job.status).toBe("completed");
    } finally {
      await service.dispose();
    }
  });

  it("interpreta NADA A FAZER após texto introdutório, em negrito ou inline e ignora dentro de bloco de código", () => {
    const withPreamble = parseNothingToDoReply(
      "Vou conferir a versão registrada.\n\nNADA A FAZER\nA última versão local é a v0.3.227.",
    );
    expect(withPreamble).toEqual({
      nothingToDo: true,
      body: "A última versão local é a v0.3.227.",
    });

    const bold = parseNothingToDoReply("**NADA A FAZER**\nTudo certo.");
    expect(bold).toEqual({ nothingToDo: true, body: "Tudo certo." });

    const inline = parseNothingToDoReply("NADA A FAZER: Apenas leitura concluída.");
    expect(inline).toEqual({ nothingToDo: true, body: "Apenas leitura concluída." });

    const insideFence = parseNothingToDoReply("```text\nNADA A FAZER\n```\nPlano real de edição.");
    expect(insideFence.nothingToDo).toBe(false);
    expect(startsWithNothingToDoMarker("```text\nNADA A FAZER\n```")).toBe(false);
  });

  it("permite dispensar um plano pendente com dismissJobPlan sem iniciar implementação", async () => {
    const { dbPath, protectedDir, glintFolder } = createTempWorkspace();
    const service = new JobService({
      dbPath,
      protectedRoots: [protectedDir],
      sandboxExecutor: new LocalSandboxStageExecutor({ stepDelayMs: 5 }),
    });
    try {
      const created = service.createJob();
      await service.confirmJobStart({
        jobId: created.job.id,
        folderPath: glintFolder,
        taskDescription: "Ajustar README se necessário",
      });
      await service.waitForIdle(created.job.id);
      expect(service.getJob(created.job.id).job.status).toBe("awaiting_plan_approval");

      const dismissed = service.dismissJobPlan(created.job.id);
      expect(dismissed.job.status).toBe("completed");
      expect(dismissed.job.currentStage).toBeNull();
      expect(dismissed.stageRuns.some((run) => run.stage === "claude_implement")).toBe(false);
      expect(dismissed.timeline.some((evt) => evt.metadata.planDismissed === true)).toBe(true);
    } finally {
      await service.dispose();
    }
  });

  it("interpreta decisão e justificativa de escalonamento da revisão no texto do avaliador", () => {
    expect(
      parseReviewEscalationDecision(
        "Decisão: Solicitar correções\nEscalonamento da revisão: Aumentar\nJustificativa do escalonamento: Falha de segurança recorrente na autenticação.",
      ),
    ).toEqual({
      escalateReviewEffort: true,
      justification: "Falha de segurança recorrente na autenticação.",
    });

    expect(
      parseReviewEscalationDecision(
        "Decisão: Solicitar correções\nEscalonamento da revisão: Manter\nJustificativa do escalonamento: Apenas ajuste cosmético trivial.",
      ),
    ).toEqual({
      escalateReviewEffort: false,
      justification: "Apenas ajuste cosmético trivial.",
    });
  });

  it("só sobe o esforço da implementação quando a avaliação escreve o motivo", () => {
    const reply = (decision: string, reason: string) =>
      `Decisão: Solicitar correções\nEscalonamento da revisão: Aumentar\nJustificativa do escalonamento: Risco alto.\n${decision}\n${reason}`;
    expect(
      parseImplementEffortReason(
        reply("**Escalonamento da implementação:** Aumentar", "Justificativa da implementação: Falhou duas vezes."),
      ),
    ).toBe("Falhou duas vezes.");
    expect(parseImplementEffortReason(reply("Escalonamento da implementação: Aumentar", ""))).toBeNull();
    expect(
      parseImplementEffortReason(
        reply("Escalonamento da implementação: Manter", "Justificativa da implementação: Foi bem."),
      ),
    ).toBeNull();
    expect(parseImplementEffortReason(reply("", ""))).toBeNull();
    expect(
      parseImplementKeepReason(
        reply("**Escalonamento da implementação:** Manter esforço", "Justificativa da implementação: Foi bem."),
      ),
    ).toBe("Foi bem.");
    expect(
      parseImplementKeepReason(
        reply("Escalonamento da implementação: Aumentar", "Justificativa da implementação: Falhou."),
      ),
    ).toBeNull();
    expect(parseImplementKeepReason(reply("Escalonamento da implementação: Manter", ""))).toBeNull();
    expect(parseReviewEscalationDecision(reply("Escalonamento da implementação: Manter", ""))).toEqual({
      escalateReviewEffort: true,
      justification: "Risco alto.",
    });
  });

  it("tira a reserva quando a tela pede Nenhuma e guarda o resto", async () => {
    const env = createTempWorkspace();
    const service = new JobService({ dbPath: env.dbPath });
    try {
      const jobId = service.createJob().job.id;
      const save = (patch: Partial<JobRoleModelConfig>) => {
        const { roleModelConfigs } = service.getJob(jobId).job;
        const sent = {
          jobId,
          roleModelConfigs: { ...roleModelConfigs, implement: { ...roleModelConfigs.implement, ...patch } },
        };
        return service.setJobRoleModelConfigs(parseSetJobRoleModelConfigsInput(JSON.parse(JSON.stringify(sent)))).job
          .roleModelConfigs.implement;
      };
      expect(save({ fallbackProviderId: "antigravity", fallbackReasoningEffort: "high" }).fallbackProviderId).toBe(
        "antigravity",
      );
      const none = { fallbackProviderId: null, fallbackModel: null, fallbackReasoningEffort: null };
      expect(save(none).fallbackProviderId ?? null).toBeNull();
      expect(save({ reasoningEffort: "xhigh" })).toMatchObject({ reasoningEffort: "xhigh" });
      expect(service.getJob(jobId).job.roleModelConfigs.implement.fallbackProviderId ?? null).toBeNull();

      const defaults = service.getDefaultRoleModelConfigs();
      const withReserve = { ...defaults, implement: { ...defaults.implement, fallbackProviderId: "antigravity" } };
      service.setDefaultRoleModelConfigs(parseJobRoleModelConfigs(withReserve));
      const without = { ...withReserve, implement: { ...withReserve.implement, ...none } };
      expect(
        service.setDefaultRoleModelConfigs(parseJobRoleModelConfigs(without)).implement.fallbackProviderId ?? null,
      ).toBeNull();
    } finally {
      await service.dispose();
    }
  });

  it("guarda o esforço escolhido nas trocas entre principal e reserva", () => {
    const raised = raisedEffort(
      { model: null, reasoningEffort: "xhigh", fallbackProviderId: "antigravity", fallbackReasoningEffort: "high" },
      "claude",
      "claude",
      "xhigh",
      "max",
    );
    expect(raised.reasoningEffort).toBe("max");
    const swapped = {
      ...raised,
      reasoningEffort: "high" as const,
      fallbackProviderId: "claude" as const,
      fallbackReasoningEffort: "max" as const,
      primaryProviderId: "claude" as const,
      primaryReasoningEffort: "max" as const,
    };
    expect(chosenEffort(swapped, "antigravity")).toMatchObject({
      reasoningEffort: "high",
      fallbackReasoningEffort: "xhigh",
      primaryReasoningEffort: "xhigh",
    });
    const configs = { ...cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS), implement: raised };
    const saved = normalizeRoleModelConfigs(JSON.parse(JSON.stringify(configs)));
    expect(chosenEffort(saved.implement, "claude").reasoningEffort).toBe("xhigh");
    const agents = { ...DEFAULT_JOB_ROLE_ASSIGNMENTS, implement: "claude" as const };
    const save = (implement: typeof raised) => keepChosenEfforts(configs, { ...configs, implement }, agents);
    const edited = save({ ...raised, reasoningEffort: "high" });
    expect(chosenEffort(edited.implement, "claude").reasoningEffort).toBe("high");
    const modelOnly = save({ ...raised, model: "claude-opus" });
    expect(chosenEffort(modelOnly.implement, "claude").reasoningEffort).toBe("xhigh");
    const reserveOnly = save({ ...raised, fallbackProviderId: "codex", fallbackReasoningEffort: "low" });
    expect(chosenEffort(reserveOnly.implement, "claude")).toMatchObject({
      reasoningEffort: "xhigh",
      fallbackReasoningEffort: "low",
    });
  });

  it("deixa valer a reserva escolhida enquanto a reserva anterior cobria o papel", () => {
    const covered = {
      model: null,
      reasoningEffort: "high" as const,
      fallbackProviderId: "antigravity" as const,
      primaryProviderId: "antigravity" as const,
    };
    const configs = { ...cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS), review: covered };
    const agents = { ...DEFAULT_JOB_ROLE_ASSIGNMENTS, review: "codex" as const };
    const save = (review: JobRoleModelConfig) => keepChosenEfforts(configs, { ...configs, review }, agents).review;
    const chosen = save({ ...covered, fallbackProviderId: "claude", fallbackModel: "claude-opus-5-5" });
    expect(chosen.fallbackProviderId).toBe("claude");
    expect(chosen.primaryProviderId ?? null).toBeNull();
    expect(save({ ...covered, reasoningEffort: "low" }).primaryProviderId).toBe("antigravity");
  });

  it("calcula próximo nível de esforço respeitando dinamicamente os níveis suportados pelo modelo", () => {
    expect(nextSupportedReasoningEffort("low", ["low", "medium", "high"])).toBe("medium");
    expect(nextSupportedReasoningEffort("medium", ["low", "medium", "high", "xhigh"])).toBe("high");
    expect(nextSupportedReasoningEffort("low", ["low", "high", "max"])).toBe("high");
    expect(nextSupportedReasoningEffort("high", ["low", "medium", "high"])).toBeNull();
    expect(nextSupportedReasoningEffort("xhigh", ["low", "medium", "high", "xhigh"])).toBeNull();
    expect(nextSupportedReasoningEffort("medium", [])).toBe("high");
  });

  it("escalona a revisão em problemas críticos e a implementação só com motivo, respeita níveis do modelo, registra logs e não altera padrões de novos trabalhos", async () => {
    const { dbPath, protectedDir, glintFolder } = createTempWorkspace();
    const seenEfforts: Array<{ role: string; round: number; effort: string | null }> = [];
    const customExecutor: JobStageExecutor = {
      getProviderAvailability: () => [
        {
          role: "gpt",
          providerId: "codex",
          label: "GPT (Codex)",
          available: true,
          reason: null,
          models: [
            {
              provider: "codex",
              id: "gpt-test",
              name: "GPT Test",
              defaultReasoningEffort: "medium",
              supportedReasoningEfforts: ["low", "medium", "high"],
            },
          ],
        },
        {
          role: "claude",
          providerId: "claude",
          label: "Claude",
          available: true,
          reason: null,
          models: [
            {
              provider: "claude",
              id: "claude-test",
              name: "Claude Test",
              defaultReasoningEffort: "medium",
              supportedReasoningEfforts: ["low", "medium", "high"],
            },
          ],
        },
        {
          role: "antigravity",
          providerId: "antigravity",
          label: "Antigravity",
          available: true,
          reason: null,
          models: [
            {
              provider: "antigravity",
              id: "ag-custom",
              name: "AG Custom",
              defaultReasoningEffort: "low",
              supportedReasoningEfforts: ["low", "high", "max"],
            },
          ],
        },
      ],
      async runGptPlan(ctx) {
        seenEfforts.push({ role: "plan", round: ctx.round, effort: ctx.reasoningEffort });
        return {
          summary: "Plano pronto",
          planMarkdown: "Plano de teste",
          inspectedFiles: [],
          targetFiles: ["src/auth.ts"],
          nothingToDo: false,
        };
      },
      async runClaudeImplement(ctx) {
        seenEfforts.push({ role: "implement", round: ctx.round, effort: ctx.reasoningEffort });
        return {
          summary: "Implementado",
          changedFiles: [],
          testResult: {
            command: "test",
            status: "passed",
            passedCount: 1,
            failedCount: 0,
            durationMs: 10,
            output: "ok",
          },
        };
      },
      async runAntigravityReview(ctx) {
        seenEfforts.push({ role: "review", round: ctx.round, effort: ctx.reasoningEffort });
        return {
          verdict: ctx.round < 3 ? "changes_requested" : "approved",
          summary: ctx.round < 3 ? "Risco de segurança crítico" : "Aprovado",
          findings:
            ctx.round < 3
              ? [
                  {
                    id: `f_${ctx.round}`,
                    severity: "blocking",
                    filePath: "src/auth.ts",
                    title: "Risco crítico",
                    description: "Validação ausente",
                  },
                ]
              : [],
          regressionsChecked: ["segurança"],
        };
      },
      async runGptEvaluate(ctx) {
        seenEfforts.push({ role: "evaluate", round: ctx.round, effort: ctx.reasoningEffort });
        if (ctx.round === 1) {
          return {
            decision: "request_corrections",
            summary: "Risco crítico encontrado",
            correctionPrompt: "Corrigir validação de segurança",
            approvalTitle: "",
            approvalSummary: "",
            escalateReviewEffort: true,
            escalationJustification: "Vulnerabilidade crítica na autenticação exige auditoria mais profunda.",
            implementEffortReason: "A validação falhou por raciocínio incompleto.",
          };
        }
        if (ctx.round === 2) {
          return {
            decision: "request_corrections",
            summary: "Ajuste menor restante",
            correctionPrompt: "Ajustar mensagem de erro",
            approvalTitle: "",
            approvalSummary: "",
            escalateReviewEffort: false,
            escalationJustification: "Pendência cosmética trivial na rodada 2.",
          };
        }
        return {
          decision: "ready_for_approval",
          summary: "Aprovado",
          correctionPrompt: null,
          approvalTitle: "Aprovar",
          approvalSummary: "Tudo certo",
        };
      },
    };

    const service = new JobService({
      dbPath,
      protectedRoots: [protectedDir],
      sandboxExecutor: customExecutor,
      maxRevisionRounds: 3,
    });
    try {
      const initialModels = cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS);
      initialModels.plan = { model: "gpt-test", reasoningEffort: "low" };
      initialModels.implement = { model: "claude-test", reasoningEffort: "low" };
      initialModels.review = { model: "ag-custom", reasoningEffort: "low" };
      initialModels.evaluate = { model: "gpt-test", reasoningEffort: "low" };
      service.setDefaultRoleModelConfigs(initialModels);

      const created = service.createJob();
      await service.confirmJobStart({
        jobId: created.job.id,
        folderPath: glintFolder,
        taskDescription: "Hardening de autenticação",
      });
      await service.waitForIdle(created.job.id);
      service.approveJobPlan({ jobId: created.job.id });
      await service.waitForIdle(created.job.id);

      // Rodada 1 respeita exatamente a configuração do usuário (low)
      expect(seenEfforts.filter((e) => e.role === "review")).toEqual([
        { role: "review", round: 1, effort: "low" },
        // Rodada 2 salta de low -> high (modelo ag-custom não tem medium!)
        { role: "review", round: 2, effort: "high" },
        // Rodada 3 mantém high (achado trivial na avaliação da rodada 2)
        { role: "review", round: 3, effort: "high" },
      ]);

      expect(
        seenEfforts.filter((e) => e.role !== "review" && e.role !== "implement").every((e) => e.effort === "low"),
      ).toBe(true);
      const implementEfforts = seenEfforts.filter((e) => e.role === "implement").map((e) => e.effort);
      expect(implementEfforts[0]).toBe("low");
      expect(implementEfforts[1]).not.toBe("low");
      expect(implementEfforts[2]).toBe("low");

      // Logs de escalonamento gravados na timeline com nível anterior, novo nível, rodada e justificativa
      const detail = service.getJob(created.job.id);
      const escalationLogs = detail.timeline.filter(
        (evt) => evt.metadata.reviewEffortEscalation !== undefined && evt.kind === "system_notice",
      );
      expect(escalationLogs).toHaveLength(2);
      expect(escalationLogs[0]?.metadata.reviewEffortEscalation).toMatchObject({
        applied: true,
        reason: "escalated",
        previousEffort: "low",
        nextEffort: "high",
        round: 2,
        reviewerModel: "ag-custom",
        justification: "Vulnerabilidade crítica na autenticação exige auditoria mais profunda.",
      });
      expect(escalationLogs[1]?.metadata.reviewEffortEscalation).toMatchObject({
        applied: false,
        reason: "kept_trivial",
        previousEffort: "high",
        nextEffort: "high",
        round: 3,
      });

      expect(escalationLogs[0]?.body).toContain("Motivo: A validação falhou por raciocínio incompleto.");
      expect(escalationLogs[1]?.body).toContain("volta ao esforço que você escolheu");

      // Pedido novo no mesmo trabalho volta ao esforço escolhido, também na revisão
      expect(detail.job.roleModelConfigs.review.reasoningEffort).toBe("high");
      service.decideApproval({ jobId: created.job.id, approved: true });
      const followUp = service.sendMessage({ jobId: created.job.id, text: "Agora outra coisa" });
      expect(followUp.job.roleModelConfigs.review.reasoningEffort).toBe("low");
      expect(followUp.job.roleModelConfigs.implement.reasoningEffort).toBe("low");
      await service.waitForIdle(created.job.id);

      // Novo trabalho volta a usar os padrões do usuário (low)
      const secondJob = service.createJob();
      expect(secondJob.job.roleModelConfigs.review.reasoningEffort).toBe("low");
      expect(service.getDefaultRoleModelConfigs().review.reasoningEffort).toBe("low");
    } finally {
      await service.dispose();
    }
  });

  it("respeita configuração desabilitada e prioridade de alteração manual na revisão", async () => {
    const { dbPath, protectedDir, glintFolder } = createTempWorkspace();
    const reviewEfforts: Array<{ round: number; effort: string | null }> = [];
    const executor: JobStageExecutor = {
      getProviderAvailability: () => [
        { role: "gpt", providerId: "codex", label: "GPT (Codex)", available: true, reason: null, models: [] },
        { role: "claude", providerId: "claude", label: "Claude", available: true, reason: null, models: [] },
        {
          role: "antigravity",
          providerId: "antigravity",
          label: "Antigravity",
          available: true,
          reason: null,
          models: [],
        },
      ],
      async runGptPlan() {
        return { summary: "ok", planMarkdown: "plano", inspectedFiles: [], targetFiles: [], nothingToDo: false };
      },
      async runClaudeImplement() {
        return {
          summary: "ok",
          changedFiles: [],
          testResult: {
            command: "test",
            status: "passed",
            passedCount: 1,
            failedCount: 0,
            durationMs: 5,
            output: "ok",
          },
        };
      },
      async runAntigravityReview(ctx) {
        reviewEfforts.push({ round: ctx.round, effort: ctx.reasoningEffort });
        return {
          verdict: ctx.round === 1 ? "changes_requested" : "approved",
          summary: "revisão",
          findings:
            ctx.round === 1
              ? [{ id: "f1", severity: "blocking", filePath: "a.ts", title: "Crítico", description: "bug" }]
              : [],
          regressionsChecked: [],
        };
      },
      async runGptEvaluate(ctx) {
        if (ctx.round === 1) {
          return {
            decision: "request_corrections",
            summary: "corrigir",
            correctionPrompt: "corrigir",
            approvalTitle: "",
            approvalSummary: "",
            escalateReviewEffort: true,
            escalationJustification: "Problema crítico.",
          };
        }
        return {
          decision: "ready_for_approval",
          summary: "pronto",
          correctionPrompt: null,
          approvalTitle: "Aprovar",
          approvalSummary: "ok",
        };
      },
    };

    const service = new JobService({ dbPath, protectedRoots: [protectedDir], sandboxExecutor: executor });
    try {
      // 1. Configuração desabilitada impede escalonamento
      expect(service.setAutoEscalateReviewEffort(false)).toBe(false);
      const jobDisabled = service.createJob();
      await service.confirmJobStart({
        jobId: jobDisabled.job.id,
        folderPath: glintFolder,
        taskDescription: "Teste desabilitado",
      });
      await service.waitForIdle(jobDisabled.job.id);
      service.approveJobPlan({ jobId: jobDisabled.job.id });
      await service.waitForIdle(jobDisabled.job.id);
      expect(reviewEfforts).toEqual([
        { round: 1, effort: "medium" },
        { round: 2, effort: "medium" },
      ]);
      const disabledLog = service
        .getJob(jobDisabled.job.id)
        .timeline.find((evt) => evt.kind === "system_notice" && evt.metadata.reviewEffortEscalation);
      expect(disabledLog?.metadata.reviewEffortEscalation).toMatchObject({ applied: false, reason: "disabled" });

      // 2. Habilitado: o aumento parte do esforço escolhido à mão
      reviewEfforts.length = 0;
      expect(service.setAutoEscalateReviewEffort(true)).toBe(true);
      const jobManual = service.createJob();
      await service.confirmJobStart({
        jobId: jobManual.job.id,
        folderPath: glintFolder,
        taskDescription: "Teste manual",
      });
      await service.waitForIdle(jobManual.job.id);

      const manualModels = cloneRoleModelConfigs(service.getJob(jobManual.job.id).job.roleModelConfigs);
      manualModels.review = { model: null, reasoningEffort: "low" };
      service.setJobRoleModelConfigs({ jobId: jobManual.job.id, roleModelConfigs: manualModels });

      service.approveJobPlan({ jobId: jobManual.job.id });
      await service.waitForIdle(jobManual.job.id);
      expect(reviewEfforts).toEqual([
        { round: 1, effort: "low" },
        { round: 2, effort: "medium" },
      ]);
      const manualLog = service
        .getJob(jobManual.job.id)
        .timeline.find((evt) => evt.kind === "system_notice" && evt.metadata.reviewEffortEscalation);
      expect(manualLog?.metadata.reviewEffortEscalation).toMatchObject({
        applied: true,
        reason: "escalated",
        previousEffort: "low",
        nextEffort: "medium",
      });
    } finally {
      await service.dispose();
    }
  });
});
