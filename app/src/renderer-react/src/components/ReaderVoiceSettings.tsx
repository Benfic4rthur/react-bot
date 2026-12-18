import { READER_VOICES, type ReaderSpeechState, type ReaderVoice } from "@openbot/contracts/ipc-jobs";
import { Check, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import {
  READER_VOICE_LABELS,
  READER_VOICE_SIZES,
  readerSpeechState,
  setReaderVoice,
  startReading,
  useReaderPlayer,
} from "../lib/reader-player";
import { ReaderControls } from "./ReplyActions";

const SAMPLE_KEY = "configuracoes-amostra";

const VOICE_NOTES: Record<ReaderVoice, string> = {
  alex: "Kokoro · voz padrão, leitura mais natural",
  santa: "Kokoro · outra voz masculina",
  douglas: "Piper · masculina, mais leve e rápida",
};

export function ReaderVoiceSettings() {
  const reader = useReaderPlayer();
  const [states, setStates] = useState<Partial<Record<ReaderVoice, ReaderSpeechState>>>({});

  useEffect(() => {
    if (reader.status === "downloading") return;
    let cancelled = false;
    void Promise.all(READER_VOICES.map(async (voice) => [voice, await readerSpeechState(voice)] as const)).then(
      (entries) => {
        if (!cancelled) setStates(Object.fromEntries(entries));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [reader.status]);

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-3">
        {READER_VOICES.map((voice) => {
          const selected = reader.voice === voice;
          const ready = states[voice]?.phase === "ready";
          return (
            <button
              key={voice}
              type="button"
              aria-pressed={selected}
              onClick={() => setReaderVoice(voice)}
              className={`rounded-xl border px-3 py-2.5 text-left transition ${
                selected ? "border-sky-300/40 bg-sky-400/[0.08]" : "border-white/[0.08] bg-[#1c1e22] hover:bg-[#23262b]"
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-zinc-100">{READER_VOICE_LABELS[voice]}</span>
                {selected && <Check className="h-4 w-4 text-sky-300" />}
              </span>
              <span className="mt-0.5 block text-xs text-zinc-400">{VOICE_NOTES[voice]}</span>
              <span className={`mt-1 block text-[11px] ${ready ? "text-emerald-400" : "text-zinc-500"}`}>
                {ready ? "Baixada" : `Baixa na primeira vez (${READER_VOICE_SIZES[voice]})`}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {reader.key === SAMPLE_KEY ? (
          <ReaderControls />
        ) : (
          <button
            type="button"
            onClick={() =>
              void startReading(
                SAMPLE_KEY,
                `Olá! Eu sou o ${READER_VOICE_LABELS[reader.voice]}. É assim que eu vou ler as respostas dos agentes para você.`,
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#1c1e22] px-2.5 py-1.5 text-xs text-zinc-300 transition hover:bg-[#25282e]"
          >
            <Volume2 className="h-3.5 w-3.5" />
            Testar voz
          </button>
        )}
      </div>
    </div>
  );
}
