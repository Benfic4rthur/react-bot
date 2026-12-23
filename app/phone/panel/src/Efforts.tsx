import type { PhoneJobView, PhoneRoleEffort } from "@openbot/contracts/phone-link";
import { Check, ChevronRight, Lock } from "lucide-react";
import type { Menu, SheetTools } from "./Menus";
import { useSend } from "./Menus";
import { Face } from "./parts";
import { Sheet } from "./Sheet";

function named({ effort, options }: PhoneRoleEffort): string {
  return options.find((option) => option.id === effort)?.label ?? effort;
}

export function Efforts({ job, onMenu }: { job: PhoneJobView; onMenu: (menu: Menu) => void }) {
  if (!job.efforts?.length) return null;
  return (
    <section className="space-y-3" aria-label="Esforço dos agentes">
      <h2 className="title-2">Esforço dos agentes</h2>
      <div className="card divide-y divide-white/[0.06]">
        {job.efforts.map((entry) => (
          <button
            key={entry.role}
            type="button"
            disabled={entry.working}
            onClick={() => onMenu({ type: "effort", jobId: job.id, role: entry.role })}
            className="flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left transition first:rounded-t-3xl last:rounded-b-3xl enabled:active:bg-white/[0.06]"
          >
            <Face name={entry.agent} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-medium text-zinc-100">{entry.label}</span>
              <span className="block truncate text-[13px] text-zinc-400">
                {entry.agent}
                {entry.working && " · trabalhando agora"}
              </span>
            </span>
            <span className={`shrink-0 text-[15px] font-semibold ${entry.working ? "text-zinc-400" : "text-zinc-100"}`}>
              {named(entry)}
            </span>
            {entry.working ? (
              <Lock className="h-4 w-4 shrink-0 text-zinc-500" aria-label="Travado" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
            )}
          </button>
        ))}
      </div>
      {job.efforts.some((entry) => entry.working) && (
        <p className="px-1 text-[13px] leading-relaxed text-zinc-500">
          O esforço de quem está trabalhando fica travado até ele terminar.
        </p>
      )}
    </section>
  );
}

export function EffortSheet({ jobId, role, tools }: { jobId: string; role: string; tools: SheetTools }) {
  const { send, status, disabled } = useSend(tools);
  const job = tools.view.job?.id === jobId ? tools.view.job.view : null;
  const entry = job?.efforts?.find((item) => item.role === role);
  if (!entry) return null;
  return (
    <Sheet label={`Esforço de ${entry.agent}`} onClose={tools.onClose}>
      <h2 className="px-3 text-lg font-semibold">Esforço de {entry.agent}</h2>
      <p className="px-3 pb-3 text-sm leading-relaxed text-zinc-400">
        {entry.working
          ? `${entry.agent} começou a trabalhar. O esforço só muda quando ele terminar.`
          : `${entry.label}. Vale na próxima vez que ele trabalhar aqui. Quanto maior, mais franquia gasta.`}
      </p>
      {entry.options.map((option) => {
        const chosen = option.id === entry.effort;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={chosen}
            disabled={disabled || entry.working}
            onClick={() =>
              chosen
                ? tools.onClose()
                : send({ type: "effort", jobId, role, effort: option.id }, `${entry.agent}: esforço ${option.label}.`)
            }
            className={`flex min-h-13 w-full items-center justify-between gap-4 rounded-2xl px-3 text-left text-base transition active:bg-white/[0.08] disabled:opacity-40 ${chosen ? "bg-white/[0.07] font-semibold text-zinc-50" : "text-zinc-200"}`}
          >
            {option.label}
            {chosen && <Check className="h-5 w-5 shrink-0 text-emerald-400" strokeWidth={2.4} />}
          </button>
        );
      })}
      {status}
    </Sheet>
  );
}
