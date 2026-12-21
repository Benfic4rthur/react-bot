import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { JobQuotaHandoff, JobStageId } from "@openbot/contracts/ipc-jobs";

export interface SavedJobProgress extends JobQuotaHandoff {
  stage: JobStageId;
  round: number;
}

export class JobProgressStore {
  readonly #folder: string;

  constructor(folder: string) {
    this.#folder = folder;
  }

  read(jobId: string): unknown {
    try {
      return JSON.parse(readFileSync(this.#file(jobId), "utf8"));
    } catch {
      return null;
    }
  }

  write(jobId: string, progress: SavedJobProgress): void {
    try {
      mkdirSync(this.#folder, { recursive: true });
      const target = this.#file(jobId);
      const staging = `${target}.tmp`;
      writeFileSync(staging, JSON.stringify(progress), "utf8");
      renameSync(staging, target);
    } catch {
      return;
    }
  }

  remove(jobId: string): void {
    rmSync(this.#file(jobId), { force: true });
  }

  #file(jobId: string): string {
    return join(this.#folder, `${jobId.replace(/[^\w-]/g, "_")}.json`);
  }
}
