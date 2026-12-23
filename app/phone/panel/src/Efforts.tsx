import type { PhoneRoleEffort } from "@openbot/contracts/phone-link";
import { Check, ChevronLeft, ChevronRight, Lock } from "lucide-react";
import { useState } from "react";
import { type SheetTools, useSend } from "./Menus";
import { Face } from "./parts";
import { Sheet } from "./Sheet";

function named({ effort, options }: PhoneRoleEffort): string {
  return options.find((option) => option.id === effort)?.label ?? effort;
}

export function EffortSheet({ jobId, tools }: { jobId: string; tools: SheetTools }) {
  const [role, setRole] = useState<string | null>(null);
  const efforts = (tools.view.job?.id === jobId && tools.view.job.view?.efforts) || [];
  const chosen = efforts.find((entry) => entry.role === role);
  return (
    <Sheet label="Esforço dos agentes" onClose={tools.onClose}>
      {chosen ? (
        <Levels key={chosen.role} jobId={jobId} entry={chosen} tools={tools} onBack={() => setRole(null)} />
      ) : (
        <Agents efforts={efforts} onPick={setRole} />
      )}
    </Sheet>
  );
}

function Agents({ efforts, onPick }: { efforts: PhoneRoleEffort[]; onPick: (role: string) => void }) {
  return (
    <>
      <h2 className="px-3 text-lg font-semibold">Esforço dos agentes</h2>
      <p className="px-3 pb-3 text-sm leading-relaxed text-zinc-400">
        Quanto maior, mais franquia gasta. Quem está trabalhando fica travado até terminar.
      </p>
      {efforts.map((entry) => (
        <button
          key={entry.role}
          type="button"
          disabled={entry.working}
          onClick={() => onPick(entry.role)}
          className="flex min-h-16 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition enabled:active:bg-white/[0.08]"
        >
          <Face name={entry.agent} size={32} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-medium text-zinc-100">{entry.label}</span>
            <span className="block truncate text-[13px] text-zinc-400">
              {entry.working ? `${entry.agent}, trabalhando` : entry.agent}
            </span>
          </span>
          <span className={`shrink-0 text-base font-semibold ${entry.working ? "text-zinc-400" : "text-zinc-100"}`}>
            {named(entry)}
          </span>
          {entry.working ? (
            <Lock className="h-4 w-4 shrink-0 text-zinc-500" aria-label="Travado" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
          )}
        </button>
      ))}
    </>
  );
}

function Levels({
  jobId,
  entry,
  tools,
  onBack,
}: {
  jobId: string;
  entry: PhoneRoleEffort;
  tools: SheetTools;
  onBack: () => void;
}) {
  const { send, status, disabled } = useSend(tools);
  return (
    <>
      <div className="flex items-center gap-1 pb-2">
        <button type="button" onClick={onBack} aria-label="Voltar" className="icon-btn text-zinc-200">
          <ChevronLeft className="h-6 w-6" strokeWidth={1.8} />
        </button>
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold leading-snug">{entry.label}</h2>
          <p className="truncate text-sm text-zinc-400">
            {entry.working ? `${entry.agent} começou a trabalhar. Espere ele terminar.` : entry.agent}
          </p>
        </div>
      </div>
      {entry.options.map((option) => {
        const current = option.id === entry.effort;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={current}
            disabled={disabled || entry.working}
            onClick={() =>
              current
                ? onBack()
                : send(
                    { type: "effort", jobId, role: entry.role, effort: option.id },
                    `${entry.label}: esforço ${option.label}.`,
                  )
            }
            className={`flex min-h-13 w-full items-center justify-between gap-4 rounded-2xl px-3 text-left text-base transition active:bg-white/[0.08] disabled:opacity-40 ${current ? "bg-white/[0.07] font-semibold text-zinc-50" : "text-zinc-200"}`}
          >
            {option.label}
            {current && <Check className="h-5 w-5 shrink-0 text-emerald-400" strokeWidth={2.4} />}
          </button>
        );
      })}
      {status}
    </>
  );
}
