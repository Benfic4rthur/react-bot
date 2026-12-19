import type {
  VoiceModelId,
  VoiceModelStatus,
  VoiceSettings,
  VoiceSettingsState,
  VoiceTranscriptionResult,
} from "@openbot/contracts/ipc";
import { useCallback, useEffect, useRef, useState } from "react";

export const DICTATION_MODEL: VoiceModelId = "parakeet-tdt-0.6b-v3";
const SAMPLE_RATE = 16_000;
const LIVE_INTERVAL_MS = 1_500;
const MINIMUM_LIVE_SAMPLES = SAMPLE_RATE / 2;
const FINAL_SKIP_TAIL_SAMPLES = SAMPLE_RATE / 4;
const MAXIMUM_SECONDS = 180;
const SPEECH_LEVEL = 0.015;

export type DictationStopReason = "manual" | "silence";

export interface DictationOptions {
  silenceSeconds: number | null;
  onFinished?: (reason: DictationStopReason, text: string) => void;
}

export interface DictationVoiceApi {
  getModelStatus(): Promise<VoiceModelStatus>;
  downloadModel(input: { modelId: VoiceModelId }): Promise<VoiceModelStatus>;
  getSettings(): Promise<VoiceSettingsState>;
  setSettings(settings: VoiceSettings): Promise<VoiceSettings>;
  transcribe(input: { audio: Uint8Array }): Promise<VoiceTranscriptionResult>;
  onModelStatus(listener: (status: VoiceModelStatus) => void): () => void;
}

export interface OpenBotVoiceWindow {
  openbot?: { voice?: DictationVoiceApi };
}

export type DictationPhase = "idle" | "preparing" | "recording" | "finishing";

interface Recording {
  stream: MediaStream;
  context: AudioContext;
  chunks: Float32Array[];
  timer: number;
  pending: Promise<void>;
  stopped: boolean;
  heardSpeech: boolean;
  lastSpeechSample: number;
  lastLiveSamples: number;
  lastLiveText: string;
}

export function useDictation(onText: (text: string) => void, options: DictationOptions = { silenceSeconds: null }) {
  const [phase, setPhase] = useState<DictationPhase>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recording = useRef<Recording | null>(null);
  const textRef = useRef(onText);
  textRef.current = onText;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const host: OpenBotVoiceWindow = window;
  const voice = host.openbot?.voice;

  const stop = useCallback(
    async (reason: DictationStopReason = "manual") => {
      const current = recording.current;
      if (!current || current.stopped || !voice) return;
      current.stopped = true;
      window.clearInterval(current.timer);
      setPhase("finishing");
      for (const track of current.stream.getTracks()) track.stop();
      await current.context.close().catch(() => undefined);
      await current.pending;
      const totalSamples = sampleCount(current.chunks);
      let finalText = "";
      try {
        if (totalSamples > 0) {
          if (current.lastLiveText && totalSamples - current.lastLiveSamples < FINAL_SKIP_TAIL_SAMPLES) {
            finalText = current.lastLiveText;
          } else {
            const audio = toWav(current.chunks);
            const result = await voice.transcribe({ audio });
            finalText = result.text.trim();
          }
          if (finalText) textRef.current(finalText);
        }
      } catch (failure) {
        setError(friendlyError(failure));
      } finally {
        recording.current = null;
        setPhase("idle");
      }
      optionsRef.current.onFinished?.(reason, finalText);
    },
    [voice],
  );

  const start = useCallback(async () => {
    if (!voice || recording.current) return;
    setError(null);
    try {
      setPhase("preparing");
      const settings = await voice.getSettings();
      if (settings.modelId !== DICTATION_MODEL) {
        await voice.setSettings({
          modelId: DICTATION_MODEL,
          language: settings.language,
          preferredLanguages: settings.preferredLanguages,
        });
      }
      const status = await voice.getModelStatus();
      if (status.phase !== "ready") {
        const unsubscribe = voice.onModelStatus((next) => {
          if (next.modelId === DICTATION_MODEL) setProgress(next.progress);
        });
        const done = await voice.downloadModel({ modelId: DICTATION_MODEL }).finally(unsubscribe);
        setProgress(null);
        if (done.phase !== "ready") throw new Error(done.message ?? "Não foi possível preparar o ditado.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const context = new AudioContext({ sampleRate: SAMPLE_RATE });
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      const chunks: Float32Array[] = [];
      const state: Recording = {
        stream,
        context,
        chunks,
        timer: 0,
        pending: Promise.resolve(),
        stopped: false,
        heardSpeech: false,
        lastSpeechSample: 0,
        lastLiveSamples: 0,
        lastLiveText: "",
      };
      processor.onaudioprocess = (event) => {
        const chunk = new Float32Array(event.inputBuffer.getChannelData(0));
        chunks.push(chunk);
        if (levelOf(chunk) >= SPEECH_LEVEL) {
          state.heardSpeech = true;
          state.lastSpeechSample = sampleCount(chunks);
        }
      };
      source.connect(processor);
      processor.connect(context.destination);
      let busy = false;
      state.timer = window.setInterval(() => {
        const samples = sampleCount(chunks);
        if (samples >= MAXIMUM_SECONDS * SAMPLE_RATE) {
          void stop();
          return;
        }
        const silenceSeconds = optionsRef.current.silenceSeconds;
        if (
          silenceSeconds !== null &&
          state.heardSpeech &&
          samples - state.lastSpeechSample >= silenceSeconds * SAMPLE_RATE
        ) {
          void stop("silence");
          return;
        }
        if (busy || samples < MINIMUM_LIVE_SAMPLES) return;
        busy = true;
        const snapshotSamples = samples;
        state.pending = voice
          .transcribe({ audio: toWav(chunks) })
          .then((result) => {
            const trimmed = result.text.trim();
            if (trimmed) {
              state.lastLiveSamples = snapshotSamples;
              state.lastLiveText = trimmed;
            }
            if (!state.stopped && trimmed) textRef.current(trimmed);
          })
          .catch(() => undefined)
          .finally(() => {
            busy = false;
          });
      }, LIVE_INTERVAL_MS);
      recording.current = state;
      setPhase("recording");
    } catch (failure) {
      setProgress(null);
      setPhase("idle");
      setError(friendlyError(failure));
    }
  }, [voice, stop]);

  useEffect(
    () => () => {
      const current = recording.current;
      if (!current) return;
      current.stopped = true;
      window.clearInterval(current.timer);
      for (const track of current.stream.getTracks()) track.stop();
      void current.context.close().catch(() => undefined);
    },
    [],
  );

  return {
    available: Boolean(voice),
    phase,
    progress,
    error,
    stop: () => void stop("manual"),
    toggle: () => (phase === "recording" ? void stop() : phase === "idle" ? void start() : undefined),
  };
}

function levelOf(chunk: Float32Array): number {
  let sum = 0;
  for (const sample of chunk) sum += sample * sample;
  return chunk.length > 0 ? Math.sqrt(sum / chunk.length) : 0;
}

function sampleCount(chunks: readonly Float32Array[]): number {
  return chunks.reduce((sum, chunk) => sum + chunk.length, 0);
}

function toWav(chunks: readonly Float32Array[]): Uint8Array {
  const samples = sampleCount(chunks);
  const wav = new Uint8Array(44 + samples * 2);
  const view = new DataView(wav.buffer);
  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, samples * 2, true);
  let offset = 44;
  for (const chunk of chunks) {
    for (const sample of chunk) {
      view.setInt16(offset, Math.max(-1, Math.min(1, sample)) * 0x7fff, true);
      offset += 2;
    }
  }
  return wav;
}

function friendlyError(failure: unknown): string {
  const message = failure instanceof Error ? failure.message : String(failure);
  if (/NotAllowed|Permission/iu.test(message))
    return "O microfone foi bloqueado. Libere o acesso ao microfone no Windows.";
  if (/NotFound|Requested device/iu.test(message)) return "Nenhum microfone encontrado.";
  if (/not understood|understand/iu.test(message))
    return "Não deu para entender o áudio. Tente falar mais perto do microfone.";
  return `Ditado: ${message}`;
}
