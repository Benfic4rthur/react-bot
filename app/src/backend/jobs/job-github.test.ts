import { describe, expect, it } from "vitest";
import { findOpenPullRequest, type JobGitHubApi, pullRequestSnapshot, verifyPull } from "./job-github";

const repo = { full_name: "org/demo" };
const pull = { number: 1, state: "open", head: { sha: "abc", ref: "topic", repo }, base: { ref: "main", repo } };
function api(get: JobGitHubApi["get"]): JobGitHubApi {
  return {
    get,
    post: async () => {
      throw Error("Unexpected POST");
    },
  };
}
describe("Sincronização de PR", () => {
  it("busca a segunda página de reviews, comentários e CI, preservando o resultado mais recente de cada contexto", async () => {
    const calls: string[] = [];
    const github = api(async (path) => {
      if (path.endsWith("/pulls/1")) return pull;
      calls.push(path);
      const page2 = path.endsWith("page=2");
      const rows = Array.from({ length: 100 }, (_, id) => ({ id, body: "", user: { login: "dev" } }));
      if (path.includes("/check-runs?"))
        return {
          check_runs: page2
            ? [{ id: 102, status: "completed", conclusion: "failure", name: "job" }]
            : rows.map((r) => ({ ...r, status: "completed", conclusion: "success" })),
        };
      if (path.includes("/statuses?"))
        return page2
          ? [{ id: 102, context: "CI0", state: "failure" }]
          : rows.map((r) => ({ ...r, context: "CI" + r.id, state: "success" }));
      return page2
        ? [
            { id: 102, state: "CHANGES_REQUESTED", user: { login: "reviewer" }, body: "Feedback" },
            { id: 102, user: { login: "reviewer" }, body: "Feedback" },
          ]
        : rows;
    });
    const result = await pullRequestSnapshot(github, repo.full_name, 1, "me", "");
    expect(calls).toHaveLength(10);
    expect(result.status).toBe("changes_requested");
    expect(result.checks).toEqual({ failed: 1, passed: 200, pending: 0 });
    expect(result.feedback.map((f) => f.kind).sort()).toEqual(["check", "comment", "inline", "review"]);
  });
  it("marca coleta parcial, distingue status legado com falha e reconhece merge confirmado", async () => {
    const github = api(async (path) => {
      if (path.endsWith("/pulls/1")) return pull;
      if (path.includes("/statuses?")) return [{ id: 1, state: "error", context: "test" }];
      if (path.includes("/check-runs?")) return { check_runs: [] };
      if (path.includes("/reviews?")) throw Error("Unavailable");
      return [];
    });
    const result = await pullRequestSnapshot(github, repo.full_name, 1, null, "");
    expect(result.partial).toContain("reviews");
    expect(result.status).toBe("checks_failed");
    const merged = await pullRequestSnapshot(
      api(async (path) => (path.endsWith("/pulls/1") ? { ...pull, state: "closed", merged: true } : github.get(path))),
      repo.full_name,
      1,
      null,
      "",
    );
    expect(merged.status).toBe("merged");
  });
  it("recusa PR de outro repositório, número, base ou branch e não reabre um PR encerrado", async () => {
    for (const change of [
      { number: 2 },
      { base: { repo, ref: "dev" } },
      { head: { repo, ref: "other" } },
      { head: { repo: { full_name: "fork/demo" }, ref: "topic" } },
    ])
      expect(() => verifyPull({ ...pull, ...change }, repo.full_name, "topic", "main", 1)).toThrow();
    await expect(
      findOpenPullRequest(
        api(async () => [{ ...pull, state: "closed" }]),
        repo.full_name,
        "topic",
        "main",
      ),
    ).rejects.toThrow(/encerrado/);
  });
});
