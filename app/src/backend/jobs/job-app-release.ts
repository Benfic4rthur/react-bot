import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { parse as parseYaml } from "yaml";
import { ghErrorMessage, git, githubCliPath, headSha, type ProcessResult, parseJsonText, runProcess } from "./job-git";

export type GhRunner = (
  args: readonly string[],
  options: { timeoutMs?: number; signal?: AbortSignal },
) => Promise<ProcessResult>;

export const runGh: GhRunner = (args, options) => runProcess(githubCliPath(), args, options);

export type FeedReader = (url: string, init: RequestInit) => Promise<Response>;

export class AppReleaseNotReadyError extends Error {}

export interface AppReleaseTarget {
  root: string;
  outputDir: string;
  feedUrl: string | null;
}

export interface AppReleaseResult {
  outcome: "published" | "already" | "skipped";
  version: string;
  url: string | null;
  reason: string | null;
}

const UPLOAD_TIMEOUT_MS = 60 * 60_000;
const FEED_TIMEOUT_MS = 30_000;
const NOTES_LIMIT = 20_000;
const CONFIG_FILES = ["electron-builder.yml", "electron-builder.yaml", "electron-builder.json"];
const OUTSIDE_THE_APP =
  /(^|\/)(\.github|\.vscode|docs?|tests?|testes?|e2e|__tests__)\/|(^|\/)\.[^/]+$|\.(md|txt)$|\.(test|spec|teste)\.[^/]+$/iu;

function readRecord(path: string): DynamicRecord | null {
  try {
    const value = parseYaml(readFileSync(path, "utf8"));
    return isDynamicRecord(value) ? value : null;
  } catch {
    return null;
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function records(value: unknown): DynamicRecord[] {
  return Array.isArray(value) ? value.filter(isDynamicRecord) : [];
}

function publishEntry(config: DynamicRecord): DynamicRecord[string] {
  const windows = isDynamicRecord(config.win) ? config.win.publish : undefined;
  const publish = windows ?? config.publish;
  return Array.isArray(publish) ? publish[0] : publish;
}

function privateFeed(config: DynamicRecord, repoFullName: string): string | null {
  const first = publishEntry(config);
  if (!isDynamicRecord(first) || first.provider !== "generic") return null;
  const url = text(first.url).replace(/\/+$/u, "");
  return url.startsWith("https://") && url.toLowerCase().endsWith(`/${repoFullName.toLowerCase()}`) ? url : null;
}

function publishesTo(config: DynamicRecord, repoFullName: string): boolean {
  const first = publishEntry(config);
  if (first === "github") return true;
  if (!isDynamicRecord(first) || first.provider !== "github") return false;
  const [owner = "", repo = ""] = repoFullName.toLowerCase().split("/");
  const wantedRepo = text(first.repo).toLowerCase();
  const wantedOwner = text(first.owner).toLowerCase();
  if (wantedRepo.includes("/")) return wantedRepo === `${owner}/${repo}`;
  return (!wantedOwner || wantedOwner === owner) && (!wantedRepo || wantedRepo === repo);
}

export function findAppRelease(folder: string, repoFullName: string): AppReleaseTarget | null {
  for (const root of [folder, join(folder, "app")]) {
    const pkg = readRecord(join(root, "package.json"));
    if (!pkg) continue;
    if (!isDynamicRecord(pkg.dependencies) || !("electron-updater" in pkg.dependencies)) return null;
    const file = CONFIG_FILES.map((name) => join(root, name)).find((path) => existsSync(path));
    const config = file ? readRecord(file) : isDynamicRecord(pkg.build) ? pkg.build : null;
    const feedUrl = config ? privateFeed(config, repoFullName) : null;
    if (!config || (!feedUrl && !publishesTo(config, repoFullName))) return null;
    const directories = isDynamicRecord(config.directories) ? config.directories : {};
    const outputDir = resolve(root, text(directories.output) || "dist");
    const inside = relative(root, outputDir);
    if (!inside || inside.startsWith("..") || isAbsolute(inside)) return null;
    return { root, outputDir, feedUrl };
  }
  return null;
}

export function appReleaseRules(target: AppReleaseTarget): string {
  return [
    `Este projeto é um aplicativo que se atualiza sozinho pelas versões do GitHub. Depois do seu envio, o TunaBot publica a versão com os arquivos de ${target.outputDir}.`,
    "Antes do commit, confira se o número da versão é maior que o da última versão publicada no GitHub e, se não for, aumente-o do jeito que o projeto usa, junto com o histórico de versões.",
    "Se o instalador dessa versão não existir ou for mais antigo que o código, gere-o com o comando do próprio projeto que não publica nada.",
    "Não mude mais nada no código e não crie a release nem a tag: isso é com o TunaBot.",
  ].join(" ");
}

function versionParts(version: string): number[] | null {
  return /^\d+\.\d+\.\d+$/u.test(version) ? version.split(".").map(Number) : null;
}

export function isNewer(version: string, than: string): boolean {
  const left = versionParts(version);
  const right = versionParts(than);
  if (!left || !right) return true;
  const index = left.findIndex((part, position) => part !== right[position]);
  return index >= 0 && (left[index] ?? 0) > (right[index] ?? 0);
}

async function digest(path: string, algorithm: "sha256" | "sha512"): Promise<Buffer> {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest();
}

interface ReleaseFile {
  name: string;
  path: string;
}

async function builtFiles(target: AppReleaseTarget, version: string): Promise<ReleaseFile[]> {
  const manifestPath = join(target.outputDir, "latest.yml");
  const manifest = readRecord(manifestPath);
  if (!manifest) throw new AppReleaseNotReadyError(`O instalador da versão ${version} ainda não foi gerado.`);
  if (text(manifest.version) !== version)
    throw new AppReleaseNotReadyError(
      `O projeto está na versão ${version}, mas o instalador gerado é da ${text(manifest.version) || "outra versão"}.`,
    );
  const entries = await readdir(target.outputDir);
  const files: ReleaseFile[] = [{ name: "latest.yml", path: manifestPath }];
  const listed = records(manifest.files);
  if (listed.length === 0) throw new AppReleaseNotReadyError("O latest.yml não diz qual é o instalador.");
  for (const item of listed) {
    const name = text(item.url);
    const local = name === basename(name) ? entries.find((entry) => entry.replaceAll(" ", "-") === name) : undefined;
    if (!name || !local) throw new AppReleaseNotReadyError(`O instalador ${name} não está na pasta do projeto.`);
    const path = join(target.outputDir, local);
    if ((await digest(path, "sha512")).toString("base64") !== text(item.sha512))
      throw new AppReleaseNotReadyError(`O instalador ${name} não confere com o latest.yml.`);
    files.push({ name, path });
    if (entries.includes(`${local}.blockmap`)) files.push({ name: `${name}.blockmap`, path: `${path}.blockmap` });
  }
  return files;
}

async function newerThanInstaller(target: AppReleaseTarget): Promise<string | null> {
  const builtAt = statSync(join(target.outputDir, "latest.yml")).mtimeMs;
  const tracked = await git(target.root, ["ls-files", "-z"]);
  if (tracked.code !== 0) throw new Error("Não foi possível listar os arquivos do projeto.");
  for (const path of tracked.stdout.split("\0")) {
    if (!path || OUTSIDE_THE_APP.test(path)) continue;
    const info = statSync(join(target.root, path), { throwIfNoEntry: false });
    if (info?.isFile() && info.mtimeMs > builtAt) return path;
  }
  return null;
}

function releaseNotes(root: string, version: string): string {
  const path = join(root, "CHANGELOG.md");
  const lines = existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/u) : [];
  const heading = new RegExp(`^##\\s+\\[?v?${version.replaceAll(".", "\\.")}(?![\\d.])`, "u");
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return `Versão ${version}`;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s/u.test(line));
  return (
    rest
      .slice(0, end < 0 ? undefined : end)
      .join("\n")
      .trim()
      .slice(0, NOTES_LIMIT) || `Versão ${version}`
  );
}

async function feedServes(feedUrl: string, version: string, read: FeedReader, signal: AbortSignal): Promise<boolean> {
  const response = await read(`${feedUrl}/latest.yml`, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(FEED_TIMEOUT_MS)]),
  }).catch(() => null);
  signal.throwIfAborted();
  if (!response?.ok) return false;
  const manifest = parseYaml(await response.text());
  return isDynamicRecord(manifest) && text(manifest.version) === version;
}

async function matches(release: DynamicRecord, files: readonly ReleaseFile[]): Promise<boolean> {
  const assets = records(release.assets);
  for (const file of files) {
    const asset = assets.find((entry) => entry.name === file.name);
    if (!asset || asset.size !== statSync(file.path).size) return false;
    const remote = text(asset.digest);
    if (remote && remote !== `sha256:${(await digest(file.path, "sha256")).toString("hex")}`) return false;
  }
  return true;
}

export async function publishAppRelease(input: {
  target: AppReleaseTarget;
  repoFullName: string;
  gh: GhRunner;
  signal: AbortSignal;
  onUpload: (version: string) => void;
  readFeed?: FeedReader;
}): Promise<AppReleaseResult> {
  const { target, repoFullName, signal } = input;
  const confirmFeed = async (version: string) => {
    if (target.feedUrl && !(await feedServes(target.feedUrl, version, input.readFeed ?? fetch, signal)))
      throw new Error(
        `A versão ${version} chegou ao GitHub, mas o endereço de atualização do aplicativo ainda não a entrega.`,
      );
  };
  const call = async (args: readonly string[], timeoutMs?: number) => {
    const result = await input.gh(args, { signal, ...(timeoutMs ? { timeoutMs } : {}) });
    signal.throwIfAborted();
    if (result.code !== 0) throw new Error(ghErrorMessage(result));
    return result.stdout;
  };
  const version = text(readRecord(join(target.root, "package.json"))?.version);
  const done = (outcome: AppReleaseResult["outcome"], url: string | null, reason: string | null = null) => ({
    outcome,
    version,
    url,
    reason,
  });
  if (!versionParts(version))
    throw new AppReleaseNotReadyError(`O número de versão "${version}" não está no formato 1.2.3.`);

  const repo = parseJsonText(await call(["api", `repos/${repoFullName}`]));
  if (!isDynamicRecord(repo)) throw new Error("O GitHub não respondeu sobre o repositório.");
  if (repo.private !== false && !target.feedUrl)
    return done("skipped", null, "O repositório é privado, e o aplicativo instalado não consegue baixar versões dele.");

  const head = await headSha(target.root);
  const main = text(repo.default_branch);
  const remote = await git(target.root, ["ls-remote", "origin", `refs/heads/${main}`, `refs/tags/v${version}`]);
  if (!head || !main || remote.code !== 0) throw new Error("Não foi possível conferir o código no GitHub.");
  const refs = new Map(
    remote.stdout
      .split(/\r?\n/u)
      .filter(Boolean)
      .map((line) => {
        const [sha = "", name = ""] = line.split(/\s+/u);
        return [name, sha] as const;
      }),
  );
  const mainSha = refs.get(`refs/heads/${main}`) ?? "";
  if (mainSha !== head && (await git(target.root, ["merge-base", "--is-ancestor", head, mainSha])).code !== 0)
    return done("skipped", null, `O código ainda não chegou à branch ${main}.`);

  const tag = `v${version}`;
  const listReleases = async () =>
    records(parseJsonText(await call(["api", `repos/${repoFullName}/releases?per_page=100`])));
  const releases = await listReleases();
  const existing = releases.find((entry) => entry.tag_name === tag);
  if (existing && existing.draft !== true) {
    const files = await builtFiles(target, version).catch(() => null);
    if (files && !(await newerThanInstaller(target)) && (await matches(existing, files))) {
      await confirmFeed(version);
      return done("already", text(existing.html_url) || null);
    }
    throw new AppReleaseNotReadyError(`A versão ${version} já foi publicada antes. Aumente o número da versão.`);
  }
  const latest = releases
    .filter((entry) => entry.draft !== true && entry.prerelease !== true)
    .map((entry) => text(entry.tag_name).replace(/^v/u, ""))
    .find((published) => !isNewer(version, published));
  if (latest)
    throw new AppReleaseNotReadyError(`A versão ${version} não é maior que a ${latest}, que já está publicada.`);
  if (refs.has(`refs/tags/${tag}`) && refs.get(`refs/tags/${tag}`) !== head)
    throw new AppReleaseNotReadyError(`A tag ${tag} já existe em outro commit. Aumente o número da versão.`);

  const files = await builtFiles(target, version);
  const stale = await newerThanInstaller(target);
  if (stale)
    throw new AppReleaseNotReadyError(`O instalador da versão ${version} é mais antigo que o código (${stale}).`);

  input.onUpload(version);
  const temp = await mkdtemp(join(tmpdir(), "tunabot-versao-"));
  try {
    const notes = join(temp, "notas.md");
    await writeFile(notes, releaseNotes(target.root, version), "utf8");
    const paths: string[] = [];
    for (const file of files) {
      const renamed = join(temp, file.name);
      if (basename(file.path) !== file.name) await copyFile(file.path, renamed);
      paths.push(basename(file.path) === file.name ? file.path : renamed);
    }
    const repoArgs = ["--repo", repoFullName];
    if (existing) await call(["release", "edit", tag, ...repoArgs, "--target", head, "--notes-file", notes]);
    else {
      const name = text(readRecord(join(target.root, "package.json"))?.productName) || repoFullName.split("/")[1];
      await call([
        "release",
        "create",
        tag,
        ...repoArgs,
        "--draft",
        "--target",
        head,
        "--title",
        `${name} ${version}`,
        "--notes-file",
        notes,
      ]);
    }
    await call(["release", "upload", tag, ...paths, ...repoArgs, "--clobber"], UPLOAD_TIMEOUT_MS);
    const draft = (await listReleases()).find((entry) => entry.tag_name === tag);
    if (!draft || !(await matches(draft, files)))
      throw new Error("Os arquivos da versão não chegaram inteiros ao GitHub.");
    await call(["release", "edit", tag, ...repoArgs, "--draft=false", "--latest"]);
    const published = (await listReleases()).find((entry) => entry.tag_name === tag);
    if (!published || published.draft === true) throw new Error("O GitHub não confirmou a publicação da versão.");
    await confirmFeed(version);
    return done("published", text(published.html_url) || null);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
