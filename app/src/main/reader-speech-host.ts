import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ReaderSpeechRequest, ReaderSpeechResponse } from "./reader-speech-protocol";

const THREADS = 4;
const PEAK_TARGET = 0.89;

interface KokoroModelConfig {
  model: string;
  voices: string;
  tokens: string;
  dataDir: string;
  lexicon: string;
  lang: string;
}

interface PiperModelConfig {
  model: string;
  tokens: string;
  dataDir: string;
}

type ReaderEngineHandle = { readonly readerEngine: unique symbol } | object;

interface ReaderTtsConfig {
  model: { kokoro?: KokoroModelConfig; vits?: PiperModelConfig; numThreads: number; provider: string; debug: number };
  maxNumSentences: number;
}

interface ReaderAddon {
  createOfflineTtsAsync(config: ReaderTtsConfig): Promise<ReaderEngineHandle>;
  offlineTtsGenerateAsync(
    tts: ReaderEngineHandle,
    request: { text: string; sid: number; speed: number; enableExternalBuffer: false },
  ): Promise<{ samples: Float32Array; sampleRate: number }>;
}

function isAddon(value: unknown): value is ReaderAddon {
  return (
    typeof value === "object" &&
    value !== null &&
    "createOfflineTtsAsync" in value &&
    typeof value.createOfflineTtsAsync === "function" &&
    "offlineTtsGenerateAsync" in value &&
    typeof value.offlineTtsGenerateAsync === "function"
  );
}

let addon: ReaderAddon | null = null;
const engines = new Map<string, Promise<ReaderEngineHandle>>();
let queue: Promise<void> = Promise.resolve();

function loadAddon(path: string): ReaderAddon {
  if (addon) return addon;
  const module: { exports: unknown } = { exports: {} };
  process.dlopen(module, resolve(path));
  if (!isAddon(module.exports)) throw new Error("O motor de voz não carregou.");
  addon = module.exports;
  return addon;
}

function piperModelFile(directory: string): string {
  const name = readdirSync(directory).find((file) => file.endsWith(".onnx"));
  if (!name) throw new Error("Modelo de voz incompleto.");
  return join(directory, name);
}

function engineConfig(request: ReaderSpeechRequest): ReaderTtsConfig {
  const file = (name: string) => join(request.modelDirectory, name);
  const shared = { numThreads: THREADS, provider: "cpu", debug: 0 };
  if (request.kind === "kokoro") {
    return {
      model: {
        kokoro: {
          model: file("model.onnx"),
          voices: file("voices.bin"),
          tokens: file("tokens.txt"),
          dataDir: file("espeak-ng-data"),
          lexicon: "",
          lang: "pt-br",
        },
        ...shared,
      },
      maxNumSentences: 1,
    };
  }
  return {
    model: {
      vits: {
        model: piperModelFile(request.modelDirectory),
        tokens: file("tokens.txt"),
        dataDir: file("espeak-ng-data"),
      },
      ...shared,
    },
    maxNumSentences: 1,
  };
}

function engineFor(request: ReaderSpeechRequest): Promise<ReaderEngineHandle> {
  const loaded = loadAddon(request.addonPath);
  const key = `${request.kind}\n${request.modelDirectory}`;
  const existing = engines.get(key);
  if (existing) return existing;
  const created = loaded.createOfflineTtsAsync(engineConfig(request));
  engines.set(key, created);
  created.catch(() => engines.delete(key));
  return created;
}

function toWav(samples: Float32Array, sampleRate: number, pauseMs: number): Buffer {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  const gain = peak > 0 ? Math.min(PEAK_TARGET / peak, 4) : 1;
  const silence = Math.round((sampleRate * pauseMs) / 1000);
  const total = samples.length + silence;
  const wav = Buffer.alloc(44 + total * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + total * 2, 4);
  wav.write("WAVE", 8);
  wav.write("fmt ", 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(total * 2, 40);
  samples.forEach((sample, index) => {
    wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample * gain)) * 32767), 44 + index * 2);
  });
  return wav;
}

async function speak(request: ReaderSpeechRequest): Promise<{ wavBase64: string; seconds: number }> {
  const tts = await engineFor(request);
  const loaded = loadAddon(request.addonPath);
  const audio = await loaded.offlineTtsGenerateAsync(tts, {
    text: request.text,
    sid: request.speakerId,
    speed: request.speed,
    enableExternalBuffer: false,
  });
  const wav = toWav(audio.samples, audio.sampleRate, request.pauseMs);
  return { wavBase64: wav.toString("base64"), seconds: (wav.length - 44) / 2 / audio.sampleRate };
}

function isRequest(value: unknown): value is ReaderSpeechRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "number" &&
    "addonPath" in value &&
    typeof value.addonPath === "string" &&
    "modelDirectory" in value &&
    typeof value.modelDirectory === "string" &&
    "kind" in value &&
    (value.kind === "kokoro" || value.kind === "piper") &&
    "speakerId" in value &&
    typeof value.speakerId === "number" &&
    "speed" in value &&
    typeof value.speed === "number" &&
    "pauseMs" in value &&
    typeof value.pauseMs === "number" &&
    "text" in value &&
    typeof value.text === "string"
  );
}

function accept(value: unknown, respond: (response: ReaderSpeechResponse) => void): void {
  if (!isRequest(value)) return;
  queue = queue.then(async () => {
    try {
      respond({ id: value.id, ...(await speak(value)) });
    } catch (error) {
      respond({ id: value.id, error: error instanceof Error ? error.message : "Falha ao gerar a voz." });
    }
  });
}

interface ParentPort {
  on(event: "message", listener: (message: { data: unknown }) => void): void;
  postMessage(value: unknown): void;
  start(): void;
}

function isParentPort(value: unknown): value is ParentPort {
  return typeof value === "object" && value !== null && "postMessage" in value && "start" in value;
}

const parentPort: ParentPort | undefined = isParentPort(process.parentPort) ? process.parentPort : undefined;

if (parentPort) {
  parentPort.on("message", (message) => accept(message.data, (response) => parentPort.postMessage(response)));
  parentPort.start();
} else if (process.send) {
  const send = process.send.bind(process);
  process.on("message", (message: unknown) => accept(message, (response) => send(response)));
  process.on("disconnect", () => process.exit(0));
}
