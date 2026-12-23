import type { TrayJob, TrayMeter, TrayPanelAction, TrayPanelState } from "@openbot/contracts/tray-panel";
import { Check, ExternalLink, Pause, PauseCircle, Power, TriangleAlert } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import tunabotIconUrl from "../assets/tunabot-icon.png";
import { coreProviderForRole, useAgentAppearances } from "../lib/agent-appearance";
import type { JobsApi } from "../lib/jobs-api";
import { AgentAvatar } from "./AgentAvatar";

export interface TrayPanelApi extends Pick<JobsApi, "getTrayPanel" | "trayPanelAction" | "onEvent"> {
  requestSafePause?(jobId: string): Promise<unknown>;
  cancelSafePause?(jobId: string): Promise<unknown>;
}

const REFRESH_MS = 10_000;
const SETTLE_MS = 300;
const PROJECT_COLOR = "#38bdf8";

const TONES = {
  work: { label: "Trabalhando", dot: "bg-sky-400", text: "text-zinc-400", mood: "working" },
  wait: { label: "Precisa de você", dot: "bg-amber-400", text: "text-amber-300", mood: "done" },
  bad: { label: "Precisa de você", dot: "bg-rose-400", text: "text-rose-300", mood: "waiting" },
  pause: { label: "Esperando a franquia", dot: "bg-orange-400", text: "text-orange-300", mood: "sleeping" },
} as const;

const BADGES = {
  wait: { icon: Check, color: "bg-emerald-400" },
  bad: { icon: TriangleAlert, color: "bg-rose-400" },
  pause: { icon: Pause, color: "bg-orange-400" },
} as const;

export function TrayPanel({ api }: { api: TrayPanelApi }) {
  const [state, setState] = useState<TrayPanelState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const card = useRef<HTMLDivElement>(null);

  const act = useCallback((action: TrayPanelAction) => void api.trayPanelAction?.(action), [api]);
  const load = useCallback(async () => {
    try {
      const next = await api.getTrayPanel?.();
      if (next) setState(next);
      setNow(Date.now());
    } catch {
      setProblem("Não consegui ler os trabalhos agora.");
    }
  }, [api]);

  useEffect(() => {
    void load();
    let settle: number | undefined;
    const stop = api.onEvent(() => {
      settle ??= window.setTimeout(() => {
        settle = undefined;
        void load();
      }, SETTLE_MS);
    });
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") act({ type: "close" });
    };
    window.addEventListener("keydown", onKey);
    return () => {
      stop();
      window.clearTimeout(settle);
      window.clearInterval(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [api, load, act]);

  const ready = state !== null || problem !== null;
  useEffect(() => {
    const element = card.current;
    if (!ready || !element) return;
    const report = () => act({ type: "resize", height: element.scrollHeight + 2 });
    report();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(report);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [ready, act]);

  if (!ready) return null;

  const changePause = async (job: TrayJob) => {
    setProblem(null);
    try {
      await (job.pause === "asked" ? api.cancelSafePause?.(job.id) : api.requestSafePause?.(job.id));
      await load();
    } catch {
      setProblem("Não deu para mudar a pausa. Abra o TunaBot e tente por lá.");
    }
  };

  const jobs = state?.jobs ?? [];
  const head = jobs[0] ? TONES[jobs[0].tone] : { label: "Parado", dot: "bg-zinc-500" };
  return (
    <div
      ref={card}
      className="max-h-screen overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#17181b] text-zinc-100"
    >
      <div>
        <header className="flex items-center gap-2.5 px-4 pt-3.5 pb-3">
          <img src={tunabotIconUrl} alt="" className="h-6 w-6 rounded-md" />
          <span className="text-[13px] font-semibold">TunaBot</span>
          <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <span className={`h-1.5 w-1.5 rounded-full ${head.dot}`} />
            {head.label}
          </span>
        </header>
        {jobs.map((job) => (
          <JobCard
            key={job.id}
            job={job}
            now={now}
            onOpen={() => act({ type: "open", jobId: job.id })}
            onPause={() => void changePause(job)}
          />
        ))}
        {jobs.length === 0 && (
          <div className="flex items-center gap-3.5 px-4 pb-4">
            <AgentAvatar agent={state?.last?.provider ?? "tunabot"} size={44} mood="sleeping" />
            <div className="min-w-0">
              <p className="text-[13px]">Nenhum trabalho rodando</p>
              {state?.last && <p className="text-xs text-zinc-400">{state.last.text}</p>}
            </div>
          </div>
        )}
        {problem && (
          <p role="alert" className="px-4 pb-3 text-xs text-rose-300">
            {problem}
          </p>
        )}
        <footer className="border-t border-white/[0.07] p-1.5">
          <MenuButton icon={<ExternalLink className="h-4 w-4" />} onClick={() => act({ type: "open" })}>
            Abrir TunaBot
          </MenuButton>
          <MenuButton icon={<Power className="h-4 w-4" />} onClick={() => act({ type: "quit" })}>
            Sair do TunaBot
          </MenuButton>
        </footer>
      </div>
    </div>
  );
}

function JobCard({
  job,
  now,
  onOpen,
  onPause,
}: {
  job: TrayJob;
  now: number;
  onOpen: () => void;
  onPause: () => void;
}) {
  const appearances = useAgentAppearances();
  const core = job.provider ? coreProviderForRole(job.provider) : null;
  const color = core ? appearances[core].color : PROJECT_COLOR;
  const tone = TONES[job.tone];
  const since = job.since ? elapsed(job.since, now) : null;
  return (
    <section
      aria-label={job.name}
      className="border-t border-white/[0.07] not-first-of-type:pt-2.5 first-of-type:border-t-0"
    >
      <div className="space-y-3.5 px-4 pt-1 pb-3.5">
        <div className="flex items-center gap-3.5">
          <Face job={job} color={color} />
          <div className="min-w-0">
            <p className="text-[15px] font-semibold break-words">{job.name}</p>
            <p className={`text-xs ${tone.text}`}>{[job.headline, since].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
        {job.now && (
          <div className="rounded-xl bg-white/[0.04] p-3">
            <p className="text-[11px] text-zinc-500">Fazendo agora</p>
            <p className="mt-0.5 text-[13px] leading-snug break-words">{job.now}</p>
          </div>
        )}
        {job.stage && <Meter meter={job.stage} color={color} />}
        {job.whole && <Meter meter={job.whole} color={PROJECT_COLOR} />}
        {job.quota && (
          <div className="flex items-center justify-between rounded-xl bg-white/[0.04] px-3 py-2 text-xs">
            <span className="text-zinc-400">Franquia: {job.quota.agent}</span>
            <span className="flex gap-3">
              <Quota name="5h" left={job.quota.fiveHours} />
              <Quota name="Semana" left={job.quota.week} />
            </span>
          </div>
        )}
        {job.open && (
          <button
            type="button"
            onClick={onOpen}
            className="w-full rounded-xl bg-amber-400 py-2.5 text-[13px] font-semibold text-zinc-950 hover:bg-amber-300"
          >
            {job.open}
          </button>
        )}
      </div>
      {job.pause && (
        <div className="border-t border-white/[0.07] p-1.5 pb-0">
          <MenuButton icon={<PauseCircle className="h-4 w-4" />} onClick={onPause}>
            {job.pause === "asked" ? "Pausa pedida · cancelar" : "Pausar com segurança"}
          </MenuButton>
        </div>
      )}
    </section>
  );
}

function Face({ job, color }: { job: TrayJob; color: string }) {
  const agent = job.provider ?? "tunabot";
  if (job.tone === "work") {
    const radius = 27.5;
    const length = 2 * Math.PI * radius;
    return (
      <span className="relative flex h-[58px] w-[58px] shrink-0 items-center justify-center">
        <svg width={58} height={58} aria-hidden="true" className="absolute inset-0 -rotate-90">
          <circle cx={29} cy={29} r={radius} fill="none" stroke="white" strokeOpacity="0.08" strokeWidth={3} />
          <circle
            cx={29}
            cy={29}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={3}
            strokeLinecap="round"
            strokeDasharray={length}
            strokeDashoffset={length * (1 - Math.max(1, job.stage?.percent ?? 0) / 100)}
          />
        </svg>
        <AgentAvatar agent={agent} size={36} mood="working" />
      </span>
    );
  }
  const badge = BADGES[job.tone];
  return (
    <span className="relative shrink-0">
      <AgentAvatar agent={agent} size={50} mood={TONES[job.tone].mood} />
      <span
        className={`absolute -right-0.5 -bottom-0.5 flex h-4 w-4 items-center justify-center rounded-full text-[#111214] ring-2 ring-[#17181b] ${badge.color}`}
      >
        <badge.icon className="h-2.5 w-2.5" strokeWidth={3.5} />
      </span>
    </span>
  );
}

function Meter({ meter, color }: { meter: TrayMeter; color: string }) {
  return (
    <div>
      <div className="mb-1.5 flex justify-between gap-3 text-xs">
        <span className="text-zinc-400">{meter.label}</span>
        <span className="font-semibold tabular-nums">{meter.value}</span>
      </div>
      <div
        role="progressbar"
        aria-label={meter.label}
        aria-valuenow={meter.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]"
      >
        <div className="h-full rounded-full" style={{ width: `${meter.percent}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}

function Quota({ name, left }: { name: string; left: number | null }) {
  if (left === null) return null;
  const color = left <= 10 ? "text-rose-400" : left <= 25 ? "text-amber-400" : "text-emerald-400";
  return (
    <span className="tabular-nums">
      <span className="text-zinc-400">{name}</span> <b className={color}>{left}%</b>
    </span>
  );
}

function MenuButton({ icon, onClick, children }: { icon: ReactNode; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-zinc-200 hover:bg-white/[0.07] [&>svg]:text-zinc-400"
    >
      {icon}
      {children}
    </button>
  );
}

function elapsed(iso: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "começou agora";
  if (minutes < 60) return `há ${minutes} min`;
  const rest = minutes % 60;
  return `há ${Math.floor(minutes / 60)} h${rest > 0 ? ` ${rest} min` : ""}`;
}
