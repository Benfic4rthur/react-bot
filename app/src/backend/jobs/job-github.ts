import type {
  GitHubRepoListing,
  JobPullRequestChecks,
  JobPullRequestFeedbackItem,
  JobPullRequestStatus,
} from "@openbot/contracts/ipc-job-work";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { gh, ghErrorMessage, isRateLimited, type ParsedJson, parseJsonText } from "./job-git";

export class GitHubApiError extends Error {
  readonly rateLimited: boolean;

  constructor(message: string, rateLimited: boolean) {
    super(message);
    this.name = "GitHubApiError";
    this.rateLimited = rateLimited;
  }
}

export interface JobGitHubApi {
  get(path: string): Promise<unknown>;
  post(path: string, body: DynamicRecord): Promise<unknown>;
}

export function createGhApi(): JobGitHubApi {
  const parse = (stdout: string): ParsedJson => {
    try {
      return stdout ? parseJsonText(stdout) : null;
    } catch {
      throw new GitHubApiError("Resposta inválida da API do GitHub.", false);
    }
  };
  return {
    async get(path) {
      const result = await gh(["api", "-H", "Accept: application/vnd.github+json", path]);
      if (result.code !== 0) throw new GitHubApiError(ghErrorMessage(result), isRateLimited(result));
      return parse(result.stdout);
    },
    async post(path, body) {
      const result = await gh(
        ["api", "--method", "POST", "-H", "Accept: application/vnd.github+json", path, "--input", "-"],
        JSON.stringify(body),
      );
      if (result.code !== 0) throw new GitHubApiError(ghErrorMessage(result), isRateLimited(result));
      return parse(result.stdout);
    },
  };
}

function field(record: DynamicRecord, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function login(record: DynamicRecord): string {
  const user = record.user;
  return isDynamicRecord(user) ? field(user, "login") : "";
}

function list(value: unknown): DynamicRecord[] {
  return Array.isArray(value) ? value.filter(isDynamicRecord) : [];
}

export async function viewerLogin(api: JobGitHubApi): Promise<string | null> {
  const user = await api.get("user");
  return isDynamicRecord(user) ? field(user, "login") || null : null;
}

export interface GitHubRepoDetails {
  fullName: string;
  private: boolean;
  defaultBranch: string | null;
  ownerLogin: string;
  ownerIsOrganization: boolean;
  canPush: boolean | null;
}

export async function repoDetails(api: JobGitHubApi, fullName: string): Promise<GitHubRepoDetails> {
  const repo = await api.get(`repos/${fullName}`);
  if (!isDynamicRecord(repo)) throw new GitHubApiError("Repositório não encontrado.", false);
  const owner = isDynamicRecord(repo.owner) ? repo.owner : {};
  const permissions = isDynamicRecord(repo.permissions) ? repo.permissions : null;
  return {
    fullName: field(repo, "full_name") || fullName,
    private: repo.private === true,
    defaultBranch: field(repo, "default_branch") || null,
    ownerLogin: field(owner, "login"),
    ownerIsOrganization: field(owner, "type") === "Organization",
    canPush: permissions ? permissions.push === true : null,
  };
}

export async function repoBranches(api: JobGitHubApi, fullName: string): Promise<string[]> {
  const branches = await api.get(`repos/${fullName}/branches?per_page=100`);
  return list(branches)
    .map((branch) => field(branch, "name"))
    .filter(Boolean);
}

export async function listAccessibleRepos(api: JobGitHubApi): Promise<GitHubRepoListing[]> {
  const repos = await api.get(
    "user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member",
  );
  return list(repos).map((repo) => ({
    fullName: field(repo, "full_name"),
    private: repo.private === true,
    description: field(repo, "description") || null,
    updatedAt: field(repo, "updated_at") || null,
  }));
}

export interface CreatedPullRequest {
  number: number;
  url: string;
}

export async function findOpenPullRequest(
  api: JobGitHubApi,
  fullName: string,
  branch: string,
): Promise<CreatedPullRequest | null> {
  const owner = fullName.split("/")[0] ?? "";
  const pulls = await api.get(`repos/${fullName}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  const found = list(pulls)[0];
  return found && typeof found.number === "number" ? { number: found.number, url: field(found, "html_url") } : null;
}

export async function createPullRequest(
  api: JobGitHubApi,
  input: { fullName: string; head: string; base: string; title: string; body: string },
): Promise<CreatedPullRequest> {
  const created = await api.post(`repos/${input.fullName}/pulls`, {
    title: input.title,
    head: input.head,
    base: input.base,
    body: input.body,
    maintainer_can_modify: true,
  });
  if (!isDynamicRecord(created) || typeof created.number !== "number") {
    throw new GitHubApiError("O GitHub não confirmou a criação do pull request.", false);
  }
  return { number: created.number, url: field(created, "html_url") };
}

export interface PullRequestSnapshot {
  status: JobPullRequestStatus;
  title: string;
  url: string;
  checks: JobPullRequestChecks;
  feedback: JobPullRequestFeedbackItem[];
  headSha: string;
}

const FEEDBACK_LIMIT = 40;
const BODY_LIMIT = 1500;

export async function pullRequestSnapshot(
  api: JobGitHubApi,
  fullName: string,
  number: number,
  viewer: string | null,
  since: string,
): Promise<PullRequestSnapshot> {
  const pull = await api.get(`repos/${fullName}/pulls/${number}`);
  if (!isDynamicRecord(pull)) throw new GitHubApiError("Pull request não encontrado.", false);
  const head = isDynamicRecord(pull.head) ? pull.head : {};
  const headSha = field(head, "sha");
  const [reviews, inline, comments, checkRuns] = await Promise.all([
    api.get(`repos/${fullName}/pulls/${number}/reviews?per_page=100`),
    api.get(`repos/${fullName}/pulls/${number}/comments?per_page=100`),
    api.get(`repos/${fullName}/issues/${number}/comments?per_page=100`),
    headSha ? api.get(`repos/${fullName}/commits/${headSha}/check-runs?per_page=100`) : Promise.resolve(null),
  ]);
  const notMine = (record: DynamicRecord) => !viewer || login(record).toLowerCase() !== viewer.toLowerCase();
  const recent = (date: string) => !since || date >= since;

  const latestByReviewer = new Map<string, string>();
  for (const review of list(reviews)) {
    const state = field(review, "state");
    if (state === "APPROVED" || state === "CHANGES_REQUESTED" || state === "DISMISSED") {
      latestByReviewer.set(login(review), state);
    }
  }
  const states = [...latestByReviewer.values()];
  const runs = isDynamicRecord(checkRuns) ? list(checkRuns.check_runs) : [];
  const failedRuns = runs.filter((run) =>
    ["failure", "timed_out", "cancelled", "action_required", "startup_failure"].includes(field(run, "conclusion")),
  );
  const checks: JobPullRequestChecks = {
    failed: failedRuns.length,
    pending: runs.filter((run) => field(run, "status") !== "completed").length,
    passed: runs.filter((run) => ["success", "neutral", "skipped"].includes(field(run, "conclusion"))).length,
  };

  const feedback: JobPullRequestFeedbackItem[] = [
    ...list(reviews)
      .filter((review) => notMine(review) && field(review, "body").trim() && recent(field(review, "submitted_at")))
      .map((review) => ({
        id: `review-${String(review.id)}`,
        kind: "review" as const,
        author: login(review),
        body: field(review, "body").slice(0, BODY_LIMIT),
        path: null,
        line: null,
        url: field(review, "html_url") || null,
        createdAt: field(review, "submitted_at"),
      })),
    ...list(inline)
      .filter((comment) => notMine(comment) && recent(field(comment, "created_at")))
      .map((comment) => ({
        id: `inline-${String(comment.id)}`,
        kind: "inline" as const,
        author: login(comment),
        body: field(comment, "body").slice(0, BODY_LIMIT),
        path: field(comment, "path") || null,
        line:
          typeof comment.line === "number"
            ? comment.line
            : typeof comment.original_line === "number"
              ? comment.original_line
              : null,
        url: field(comment, "html_url") || null,
        createdAt: field(comment, "created_at"),
      })),
    ...list(comments)
      .filter(
        (comment) => notMine(comment) && recent(field(comment, "created_at")) && !/\[bot\]$/u.test(login(comment)),
      )
      .map((comment) => ({
        id: `comment-${String(comment.id)}`,
        kind: "comment" as const,
        author: login(comment),
        body: field(comment, "body").slice(0, BODY_LIMIT),
        path: null,
        line: null,
        url: field(comment, "html_url") || null,
        createdAt: field(comment, "created_at"),
      })),
    ...failedRuns.map((run) => ({
      id: `check-${String(run.id)}`,
      kind: "check" as const,
      author: "CI",
      body: `Verificação "${field(run, "name")}" terminou com ${field(run, "conclusion")}.`,
      path: null,
      line: null,
      url: field(run, "html_url") || field(run, "details_url") || null,
      createdAt: field(run, "completed_at") || field(run, "started_at"),
    })),
  ]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-FEEDBACK_LIMIT);

  let status: JobPullRequestStatus;
  if (pull.merged === true || field(pull, "merged_at")) status = "merged";
  else if (field(pull, "state") === "closed") status = "closed";
  else if (states.includes("CHANGES_REQUESTED")) status = "changes_requested";
  else if (checks.failed > 0) status = "checks_failed";
  else if (states.includes("APPROVED")) status = "approved";
  else status = "awaiting_review";

  return { status, title: field(pull, "title"), url: field(pull, "html_url"), checks, feedback, headSha };
}
