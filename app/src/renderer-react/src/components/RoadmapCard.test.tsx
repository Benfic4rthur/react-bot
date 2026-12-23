import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobDetail, JobTimelineEvent } from "@openbot/contracts/ipc-jobs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { JobService } from "../../../backend/jobs/job-service";
import { RoadmapCard } from "./RoadmapCard";

afterEach(cleanup);

it("mostra Publicar a versão só enquanto a versão do aplicativo estiver faltando, sem travar a próxima etapa", async () => {
  const root = mkdtempSync(join(tmpdir(), "tunabot-cartao-"));
  const service = new JobService({ dbPath: join(root, "trabalhos.db") });
  try {
    const base = service.createJob({ executionMode: "local_sandbox" });
    const event = (appRelease: string): JobTimelineEvent => ({
      id: appRelease,
      jobId: base.job.id,
      kind: "system_notice",
      actor: "system",
      stage: "user_approval",
      title: "Versão",
      body: "",
      metadata: { appRelease },
      createdAt: base.job.createdAt,
    });
    const work = service.getJob(base.job.id).work;
    if (!work) throw new Error("trabalho sem dados");
    const detail = (timeline: JobTimelineEvent[]): JobDetail => ({
      ...base,
      job: { ...base.job, status: "approved", githubPublishStatus: "published" },
      timeline,
      work: {
        ...work,
        roadmap: {
          stages: [
            { title: "Base", goal: "entrega", done: true },
            { title: "Vida", goal: "entrega", done: false },
          ],
          current: 1,
          activeJobId: null,
          lastJobId: base.job.id,
        },
      },
    });
    const card = (timeline: JobTimelineEvent[]) => (
      <RoadmapCard detail={detail(timeline)} busy={false} onRun={vi.fn()} open={false} onOpenChange={vi.fn()} />
    );
    const view = render(card([event("uploading"), event("failed")]));
    expect(screen.getByRole("button", { name: "Publicar a versão" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Continuar para a etapa 2" })).toBeEnabled();
    view.rerender(card([event("failed"), event("published")]));
    expect(screen.queryByRole("button", { name: "Publicar a versão" })).toBeNull();
    expect(screen.getByRole("button", { name: "Continuar para a etapa 2" })).toBeEnabled();
  } finally {
    await service.dispose();
    rmSync(root, { recursive: true, force: true });
  }
});
