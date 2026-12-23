import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type AppReleaseTarget, findAppRelease, type GhRunner, publishAppRelease } from "./job-app-release";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const REPO = "dono/jogo";
const CONFIG =
  "productName: Jogo\ndirectories:\n  output: dist\npublish:\n  provider: github\n  owner: dono\n  repo: jogo\n";

function project(config = CONFIG) {
  const root = mkdtempSync(join(tmpdir(), "tunabot-teste-versao-"));
  roots.push(root);
  const folder = join(root, "jogo");
  const remote = join(root, "remoto.git");
  mkdirSync(join(folder, "src"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
  execFileSync("git", ["init", "--bare", "-b", "main", remote]);
  git("init", "-b", "main");
  git("config", "user.name", "Teste");
  git("config", "user.email", "teste@example.com");
  git("remote", "add", "origin", remote);
  writeFileSync(join(folder, "electron-builder.yml"), config);
  writeFileSync(join(folder, ".gitignore"), "dist\n");
  writeFileSync(join(folder, "src", "jogo.ts"), "1");
  writeFileSync(
    join(folder, "CHANGELOG.md"),
    "# Histórico\n\n## 0.3.0 (hoje)\n\n- Mundos novos\n\n## 0.2.0\n\n- Galáxia\n",
  );
  const version = (value: string) =>
    writeFileSync(
      join(folder, "package.json"),
      JSON.stringify({ name: "jogo", version: value, dependencies: { "electron-updater": "1.0.0" } }),
    );
  const build = (value: string, name = `Jogo-Setup-${value}.exe`) => {
    mkdirSync(join(folder, "dist"), { recursive: true });
    const installer = `instalador ${value}`;
    writeFileSync(join(folder, "dist", name), installer);
    writeFileSync(join(folder, "dist", `${name}.blockmap`), "mapa");
    const sha = createHash("sha512").update(installer).digest("base64");
    const url = name.replaceAll(" ", "-");
    writeFileSync(
      join(folder, "dist", "latest.yml"),
      `version: ${value}\nfiles:\n  - url: ${url}\n    sha512: ${sha}\n    size: 1\n`,
    );
  };
  const push = () => {
    git("add", "-A");
    git("commit", "--allow-empty", "-m", "Etapa");
    git("push", "origin", "main");
    return git("rev-parse", "HEAD");
  };
  const target = (): AppReleaseTarget => {
    const found = findAppRelease(folder, REPO);
    if (!found) throw new Error("aplicativo não encontrado");
    return found;
  };
  version("0.3.0");
  build("0.3.0");
  return { folder, git, version, build, push, target };
}

interface FakeRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  html_url: string;
  target: string;
  notes: string;
  assets: Array<{ name: string; size: number; digest: string }>;
}

function github(releases: FakeRelease[] = [], isPrivate = false) {
  const calls: string[] = [];
  const state = { corrupt: false };
  const gh: GhRunner = async (args) => {
    const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
    const [command, action = "", tag = ""] = args;
    const option = (name: string) => args[args.indexOf(name) + 1] ?? "";
    if (command === "api")
      return ok(
        JSON.stringify(action.includes("/releases") ? releases : { private: isPrivate, default_branch: "main" }),
      );
    calls.push(action);
    const release = releases.find((entry) => entry.tag_name === tag);
    if (action === "create")
      releases.unshift({
        tag_name: tag,
        draft: true,
        prerelease: false,
        html_url: `https://github.com/${REPO}/releases/tag/${tag}`,
        target: option("--target"),
        notes: readFileSync(option("--notes-file"), "utf8"),
        assets: [],
      });
    if (action === "upload" && release)
      release.assets = args.slice(3, args.indexOf("--repo")).map((path) => ({
        name: basename(path),
        size: statSync(path).size,
        digest: `sha256:${state.corrupt ? "outro" : createHash("sha256").update(readFileSync(path)).digest("hex")}`,
      }));
    if (action === "edit" && release && args.includes("--draft=false")) release.draft = false;
    if (action === "edit" && release && args.includes("--target")) release.target = option("--target");
    return ok();
  };
  return { gh, releases, calls, state };
}

const publish = (target: AppReleaseTarget, gh: GhRunner) =>
  publishAppRelease({ target, repoFullName: REPO, gh, signal: new AbortController().signal, onUpload: () => {} });

describe("versão do aplicativo no GitHub", () => {
  it("só vale para projeto preparado para se atualizar por esse repositório", () => {
    const app = project();
    expect(findAppRelease(app.folder, REPO)).toEqual({
      root: app.folder,
      outputDir: join(app.folder, "dist"),
      feedUrl: null,
    });
    expect(findAppRelease(app.folder, "dono/outro")).toBeNull();
    writeFileSync(join(app.folder, "electron-builder.yml"), "productName: Jogo\n");
    expect(findAppRelease(app.folder, REPO)).toBeNull();
    writeFileSync(join(app.folder, "electron-builder.yml"), `${CONFIG}`.replace("output: dist", "output: ../fora"));
    expect(findAppRelease(app.folder, REPO)).toBeNull();
    writeFileSync(join(app.folder, "electron-builder.yml"), CONFIG);
    writeFileSync(join(app.folder, "package.json"), JSON.stringify({ name: "site", version: "0.3.0" }));
    expect(findAppRelease(app.folder, REPO)).toBeNull();
  });

  it("publica os três arquivos com as novidades e não repete a mesma versão", async () => {
    const app = project();
    const head = app.push();
    const hub = github();
    expect(await publish(app.target(), hub.gh)).toMatchObject({ outcome: "published", version: "0.3.0" });
    expect(hub.releases[0]).toMatchObject({ tag_name: "v0.3.0", draft: false, target: head, notes: "- Mundos novos" });
    expect(hub.releases[0]?.assets.map((asset) => asset.name).sort()).toEqual([
      "Jogo-Setup-0.3.0.exe",
      "Jogo-Setup-0.3.0.exe.blockmap",
      "latest.yml",
    ]);
    const before = hub.calls.length;
    expect((await publish(app.target(), hub.gh)).outcome).toBe("already");
    expect(hub.calls).toHaveLength(before);
  });

  it("usa o nome que o atualizador procura quando o instalador tem espaços", async () => {
    const app = project();
    app.build("0.3.0", "Jogo Setup 0.3.0.exe");
    app.push();
    const hub = github();
    await publish(app.target(), hub.gh);
    expect(hub.releases[0]?.assets.map((asset) => asset.name)).toContain("Jogo-Setup-0.3.0.exe");
  });

  it("recusa instalador velho, trocado ou de outra versão, e versão que não aumentou", async () => {
    const app = project();
    app.push();
    const hub = github();
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(app.folder, "CHANGELOG.md"), later, later);
    utimesSync(join(app.folder, "src", "jogo.ts"), later, later);
    await expect(publish(app.target(), hub.gh)).rejects.toThrow("mais antigo que o código (src/jogo.ts)");
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(app.folder, "src", "jogo.ts"), old, old);

    writeFileSync(join(app.folder, "dist", "Jogo-Setup-0.3.0.exe"), "trocado");
    await expect(publish(app.target(), hub.gh)).rejects.toThrow("não confere");
    app.build("0.2.0");
    await expect(publish(app.target(), hub.gh)).rejects.toThrow("instalador gerado é da 0.2.0");
    app.build("0.3.0");
    const published = { draft: false, prerelease: false, html_url: "", target: "", notes: "", assets: [] };
    await expect(publish(app.target(), github([{ ...published, tag_name: "v0.10.0" }]).gh)).rejects.toThrow(
      "não é maior que a 0.10.0",
    );
    await expect(publish(app.target(), github([{ ...published, tag_name: "v0.3.0" }]).gh)).rejects.toThrow(
      "já foi publicada antes",
    );
    expect(hub.calls).toEqual([]);
  });

  it("não publica em repositório privado nem com o código fora da branch principal", async () => {
    const app = project();
    app.push();
    expect((await publish(app.target(), github([], true).gh)).outcome).toBe("skipped");
    app.git("commit", "--allow-empty", "-m", "Só aqui");
    const hub = github();
    expect(await publish(app.target(), hub.gh)).toMatchObject({ outcome: "skipped" });
    expect(hub.calls).toEqual([]);
  });

  it("em repositório privado publica quando o aplicativo tem um endereço próprio de atualização", async () => {
    const feedUrl = "https://versoes.example.com/dono/jogo";
    const app = project(CONFIG.replace(/publish:[\s\S]*/u, `publish:\n  provider: generic\n  url: ${feedUrl}/\n`));
    app.push();
    const target = app.target();
    expect(target.feedUrl).toBe(feedUrl);
    expect(findAppRelease(app.folder, "dono/outro")).toBeNull();
    const hub = github([], true);
    let served = "0.2.0";
    const run = () =>
      publishAppRelease({
        target,
        repoFullName: REPO,
        gh: hub.gh,
        signal: new AbortController().signal,
        onUpload: () => {},
        readFeed: async () => new Response(`version: ${served}\n`),
      });
    await expect(run()).rejects.toThrow("ainda não a entrega");
    served = "0.3.0";
    expect(await run()).toMatchObject({ outcome: "already", version: "0.3.0" });
    expect(hub.releases[0]?.draft).toBe(false);
  });

  it("deixa como rascunho se o arquivo chegar estragado e termina na tentativa seguinte", async () => {
    const app = project();
    app.push();
    const hub = github();
    hub.state.corrupt = true;
    await expect(publish(app.target(), hub.gh)).rejects.toThrow("não chegaram inteiros");
    expect(hub.releases[0]?.draft).toBe(true);
    hub.state.corrupt = false;
    expect((await publish(app.target(), hub.gh)).outcome).toBe("published");
    expect(hub.releases).toHaveLength(1);
    expect(hub.releases[0]?.draft).toBe(false);
  });
});
