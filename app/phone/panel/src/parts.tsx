import type { PhoneJobCard, PhoneTone } from "@openbot/contracts/phone-link";
import { Check, Pause, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { AgentAvatar } from "../../../src/renderer-react/src/components/AgentAvatar";
import { DEFAULT_AGENT_APPEARANCES, type MascotMood } from "../../../src/renderer-react/src/lib/agent-appearance";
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
  work: "text-sky-300",
  wait: "text-amber-300",
  pause: "text-orange-300",
  good: "text-emerald-300",
  bad: "text-rose-300",
  idle: "text-zinc-400",
};

const MOODS: Record<PhoneTone, MascotMood> = {
  work: "working",
  wait: "waiting",
  pause: "sleeping",
  good: "done",
  bad: "waiting",
  idle: "idle",
};

const PROVIDERS = [
  { name: "GPT", role: "codex" },
  { name: "Claude", role: "claude" },
  { name: "Antigravity", role: "antigravity" },
] as const;

export function agentRole(name: string | null | undefined): (typeof PROVIDERS)[number]["role"] | null {
  return PROVIDERS.find((provider) => name?.startsWith(provider.name))?.role ?? null;
}

export function agentColor(name: string | null | undefined): string {
  const role = agentRole(name);
  return role ? DEFAULT_AGENT_APPEARANCES[role].color : "#38bdf8";
}

export function Face({
  name,
  size,
  mood = "idle",
}: {
  name: string | null | undefined;
  size: number;
  mood?: MascotMood;
}) {
  const role = agentRole(name);
  if (role) return <AgentAvatar agent={role} size={size} mood={mood} />;
  return <img src="/icon-192.png" alt="" width={size} height={size} className="shrink-0 rounded-[24%]" />;
}

export function Ring({
  percent,
  color,
  size,
  width,
  children,
}: {
  percent: number | null;
  color: string;
  size: number;
  width: number;
  children: React.ReactNode;
}) {
  const radius = (size - width) / 2;
  const length = 2 * Math.PI * radius;
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      {percent !== null && (
        <svg width={size} height={size} aria-hidden="true" className="absolute inset-0 -rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="white"
            strokeOpacity="0.08"
            strokeWidth={width}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={width}
            strokeLinecap="round"
            strokeDasharray={length}
            strokeDashoffset={length * (1 - Math.max(1, percent) / 100)}
            className="transition-[stroke-dashoffset] duration-700"
          />
        </svg>
      )}
      {children}
    </span>
  );
}

const BADGES: Partial<Record<PhoneTone, { icon: typeof Check; color: string }>> = {
  good: { icon: Check, color: "bg-emerald-400" },
  pause: { icon: Pause, color: "bg-orange-400" },
  bad: { icon: TriangleAlert, color: "bg-rose-400" },
};

export function JobFace({ job, size }: { job: PhoneJobCard; size: number }) {
  const badge = BADGES[job.tone];
  const percent = job.tone === "work" ? job.percent : null;
  return (
    <Ring percent={percent} color={agentColor(job.agent)} size={size} width={3}>
      <Face name={job.agent} size={Math.round(size * (percent === null ? 0.78 : 0.6))} mood={MOODS[job.tone]} />
      {badge && (
        <span
          className={`absolute right-0 bottom-0 flex h-4 w-4 items-center justify-center rounded-full text-[#111214] ring-2 ring-[#17181b] ${badge.color}`}
        >
          <badge.icon className="h-2.5 w-2.5" strokeWidth={3.5} />
        </span>
      )}
    </Ring>
  );
}

export function LinkState({ status }: { status: LinkStatus }) {
  const { label, dot } = STATUS[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400" role="status">
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

export function AwayNotice({ view, onRetry }: { view: LinkView; onRetry: () => void }) {
  if (view.status === "online" || view.status === "connecting") return null;
  if (view.status === "away" && view.power?.stage === "stopping") return null;
  const text =
    view.status === "offline"
      ? "Sem conexão com a internet. Tentando de novo sozinho."
      : view.status === "replaced"
        ? "O painel foi aberto em outra tela deste celular."
        : `${view.computer} está desligado, suspenso ou com o TunaBot fechado. Volta sozinho quando ele voltar.`;
  return (
    <div className="card flex items-center gap-3 bg-orange-500/[0.12] p-4">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm text-orange-100">{text}</p>
        {view.heardAt && <p className="text-xs text-zinc-400">Última notícia {ago(view.heardAt, Date.now())}</p>}
      </div>
      <button type="button" onClick={onRetry} className="min-h-11 shrink-0 rounded-xl px-3 text-sm font-semibold">
        Tentar
      </button>
    </div>
  );
}

export function Meter({
  label,
  percent,
  note,
  color,
}: {
  label: string;
  percent: number;
  note?: string;
  color: string;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-zinc-300">{label}</span>
        <span className="text-sm font-semibold tabular-nums">{percent}%</span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]"
        role="progressbar"
        aria-label={label}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="h-full rounded-full transition-[width] duration-700"
          style={{ width: `${percent}%`, backgroundColor: color }}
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
