import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { open, rename } from "node:fs/promises";
import { join } from "node:path";
import type {
  ReaderSpeechState,
  ReaderVoice,
  SynthesizedReaderSpeech,
  SynthesizeReaderInput,
} from "@openbot/contracts/ipc-jobs";
import type { ReaderEngineKind, ReaderSpeechHostProcess, ReaderSpeechResponse } from "./reader-speech-protocol";

type ReaderAssetId = "engine" | ReaderEngineKind;

interface ReaderAsset {
  folder: string;
  url: string;
  bytes: number;
  digest: { algorithm: "sha256" | "sha512"; encoding: "hex" | "base64"; value: string };
  stripComponents: number;
}

const READY_MARKER = ".pronto";
const IDLE_SHUTDOWN_MS = 10 * 60 * 1000;
const QUOTE_KOKORO_SPEAKER = 42;

const ASSETS: Record<ReaderAssetId, ReaderAsset> = {
  engine: {
    folder: "motor",
    url: "https://registry.npmjs.org/sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-1.13.8.tgz",
    bytes: 8_894_875,
    digest: {
      algorithm: "sha512",
      encoding: "base64",
      value: "oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g==",
    },
    stripComponents: 1,
  },
  kokoro: {
    folder: "kokoro-multi-lang-v1_0",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2",
    bytes: 349_886_476,
    digest: {
      algorithm: "sha256",
      encoding: "hex",
      value: "60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4",
    },
    stripComponents: 1,
  },
  piper: {
    folder: "vits-piper-pt_BR-faber-medium",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-pt_BR-faber-medium.tar.bz2",
    bytes: 67_183_065,
    digest: {
      algorithm: "sha256",
      encoding: "hex",
      value: "7add3f923ad6bc25ca8a192805fd1a64d1b3893e4611c4a9719545a825039a83",
    },
    stripComponents: 1,
  },
};

const VOICES: Record<ReaderVoice, { kind: ReaderEngineKind; speakerId: number }> = {
  alex: { kind: "kokoro", speakerId: 43 },
  santa: { kind: "kokoro", speakerId: 44 },
  douglas: { kind: "piper", speakerId: 0 },
};

interface PendingSpeech {
  resolve: (speech: SynthesizedReaderSpeech) => void;
  reject: (error: Error) => void;
}

export interface ReaderSpeechServiceOptions {
  root: string;
  platform: NodeJS.Platform;
  spawnHost: () => ReaderSpeechHostProcess;
}

function tarExecutable(platform: NodeJS.Platform): string {
  if (platform !== "win32") return "tar";
  return join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
}

function runTar(executable: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(executable, args, { windowsHide: true }, (error) => {
      if (error) reject(new Error("Não foi possível descompactar a voz."));
      else resolve();
    });
  });
}

export class ReaderSpeechService {
  private readonly downloads = new Map<ReaderAssetId, Promise<void>>();
  private readonly received = new Map<ReaderAssetId, number>();
  private readonly failures = new Map<ReaderAssetId, string>();
  private readonly pending = new Map<number, PendingSpeech>();
  private host: ReaderSpeechHostProcess | null = null;
  private nextId = 1;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: ReaderSpeechServiceOptions) {}

  getState(voice: ReaderVoice): ReaderSpeechState {
    if (this.options.platform !== "win32") {
      return { phase: "error", progress: null, error: "A leitura em voz está disponível só no Windows." };
    }
    const needed = this.assetsFor(voice);
    if (needed.every((id) => this.isInstalled(id))) return { phase: "ready", progress: 1, error: null };
    const failure = needed.map((id) => this.failures.get(id)).find((message) => message !== undefined);
    if (needed.some((id) => this.downloads.has(id))) {
      const total = needed.reduce((sum, id) => sum + ASSETS[id].bytes, 0);
      const done = needed.reduce(
        (sum, id) =>
          sum + (this.isInstalled(id) ? ASSETS[id].bytes : Math.min(this.received.get(id) ?? 0, ASSETS[id].bytes)),
        0,
      );
      return { phase: "downloading", progress: total > 0 ? done / total : null, error: null };
    }
    if (failure) return { phase: "error", progress: null, error: failure };
    return { phase: "missing", progress: null, error: null };
  }

  prepare(voice: ReaderVoice): ReaderSpeechState {
    if (this.options.platform === "win32") {
      const missing = this.assetsFor(voice).filter((id) => !this.isInstalled(id));
      let chain: Promise<void> = Promise.resolve();
      for (const id of missing) chain = this.download(id, chain);
    }
    return this.getState(voice);
  }

  synthesize(input: SynthesizeReaderInput): Promise<SynthesizedReaderSpeech> {
    const voice = VOICES[input.voice];
    if (this.getState(input.voice).phase !== "ready") {
      return Promise.reject(new Error("A voz ainda não foi baixada."));
    }
    const host = this.ensureHost();
    const id = this.nextId++;
    this.touch();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      host.send({
        id,
        addonPath: join(this.folderOf("engine"), "sherpa-onnx.node"),
        modelDirectory: this.folderOf(voice.kind),
        kind: voice.kind,
        speakerId: input.style === "quote" && voice.kind === "kokoro" ? QUOTE_KOKORO_SPEAKER : voice.speakerId,
        speed: input.style === "heading" ? 0.95 : 1,
        pauseMs: input.pauseMs,
        text: speakableText(input.text),
      });
    });
  }

  dispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.host?.kill();
    this.host = null;
  }

  private assetsFor(voice: ReaderVoice): ReaderAssetId[] {
    return ["engine", VOICES[voice].kind];
  }

  private folderOf(id: ReaderAssetId): string {
    return join(this.options.root, ASSETS[id].folder);
  }

  private isInstalled(id: ReaderAssetId): boolean {
    return existsSync(join(this.folderOf(id), READY_MARKER));
  }

  private download(id: ReaderAssetId, after: Promise<void>): Promise<void> {
    if (this.isInstalled(id)) return after;
    const running = this.downloads.get(id);
    if (running) return running;
    this.failures.delete(id);
    this.received.set(id, 0);
    const task = after
      .then(() => this.fetchAndExtract(id))
      .catch((error: unknown) => {
        this.failures.set(id, error instanceof Error ? error.message : "Falha ao baixar a voz.");
      })
      .finally(() => {
        this.downloads.delete(id);
        this.received.delete(id);
      });
    this.downloads.set(id, task);
    return task;
  }

  private async fetchAndExtract(id: ReaderAssetId): Promise<void> {
    const asset = ASSETS[id];
    const staging = join(this.options.root, ".baixando");
    mkdirSync(staging, { recursive: true });
    const archive = join(staging, `${asset.folder}.download`);
    const unpacked = join(staging, asset.folder);
    rmSync(unpacked, { recursive: true, force: true });
    try {
      const response = await fetch(asset.url);
      if (!response.ok || !response.body) throw new Error("Não foi possível baixar a voz. Verifique a internet.");
      const hash = createHash(asset.digest.algorithm);
      const file = await open(archive, "w");
      try {
        for await (const chunk of response.body) {
          hash.update(chunk);
          await file.write(chunk);
          this.received.set(id, (this.received.get(id) ?? 0) + chunk.byteLength);
        }
      } finally {
        await file.close();
      }
      if (hash.digest(asset.digest.encoding) !== asset.digest.value) {
        throw new Error("O arquivo da voz veio corrompido. Tente de novo.");
      }
      mkdirSync(unpacked, { recursive: true });
      await runTar(tarExecutable(this.options.platform), [
        "-xf",
        archive,
        "-C",
        unpacked,
        `--strip-components=${asset.stripComponents}`,
      ]);
      writeFileSync(join(unpacked, READY_MARKER), "");
      const target = this.folderOf(id);
      rmSync(target, { recursive: true, force: true });
      await rename(unpacked, target);
    } finally {
      rmSync(archive, { force: true });
      rmSync(unpacked, { recursive: true, force: true });
    }
  }

  private ensureHost(): ReaderSpeechHostProcess {
    if (this.host) return this.host;
    const host = this.options.spawnHost();
    host.onResponse((response) => this.settle(response));
    host.onExit(() => {
      if (this.host === host) this.host = null;
      for (const entry of this.pending.values()) entry.reject(new Error("O motor de voz parou."));
      this.pending.clear();
    });
    this.host = host;
    return host;
  }

  private settle(response: ReaderSpeechResponse): void {
    const entry = this.pending.get(response.id);
    if (!entry) return;
    this.pending.delete(response.id);
    this.touch();
    if ("error" in response) entry.reject(new Error(response.error));
    else entry.resolve({ wavBase64: response.wavBase64, seconds: response.seconds });
  }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.pending.size > 0) return this.touch();
      this.host?.kill();
      this.host = null;
    }, IDLE_SHUTDOWN_MS);
  }
}

const UNSPEAKABLE =
  /\p{Extended_Pictographic}|\p{So}|\p{Cs}|\p{Co}|\u{FE0F}|\u{FE0E}|\u{200D}|\u{20E3}|[\u{1F3FB}-\u{1F3FF}]/gu;

export function speakableText(text: string): string {
  return text.replace(/°/gu, " graus").replace(UNSPEAKABLE, " ").replace(/\s+/gu, " ").trim();
}
