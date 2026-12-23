import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { fsPromisesWithoutAsarArchives } from "../fs-without-asar-archives";
import { removeFolder } from "../safe-removal";
import { isSecretFile } from "../secret-files";

const { lstat, mkdtemp, readdir, readFile, realpath, rm, stat } = fsPromisesWithoutAsarArchives;

export type ParsedJson = DynamicRecord | readonly ParsedJson[] | string | number | boolean | null;

export function parseJsonText(text: string): ParsedJson {
  return JSON.parse(text);
}

export interface ProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}

const PROCESS_TIMEOUT_MS = 120_000;
const CLONE_TIMEOUT_MS = 30 * 60_000;
const OUTPUT_LIMIT = 8 * 1024 * 1024;

const CONTRIBUTION_FILES = [
  "CONTRIBUTING.md",
  ".github/CONTRIBUTING.md",
  "docs/CONTRIBUTING.md",
  ".github/PULL_REQUEST_TEMPLATE.md",
  ".github/pull_request_template.md",
  ".github/CODEOWNERS",
  "CODEOWNERS",
  ".azuredevops/pull_request_template.md",
];

const AI_POLICY_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  ".github/copilot-instructions.md",
  "AI_POLICY.md",
  "AI-POLICY.md",
  ".github/AI_POLICY.md",
  "docs/AI_POLICY.md",
  ".cursorrules",
];

const DEVELOPMENT_BRANCH_PATTERN = /^(develop|development|dev|staging|homolog\w*|release(\/.*)?|next|qa)$/iu;

export function githubCliPath(): string {
  const candidates = ["C:\\Program Files\\GitHub CLI\\gh.exe", "C:\\Program Files (x86)\\GitHub CLI\\gh.exe"];
  return process.platform === "win32" ? (candidates.find((path) => existsSync(path)) ?? "gh") : "gh";
}

export function redactCredentials(text: string): string {
  return text
    .replace(/(https?:\/\/)[^/\s@]+@/giu, "$1")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/gu, "[token removido]");
}

export function runProcess(
  command: string,
  args: readonly string[],
  options: { indexFile?: string; cwd?: string; input?: string; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      windowsHide: true,
      env: {
        ...process.env,
        ...(options.indexFile ? { GIT_INDEX_FILE: options.indexFile } : {}),
        GIT_TERMINAL_PROMPT: "0",
        GIT_OPTIONAL_LOCKS: "0",
        GH_PROMPT_DISABLED: "1",
        GCM_INTERACTIVE: "never",
      },
      signal: options.signal,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), options.timeoutMs ?? PROCESS_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < OUTPUT_LIMIT) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < OUTPUT_LIMIT) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr: redactCredentials(stderr) });
    });
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

const OWN_GIT_SETTINGS = ["-c", "core.quotepath=false", "-c", "core.hooksPath=/dev/null"];

export async function git(cwd: string, args: readonly string[], timeoutMs?: number): Promise<ProcessResult> {
  return runProcess("git", [...OWN_GIT_SETTINGS, ...args], { cwd, ...(timeoutMs ? { timeoutMs } : {}) });
}

async function gitText(cwd: string, args: readonly string[]): Promise<string | null> {
  const result = await git(cwd, args);
  return result.code === 0 ? result.stdout.trim() : null;
}

async function gitOrThrow(cwd: string, args: readonly string[], action: string, timeoutMs?: number): Promise<string> {
  const result = await git(cwd, args, timeoutMs);
  if (result.code !== 0) {
    throw new Error(
      `${action}: ${redactCredentials(result.stderr.trim() || result.stdout.trim() || `git saiu com código ${result.code}`)}`,
    );
  }
  return result.stdout.trim();
}

export function parseGitHubRepo(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const patterns = [
    /^https?:\/\/(?:[^@]+@)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/iu,
    /^git@github\.com:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/iu,
    /^ssh:\/\/git@github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/iu,
    /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/u,
  ];
  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (match?.[1]) return match[1].replace(/\.git$/iu, "");
  }
  return null;
}

export interface RepoInspection {
  isGitRepo: boolean;
  topLevel: string | null;
  remoteUrl: string | null;
  repoFullName: string | null;
  currentBranch: string | null;
  defaultBranch: string | null;
  branches: string[];
  developmentBranches: string[];
  hasLocalChanges: boolean;
  headSha: string | null;
  contributionFiles: string[];
  aiPolicyFiles: string[];
}

export async function inspectRepository(folder: string): Promise<RepoInspection> {
  const contributionFiles = CONTRIBUTION_FILES.filter((file) => existsSync(join(folder, file)));
  const aiPolicyFiles = AI_POLICY_FILES.filter((file) => existsSync(join(folder, file)));
  const topLevel = await gitText(folder, ["rev-parse", "--show-toplevel"]);
  if (!topLevel) {
    return {
      isGitRepo: false,
      topLevel: null,
      remoteUrl: null,
      repoFullName: null,
      currentBranch: null,
      defaultBranch: null,
      branches: [],
      developmentBranches: [],
      hasLocalChanges: false,
      headSha: null,
      contributionFiles,
      aiPolicyFiles,
    };
  }
  const rawRemote = await gitText(folder, ["config", "--get", "remote.origin.url"]);
  const remoteUrl = rawRemote ? redactCredentials(rawRemote) : null;
  const currentBranch = await gitText(folder, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const remoteHead = await gitText(folder, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  const branchList =
    (await gitText(folder, ["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes/origin"])) ?? "";
  const branches = [
    ...new Set(
      branchList
        .split(/\r?\n/u)
        .map((name) => name.trim().replace(/^origin\//u, ""))
        .filter((name) => name && name !== "HEAD" && name !== "origin"),
    ),
  ];
  const defaultBranch =
    remoteHead?.replace(/^origin\//u, "") ??
    ["main", "master", "trunk"].find((name) => branches.includes(name)) ??
    currentBranch;
  const status = (await gitText(folder, ["status", "--porcelain"])) ?? "";
  return {
    isGitRepo: true,
    topLevel,
    remoteUrl,
    repoFullName: rawRemote ? parseGitHubRepo(rawRemote) : null,
    currentBranch,
    defaultBranch,
    branches,
    developmentBranches: branches.filter((name) => DEVELOPMENT_BRANCH_PATTERN.test(name)),
    hasLocalChanges: status.length > 0,
    headSha: await gitText(folder, ["rev-parse", "HEAD"]),
    contributionFiles,
    aiPolicyFiles,
  };
}

export async function headSha(cwd: string): Promise<string | null> {
  return gitText(cwd, ["rev-parse", "HEAD"]);
}

export async function statusPorcelain(cwd: string): Promise<string[]> {
  const result = await git(cwd, ["status", "--porcelain", "-uall"]);
  if (result.code !== 0 || result.stdout.length >= OUTPUT_LIMIT)
    throw new Error("Não foi possível confirmar o estado completo dos arquivos.");
  const output = result.stdout;
  return output.split(/\r?\n/u).filter(Boolean);
}

export async function countFilesChangedSince(folder: string, since: number): Promise<number | null> {
  const root = await gitText(folder, ["rev-parse", "--show-toplevel"]);
  const status = await git(folder, ["status", "--porcelain", "-z", "--no-renames", "-uall", "--", "."]);
  if (!root || status.code !== 0 || status.stdout.length >= OUTPUT_LIMIT) return null;
  const paths = status.stdout.split("\0").flatMap((entry) => entry.slice(3) || []);
  const times = await Promise.all(
    paths.map((path) =>
      stat(join(root, path)).then(
        (info) => info.mtimeMs,
        () => 0,
      ),
    ),
  );
  return times.filter((time) => time >= since).length;
}

// Fingerprint only changed paths. Never write Git objects or the source index here.
export async function memoryState(folder: string) {
  const entries = await git(folder, ["status", "--porcelain", "--no-renames", "-z", "-uall"]);
  if (entries.code !== 0 || entries.stdout.length >= OUTPUT_LIMIT)
    throw new Error("Não foi possível identificar alterações na pasta.");
  const paths = entries.stdout
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.slice(3))
    .filter((path) => !isSecretFile(path))
    .sort();
  if (!paths.length) return { fingerprint: "", paths };
  const hash = createHash("sha256");
  for (const path of paths) {
    hash.update(JSON.stringify(path));
    const filename = join(folder, path);
    const info = await lstat(filename).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info?.isFile()) {
      hash.update("missing");
      continue;
    }
    const contents = createHash("sha256");
    for await (const chunk of createReadStream(filename)) contents.update(chunk);
    hash.update(contents.digest());
  }
  return { fingerprint: hash.digest("hex"), paths };
}
export async function hasRemote(cwd: string): Promise<boolean> {
  return (await gitText(cwd, ["config", "--get", "remote.origin.url"])) !== null;
}

export async function syncBase(
  repo: string,
  baseBranch: string,
): Promise<{ baseRef: string; baseSha: string; fetched: boolean; note: string | null }> {
  let fetched = false;
  let note: string | null = null;
  if (await hasRemote(repo)) {
    const result = await git(
      repo,
      ["fetch", "--no-tags", "origin", `+refs/heads/${baseBranch}:refs/remotes/origin/${baseBranch}`],
      5 * 60_000,
    );
    fetched = result.code === 0;
    if (!fetched) note = `Não foi possível atualizar origin/${baseBranch}: ${result.stderr.trim().slice(0, 300)}`;
  }
  const remoteRef = `origin/${baseBranch}`;
  const remoteSha = await gitText(repo, ["rev-parse", "--verify", "--quiet", `${remoteRef}^{commit}`]);
  if (remoteSha) return { baseRef: remoteRef, baseSha: remoteSha, fetched, note };
  const localSha = await gitText(repo, ["rev-parse", "--verify", "--quiet", `${baseBranch}^{commit}`]);
  if (localSha) return { baseRef: baseBranch, baseSha: localSha, fetched, note };
  throw new Error(`A branch-base "${baseBranch}" não existe neste repositório nem em origin.`);
}

export async function branchExists(repo: string, branch: string): Promise<boolean> {
  const local = await gitText(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  if (local) return true;
  const remote = await gitText(repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]);
  return remote !== null;
}

export async function validBranchName(repo: string, branch: string): Promise<boolean> {
  return (await git(repo, ["check-ref-format", "--branch", branch])).code === 0;
}

export async function addTaskWorktree(repo: string, path: string, branch: string, baseRef: string): Promise<void> {
  if (existsSync(path)) throw new Error(`A pasta de trabalho isolada já existe: ${path}`);
  await gitOrThrow(
    repo,
    ["worktree", "add", "--no-track", "-b", branch, path, baseRef],
    "Falha ao criar a branch da tarefa",
    5 * 60_000,
  );
}

export async function reattachTaskWorktree(repo: string, path: string, branch: string): Promise<void> {
  if (existsSync(path)) return;
  await gitOrThrow(repo, ["worktree", "prune"], "Falha ao limpar worktrees antigas");
  await gitOrThrow(repo, ["worktree", "add", path, branch], "Falha ao reabrir a branch da tarefa", 5 * 60_000);
}

export async function addDetachedWorktree(repo: string, path: string, sha: string): Promise<void> {
  if (existsSync(path)) throw new Error(`A pasta de análise isolada já existe: ${path}`);
  await gitOrThrow(
    repo,
    ["worktree", "add", "--detach", path, sha],
    "Falha ao criar a cópia isolada para análise",
    5 * 60_000,
  );
}

export async function isWorktreeOf(folder: string, commonDir: string): Promise<boolean> {
  try {
    const link = join(folder, ".git");
    const target = (await lstat(link)).isFile()
      ? /^gitdir: (.+)/u.exec(await readFile(link, "utf8"))?.[1]?.trim()
      : null;
    if (!target) return false;
    return dirname(await realpath(resolve(folder, target))) === (await realpath(join(commonDir, "worktrees")));
  } catch {
    return false;
  }
}

export async function removeWorktree(repo: string, path: string): Promise<void> {
  await gitOrThrow(repo, ["worktree", "remove", path], "Não foi possível remover a pasta de trabalho.");
  await removeFolder(path);
}

export async function changesAgainstBase(
  cwd: string,
  baseRef: string,
): Promise<{ stat: string; log: string; status: string[]; diff: string }> {
  const mergeBase = await gitText(cwd, ["merge-base", baseRef, "HEAD"]);
  if (!mergeBase) throw new Error("Histórico sem base comum.");
  const statText = (await gitText(cwd, ["diff", "--no-ext-diff", "--no-textconv", "--stat", mergeBase])) ?? "";
  const log = (await gitText(cwd, ["log", "--oneline", `${mergeBase}..HEAD`])) ?? "";
  const diff = (await gitText(cwd, ["diff", "--no-ext-diff", "--no-textconv", mergeBase])) ?? "";
  return { stat: statText, log, status: await statusPorcelain(cwd), diff: diff.slice(0, 200_000) };
}

export interface CommitOutcome {
  sha: string | null;
  skippedSecretFiles: string[];
  committedFiles: string[];
}

export async function confirmPublished(cwd: string, changedPaths: readonly string[]): Promise<string[]> {
  const head = await headSha(cwd);
  if (!head) throw new Error("A pasta do projeto ainda não tem nenhum commit.");
  const remote = await gitOrThrow(
    cwd,
    ["ls-remote", "--heads", "origin"],
    "Não foi possível conferir o envio no GitHub",
  );
  const published = remote.split(/\r?\n/u).flatMap((line) => line.trim().split(/\s+/u)[0] || []);
  let found = published.includes(head);
  for (const sha of published) {
    if (found) break;
    found = (await git(cwd, ["merge-base", "--is-ancestor", head, sha])).code === 0;
  }
  if (!found) throw new Error(`O commit ${head.slice(0, 8)} ainda não está no GitHub.`);
  const changed = changedPaths.map((path) => path.replaceAll("\\", "/"));
  const left = (await statusPorcelain(cwd))
    .map((line) => line.slice(3).replace(/^"|"$/gu, "").split(" -> ").at(-1) ?? "")
    .filter(Boolean);
  const missing = left.filter(
    (path) => !isSecretFile(path) && changed.some((name) => name === path || name.endsWith(`/${path}`)),
  );
  if (missing.length > 0)
    throw new Error(`Arquivos deste trabalho ficaram fora do envio: ${missing.slice(0, 20).join(", ")}`);
  return left;
}

export async function commitAll(cwd: string, message: string): Promise<CommitOutcome> {
  const lines = await statusPorcelain(cwd);
  const paths = lines.map((line) => line.slice(3).replace(/^"|"$/gu, "").split(" -> ").at(-1) ?? "").filter(Boolean);
  const secretFiles = paths.filter(isSecretFile);
  const allowed = paths.filter((path) => !secretFiles.includes(path));
  if (allowed.length === 0) return { sha: null, skippedSecretFiles: secretFiles, committedFiles: [] };
  await gitOrThrow(cwd, ["add", "-A", "--", ...allowed], "Falha ao preparar os arquivos do commit");
  const staged = (await gitText(cwd, ["diff", "--cached", "--name-only"])) ?? "";
  if (!staged.trim()) return { sha: null, skippedSecretFiles: secretFiles, committedFiles: [] };
  await gitOrThrow(cwd, ["commit", "-m", message], "Falha ao criar o commit");
  return {
    sha: await headSha(cwd),
    skippedSecretFiles: secretFiles,
    committedFiles: staged.split(/\r?\n/u).filter(Boolean),
  };
}

async function pushLargeFiles(cwd: string, branch: string): Promise<void> {
  const attributes = [".gitattributes", "*/.gitattributes"];
  if ((await git(cwd, ["grep", "-q", "filter=lfs", "HEAD", "--", ...attributes])).code !== 0) return;
  await gitOrThrow(cwd, ["lfs", "push", "origin", branch], "Falha ao enviar os arquivos grandes (LFS)", 10 * 60_000);
}

const HOOK_TOOLS: ReadonlyArray<readonly [file: string, name: string]> = [
  [".husky", "husky"],
  ["lefthook.yml", "lefthook"],
  [".lefthook.yml", "lefthook"],
  [".pre-commit-config.yaml", "pre-commit"],
  [".githooks", ".githooks"],
  [".simple-git-hooks.json", "simple-git-hooks"],
];

export async function commitHooks(folder: string): Promise<string | null> {
  const tool = HOOK_TOOLS.find(([file]) => existsSync(join(folder, file)));
  if (tool) return tool[1];
  const common = await gitText(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common) return null;
  const configured = await gitText(folder, ["config", "--local", "--get", "core.hooksPath"]);
  if (configured) return configured;
  const names = await readdir(join(common, "hooks")).catch(() => []);
  return names.some((name) => COMMIT_HOOKS.has(name)) ? ".git/hooks" : null;
}

const COMMIT_HOOKS = new Set(["pre-commit", "prepare-commit-msg", "commit-msg", "pre-push"]);

export async function pushTaskBranch(
  cwd: string,
  branch: string,
  protectedBranches: readonly string[],
  approvedSha?: string,
): Promise<void> {
  const current = await gitText(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (current !== branch) {
    throw new Error(
      `Publicação bloqueada: a pasta da tarefa está em "${current ?? "HEAD solto"}", e não na branch "${branch}".`,
    );
  }
  if (protectedBranches.includes(branch)) {
    throw new Error(`Publicação bloqueada: "${branch}" é a branch-base ou uma branch protegida deste projeto.`);
  }
  await pushLargeFiles(cwd, branch);
  await gitOrThrow(
    cwd,
    ["push", "origin", `${approvedSha ?? "refs/heads/" + branch}:refs/heads/${branch}`],
    "Falha ao enviar a branch para o GitHub",
    10 * 60_000,
  );
}

export async function pushCurrentBranch(cwd: string): Promise<string> {
  const current = await gitText(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (!current) throw new Error("Publicação bloqueada: a pasta não está em uma branch.");
  await gitOrThrow(
    cwd,
    ["push", "origin", `refs/heads/${current}:refs/heads/${current}`],
    "Falha ao enviar a branch atual",
    10 * 60_000,
  );
  return current;
}

export async function folderIsEmptyOrMissing(path: string): Promise<boolean> {
  if (!existsSync(path)) return true;
  const info = await stat(path);
  if (!info.isDirectory()) return false;
  return (await readdir(path)).length === 0;
}

export async function cloneRepository(fullName: string, destination: string): Promise<void> {
  if (!(await folderIsEmptyOrMissing(destination))) {
    throw new Error(
      `A pasta de destino "${destination}" já existe e não está vazia. Escolha outra pasta: o TunaBot não clona por cima de arquivos existentes.`,
    );
  }
  const result = await runProcess(githubCliPath(), ["repo", "clone", fullName, destination], {
    timeoutMs: CLONE_TIMEOUT_MS,
  });
  if (result.code !== 0) {
    throw new Error(
      `Falha ao clonar ${fullName}: ${result.stderr.trim().slice(0, 500) || "o GitHub CLI não respondeu."}`,
    );
  }
}

export function projectFolderName(fullName: string): string {
  return basename(fullName).replace(/[^A-Za-z0-9_.-]/gu, "-");
}

export async function gh(args: readonly string[], input?: string): Promise<ProcessResult> {
  return runProcess(githubCliPath(), args, input !== undefined ? { input } : {});
}

export function isRateLimited(result: ProcessResult): boolean {
  return /rate limit|HTTP 429|secondary rate|abuse/iu.test(result.stderr);
}

export function ghErrorMessage(result: ProcessResult): string {
  const text = result.stderr.trim();
  if (result.code === -1 && /ENOENT/iu.test(text)) {
    return 'O GitHub CLI (gh) não foi encontrado. Instale em https://cli.github.com e rode "gh auth login".';
  }
  if (/auth login|not logged|authentication/iu.test(text)) {
    return 'O GitHub CLI não está autenticado. Rode "gh auth login" no terminal e tente de novo.';
  }
  if (/HTTP 404|Not Found/iu.test(text)) return "Repositório não encontrado ou sem acesso autorizado para a sua conta.";
  if (/HTTP 403/iu.test(text)) return "A sua conta não tem permissão para esta ação neste repositório.";
  return text.slice(0, 400) || `gh saiu com código ${result.code}`;
}

// Freeze the exact proposed tree without changing the user's staging area.
export async function publicationTree(cwd: string) {
  const dir = await mkdtemp(join(tmpdir(), "tunabot-index-"));
  const indexFile = join(dir, "index");
  try {
    const paths = await git(cwd, ["ls-files", "--others", "--exclude-standard", "--modified", "--deleted", "-z"]);
    const staged = await git(cwd, ["diff", "--cached", "--name-only", "-z"]);
    if ([paths, staged].some((result) => result.code !== 0 || result.stdout.length >= OUTPUT_LIMIT))
      throw new Error("Não foi possível listar todas as alterações desta tarefa. Verifique o volume de arquivos.");
    const secrets = new Set([paths, staged].flatMap((result) => result.stdout.split("\0").filter(isSecretFile)));
    if (secrets.size > 0)
      throw new Error(
        `A tarefa mexeu em arquivo que costuma guardar senha: ${[...secrets].join(", ")}. Desfaça ou ignore esse arquivo no Git antes de aprovar.`,
      );
    let tree = "";
    for (const args of [["read-tree", "HEAD"], ["add", "-A", "--", "."], ["write-tree"]]) {
      const result = await runProcess("git", [...OWN_GIT_SETTINGS, ...args], { cwd, indexFile });
      if (result.code !== 0) throw new Error("Não foi possível validar o conteúdo para aprovação.");
      tree = result.stdout.trim();
    }
    if (!tree) throw new Error("Árvore de publicação inválida.");
    return tree;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
