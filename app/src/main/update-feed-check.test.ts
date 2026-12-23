import { describe, expect, it } from "vitest";
import { serveUpdate } from "../../update-feed/worker";
import { checkUpdateFeed } from "./update-feed-check";

const repoFullName = "dono/programa";
const input = { address: "https://versoes.exemplo.workers.dev/", code: "abc123def456", repoFullName };
const feedUrl = "https://versoes.exemplo.workers.dev/abc123def456/dono/programa";

function check(options: { token?: string; feeds?: string; github?: () => Response; address?: string }) {
  const env = { FEEDS: options.feeds ?? "abc123def456/dono/programa", GITHUB_TOKEN: options.token ?? "chave" };
  return checkUpdateFeed({ ...input, address: options.address ?? input.address }, (url) =>
    serveUpdate(new Request(url), env, async () => (options.github ?? (() => Response.json([])))()),
  );
}

describe("teste do endereço de atualização", () => {
  it("diz se funcionou ou qual passo faltou", async () => {
    expect(await check({})).toEqual({ result: "ready", feedUrl });
    expect(await check({ token: "" })).toEqual({ result: "no_key", feedUrl: null });
    expect(await check({ github: () => new Response("", { status: 404 }) })).toEqual({
      result: "key_refused",
      feedUrl: null,
    });
    expect(await check({ feeds: "outro/dono/programa" })).toEqual({ result: "wrong_code", feedUrl: null });
    expect(await check({ address: "http://versoes.exemplo.workers.dev" })).toEqual({
      result: "invalid",
      feedUrl: null,
    });
    const helloWorld = await checkUpdateFeed(input, async () => new Response("Hello World!"));
    expect(helloWorld.result).toBe("wrong_code");
    const offline = await checkUpdateFeed(input, () => Promise.reject(new Error("sem rede")));
    expect(offline.result).toBe("unreachable");
  });
});
