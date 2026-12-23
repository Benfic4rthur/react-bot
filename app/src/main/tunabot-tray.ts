import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { JobStatus, JobSummary } from "@openbot/contracts/ipc-jobs";

const messages: Partial<Record<JobStatus, string>> = {
  awaiting_plan_approval: "O plano está pronto para sua aprovação.",
  awaiting_approval: "A entrega aguarda sua aprovação.",
  completed: "Trabalho concluído.",
  failed: "O trabalho parou com um erro.",
  paused_interrupted: "O trabalho foi interrompido.",
};

type TrayJob = Pick<JobSummary, "status" | "title" | "projectName">;

export interface TrayAlert {
  id: string;
  status: JobStatus;
  project: string;
  title: string;
  message: string;
  jobId?: string;
  mood?: "disappointed" | "happy" | "celebrate" | "info";
}

function alertFor(id: string, job: TrayJob): TrayAlert | undefined {
  const message = messages[job.status];
  if (message) return { id, status: job.status, project: job.projectName || "TunaBot", title: job.title, message };
}

interface TrayStorage {
  file: string;
  lookup: (id: string) => TrayJob | null;
  changed: () => void;
  onError: (error: unknown) => void;
}

export class TrayQueue {
  private running = new Set<string>();
  readonly pending = new Map<string, TrayAlert>();
  readonly unread = new Map<string, TrayAlert>();
  constructor(private readonly storage?: TrayStorage) {
    if (!storage) return;
    try {
      if (!existsSync(storage.file)) return;
      const saved = JSON.parse(readFileSync(storage.file, "utf8"));
      if (!Array.isArray(saved)) return;
      for (const entry of saved) {
        if (!entry || typeof entry.id !== "string") continue;
        const job = storage.lookup(entry.id);
        if (!job || job.status !== entry.status) continue;
        const alert: TrayAlert | undefined =
          entry.work === true
            ? {
                id: entry.id,
                status: job.status,
                project: job.projectName || "TunaBot",
                title: job.title,
                message: "Há novidades no pull request.",
                jobId: entry.id,
              }
            : alertFor(entry.id, job);
        if (alert) this.unread.set(entry.id, alert);
      }
      if (this.unread.size !== saved.length) this.save();
    } catch (error) {
      storage.onError(error);
    }
  }
  private save() {
    if (!this.storage) return;
    const { file, onError, changed } = this.storage;
    try {
      const entries = Array.from(this.unread.values(), ({ id, status, jobId }) => ({
        id,
        status,
        ...(jobId ? { work: true } : {}),
      }));
      writeFileSync(`${file}.tmp`, JSON.stringify(entries));
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      onError(error);
    }
    changed();
  }
  notify(alert: TrayAlert) {
    const id = alert.jobId ?? alert.id;
    const notice = { ...alert, id };
    this.pending.set(id, notice);
    this.unread.set(id, notice);
    this.save();
  }
  viewed(id: string) {
    this.pending.delete(id);
    if (this.unread.delete(id)) this.save();
  }
  update(id: string, job: TrayJob | null, hidden: boolean) {
    if (this.unread.has(id) && this.unread.get(id)?.status !== job?.status) this.viewed(id);
    if (job?.status === "running") {
      this.running.add(id);
      return;
    }
    if (!this.running.delete(id) || !job || !hidden) return;
    const alert = alertFor(id, job);
    if (!alert) return;
    this.pending.set(id, alert);
    this.unread.set(id, alert);
    this.save();
  }
}

export function badgeText(count: number) {
  return count > 9 ? "9+" : String(count);
}

// A pixel font keeps the numbers legible even on a 16px tray icon.
const glyphs: Record<string, number[]> = {
  "1": [2, 6, 2, 2, 7],
  "2": [7, 1, 7, 4, 7],
  "3": [7, 1, 7, 1, 7],
  "4": [5, 5, 7, 1, 1],
  "5": [7, 4, 7, 1, 7],
  "6": [7, 4, 7, 5, 7],
  "7": [7, 1, 2, 2, 2],
  "8": [7, 5, 7, 5, 7],
  "9": [7, 5, 7, 1, 7],
  "+": [0, 2, 7, 2, 0],
};

export function drawBadge(bitmap: Buffer, scale: number, count: number) {
  if (count < 1) return;
  const label = badgeText(count);
  const size = 16 * scale;
  const width = label.length === 1 ? 9 : 11;
  for (let y = 0; y < 9 * scale; y++) {
    for (let x = 0; x < width * scale; x++) {
      const dx = Math.max(0, Math.abs((x + 0.5) / scale - width / 2) - (width - 9) / 2);
      const dy = (y + 0.5) / scale - 4.5;
      if (dx * dx + dy * dy > 20.25) continue;
      const col = Math.floor(x / scale) - (width === 9 ? 3 : 2);
      const row = Math.floor(y / scale) - 2;
      const bits = glyphs[label[Math.floor(col / 4)] ?? ""]?.[row] ?? 0;
      const white = col >= 0 && col % 4 < 3 && (bits & (4 >> (col % 4))) !== 0;
      // Electron's Windows bitmap is BGRA.
      const offset = (y * size + size - width * scale + x) * 4;
      bitmap.writeUInt32LE(white ? 0xffffffff : 0xffe51d3c, offset);
    }
  }
}

const PANEL_WIDTH = 372;
const PANEL_GAP = 8;

export function panelBounds(area: Electron.Rectangle, height: number, icon?: Electron.Rectangle) {
  const left = area.x + PANEL_GAP;
  const right = area.x + area.width - PANEL_WIDTH - PANEL_GAP;
  const tall = Math.min(Math.round(height), area.height - 2 * PANEL_GAP);
  const center = icon?.width ? icon.x + icon.width / 2 : area.x + area.width;
  const top = !!icon?.height && icon.y + icon.height / 2 <= area.y;
  return {
    width: PANEL_WIDTH,
    height: tall,
    x: Math.max(left, Math.min(right, Math.round(center - PANEL_WIDTH / 2))),
    y: top ? area.y + PANEL_GAP : area.y + area.height - tall - PANEL_GAP,
  };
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
