import type { ReactBotUpdateState } from "@openbot/contracts/ipc-jobs";
import { ArrowDown, RefreshCw } from "lucide-react";
import { useBackgroundSetup } from "../lib/background-setup";
import { READER_VOICE_LABELS, useReaderPlayer } from "../lib/reader-player";

interface UpdateHeaderControlProps {
  updateState: ReactBotUpdateState | null;
  onInstallUpdate: () => void;
}

export function UpdateHeaderControl({ updateState, onInstallUpdate }: UpdateHeaderControlProps) {
  return (
    <div className="flex items-center gap-2">
      <VoiceDownloadBadge />
      <UpdateBadge updateState={updateState} onInstallUpdate={onInstallUpdate} />
    </div>
  );
}

function VoiceDownloadBadge() {
  const reader = useReaderPlayer();
  const setup = useBackgroundSetup();
  const parts = [
    ...(reader.backgroundDownload === null
      ? []
      : [{ label: `voz ${READER_VOICE_LABELS[reader.voice]}`, percent: Math.round(reader.backgroundDownload * 100) }]),
    ...setup.map((item) => ({ label: item.label, percent: item.percent === null ? null : Math.round(item.percent) })),
  ];
  const current = parts[0];
  if (!current) return null;
  const percent = current.percent ?? 0;
  const detail = current.percent === null ? current.label : `${current.label} · ${current.percent}%`;
  return (
    <div
      role="status"
      aria-label="Preparando o ReactBot"
      title={`Baixando e instalando o que o ReactBot precisa: ${detail}`}
      className="flex items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-950/40 px-2.5 py-1.5 text-[11px] text-sky-100"
    >
      <RefreshCw className="h-3.5 w-3.5 animate-spin text-sky-300" />
      <div className="flex flex-col gap-1">
        <span className="max-w-[16rem] truncate leading-none font-medium">Baixando {detail}</span>
        <div className="h-1 w-24 overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full rounded-full bg-sky-400 transition-all"
            style={{ width: `${Math.max(4, percent)}%` }}
          />
        </div>
      </div>
    </div>
  );
}

function UpdateBadge({ updateState, onInstallUpdate }: UpdateHeaderControlProps) {
  if (!updateState) return null;

  if (updateState.phase === "downloading") {
    const pct = updateState.downloadPercent ?? 0;
    return (
      <div
        title={`Baixando ReactBot v${updateState.latestVersion ?? ""} (${pct}%)`}
        className="flex items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-950/40 px-2.5 py-1.5 text-[11px] text-blue-100"
      >
        <div className="flex flex-col gap-1">
          <span className="leading-none font-medium">
            Baixando v{updateState.latestVersion} · {pct}%
          </span>
          <div className="h-1 w-24 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-blue-400 transition-all" style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
        </div>
      </div>
    );
  }

  if (updateState.phase === "installing") {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-950/40 px-2.5 py-1.5 text-[11px] font-medium text-blue-100">
        <RefreshCw className="h-3.5 w-3.5 animate-spin text-blue-300" />
        Instalando v{updateState.latestVersion}...
      </div>
    );
  }

  if (updateState.phase === "ready-to-install") {
    return (
      <div className="group relative flex items-center">
        <button
          type="button"
          aria-label="Instalar atualização"
          title={`Instalar atualização (v${updateState.latestVersion})`}
          onClick={onInstallUpdate}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-500 text-white shadow-md shadow-blue-500/30 transition hover:scale-105 hover:bg-blue-400"
        >
          <ArrowDown className="h-4 w-4" strokeWidth={2.5} />
        </button>
        <span className="pointer-events-none absolute top-full right-0 z-40 mt-2 hidden whitespace-nowrap rounded-lg border border-white/[0.12] bg-[#181a1f] px-2.5 py-1 text-[11px] font-medium text-zinc-100 shadow-xl group-hover:block">
          Instalar atualização (v{updateState.latestVersion})
        </span>
      </div>
    );
  }

  return null;
}
