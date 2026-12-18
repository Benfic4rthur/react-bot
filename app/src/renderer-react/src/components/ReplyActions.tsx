import type { JobTurnUsage } from "@openbot/contracts/ipc-jobs";
import {
  Check,
  Copy,
  Download,
  Gauge,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { visibleMarkdown } from "../lib/markdown-blocks";
import {
  confirmReaderDownload,
  cycleReaderRate,
  pauseReading,
  prefetchReading,
  READER_VOICE_LABELS,
  READER_VOICE_SIZES,
  resumeReading,
  skipReading,
  startReading,
  stopReading,
  useReaderPlayer,
} from "../lib/reader-player";
import { UsageNote } from "./UsageNote";

const ICON_BUTTON =
  "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-300/50 disabled:opacity-40";

export function ReplyActions({
  messageKey,
  text,
  prefetch,
  usage,
  alwaysVisible = true,
}: {
  messageKey: string;
  text: string;
  prefetch: boolean;
  usage?: JobTurnUsage | null;
  alwaysVisible?: boolean;
}) {
  const reader = useReaderPlayer();
  const [copied, setCopied] = useState(false);
  const active = reader.key === messageKey;

  const { voice, voiceReadyCount } = reader;
  useEffect(() => {
    if (prefetch && voice && voiceReadyCount >= 0) prefetchReading(text);
  }, [prefetch, text, voice, voiceReadyCount]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = () => {
    void navigator.clipboard
      .writeText(visibleMarkdown(text).trim())
      .then(() => setCopied(true))
      .catch(() => undefined);
  };

  return (
    <div
      className={`mt-2 flex flex-wrap items-center gap-1 transition-opacity ${alwaysVisible || active ? "" : "opacity-0 focus-within:opacity-100 group-hover:opacity-100"}`}
    >
      <button
        type="button"
        className={ICON_BUTTON}
        onClick={copy}
        aria-label="Copiar resposta"
        title={copied ? "Copiado" : "Copiar"}
      >
        {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
      </button>
      {!active && (
        <button
          type="button"
          className={ICON_BUTTON}
          onClick={() => void startReading(messageKey, text)}
          aria-label="Ouvir resposta"
          title="Ouvir"
        >
          <Volume2 size={14} />
        </button>
      )}
      {active && <ReaderControls />}
      {usage && (
        <span className="ml-1.5">
          <UsageNote usage={usage} />
        </span>
      )}
    </div>
  );
}

export function ReaderControls() {
  const reader = useReaderPlayer();
  const voice = READER_VOICE_LABELS[reader.voice];

  if (reader.status === "needs-download") {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-xs text-zinc-300">
        <span>
          A voz {voice} precisa ser baixada uma vez ({READER_VOICE_SIZES[reader.voice]}).
        </span>
        <button type="button" className={`${ICON_BUTTON} text-sky-300`} onClick={confirmReaderDownload}>
          <Download size={14} />
          Baixar
        </button>
        <button type="button" className={ICON_BUTTON} onClick={stopReading}>
          Cancelar
        </button>
      </div>
    );
  }

  if (reader.status === "downloading") {
    const percent = Math.round((reader.progress ?? 0) * 100);
    return (
      <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-xs text-zinc-300">
        <Loader2 size={14} className="animate-spin text-sky-300" />
        <span>
          Baixando a voz {voice}… {percent}%
        </span>
        <div className="h-1 w-24 overflow-hidden rounded-full bg-white/[0.08]">
          <div className="h-full bg-sky-400 transition-[width]" style={{ width: `${percent}%` }} />
        </div>
      </div>
    );
  }

  if (reader.status === "error") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-red-300" role="alert">
        <span>{reader.error}</span>
        <button type="button" className={ICON_BUTTON} onClick={confirmReaderDownload}>
          Tentar de novo
        </button>
        <button type="button" className={ICON_BUTTON} onClick={stopReading}>
          Fechar
        </button>
      </div>
    );
  }

  const playing = reader.status === "playing" || reader.status === "loading";
  return (
    <div className="flex items-center gap-0.5 rounded-lg border border-sky-300/20 bg-sky-400/[0.06] px-1 py-0.5">
      <button type="button" className={ICON_BUTTON} onClick={() => skipReading(-1)} aria-label="Voltar um trecho">
        <SkipBack size={14} />
      </button>
      <button
        type="button"
        className={`${ICON_BUTTON} text-sky-200`}
        onClick={playing ? pauseReading : resumeReading}
        aria-label={playing ? "Pausar leitura" : "Continuar leitura"}
      >
        {reader.status === "loading" ? (
          <Loader2 size={14} className="animate-spin" />
        ) : playing ? (
          <Pause size={14} />
        ) : (
          <Play size={14} />
        )}
      </button>
      <button type="button" className={ICON_BUTTON} onClick={() => skipReading(1)} aria-label="Pular um trecho">
        <SkipForward size={14} />
      </button>
      <button type="button" className={ICON_BUTTON} onClick={cycleReaderRate} aria-label="Mudar a velocidade">
        <Gauge size={14} />
        {String(reader.rate).replace(".", ",")}x
      </button>
      <button type="button" className={ICON_BUTTON} onClick={stopReading} aria-label="Parar leitura">
        <Square size={13} />
      </button>
      <span className="px-1.5 text-[11px] tabular-nums text-zinc-500">
        {voice} · {Math.min(reader.chunk + 1, reader.chunks)}/{reader.chunks}
      </span>
    </div>
  );
}
