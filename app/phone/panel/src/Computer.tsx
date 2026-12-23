import { HEAT_ALERTS, type PhoneHeat } from "@openbot/contracts/phone-link";
import { Power, Thermometer, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { HeatPoint, LinkView, PhoneLink } from "./link";
import { CommandsOff, Confirm, type SheetTools, useSend } from "./Menus";
import { Ring, useNow } from "./parts";
import { Sheet, SheetRow } from "./Sheet";

const WARM_BELOW_ALERT = 15;
const USUAL_ALERT = 95;
const TRAIL_MS = 5 * 60_000;
const CHART = { width: 320, height: 72, low: 30, high: 105 };

type HeatLevel = "cool" | "warm" | "hot";

const LEVELS: Record<HeatLevel, { label: string; color: string; chip: string }> = {
  cool: { label: "Normal", color: "#34d399", chip: "bg-emerald-400/12 text-emerald-300" },
  warm: { label: "Esquentando", color: "#fbbf24", chip: "bg-amber-400/12 text-amber-300" },
  hot: { label: "Muito quente", color: "#fb7185", chip: "bg-rose-500/20 text-rose-200" },
};

function heatLevel(celsius: number, alertAt: number | null): HeatLevel {
  const limit = alertAt ?? USUAL_ALERT;
  if (celsius >= limit) return "hot";
  return celsius >= limit - WARM_BELOW_ALERT ? "warm" : "cool";
}

function liveHeat(view: LinkView): (PhoneHeat & { celsius: number }) | null {
  const { heat } = view;
  return view.status === "online" && heat?.celsius != null ? { ...heat, celsius: heat.celsius } : null;
}

export function HeatChip({ view, onOpen }: { view: LinkView; onOpen: () => void }) {
  const heat = liveHeat(view);
  if (!heat) return null;
  const level = LEVELS[heatLevel(heat.celsius, heat.alertAt)];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Temperatura do computador: ${heat.celsius} graus`}
      className={`flex h-11 shrink-0 items-center gap-1 rounded-full px-3 max-[374px]:px-2.5 text-[15px] font-semibold tabular-nums transition active:scale-95 ${level.chip}`}
    >
      <Thermometer className="h-4 w-4 max-[374px]:hidden" strokeWidth={2.2} />
      {heat.celsius}°
    </button>
  );
}

export function PowerNotice({ link, view }: { link: PhoneLink; view: LinkView }) {
  const now = useNow(1_000);
  const [problem, setProblem] = useState<string | null>(null);
  const { power } = view;
  if (!power) return null;
  if (view.status !== "online") {
    if (view.status !== "away" || power.stage === "counting") return null;
    return (
      <div className="card flex items-center gap-3 bg-emerald-500/[0.12] p-4" role="status">
        <Power className="h-5 w-5 shrink-0 text-emerald-300" />
        <p className="text-sm text-emerald-50">
          Computador desligado. Os trabalhos ficaram salvos para retomar quando ele for ligado de novo.
        </p>
      </div>
    );
  }
  const seconds = Math.max(0, Math.ceil((Date.parse(power.offAt) - now) / 1_000));
  return (
    <div className="card flex items-center gap-3 bg-rose-500/[0.14] p-4" role="status">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium text-rose-50">
          {power.stage === "counting"
            ? `${power.reason === "heat" ? "Quente demais. " : ""}O computador desliga em ${seconds} s`
            : "Parando os trabalhos, salvando e desligando…"}
        </p>
        {power.reason === "heat" && power.stage === "counting" && (
          <p className="text-xs text-rose-200">Se a temperatura baixar, ele cancela sozinho.</p>
        )}
        {problem && <p className="text-xs text-rose-200">{problem}</p>}
      </div>
      {power.stage === "counting" && (
        <button
          type="button"
          onClick={() => void link.act({ type: "keep-on" }).then(setProblem)}
          className="min-h-11 shrink-0 rounded-xl px-3 text-sm font-semibold text-zinc-50"
        >
          Cancelar
        </button>
      )}
    </div>
  );
}

export function HotNotice({ view, onOpen }: { view: LinkView; onOpen: () => void }) {
  const heat = liveHeat(view);
  if (!heat || view.power || heatLevel(heat.celsius, heat.alertAt) !== "hot") return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="card flex w-full items-center gap-3 bg-rose-500/[0.14] p-4 text-left"
    >
      <TriangleAlert className="h-5 w-5 shrink-0 text-rose-300" />
      <span className="flex-1 text-sm text-rose-50">
        O computador está em {heat.celsius} °C. Toque para acompanhar ou desligar.
      </span>
    </button>
  );
}

export function ComputerSheet({ tools }: { tools: SheetTools }) {
  const { view } = tools;
  const [step, setStep] = useState<"menu" | "off">("menu");
  const { send, status, disabled } = useSend(tools);
  if (step === "off")
    return (
      <Sheet label="Desligar computador" onClose={tools.onClose}>
        {view.commands ? (
          <Confirm
            title="Desligar o computador?"
            text="Os trabalhos param e ficam salvos para retomar. Os outros programas fecham na hora, então o que não foi salvo neles se perde. Você tem 20 segundos para cancelar, e não dá para ligar de novo pelo celular."
            action="Desligar"
            disabled={disabled}
            status={status}
            onBack={() => setStep("menu")}
            onConfirm={() => send({ type: "shut-down" }, "O computador vai desligar.")}
          />
        ) : (
          <CommandsOff />
        )}
      </Sheet>
    );
  return (
    <Sheet label={view.computer} onClose={tools.onClose}>
      <h2 className="px-3 pb-3 text-lg font-semibold">{view.computer}</h2>
      <Temperature view={view} />
      {view.heat && view.commands && <Limits heat={view.heat} disabled={disabled} link={tools.link} />}
      {view.power !== undefined && (
        <SheetRow
          icon={Power}
          label="Desligar computador"
          note={view.power ? "Já está desligando." : "Para e salva os trabalhos antes."}
          danger
          disabled={disabled || view.power !== null}
          onClick={() => setStep("off")}
        />
      )}
    </Sheet>
  );
}

function Temperature({ view }: { view: LinkView }) {
  const heat = liveHeat(view);
  if (!heat) {
    if (!view.heat) return null;
    return (
      <p className="px-3 pb-4 text-sm leading-relaxed text-zinc-400">
        Sem temperatura agora. Confira se o Core Temp está aberto no computador.
      </p>
    );
  }
  const level = LEVELS[heatLevel(heat.celsius, heat.alertAt)];
  return (
    <div className="mb-3 rounded-3xl bg-black/25 px-4 pt-5 pb-4">
      <div className="flex items-center gap-5">
        <Ring percent={Math.min(100, heat.celsius)} color={level.color} size={112} width={8}>
          <span className="text-[28px] font-bold tabular-nums tracking-tight">{heat.celsius}°</span>
        </Ring>
        <div className="min-w-0 space-y-1">
          <p className="text-lg font-semibold" style={{ color: level.color }}>
            {level.label}
          </p>
          <p className="text-sm leading-snug text-zinc-400">Núcleo mais quente, ao vivo</p>
        </div>
      </div>
      <Trail points={view.heatTrail} color={level.color} alertAt={heat.alertAt} />
    </div>
  );
}

function Limits({ heat, disabled, link }: { heat: PhoneHeat; disabled: boolean; link: PhoneLink }) {
  const [problem, setProblem] = useState<string | null>(null);
  const change = (alertAt: number | null, autoOff: boolean) =>
    void link.act({ type: "heat", alertAt, autoOff }).then(setProblem);
  return (
    <section className="mb-3 space-y-4 rounded-3xl bg-black/25 p-4" aria-label="Proteção contra calor">
      <div className="space-y-2.5">
        <h3 className="text-[15px] font-medium">Temperatura máxima</h3>
        <div className="grid grid-cols-6 gap-1.5">
          {HEAT_ALERTS.map((limit) => (
            <button
              key={limit}
              type="button"
              aria-pressed={heat.alertAt === limit}
              disabled={disabled}
              onClick={() => change(limit, heat.autoOff)}
              className={`min-h-11 rounded-xl text-sm font-medium tabular-nums transition ${heat.alertAt === limit ? "bg-zinc-100 text-[#111214]" : "bg-white/[0.08] text-zinc-200"}`}
            >
              {limit}°
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={heat.autoOff}
        disabled={disabled || heat.alertAt === null}
        onClick={() => change(heat.alertAt, !heat.autoOff)}
        className="flex min-h-11 w-full items-center gap-4 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium">Desligar se não esfriar</span>
          <span className="block text-xs leading-snug text-zinc-500">
            1 minuto acima do máximo, avisa e espera mais 1 minuto. Se baixar, não desliga.
          </span>
        </span>
        <span
          aria-hidden="true"
          className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition ${heat.autoOff ? "bg-emerald-500" : "bg-white/15"}`}
        >
          <span className={`h-6 w-6 rounded-full bg-white transition ${heat.autoOff ? "translate-x-5" : ""}`} />
        </span>
      </button>
      {problem && (
        <p role="alert" className="text-sm text-rose-300">
          {problem}
        </p>
      )}
    </section>
  );
}

function Trail({ points, color, alertAt }: { points: HeatPoint[]; color: string; alertAt: number | null }) {
  const now = useNow(1_000);
  const from = now - TRAIL_MS;
  const y = (celsius: number) => {
    const share = (Math.min(CHART.high, Math.max(CHART.low, celsius)) - CHART.low) / (CHART.high - CHART.low);
    return Math.round((1 - share) * CHART.height * 10) / 10;
  };
  const x = (at: number) => Math.round(((Math.max(from, Math.min(now, at)) - from) / TRAIL_MS) * CHART.width * 10) / 10;
  const last = points.at(-1);
  if (!last) return null;
  const line = [...points.map((point) => `${x(point.at)},${y(point.celsius)}`), `${CHART.width},${y(last.celsius)}`];
  const recent = points.filter((point) => point.at >= from).map((point) => point.celsius);
  const peak = Math.max(last.celsius, ...recent);
  return (
    <figure className="mt-5 space-y-2">
      <svg
        viewBox={`0 0 ${CHART.width} ${CHART.height}`}
        preserveAspectRatio="none"
        className="h-[72px] w-full"
        aria-hidden="true"
      >
        {alertAt !== null && (
          <line
            x1="0"
            x2={CHART.width}
            y1={y(alertAt)}
            y2={y(alertAt)}
            stroke="#fb7185"
            strokeOpacity="0.45"
            strokeDasharray="4 5"
            vectorEffect="non-scaling-stroke"
          />
        )}
        <polyline
          points={line.join(" ")}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <figcaption className="flex justify-between text-xs text-zinc-500">
        <span>Últimos 5 minutos</span>
        <span className="tabular-nums">Máxima {peak} °C</span>
      </figcaption>
    </figure>
  );
}
