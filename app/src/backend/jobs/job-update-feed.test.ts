import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
import { describe, expect, it } from "vitest";
import { type Caller, serveUpdate } from "../../../update-feed/worker";

const env = { FEEDS: "segredo/dono/jogo", GITHUB_TOKEN: "chave" };
const asset = (name: string) => ({ name, url: `https://api.github.com/assets/${name}` });
const releases = [
  { draft: true, prerelease: false, assets: [asset("latest.yml"), asset("Jogo-Setup-0.5.0.exe")] },
  { draft: false, prerelease: false, assets: [asset("latest.yml"), asset("Jogo-Setup-0.4.0.exe")] },
  { draft: false, prerelease: false, assets: [asset("Jogo-Setup-0.3.0.exe.blockmap")] },
];

function serve(path: string, options = env) {
  const sent: string[] = [];
  const call: Caller = async (url, init) => {
    const key = new Headers(init?.headers).get("authorization");
    if (key) sent.push(new URL(url).host);
    if (url.includes("/releases?")) return Response.json(releases);
    if (url.startsWith("https://api.github.com/assets/"))
      return new Response(null, {
        status: 302,
        headers: { location: `https://arquivos.example.com/${url.split("/").at(-1)}` },
      });
    return new Response("version: 0.4.0\n");
  };
  return serveUpdate(new Request(`https://versoes.example.com${path}`), options, call).then((response) => ({
    response,
    sent,
  }));
}

describe("endereço de atualização dos aplicativos", () => {
  it("entrega a última versão publicada sem mostrar a chave", async () => {
    const { response, sent } = await serve("/segredo/dono/jogo/latest.yml?noCache=1");
    expect(await response.text()).toBe("version: 0.4.0\n");
    expect(new Set(sent)).toEqual(new Set(["api.github.com"]));
    const installer = await serve("/segredo/dono/jogo/Jogo-Setup-0.4.0.exe");
    expect(installer.response.status).toBe(302);
    expect(installer.response.headers.get("location")).toBe("https://arquivos.example.com/Jogo-Setup-0.4.0.exe");
    expect((await serve("/segredo/dono/jogo/Jogo-Setup-0.3.0.exe.blockmap")).response.status).toBe(302);
  });

  it("mantém igual o código que o TunaBot dá para copiar", async () => {
    const source = readFileSync(new URL("../../../update-feed/worker.ts", import.meta.url), "utf8");
    const { code } = await transformWithEsbuild(source, "worker.ts", {
      sourcemap: false,
      target: "es2022",
      charset: "utf8",
    });
    expect(code).toContain('const FEEDS = "";');
    expect(readFileSync(new URL("../../../update-feed/worker.txt", import.meta.url), "utf8")).toBe(code);
  });

  it("recusa rascunho, outro repositório e qualquer coisa que não seja arquivo de versão", async () => {
    for (const path of [
      "/segredo/dono/jogo/Jogo-Setup-0.5.0.exe",
      "/segredo/dono/outro/latest.yml",
      "/dono/jogo/latest.yml",
      "/segredo/dono/jogo/codigo.zip",
      "/segredo/dono/jogo/a/latest.yml",
      "/",
    ])
      expect((await serve(path)).response.status).toBe(404);
    expect((await serve("/segredo/dono/jogo/latest.yml", { ...env, GITHUB_TOKEN: "" })).response.status).toBe(503);
  });
});
