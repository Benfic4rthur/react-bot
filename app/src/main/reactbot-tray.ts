import type { JobStatus, JobSummary } from "@openbot/contracts/ipc-jobs";

const messages: Partial<Record<JobStatus, string>> = {
  awaiting_plan_approval: "O plano está pronto para sua aprovação.",
  awaiting_approval: "A entrega aguarda sua aprovação.",
  completed: "Trabalho concluído.",
  failed: "O trabalho parou com um erro.",
  paused_interrupted: "O trabalho foi interrompido.",
};

type TrayJob = Pick<JobSummary, "status" | "title" | "projectName">;
export class TrayQueue {
  private running = new Set<string>();
  readonly pending = new Map<string, { status: JobStatus; project: string; title: string; message: string }>();
  update(id: string, job: TrayJob | null, hidden: boolean) {
    if (!job || this.pending.get(id)?.status !== job.status) this.pending.delete(id);
    if (job?.status === "running") {
      this.running.add(id);
      return;
    }
    if (!this.running.delete(id) || !job || !hidden) return;
    const message = messages[job.status];
    if (message)
      this.pending.set(id, { status: job.status, project: job.projectName || "ReactBot", title: job.title, message });
  }
}

export function popupBounds(area: Electron.Rectangle, icon?: Electron.Rectangle) {
  const width = 390,
    height = 138;
  const right = area.x + area.width,
    bottom = area.y + area.height;
  const x = icon?.width ? icon.x + icon.width / 2 : right;
  const y = icon?.height ? icon.y + icon.height / 2 : bottom;
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(right - width, Math.round(x - width + 49))),
    y: y <= area.y ? area.y : bottom - height,
  };
}
