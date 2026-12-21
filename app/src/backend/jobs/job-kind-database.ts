import type { JobSummary } from "@openbot/contracts/ipc-jobs";
import { type CreateJobRecordInput, JobDatabase } from "./job-database";

export class JobKindDatabase extends JobDatabase {
  #onboardingIds(): Set<string> {
    return new Set(
      this.db
        .prepare("SELECT id FROM jobs WHERE job_kind = 'onboarding'")
        .all()
        .map((row) => String(row.id)),
    );
  }

  #withKind(summary: JobSummary, onboarding: ReadonlySet<string>): JobSummary {
    return onboarding.has(summary.id) ? { ...summary, jobKind: "onboarding" } : summary;
  }

  override createJob(input: CreateJobRecordInput): JobSummary {
    const created = super.createJob(input);
    return input.jobKind === "onboarding" ? { ...created, jobKind: "onboarding" } : created;
  }

  override getJobSummary(jobId: string): JobSummary | null {
    const summary = super.getJobSummary(jobId);
    if (!summary) return null;
    const row = this.db.prepare("SELECT job_kind FROM jobs WHERE id = ?").get(jobId);
    return row?.job_kind === "onboarding" ? { ...summary, jobKind: "onboarding" } : summary;
  }

  override listJobs(projectId?: string): JobSummary[] {
    const onboarding = this.#onboardingIds();
    return super.listJobs(projectId).map((summary) => this.#withKind(summary, onboarding));
  }

  override listRunningJobs(): JobSummary[] {
    const onboarding = this.#onboardingIds();
    return super.listRunningJobs().map((summary) => this.#withKind(summary, onboarding));
  }
}
