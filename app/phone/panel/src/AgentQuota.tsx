import type { PhoneAgentQuota, PhoneJobCard, PhoneQuotaWindow } from "@openbot/contracts/phone-link";
import type { LinkView } from "./link";
import type { SheetTools } from "./Menus";
import { useNow } from "./parts";
import { Sheet } from "./Sheet";

const LOW = 10;
const SHORT = 25;

function color(left: number): string {
  if (left <= LOW) return "#fb7185";
  return left <= SHORT ? "#fbbf24" : "#34d399";
}

export function quotaCard(view: LinkView): PhoneJobCard | null {
  const cards = view.jobs?.filter((job) => job.agentQuota && !job.archived) ?? [];
  return cards.find((job) => job.tone === "work") ?? cards[0] ?? null;
}

export function QuotaChip({ view, job, onOpen }: { view: LinkView; job: PhoneJobCard | null; onOpen: () => void }) {
  const quota = view.status === "online" ? job?.agentQuota : null;
  if (!quota) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Franquia de ${job?.agent ?? "agente"}: ${spoken(quota)}`}
      className="flex h-11 shrink-0 flex-col justify-center rounded-full bg-white/[0.07] px-3 max-[374px]:px-2 text-[11px] leading-[15px] transition active:scale-95"
    >
      {quota.fiveHours && <Line name="5h" left={quota.fiveHours.left} />}
      {quota.week && <Line name="Sem" left={quota.week.left} />}
    </button>
  );
}

function spoken({ fiveHours, week }: PhoneAgentQuota): string {
  return [fiveHours && `restam ${fiveHours.left}% das 5 horas`, week && `restam ${week.left}% da semana`]
    .filter(Boolean)
    .join(", ");
}

function Line({ name, left }: { name: string; left: number }) {
  return (
    <span className="flex justify-between gap-1.5">
      <span className="text-zinc-400">{name}</span>
      <span className="font-semibold tabular-nums" style={{ color: color(left) }}>
        {left}%
      </span>
    </span>
  );
}

export function QuotaSheet({ jobId, tools }: { jobId: string; tools: SheetTools }) {
  const now = useNow(30_000);
  const job = tools.view.jobs?.find((card) => card.id === jobId);
  const quota = job?.agentQuota;
  return (
    <Sheet label="Franquia do agente" onClose={tools.onClose}>
      <h2 className="px-3 text-lg font-semibold">Franquia de {job?.agent ?? "agente"}</h2>
      <p className="px-3 pb-4 text-sm text-zinc-500">Quanto ainda resta do agente deste trabalho.</p>
      {quota ? (
        <div className="space-y-6 rounded-3xl bg-black/25 p-4">
          {quota.fiveHours && <Meter name="5 horas" window={quota.fiveHours} now={now} />}
          {quota.week && <Meter name="Semana" window={quota.week} now={now} />}
        </div>
      ) : (
        <p className="px-3 pb-4 text-sm text-zinc-400">Nenhum agente está em uso agora.</p>
      )}
    </Sheet>
  );
}

function Meter({ name, window, now }: { name: string; window: PhoneQuotaWindow; now: number }) {
  return (
    <div className="space-y-2">
      <p className="flex items-baseline justify-between">
        <span className="text-[15px] font-medium">{name}</span>
        <span className="text-xl font-bold tabular-nums" style={{ color: color(window.left) }}>
          {window.left}%
        </span>
      </p>
      <div className="h-2 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full" style={{ width: `${window.left}%`, background: color(window.left) }} />
      </div>
      {window.renewsAt && <p className="text-xs text-zinc-500">{renews(Date.parse(window.renewsAt), now)}</p>}
    </div>
  );
}

function renews(at: number, now: number): string {
  const when = new Date(at).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const minutes = Math.max(0, Math.round((at - now) / 60_000));
  if (minutes >= 48 * 60) return `Renova em ${Math.round(minutes / 1_440)} dias (${when})`;
  return `Renova em ${minutes >= 60 ? `${Math.floor(minutes / 60)} h ` : ""}${minutes % 60} min (${when})`;
}
