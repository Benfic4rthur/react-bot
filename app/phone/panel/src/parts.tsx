import type { PhoneTone } from "@openbot/contracts/phone-link";
import { useEffect, useState } from "react";
import type { LinkStatus, LinkView } from "./link";

const STATUS: Record<LinkStatus, { label: string; dot: string }> = {
  connecting: { label: "Conectando…", dot: "bg-amber-400" },
  online: { label: "Conectado", dot: "bg-emerald-400" },
  away: { label: "Desconectado", dot: "bg-zinc-500" },
  offline: { label: "Sem internet", dot: "bg-rose-400" },
  revoked: { label: "Desconectado", dot: "bg-rose-400" },
  replaced: { label: "Aberto em outra tela", dot: "bg-zinc-500" },
};

export const TONES: Record<PhoneTone, string> = {
  work: "bg-blue-500/15 text-blue-200",
  wait: "bg-amber-500/15 text-amber-200",
  pause: "bg-orange-500/15 text-orange-200",
  good: "bg-emerald-500/15 text-emerald-200",
  bad: "bg-rose-500/15 text-rose-200",
  idle: "bg-white/[0.07] text-zinc-300",
};

export function LinkState({ status }: { status: LinkStatus }) {
  const { label, dot } = STATUS[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400" role="status">
      <span className={`h-2 w-2 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

export function AwayNotice({ view, onRetry }: { view: LinkView; onRetry: () => void }) {
  if (view.status === "online" || (view.status === "connecting" && !view.heardAt)) return null;
  if (view.status === "connecting") return null;
  const text =
    view.status === "offline"
      ? "Sem conexão com a internet. Tentando de novo sozinho."
      : view.status === "replaced"
        ? "O painel foi aberto em outra tela deste celular."
        : `${view.computer} está desligado, suspenso ou com o TunaBot fechado. Volta sozinho quando ele voltar.`;
  return (
    <div className="card flex items-center gap-3 border-orange-400/25 bg-orange-500/[0.07] p-4">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm text-orange-100">{text}</p>
        {view.heardAt && <p className="text-xs text-zinc-400">Última notícia {ago(view.heardAt, Date.now())}</p>}
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="shrink-0 rounded-xl px-3 py-2 text-sm font-medium text-sky-300"
      >
        Tentar
      </button>
    </div>
  );
}

export function Meter({ label, percent, note, bar }: { label: string; percent: number; note?: string; bar: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-zinc-300">{label}</span>
        <span className="text-lg font-semibold tabular-nums">{percent}%</span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-white/[0.08]"
        role="progressbar"
        aria-label={label}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-700 ${bar}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      {note && <p className="text-xs text-zinc-500">{note}</p>}
    </div>
  );
}

export function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

export function ago(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "agora mesmo";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  return new Date(at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

export function duration(from: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - from) / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}min`;
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
