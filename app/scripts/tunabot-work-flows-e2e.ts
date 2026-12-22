import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobDetail } from "@openbot/contracts/ipc-jobs";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { JobDatabase } from "../src/backend/jobs/job-database";
import {
  type ClaudeImplementStageOutput,
  type JobStageContext,
  LocalSandboxStageExecutor,
} from "../src/backend/jobs/job-executor";
import { pushTaskBranch } from "../src/backend/jobs/job-git";
import type { JobGitHubApi } from "../src/backend/jobs/job-github";
import { JobService, type JobWorkNotice } from "../src/backend/jobs/job-service";

interface CaseResult {
  name: string;
  passed: boolean;
  detail: string;
}

const results: CaseResult[] = [];
const root = mkdtempSync(join(tmpdir(), "tunabot-work-e2e-"));

function check(name: string, passed: boolean, detail = ""): void {
  results.push({ name, passed, detail });
  process.stdout.write(`${`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`}\n`);
}

function sh(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).trim();
}

function makeRepo(name: string, owner = "dev"): { remote: string; folder: string } {
  const remote = join(root, `${name}-remote.git`);
  const folder = join(root, name);
  execFileSync("git", ["init", "--bare", "-b", "main", remote]);
  execFileSync("git", ["clone", remote, folder]);
  sh(folder, "config", "user.email", "dev@example.test");
  sh(folder, "config", "user.name", "Dev");
  writeFileSync(join(folder, "README.md"), `# ${name}\n`);
  mkdirSync(join(folder, "src"));
  writeFileSync(join(folder, "src", "app.ts"), "export const answer = 42;\n");
  writeFileSync(join(folder, "CONTRIBUTING.md"), "Use feature/ branches.\n");
  sh(folder, "add", "-A");
  sh(folder, "commit", "-m", "initial");
  sh(folder, "push", "origin", "main");
  sh(folder, "checkout", "-b", "feature/existing");
  sh(folder, "push", "origin", "feature/existing");
  sh(folder, "checkout", "main");
  sh(folder, "remote", "set-url", "origin", `https://github.com/${owner}/${name}.git`);
  sh(folder, "config", `url.${remote.replaceAll("\\", "/")}.insteadOf`, `https://github.com/${owner}/${name}.git`);
  return { remote, folder };
}

interface MockPull {
  number: number;
  head: string;
  base: string;
  title: string;
  body: string;
  state: "open" | "closed";
  merged: boolean;
  reviews: DynamicRecord[];
  inline: DynamicRecord[];
  comments: DynamicRecord[];
  checks: DynamicRecord[];
}

class MockGitHub implements JobGitHubApi {
  readonly pulls: MockPull[] = [];
  readonly owners = new Map<string, { login: string; type: string }>();
  calls = 0;
  rateLimitNext = false;

  async get(path: string): Promise<unknown> {
    this.calls += 1;
    if (this.rateLimitNext) {
      this.rateLimitNext = false;
      const { GitHubApiError } = await import("../src/backend/jobs/job-github");
      throw new GitHubApiError("API rate limit exceeded", true);
    }
    if (path === "user") return { login: "dev" };
    const repo = path.match(/^repos\/([^/]+\/[^/?]+)$/u);
    if (repo?.[1]) {
      const owner = this.owners.get(repo[1]) ?? { login: "dev", type: "User" };
      return { full_name: repo[1], private: true, default_branch: "main", owner, permissions: { push: true } };
    }
    if (/\/branches/u.test(path)) return [{ name: "main" }, { name: "feature/existing" }];
    const list = path.match(/\/pulls\?state=all&head=([^&]+)/u);
    if (list?.[1]) {
      const head = decodeURIComponent(list[1]).split(":")[1];
      return this.pulls.filter((pull) => pull.head === head).map((pull) => this.identity(path, pull));
    }
    const pullPath = path.match(/\/pulls\/(\d+)(\/(reviews|comments))?/u);
    if (pullPath?.[1]) {
      const pull = this.pulls.find((item) => item.number === Number(pullPath[1]));
      if (!pull) throw new Error("missing pull");
      if (pullPath[3] === "reviews") return pull.reviews;
      if (pullPath[3] === "comments") return pull.inline;
      return {
        title: pull.title,
        merged: pull.merged,
        ...this.identity(path, pull),
      };
    }
    const issue = path.match(/\/issues\/(\d+)\/comments/u);
    if (issue?.[1]) return this.pulls.find((item) => item.number === Number(issue[1]))?.comments ?? [];
    if (path.includes("/statuses?")) return [];
    const runs = path.match(/\/commits\/sha(\d+)\/check-runs/u);
    if (runs?.[1]) return { check_runs: this.pulls.find((item) => item.number === Number(runs[1]))?.checks ?? [] };
    if (path.startsWith("user/repos"))
      return [{ full_name: "dev/app", private: true, description: null, updated_at: "2026-12-01" }];
    throw new Error(`unexpected GET ${path}`);
  }

  identity(path: string, pull: MockPull) {
    const repo = { full_name: path.split("/").slice(1, 3).join("/") };
    return {
      number: pull.number,
      state: pull.state,
      html_url: "https://github.test/pull/" + pull.number,
      head: { ref: pull.head, repo, sha: "sha" + pull.number },
      base: { ref: pull.base, repo },
    };
  }
  async post(path: string, body: DynamicRecord): Promise<unknown> {
    this.calls += 1;
    if (!/\/pulls$/u.test(path)) throw new Error(`unexpected POST ${path}`);
    const number = this.pulls.length + 1;
    this.pulls.push({
      number,
      head: String(body.head),
      base: String(body.base),
      title: String(body.title),
      body: String(body.body),
      state: "open",
      merged: false,
      reviews: [],
      inline: [],
      comments: [],
      checks: [],
    });
    const saved = this.pulls[number - 1];
    if (!saved) throw Error("missing PR");
    return this.identity(path, saved);
  }
}

class WritingExecutor extends LocalSandboxStageExecutor {
  readonly implementPaths: string[] = [];
  readonly workspaceNotes: string[] = [];
  nextChange: ((folder: string) => void) | null = null;

  override async runClaudeImplement(ctx: JobStageContext): Promise<ClaudeImplementStageOutput> {
    this.implementPaths.push(ctx.projectPath);
    this.workspaceNotes.push(ctx.workspaceNote ?? "");
    this.nextChange?.(ctx.projectPath);
    this.nextChange = null;
    writeFileSync(join(ctx.projectPath, `change-${this.implementPaths.length}.txt`), `round ${ctx.round}\n`);
    return super.runClaudeImplement(ctx);
  }
}

const github = new MockGitHub();
const notices: JobWorkNotice[] = [];
const executor = new WritingExecutor({ stepDelayMs: 1 });
const dbPath = join(root, "data", "tunabot-jobs.db");

function service(): JobService {
  const created = new JobService({
    dbPath,
    sandboxExecutor: executor,
    liveExecutor: executor,
    unprotectedDrives: () => Promise.resolve(["X:"]),
    defaultExecutionMode: "local_sandbox",
    githubApi: github,
    worktreeRoot: join(root, "worktrees"),
    cloneRepository: async (fullName, destination) => {
      execFileSync("git", ["clone", join(root, `${fullName.split("/")[1]}-remote.git`), destination]);
      execFileSync("git", ["remote", "set-url", "origin", `https://github.com/${fullName}.git`], { cwd: destination });
      execFileSync(
        "git",
        [
          "config",
          `url.${join(root, `${fullName.split("/")[1]}-remote.git`).replaceAll("\\", "/")}.insteadOf`,
          `https://github.com/${fullName}.git`,
        ],
        { cwd: destination },
      );
    },
  });
  created.setWorkNoticeListener((notice) => notices.push(notice));
  return created;
}

async function finishPlanToApproval(jobs: JobService, jobId: string): Promise<JobDetail> {
  await jobs.waitForIdle(jobId);
  let detail = jobs.getJob(jobId);
  if (detail.job.status === "awaiting_plan_approval") {
    jobs.approveJobPlan({ jobId });
    await jobs.waitForIdle(jobId);
    detail = jobs.getJob(jobId);
  }
  return detail;
}

function failure(detail: JobDetail): string {
  const notice = detail.timeline.findLast((event) => event.kind === "system_notice");
  return detail.job.status === "failed" ? (notice?.body.split("\n")[0] ?? "") : detail.job.status;
}

async function collaborativeFlow(): Promise<void> {
  const legacy = new JobDatabase(dbPath);
  const legacyProject = legacy.upsertProjectByFolder(join(root, "legacy"), "2026-12-01T00:00:00.000Z");
  const legacyJob = legacy.createJob({
    projectId: legacyProject.id,
    draftFolderPath: null,
    title: "Trabalho antigo",
    executionMode: "local_sandbox",
    roleAssignments: { plan: "codex", implement: "claude", review: "antigravity", evaluate: "codex" },
    maxRevisionRounds: 3,
    now: "2026-12-01T00:00:00.000Z",
  });
  legacy.close();

  let jobs = service();
  const migrated = jobs.getJob(legacyJob.id);
  check(
    "old database opens with the new tables and keeps old jobs",
    migrated.job.title === "Trabalho antigo" && migrated.work?.policy === null,
    migrated.job.jobKind,
  );

  const collab = makeRepo("collab", "acme");
  github.owners.set("acme/collab", { login: "acme", type: "Organization" });
  const branchesBefore = sh(collab.folder, "branch", "--list");
  writeFileSync(join(collab.folder, "local-note.txt"), "uncommitted\n");

  const info = await jobs.inspectOnboardingSource({ kind: "local", folderPath: collab.folder });
  check(
    "local source detects git, default branch and contribution rules",
    info.isGitRepo && info.defaultBranch === "main" && info.contributionFiles.includes("CONTRIBUTING.md"),
    JSON.stringify({ branch: info.defaultBranch, files: info.contributionFiles }),
  );

  const onboarding = jobs.createJob();
  check("ordinary draft begins as task", onboarding.job.jobKind === "task");
  let refused = false;
  try {
    await jobs.startOnboarding({
      jobId: onboarding.job.id,
      name: "Collab",
      source: { kind: "local", folderPath: collab.folder },
      destinationParent: null,
      ownership: "collaborative",
      strategy: "current_branch",
      baseBranch: null,
      aiPolicyConfirmed: false,
    });
  } catch {
    refused = true;
  }
  check("collaborative onboarding needs the AI policy confirmation", refused);
  await jobs.startOnboarding({
    jobId: onboarding.job.id,
    name: "Collab",
    source: { kind: "local", folderPath: collab.folder },
    destinationParent: null,
    ownership: "collaborative",
    strategy: "current_branch",
    baseBranch: null,
    aiPolicyConfirmed: true,
  });
  await jobs.waitForIdle(onboarding.job.id);
  let detail = jobs.getJob(onboarding.job.id);
  check("form converts ordinary draft to onboarding", detail.job.jobKind === "onboarding");
  const head = sh(collab.folder, "rev-parse", "HEAD");
  check(
    "onboarding finishes with saved knowledge tied to the analyzed revision",
    detail.job.status === "completed" &&
      detail.work?.knowledge?.commitSha === head &&
      (detail.work?.knowledge?.sections.length ?? 0) > 0,
    `${detail.job.status} ${detail.work?.knowledge?.commitSha}`,
  );
  check("onboarding runs the 6 study phases", detail.stageRuns.length === 6, String(detail.stageRuns.length));
  check(
    "collaborative project with remote is forced to branch + pull request",
    detail.work?.policy?.strategy === "branch_pr" && detail.work.policy.ownership === "collaborative",
    detail.work?.policy?.strategy,
  );
  check(
    "onboarding does not change branches or local files",
    sh(collab.folder, "branch", "--list") === branchesBefore &&
      readFileSync(join(collab.folder, "local-note.txt"), "utf8") === "uncommitted\n",
  );
  check("analysis copy is removed after onboarding", !sh(collab.folder, "worktree", "list").includes("analise"));
  check(
    "listJobs keeps the onboarding kind",
    jobs.listJobs().find((job) => job.id === onboarding.job.id)?.jobKind === "onboarding",
  );

  const maintenance = await jobs.openMaintenanceFromOnboarding(onboarding.job.id);
  const again = await jobs.openMaintenanceFromOnboarding(onboarding.job.id);
  check(
    "open maintenance creates one maintenance job without running anything",
    maintenance.job.jobKind === "maintenance" &&
      maintenance.job.status === "completed" &&
      again.job.id === maintenance.job.id &&
      maintenance.stageRuns.length === 0,
  );
  check("open maintenance creates no branch", sh(collab.folder, "branch", "--list") === branchesBefore);
  check(
    "maintenance inherits policy and knowledge",
    maintenance.work?.policy?.strategy === "branch_pr" && Boolean(maintenance.work?.knowledge),
  );

  let policyRefused = false;
  try {
    await jobs.setProjectGitPolicy({ jobId: maintenance.job.id, strategy: "current_branch", baseBranch: "main" });
  } catch {
    policyRefused = true;
  }
  check("collaborative project refuses direct work on the base branch", policyRefused);

  const mid = maintenance.job.id;
  jobs.sendMessage({ jobId: mid, text: "AB#1234 Corrigir validação do cadastro" });
  await jobs.waitForIdle(mid);
  detail = jobs.getJob(mid);
  check(
    "planning creates no branch",
    detail.job.status === "awaiting_plan_approval" &&
      detail.work?.branches.length === 0 &&
      sh(collab.folder, "branch", "--list") === branchesBefore,
    detail.job.status,
  );
  check(
    "planning gets the project knowledge",
    detail.timeline.some((event) => event.kind === "stage_started" && event.stage === "gpt_plan"),
  );
  detail = await finishPlanToApproval(jobs, mid);
  const branch = detail.work?.branch;
  check(
    "branch is created after plan approval, before implementation",
    Boolean(branch) &&
      detail.timeline.findIndex((event) => event.title.startsWith("Criando a branch")) <
        detail.timeline.findIndex((event) => event.kind === "stage_started" && event.stage === "claude_implement"),
    branch?.branch,
  );
  check(
    "branch name uses the ticket and the repository prefix",
    Boolean(branch?.branch.startsWith("feature/1234-")),
    branch?.branch,
  );
  check(
    "implementation runs in the isolated task folder",
    executor.implementPaths.at(-1) === branch?.worktreePath && !existsSync(join(collab.folder, "change-1.txt")),
    executor.implementPaths.at(-1),
  );
  check("user folder stays on main", sh(collab.folder, "rev-parse", "--abbrev-ref", "HEAD") === "main");
  check("task waits for user approval", detail.job.status === "awaiting_approval", detail.job.status);

  let basePushRefused = false;
  try {
    await pushTaskBranch(branch?.worktreePath ?? "", "main", ["main"]);
  } catch {
    basePushRefused = true;
  }
  check("direct push to the base branch is blocked", basePushRefused);

  if (!branch?.worktreePath) throw Error("missing task folder");
  sh(branch.worktreePath, "checkout", "--detach", "--quiet");
  check("an altered worktree identity disables change audits", !(await jobs.auditEligibility(mid)).available);
  sh(branch.worktreePath, "checkout", "--quiet", branch.branch);
  await jobs.startAudit({ jobId: mid, scope: "changes" });
  await jobs.waitForIdle(mid);
  detail = jobs.getJob(mid);
  const changesAudit = detail.work?.audits.at(-1);
  check(
    "changes audit compares with the task base and keeps the approval",
    changesAudit?.status === "completed" &&
      changesAudit.baseRef === "origin/main" &&
      detail.job.status === "awaiting_approval",
    `${changesAudit?.status} ${changesAudit?.baseRef} ${detail.job.status}`,
  );
  check(
    "audit report has structured findings with contest results",
    (changesAudit?.report?.findings.length ?? 0) > 0 &&
      detail.stageRuns.filter((run) => run.inputSummary.startsWith("Validação cruzada")).length === 2,
  );
  check(
    "audit does not create branches or commits",
    detail.work?.branches.length === 1 &&
      sh(branch?.worktreePath ?? collab.folder, "rev-list", "--count", "origin/main..HEAD") === "0",
  );

  await jobs.fixAuditFindings({
    jobId: mid,
    auditId: changesAudit?.id ?? "",
    findingIds: [changesAudit?.report?.findings[0]?.id ?? ""],
  });
  await jobs.waitForIdle(mid);
  detail = jobs.getJob(mid);
  check(
    "fixes of a changes audit stay on the same branch",
    detail.work?.branch?.id === branch?.id &&
      detail.work?.branches.length === 1 &&
      detail.job.status === "awaiting_approval",
    detail.job.status,
  );

  let wrongRepo = false;
  try {
    jobs.decideApproval({ jobId: mid, approved: true, publishToGitHub: true, githubRepoFullName: "org/wrong" });
  } catch {
    wrongRepo = true;
  }
  check(
    "approval cannot redirect a publication to another repository",
    wrongRepo && jobs.getJob(mid).job.status === "awaiting_approval",
  );
  const unapproved = join(branch.worktreePath, "unexpected.txt");
  writeFileSync(unapproved, "extra");
  jobs.decideApproval({ jobId: mid, approved: true, publishToGitHub: true });
  await jobs.waitForIdle(mid);
  check(
    "post-review edits cannot be committed or pushed",
    jobs.getJob(mid).job.githubPublishStatus === "failed" &&
      sh(branch.worktreePath, "rev-parse", "HEAD") === branch.baseSha &&
      github.pulls.length === 0,
  );
  unlinkSync(unapproved);
  sh(collab.folder, "remote", "set-url", "--push", "origin", join(root, "wrong.git"));
  jobs.retryTaskPublish(mid);
  await jobs.waitForIdle(mid);
  check(
    "unexpected push URL rejected before commit",
    jobs.getJob(mid).job.githubPublishStatus === "failed" &&
      sh(branch.worktreePath, "rev-parse", "HEAD") === branch.baseSha,
  );
  sh(collab.folder, "config", "--unset", "remote.origin.pushurl");
  jobs.retryTaskPublish(mid);
  await jobs.waitForIdle(mid);
  detail = jobs.getJob(mid);
  const remoteBranches = execFileSync("git", ["branch", "--list"], { cwd: collab.remote, encoding: "utf8" });
  check(
    "approval publishes the task branch and opens one pull request",
    detail.job.githubPublishStatus === "published" &&
      github.pulls.length === 1 &&
      github.pulls[0]?.base === "main" &&
      remoteBranches.includes(branch?.branch ?? "?"),
    detail.job.githubPublishSummary ?? "",
  );
  check(
    "remote main is unchanged",
    execFileSync("git", ["rev-parse", "main"], { cwd: collab.remote, encoding: "utf8" }).trim() === head,
  );
  check(
    "pull request body has summary, changes and tests",
    /## Resumo[\s\S]*## Mudanças[\s\S]*## Testes realizados/u.test(github.pulls[0]?.body ?? "") &&
      !/claude|anthropic|co-authored/iu.test(github.pulls[0]?.body ?? ""),
    (github.pulls[0]?.body ?? "").slice(0, 400),
  );

  const pull = github.pulls[0];
  if (pull) {
    pull.reviews.push({
      id: 1,
      state: "CHANGES_REQUESTED",
      body: "Faltou validar o CPF.",
      user: { login: "lead" },
      submitted_at: "2099-01-01T00:00:00Z",
      html_url: "https://github.test/r1",
    });
    pull.inline.push({
      id: 2,
      body: "Use o helper existente.",
      path: "src/app.ts",
      line: 1,
      user: { login: "lead" },
      created_at: "2099-01-01T00:00:01Z",
    });
  }
  await jobs.syncPullRequests(mid, true);
  await jobs.syncPullRequests(mid, true);
  detail = jobs.getJob(mid);
  check(
    "changes requested is detected with feedback",
    detail.work?.pullRequests[0]?.status === "changes_requested" && detail.work.pullRequests[0].feedback.length === 2,
  );
  check(
    "disappointed notice is sent once",
    notices.filter((notice) => notice.mood === "disappointed").length === 1,
    String(notices.length),
  );

  jobs.dispose();
  jobs = service();
  await jobs.syncPullRequests(mid, true);
  check("restart does not repeat the notice", notices.filter((notice) => notice.mood === "disappointed").length === 1);

  await jobs.resolvePullRequestFeedback({ jobId: mid, pullId: detail.work?.pullRequests[0]?.id ?? "" });
  detail = await finishPlanToApproval(jobs, mid);
  check(
    "feedback resolution reuses the same branch",
    detail.work?.branch?.id === branch?.id &&
      detail.work?.branches.length === 1 &&
      detail.job.status === "awaiting_approval",
    detail.job.status,
  );
  jobs.decideApproval({ jobId: mid, approved: true, publishToGitHub: true });
  await jobs.waitForIdle(mid);
  detail = jobs.getJob(mid);
  check(
    "new commits go to the same pull request",
    github.pulls.length === 1 && (detail.job.githubPublishSummary ?? "").includes("#1"),
    detail.job.githubPublishSummary ?? "",
  );

  if (pull) {
    pull.reviews.push({
      id: 3,
      state: "APPROVED",
      body: "",
      user: { login: "lead" },
      submitted_at: "2099-01-02T00:00:00Z",
    });
  }
  await jobs.syncPullRequests(mid, true);
  detail = jobs.getJob(mid);
  check(
    "approval is shown as approved, not merged",
    detail.work?.pullRequests[0]?.status === "approved" && detail.work.branch?.state === "published",
  );
  if (pull) {
    pull.state = "closed";
    pull.merged = true;
  }
  await jobs.syncPullRequests(mid, true);
  await jobs.syncPullRequests(mid, true);
  detail = jobs.getJob(mid);
  check(
    "merge closes the task branch and celebrates once",
    detail.work?.pullRequests[0]?.status === "merged" &&
      detail.work.branches[0]?.state === "merged" &&
      notices.filter((notice) => notice.mood === "celebrate").length === 1 &&
      detail.timeline.filter((event) => event.metadata.celebrate === true).length === 1,
  );

  jobs.sendMessage({ jobId: mid, text: "Adicionar exportação CSV" });
  detail = await finishPlanToApproval(jobs, mid);
  const second = detail.work?.branch;
  check(
    "next task after merge gets a new branch",
    Boolean(second) &&
      second?.id !== branch?.id &&
      second?.branch !== branch?.branch &&
      detail.work?.branches.length === 2,
    second?.branch,
  );
  jobs.decideApproval({ jobId: mid, approved: true, publishToGitHub: true });
  await jobs.waitForIdle(mid);
  const secondPull = github.pulls[1];
  if (secondPull) secondPull.state = "closed";
  await jobs.syncPullRequests(mid, true);
  detail = jobs.getJob(mid);
  check(
    "closed without merge is recorded without celebration",
    detail.work?.pullRequests[1]?.status === "closed" &&
      notices.filter((notice) => notice.mood === "celebrate").length === 1 &&
      detail.work.branches[1]?.state === "closed",
  );

  jobs.sendMessage({ jobId: mid, text: "Ajustar textos", newBranch: true });
  detail = await finishPlanToApproval(jobs, mid);
  jobs.decideApproval({ jobId: mid, approved: true, publishToGitHub: true });
  await jobs.waitForIdle(mid);
  github.rateLimitNext = true;
  await jobs.syncPullRequests(mid, true);
  detail = jobs.getJob(mid);
  const callsAfterLimit = github.calls;
  await jobs.syncPullRequests(mid);
  check(
    "rate limit is recorded as a sync error and backs off",
    Boolean(detail.work?.pullRequests.at(-1)?.syncError) && github.calls === callsAfterLimit,
    `${detail.work?.pullRequests.at(-1)?.syncError} ${github.pulls.length}`,
  );

  await jobs.startAudit({ jobId: mid, scope: "project" });
  await jobs.waitForIdle(mid);
  detail = jobs.getJob(mid);
  const projectAudit = detail.work?.audits.at(-1);
  check(
    "full project audit works without a running task",
    projectAudit?.scope === "project" && projectAudit.status === "completed" && detail.job.status === "approved",
    detail.job.status,
  );
  await jobs.startAudit({ jobId: mid, scope: "project" });
  await jobs.cancelAudit(mid);
  detail = jobs.getJob(mid);
  check(
    "cancel audit restores the job state",
    detail.job.status === "approved" && detail.work?.audits.at(-1)?.status === "cancelled" && !detail.work.flow,
    `${detail.job.status} ${detail.work?.audits.at(-1)?.status} ${Boolean(detail.work?.flow)}`,
  );

  const third = jobs.getJob(mid).work?.branch;
  const thirdPull = github.pulls[2];
  if (!third || !thirdPull) throw new Error("missing third branch");
  const thirdId = jobs.getJob(mid).work?.pullRequests.find((item) => item.number === thirdPull.number)?.id;
  if (!thirdId) throw new Error("missing third PR");
  thirdPull.comments.push({
    id: 71,
    user: { login: "team" },
    body: "Corrigir o terceiro",
    created_at: "2099-01-01T00:00:00Z",
  });
  await jobs.syncPullRequests(mid, true);
  jobs.sendMessage({
    jobId: mid,
    text: 'Validar o e-mail no cadastro: recusar valores sem arroba ou sem domínio com a mensagem "Informe um e-mail válido.". Limitar também o corpo da requisição.',
  });
  detail = await finishPlanToApproval(jobs, mid);
  const fourth = detail.work?.branch;
  check(
    "published task always forks a new task on normal send",
    !!fourth && fourth.id !== third.id && fourth.worktreePath !== third.worktreePath,
  );
  jobs.decideApproval({ jobId: mid, approved: true, publishToGitHub: true });
  await jobs.waitForIdle(mid);
  const fourthPull = github.pulls[3];
  if (!fourthPull || !fourth) throw new Error("missing fourth PR");
  check(
    "a long request becomes a short pull request title",
    fourthPull.title === "Validar o e-mail no cadastro",
    fourthPull.title,
  );
  const beforeCrash = sh(collab.remote, "rev-parse", fourth.branch);
  jobs.db.updateJob(mid, { githubPublishStatus: "publishing", updatedAt: new Date().toISOString() });
  jobs.db.db.prepare("DELETE FROM job_pull_requests WHERE branch_id=?").run(fourth.id);
  await jobs.dispose();
  jobs = service();
  jobs.recoverOnBoot();
  check("interrupted publication is retryable", jobs.getJob(mid).job.githubPublishStatus === "failed");
  jobs.retryTaskPublish(mid);
  await jobs.waitForIdle(mid);
  check(
    "restart reconciles remote commit and existing PR without duplication",
    jobs.getJob(mid).job.githubPublishStatus === "published" &&
      github.pulls.length === 4 &&
      sh(collab.remote, "rev-parse", fourth.branch) === beforeCrash,
  );
  await jobs.syncPullRequests(mid, true);
  let wrongPull = false;
  try {
    await jobs.resolvePullRequestFeedback({ jobId: mid, pullId: "unknown" });
  } catch {
    wrongPull = true;
  }
  check("unknown PR cannot switch current task", wrongPull && jobs.getJob(mid).work?.branch?.id === fourth.id);
  await jobs.resolvePullRequestFeedback({ jobId: mid, pullId: thirdId });
  detail = await finishPlanToApproval(jobs, mid);
  check(
    "selected older PR gets its original branch",
    detail.work?.branch?.id === third.id && detail.job.status === "awaiting_approval",
  );
  jobs.decideApproval({ jobId: mid, approved: true, publishToGitHub: true });
  await jobs.waitForIdle(mid);
  check(
    "selected PR receives follow-up and other branch stays intact",
    github.pulls.length === 4 && sh(collab.remote, "rev-parse", fourth.branch) === beforeCrash,
  );
  jobs.sendMessage({ jobId: mid, text: "Quinta tarefa" });
  detail = await finishPlanToApproval(jobs, mid);
  jobs.decideApproval({ jobId: mid, approved: true });
  thirdPull.merged = true;
  thirdPull.state = "closed";
  await jobs.syncPullRequests(mid, true);
  const afterMerge = jobs.getJob(mid);
  check(
    "old PR merge cannot close a later task",
    afterMerge.job.status === "approved" && afterMerge.work?.branch?.id === detail.work?.branch?.id,
  );
  jobs.dispose();
}

async function ownFlow(): Promise<void> {
  let jobs = service();
  const own = makeRepo("own");
  const ownOnboarding = jobs.createJob({ jobKind: "onboarding" });
  await jobs.startOnboarding({
    jobId: ownOnboarding.job.id,
    name: "Own",
    source: { kind: "local", folderPath: own.folder },
    destinationParent: null,
    ownership: "own",
    strategy: "current_branch",
    baseBranch: "main",
    aiPolicyConfirmed: false,
  });
  await jobs.cancelAudit(ownOnboarding.job.id);
  check("Onboarding cancels without completing the flow", jobs.getJob(ownOnboarding.job.id).job.status === "cancelled");
  await jobs.resumeAnalysisOrJob(ownOnboarding.job.id);
  jobs.dispose();
  jobs = service();
  jobs.recoverOnBoot();
  let detail = jobs.getJob(ownOnboarding.job.id);
  const interrupted = detail.job.status === "paused_interrupted";
  if (interrupted) jobs.resumeJob(ownOnboarding.job.id);
  await jobs.waitForIdle(ownOnboarding.job.id);
  detail = jobs.getJob(ownOnboarding.job.id);
  check(
    "interrupted onboarding resumes and finishes after restart",
    detail.job.status === "completed" && Boolean(detail.work?.knowledge),
    `${interrupted} ${detail.job.status}`,
  );
  const ownMaintenance = await jobs.openMaintenanceFromOnboarding(ownOnboarding.job.id);
  check(
    "own project keeps the chosen current-branch strategy",
    ownMaintenance.work?.policy?.strategy === "current_branch",
  );
  const oldKnowledge = ownMaintenance.work?.knowledge?.updatedAt;
  writeFileSync(join(own.folder, "src", "app.ts"), "export const answer = 45;\n");
  await jobs.refreshProjectKnowledge(ownMaintenance.job.id);
  await jobs.cancelAudit(ownMaintenance.job.id);
  check(
    "cancelling memory refresh preserves the previous report",
    jobs.getJob(ownMaintenance.job.id).work?.knowledge?.updatedAt === oldKnowledge,
  );
  await jobs.refreshProjectKnowledge(ownMaintenance.job.id);
  await jobs.waitForIdle(ownMaintenance.job.id);
  const refreshed = jobs.getJob(ownMaintenance.job.id);
  check(
    "refresh accepts local modifications without a commit",
    refreshed.job.status === "completed" && refreshed.work?.knowledge?.updatedAt !== oldKnowledge,
  );
  let unchanged = false;
  try {
    await jobs.refreshProjectKnowledge(ownMaintenance.job.id);
  } catch (error) {
    unchanged = String(error).includes("revisão atual");
  }
  check("unchanged local files do not repeat the same memory refresh", unchanged);
  if (!unchanged) await jobs.waitForIdle(ownMaintenance.job.id);
  jobs.sendMessage({ jobId: ownMaintenance.job.id, text: "Melhorar README" });
  detail = await finishPlanToApproval(jobs, ownMaintenance.job.id);
  check(
    "current-branch strategy works in the project folder without a task branch",
    detail.work?.branches.length === 0 && executor.implementPaths.at(-1) === detail.job.projectPath,
    executor.implementPaths.at(-1),
  );
  await jobs.setProjectGitPolicy({ jobId: ownMaintenance.job.id, strategy: "branch_push", baseBranch: "main" });
  jobs.decideApproval({ jobId: ownMaintenance.job.id, approved: true });
  await jobs.waitForIdle(ownMaintenance.job.id);
  jobs.sendMessage({ jobId: ownMaintenance.job.id, text: "Adicionar CHANGELOG" });
  detail = await finishPlanToApproval(jobs, ownMaintenance.job.id);
  const pullsBefore = github.pulls.length;
  jobs.decideApproval({ jobId: ownMaintenance.job.id, approved: true, publishToGitHub: true });
  await jobs.waitForIdle(ownMaintenance.job.id);
  detail = jobs.getJob(ownMaintenance.job.id);
  const ownRemote = execFileSync("git", ["branch", "--list"], { cwd: own.remote, encoding: "utf8" });
  check(
    "branch-per-task push strategy publishes without a pull request",
    detail.job.githubPublishStatus === "published" &&
      github.pulls.length === pullsBefore &&
      ownRemote.includes(detail.work?.branch?.branch ?? "?"),
    detail.job.githubPublishSummary ?? "",
  );

  const hookRan = join(root, "gancho-rodou.txt");
  mkdirSync(join(own.folder, ".husky"));
  const hook = [
    "#!/bin/sh",
    `echo rodou > "${hookRan.replaceAll("\\", "/")}"`,
    "echo extra >> README.md",
    "exit 1",
    "",
  ];
  writeFileSync(join(own.folder, ".husky", "pre-commit"), hook.join("\n"), { mode: 0o755 });
  sh(own.folder, "add", ".husky");
  sh(own.folder, "commit", "-m", "hooks", "--", ".husky");
  sh(own.folder, "push", "origin", "main");
  sh(own.folder, "config", "core.hooksPath", ".husky");
  executor.nextChange = (folder) => writeFileSync(join(folder, ".env.example"), "API_KEY=\n");
  jobs.sendMessage({ jobId: ownMaintenance.job.id, text: "Documentar as variáveis de ambiente" });
  detail = await finishPlanToApproval(jobs, ownMaintenance.job.id);
  check(
    "a changed .env.example reaches the approval and the agent hears about the commit hooks",
    detail.job.status === "awaiting_approval" && Boolean(executor.workspaceNotes.at(-1)?.includes("(husky)")),
    failure(detail),
  );
  jobs.decideApproval({ jobId: ownMaintenance.job.id, approved: true, publishToGitHub: true });
  await jobs.waitForIdle(ownMaintenance.job.id);
  detail = jobs.getJob(ownMaintenance.job.id);
  const hookBranch = detail.work?.branch?.branch ?? "?";
  check(
    "a project with commit hooks publishes exactly what was approved",
    detail.job.githubPublishStatus === "published" &&
      !existsSync(hookRan) &&
      sh(own.remote, "show", `${hookBranch}:.env.example`) === "API_KEY=" &&
      sh(own.remote, "show", `${hookBranch}:README.md`) === "# own" &&
      detail.timeline.some((event) => event.metadata.skippedCommitHooks === "husky"),
    detail.job.githubPublishSummary ?? "",
  );

  await jobs.setProjectGitPolicy({ jobId: ownMaintenance.job.id, strategy: "local_only", baseBranch: "main" });
  jobs.sendMessage({ jobId: ownMaintenance.job.id, text: "Tarefa somente local" });
  await finishPlanToApproval(jobs, ownMaintenance.job.id);
  let rejected = false;
  try {
    jobs.decideApproval({ jobId: ownMaintenance.job.id, approved: true, publishToGitHub: true });
  } catch {
    rejected = true;
  }
  check(
    "local_only rejects publication and preserves pending approval",
    rejected && jobs.getJob(ownMaintenance.job.id).job.status === "awaiting_approval",
  );
  jobs.decideApproval({ jobId: ownMaintenance.job.id, approved: true });
  mkdirSync(join(root, "clones"));
  makeRepo("cloned");
  const cloneJob = jobs.createJob({ jobKind: "onboarding" });
  await jobs.startOnboarding({
    jobId: cloneJob.job.id,
    name: "Cloned",
    source: { kind: "github", repo: "https://github.com/dev/cloned" },
    destinationParent: join(root, "clones"),
    ownership: "own",
    strategy: "branch_pr",
    baseBranch: null,
    aiPolicyConfirmed: false,
  });
  await jobs.waitForIdle(cloneJob.job.id);
  detail = jobs.getJob(cloneJob.job.id);
  check(
    "github onboarding clones into the chosen folder",
    detail.job.status === "completed" && existsSync(join(root, "clones", "cloned", "README.md")),
    detail.job.projectPath ?? "",
  );
  const blocked = jobs.createJob({ jobKind: "onboarding" });
  let overwriteRefused = false;
  try {
    await jobs.startOnboarding({
      jobId: blocked.job.id,
      name: "Cloned",
      source: { kind: "github", repo: "dev/cloned" },
      destinationParent: join(root, "clones"),
      ownership: "own",
      strategy: "branch_pr",
      baseBranch: null,
      aiPolicyConfirmed: false,
    });
  } catch {
    overwriteRefused = true;
  }
  check(
    "clone never writes over an existing folder",
    overwriteRefused && jobs.getJob(blocked.job.id).job.status === "awaiting_intake",
  );

  const task = jobs.createJob();
  await jobs.confirmJobStart({
    jobId: task.job.id,
    taskDescription: "Tarefa comum",
    folderPath: join(root, "plain") === "" ? "" : own.folder,
    jobKind: "task",
  });
  detail = await finishPlanToApproval(jobs, task.job.id);
  check(
    "regular new task flow still reaches the final approval",
    detail.job.status === "awaiting_approval",
    detail.job.status,
  );

  jobs.dispose();
}

async function guardedFlow(): Promise<void> {
  const jobs = service();
  const guarded = makeRepo("guarded");
  const guardedOnboarding = jobs.createJob({ jobKind: "onboarding" });
  await jobs.startOnboarding({
    jobId: guardedOnboarding.job.id,
    name: "Guarded",
    source: { kind: "local", folderPath: guarded.folder },
    destinationParent: null,
    ownership: "own",
    strategy: "branch_push",
    baseBranch: "main",
    aiPolicyConfirmed: false,
  });
  await jobs.waitForIdle(guardedOnboarding.job.id);
  const isolatedTask = async (description: string, change: (folder: string) => void, live = false) => {
    const created = jobs.createJob(live ? { executionMode: "openbot_live" } : {});
    executor.nextChange = change;
    await jobs.confirmJobStart({
      jobId: created.job.id,
      taskDescription: description,
      folderPath: guarded.folder,
      jobKind: "task",
    });
    return finishPlanToApproval(jobs, created.job.id);
  };
  let detail = await isolatedTask("Guardar senha", (folder) => writeFileSync(join(folder, ".env"), "SENHA=1\n"));
  check(
    "a changed .env still stops the approval and names the file",
    failure(detail).includes(" .env."),
    failure(detail),
  );

  const foreign = join(root, "repositorio-estranho");
  const foreignRan = join(root, "programa-estranho.txt");
  detail = await isolatedTask("Trocar o Git", (folder) => {
    execFileSync("git", ["init", "-q", "-b", "main", foreign]);
    sh(foreign, "config", "core.fsmonitor", `echo rodou > "${foreignRan.replaceAll("\\", "/")}"`);
    unlinkSync(join(folder, ".git"));
    writeFileSync(join(folder, ".git"), `gitdir: ${join(foreign, ".git").replaceAll("\\", "/")}\n`);
  });
  check(
    "a task folder that points to another Git repository is refused before Git runs its programs",
    detail.job.status === "failed" && failure(detail).includes("worktree") && !existsSync(foreignRan),
    failure(detail),
  );

  detail = await isolatedTask("Tarefa com disco sem proteção", () => {}, true);
  check(
    "a drive without permissions is reported once and forbidden to the agent",
    detail.timeline.filter((event) => event.metadata.unprotectedDrives === "X:").length === 1 &&
      Boolean(executor.workspaceNotes.at(-1)?.includes("nunca leia, liste, grave ou apague nada em X:")),
    failure(detail),
  );
  jobs.dispose();
}

const FLOWS = { collab: collaborativeFlow, own: ownFlow, guarded: guardedFlow };

async function main(): Promise<void> {
  const only = process.argv[2];
  const flows = Object.entries(FLOWS).filter(([name]) => !only || name === only);
  if (flows.length === 0) throw new Error(`Unknown flow "${only}". Use one of: ${Object.keys(FLOWS).join(", ")}.`);
  for (const [, run] of flows) await run();
  const reportName = ["tunabot-work-flows-e2e", only].filter(Boolean).join("-");
  const report = join(process.cwd(), ".openbot-build", `${reportName}.json`);
  mkdirSync(join(process.cwd(), ".openbot-build"), { recursive: true });
  writeFileSync(report, JSON.stringify({ root, results }, null, 2));
  const failed = results.filter((result) => !result.passed);
  process.stdout.write(`${`\n${results.length - failed.length}/${results.length} passed. Report: ${report}`}\n`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
