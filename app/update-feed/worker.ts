export interface FeedEnv {
  FEEDS?: string;
  GITHUB_TOKEN?: string;
}

interface Asset {
  name: string;
  url: string;
}

interface Release {
  draft: boolean;
  prerelease: boolean;
  assets: Asset[];
}

export type Caller = (url: string, init?: RequestInit) => Promise<Response>;

const FEEDS = "";
const FILE_NAME = /^[\w.-]+\.(?:yml|exe|blockmap)$/u;

async function readReleases(response: Response): Promise<Release[]> {
  const releases: Release[] = await response.json();
  return Array.isArray(releases) ? releases : [];
}

const plain = (body: string, status: number) =>
  new Response(body, { status, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });

export async function serveUpdate(
  request: Request,
  env: FeedEnv,
  call: Caller = (url, init) => fetch(url, init),
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return plain("Não encontrado", 404);
  const path = new URL(request.url).pathname.slice(1);
  const feed = path.slice(0, path.lastIndexOf("/"));
  const file = path.slice(feed.length + 1);
  const known = (env.FEEDS ?? FEEDS).split(",").some((entry) => entry.trim() !== "" && entry.trim() === feed);
  if (!known || !FILE_NAME.test(file)) return plain("Não encontrado", 404);
  if (!env.GITHUB_TOKEN) return plain("Atualizações ainda não configuradas", 503);
  const fullName = feed.split("/").slice(-2).join("/");

  const github = (url: string, accept: string) =>
    call(url, {
      redirect: "manual",
      headers: {
        accept,
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        "user-agent": "atualizacoes",
        "x-github-api-version": "2022-11-28",
      },
    });
  const list = await github(
    `https://api.github.com/repos/${fullName}/releases?per_page=30`,
    "application/vnd.github+json",
  );
  if (!list.ok) return plain("O GitHub não respondeu", 502);
  const releases = (await readReleases(list)).filter((release) => !release.draft && !release.prerelease);
  const searched = file === "latest.yml" ? releases.slice(0, 1) : releases;
  const asset = searched.flatMap((release) => release.assets).find((entry) => entry.name === file);
  if (!asset) return plain(releases.length === 0 ? "Nenhuma versão publicada" : "Não encontrado", 404);

  const download = await github(asset.url, "application/octet-stream");
  const location = download.headers.get("location");
  if (!location)
    return download.ok && file === "latest.yml"
      ? plain(await download.text(), 200)
      : plain("O GitHub não respondeu", 502);
  if (file !== "latest.yml")
    return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
  const manifest = await call(location);
  return manifest.ok ? plain(await manifest.text(), 200) : plain("O GitHub não respondeu", 502);
}

export default {
  fetch: (request: Request, env: FeedEnv) => serveUpdate(request, env),
};
