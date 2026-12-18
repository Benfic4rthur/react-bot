import {
  DEFAULT_READER_VOICE,
  isReaderVoice,
  type ReaderSpeechState,
  type ReaderVoice,
} from "@openbot/contracts/ipc-jobs";
import { useSyncExternalStore } from "react";
import { resolveDesktopJobsApi } from "./jobs-api";
import { audioId, readerCache } from "./reader-cache";
import { type SpokenChunk, spokenScript } from "./spoken-script";

export type ReaderStatus = "idle" | "needs-download" | "downloading" | "loading" | "playing" | "paused" | "error";

export interface ReaderPlayerState {
  key: string | null;
  status: ReaderStatus;
  chunk: number;
  chunks: number;
  block: number | null;
  rate: number;
  progress: number | null;
  error: string | null;
  voice: ReaderVoice;
  backgroundDownload: number | null;
  voiceReadyCount: number;
}

export const READER_VOICE_LABELS: Record<ReaderVoice, string> = {
  alex: "Alex",
  santa: "Santa",
  douglas: "Douglas",
};

export const READER_VOICE_SIZES: Record<ReaderVoice, string> = {
  alex: "360 MB",
  santa: "360 MB",
  douglas: "76 MB",
};

export const READER_RATES = [1, 1.25, 1.5, 0.85] as const;

const VOICE_STORAGE_KEY = "reactbot.readerVoice";
const RATE_STORAGE_KEY = "reactbot.readerRate";
const CACHE_LIMIT = 400;
const LOOKAHEAD = 4;
const POLL_MS = 600;

const listeners = new Set<() => void>();
const cache = new Map<string, Promise<{ url: string; blob: Blob }>>();
let audio: HTMLAudioElement | null = null;
let script: SpokenChunk[] = [];
let session = 0;
let state: ReaderPlayerState = {
  key: null,
  status: "idle",
  chunk: 0,
  chunks: 0,
  block: null,
  rate: storedRate(),
  progress: null,
  error: null,
  voice: storedVoice(),
  backgroundDownload: null,
  voiceReadyCount: 0,
};

function storedVoice(): ReaderVoice {
  try {
    const value = window.localStorage.getItem(VOICE_STORAGE_KEY);
    return isReaderVoice(value) ? value : DEFAULT_READER_VOICE;
  } catch {
    return DEFAULT_READER_VOICE;
  }
}

function storedRate(): number {
  try {
    const value = Number(window.localStorage.getItem(RATE_STORAGE_KEY));
    return READER_RATES.some((rate) => rate === value) ? value : 1;
  } catch {
    return 1;
  }
}

function update(patch: Partial<ReaderPlayerState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useReaderPlayer(): ReaderPlayerState {
  return useSyncExternalStore(subscribe, () => state);
}

export function setReaderVoice(voice: ReaderVoice): void {
  try {
    window.localStorage.setItem(VOICE_STORAGE_KEY, voice);
  } catch {}
  stopReading();
  update({ voice, backgroundDownload: null });
  void ensureReaderVoice();
}

export async function readerSpeechState(voice: ReaderVoice): Promise<ReaderSpeechState> {
  const api = resolveDesktopJobsApi();
  if (!api?.getSpeechState) return { phase: "error", progress: null, error: "Leitura em voz indisponível." };
  return api.getSpeechState(voice);
}

export async function downloadReaderVoice(
  voice: ReaderVoice,
  onProgress: (speech: ReaderSpeechState) => void,
): Promise<ReaderSpeechState> {
  const api = resolveDesktopJobsApi();
  if (!api?.prepareSpeech || !api.getSpeechState) {
    return { phase: "error", progress: null, error: "Leitura em voz indisponível." };
  }
  let speech = await api.prepareSpeech(voice);
  while (speech.phase === "downloading") {
    onProgress(speech);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    speech = await api.getSpeechState(voice);
  }
  onProgress(speech);
  return speech;
}

function cacheKey(voice: ReaderVoice, chunk: SpokenChunk): string {
  return `${voice}\n${chunk.style}\n${chunk.pauseMs}\n${chunk.text}`;
}

function synthesize(voice: ReaderVoice, chunk: SpokenChunk): Promise<{ url: string; blob: Blob }> {
  const key = cacheKey(voice, chunk);
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const generate = resolveDesktopJobsApi()?.synthesizeSpeech;
  if (!generate) return Promise.reject(new Error("Leitura em voz indisponível."));
  const created = (async () => {
    const id = await activeOpening?.keys.get(key);
    if (id) {
      const saved = await readerCache.read(id).catch(() => undefined);
      if (saved) return { url: URL.createObjectURL(saved), blob: saved };
    }
    const speech = await generate({ text: chunk.text, voice, style: chunk.style, pauseMs: chunk.pauseMs });
    const binary = window.atob(speech.wavBase64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const blob = new Blob([bytes], { type: "audio/wav" });
    return { url: URL.createObjectURL(blob), blob };
  })();
  created.catch(() => cache.delete(key));
  cache.set(key, created);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    const evicted = cache.get(oldest);
    cache.delete(oldest);
    void evicted?.then(({ url }) => URL.revokeObjectURL(url)).catch(() => undefined);
  }
  return created;
}

function player(): HTMLAudioElement {
  if (audio) return audio;
  audio = new Audio();
  audio.addEventListener("ended", () => {
    if (state.status === "playing") void playChunk(state.chunk + 1, session);
  });
  return audio;
}

async function playChunk(index: number, current: number): Promise<void> {
  if (current !== session) return;
  const chunk = script[index];
  if (!chunk) {
    stopReading();
    return;
  }
  update({ chunk: index, block: chunk.block, status: state.status === "paused" ? "paused" : "loading" });
  try {
    const { url } = await synthesize(state.voice, chunk);
    if (current !== session) return;
    const element = player();
    element.src = url;
    element.playbackRate = state.rate;
    if (state.status === "paused") return;
    await element.play();
    if (current !== session) return;
    for (let ahead = 1; ahead <= LOOKAHEAD; ahead += 1) {
      const next = script[index + ahead];
      if (next) void synthesize(state.voice, next).catch(() => undefined);
    }
    update({ status: "playing" });
  } catch (error) {
    if (current !== session) return;
    update({ status: "error", error: error instanceof Error ? error.message : "Falha ao ler a resposta." });
  }
}

export async function startReading(key: string, message: string): Promise<void> {
  session += 1;
  const current = session;
  audio?.pause();
  script = spokenScript(message);
  update({ key, status: "loading", chunk: 0, chunks: script.length, block: null, error: null, progress: null });
  if (script.length === 0) {
    update({ status: "error", error: "Não há texto para ler." });
    return;
  }
  const speech = await readerSpeechState(state.voice);
  if (current !== session) return;
  if (speech.phase === "ready") return playChunk(0, current);
  if (speech.phase === "downloading") return downloadThenPlay(current);
  if (speech.phase === "error" && speech.error) {
    update({ status: "error", error: speech.error });
    return;
  }
  update({ status: "needs-download" });
}

export function confirmReaderDownload(): void {
  if (state.status !== "needs-download" && state.status !== "error") return;
  void downloadThenPlay(session);
}

async function downloadThenPlay(current: number): Promise<void> {
  update({ status: "downloading", progress: 0, error: null });
  const speech = await downloadReaderVoice(state.voice, (progress) => {
    if (current === session && progress.phase === "downloading") update({ progress: progress.progress });
  });
  if (current !== session) return;
  if (speech.phase !== "ready") {
    update({ status: "error", error: speech.error ?? "Não foi possível baixar a voz." });
    return;
  }
  update({ status: "loading", progress: null });
  await playChunk(state.chunk, current);
}

export function pauseReading(): void {
  if (state.status !== "playing" && state.status !== "loading") return;
  audio?.pause();
  update({ status: "paused" });
}

export function resumeReading(): void {
  if (state.status !== "paused") return;
  const element = audio;
  if (element?.src && element.currentTime > 0 && !element.ended) {
    update({ status: "playing" });
    void element.play().catch(() => undefined);
    return;
  }
  update({ status: "loading" });
  void playChunk(state.chunk, session);
}

export function stopReading(): void {
  session += 1;
  audio?.pause();
  script = [];
  update({ key: null, status: "idle", chunk: 0, chunks: 0, block: null, error: null, progress: null });
}

export function skipReading(direction: 1 | -1): void {
  if (!state.key || script.length === 0) return;
  const currentBlock = script[state.chunk]?.block ?? 0;
  let target = state.chunk;
  if (direction === 1) {
    target = script.findIndex((chunk, index) => index > state.chunk && chunk.block !== currentBlock);
    if (target < 0) return;
  } else {
    const blockStart = script.findIndex((chunk) => chunk.block === currentBlock);
    const atStart = blockStart === state.chunk || (audio?.currentTime ?? 0) < 1.5;
    const previousBlock = atStart ? script[blockStart - 1]?.block : currentBlock;
    if (previousBlock === undefined) target = 0;
    else target = script.findIndex((chunk) => chunk.block === previousBlock);
  }
  session += 1;
  audio?.pause();
  if (state.status !== "paused") update({ status: "loading" });
  void playChunk(Math.max(0, target), session);
}

export function cycleReaderRate(): void {
  const rates: readonly number[] = READER_RATES;
  const position = rates.indexOf(state.rate);
  const rate = rates[(position + 1) % rates.length] ?? 1;
  try {
    window.localStorage.setItem(RATE_STORAGE_KEY, String(rate));
  } catch {}
  if (audio) audio.playbackRate = rate;
  update({ rate });
}

const OPENING_BLOCKS = 2;
const RETRY_DOWNLOAD_MS = 5 * 60 * 1000;
interface OpeningPlan {
  keys: Map<string, Promise<string | undefined>>;
}
let activeOpening: OpeningPlan | undefined;

function openingChunks(message: string): SpokenChunk[] {
  const chunks = spokenScript(message);
  const spokenBlocks: number[] = [];
  for (const chunk of chunks) {
    if (chunk.style === "heading" || spokenBlocks.includes(chunk.block)) continue;
    spokenBlocks.push(chunk.block);
    if (spokenBlocks.length === OPENING_BLOCKS) break;
  }
  const lastBlock = spokenBlocks.at(-1);
  if (lastBlock === undefined) return chunks.slice(0, 2);
  return chunks.filter((chunk) => chunk.block <= lastBlock);
}

export function prefetchReading(job: string, messages: readonly string[]): () => void {
  const voice = state.voice;
  const chunks = messages.slice(-3).reverse().flatMap(openingChunks);
  const keys = new Map(
    chunks.map((chunk) => {
      const key = cacheKey(voice, chunk);
      return [key, audioId(job, key).catch(() => undefined)] as const;
    }),
  );
  const keep = Promise.all(keys.values()).then((ids) => new Set(ids.filter((id) => id !== undefined)));
  const plan = { keys };
  activeOpening = plan;
  void keep
    .then((ids) => {
      if (activeOpening === plan && ids.size === keys.size) return readerCache.update(job, ids);
    })
    .catch(() => undefined);
  void (async () => {
    const speech = await readerSpeechState(voice).catch(() => null);
    if (speech?.phase !== "ready") return;
    for (const chunk of chunks) {
      while (activeOpening === plan && state.status === "loading")
        await new Promise((resolve) => setTimeout(resolve, 100));
      if (activeOpening !== plan || voice !== state.voice) break;
      const result = await synthesize(voice, chunk).catch(() => undefined);
      const id = await keys.get(cacheKey(voice, chunk));
      const ids = await keep;
      if (activeOpening !== plan) break;
      if (result && id) await readerCache.update(job, ids, { id, blob: result.blob }).catch(() => undefined);
    }
  })();
  return () => {
    if (activeOpening === plan) activeOpening = undefined;
  };
}

let ensuring: ReaderVoice | null = null;
let ensuringTask: Promise<void> = Promise.resolve();
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleRetry(voice: ReaderVoice): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (state.voice === voice) void ensureReaderVoice();
  }, RETRY_DOWNLOAD_MS);
}

export function ensureReaderVoice(): Promise<void> {
  const voice = state.voice;
  if (ensuring === voice) return ensuringTask;
  ensuring = voice;
  ensuringTask = (async () => {
    try {
      const current = await readerSpeechState(voice);
      if (current.phase === "ready" || current.error?.includes("Windows")) return;
      const result = await downloadReaderVoice(voice, (progress) => {
        if (state.voice === voice) {
          update({ backgroundDownload: progress.phase === "downloading" ? (progress.progress ?? 0) : null });
        }
      });
      if (result.phase === "ready") update({ voiceReadyCount: state.voiceReadyCount + 1 });
      else scheduleRetry(voice);
    } catch {
      scheduleRetry(voice);
    } finally {
      if (state.voice === voice) update({ backgroundDownload: null });
      if (ensuring === voice) ensuring = null;
    }
  })();
  return ensuringTask;
}
