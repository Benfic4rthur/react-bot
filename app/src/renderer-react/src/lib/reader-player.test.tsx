import { afterEach, describe, expect, it, vi } from "vitest";
import { READER_CACHE_BYTES, readerCache } from "./reader-cache";
import { prefetchReading } from "./reader-player";

const generate = vi.hoisted(() => vi.fn(async (_input: { text: string }) => ({ wavBase64: "YWJj" })));
vi.mock("./jobs-api", () => ({
  resolveDesktopJobsApi: () => ({
    getSpeechState: async () => ({ phase: "ready" }),
    synthesizeSpeech: generate,
  }),
}));

describe("cache de leitura", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    generate.mockClear();
  });

  function setup() {
    vi.stubGlobal("URL", { createObjectURL: () => "blob:test" });
    vi.stubGlobal("crypto", { subtle: { digest: async (_type: string, bytes: Uint8Array) => bytes } });
    const update = vi.spyOn(readerCache, "update").mockResolvedValue(undefined);
    const read = vi.spyOn(readerCache, "read");
    return { update, read };
  }

  it("prepara apenas dois blocos das três respostas recentes, começando pela última", async () => {
    const { update, read } = setup();
    read.mockResolvedValue(undefined);
    const cancel = prefetchReading(
      "trabalho",
      [1, 2, 3, 4].map((i) => `A ${i}.\n\nB ${i}.\n\nC ${i}.`),
    );
    try {
      await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(7));
      expect(generate.mock.calls.map(([input]) => input.text)).toEqual([
        "A 4.",
        "B 4.",
        "A 3.",
        "B 3.",
        "A 2.",
        "B 2.",
      ]);
      expect(update.mock.calls[0]?.[1].size).toBe(6);
      expect(READER_CACHE_BYTES).toBe(3 * 1024 ** 3);
    } finally {
      cancel();
    }
  });

  it("reaproveita o áudio salvo e sintetiza se o disco falhar", async () => {
    const { update, read } = setup();
    read.mockResolvedValueOnce(new Blob(["wav"])).mockRejectedValueOnce(new Error("disco"));
    const cancel = prefetchReading("outro", ["Já salvo.\n\nGerar agora."]);
    try {
      await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(3));
      expect(generate.mock.calls.map(([input]) => input.text)).toEqual(["Gerar agora."]);
    } finally {
      cancel();
    }
  });
});
