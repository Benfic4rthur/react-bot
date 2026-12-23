import { type ComputerHeat, HEAT_ALERT_DEFAULT, HEAT_ALERTS } from "@openbot/contracts/phone-link";
import { Thermometer } from "lucide-react";
import type { JobsApi } from "../lib/jobs-api";

const BUTTON =
  "rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50";

export function RemoteHeatCard({
  heat,
  busy,
  onRun,
}: {
  heat: ComputerHeat;
  busy: boolean;
  onRun: (action: (api: JobsApi) => ReturnType<NonNullable<JobsApi["getRemoteControl"]>> | undefined) => void;
}) {
  const on = heat.status !== "off";
  return (
    <section
      aria-label="Temperatura do computador"
      className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5"
    >
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={on}
          disabled={busy || heat.status === "installing"}
          onChange={(event) => {
            const input = { on: event.target.checked, alertAt: heat.alertAt, autoOff: heat.autoOff };
            onRun((api) => api.setRemoteHeat?.(input));
          }}
          className="mt-0.5 h-4 w-4 accent-sky-500"
        />
        <span>
          <span className="block text-sm text-zinc-100">Monitorar a temperatura pelo celular</span>
          <span className="block text-xs text-zinc-400">
            Mostra no painel, ao vivo, o núcleo mais quente do processador. Usa o Core Temp, e instala se você não
            tiver.
          </span>
        </span>
      </label>
      {on && (
        <div className="space-y-3 pl-7">
          <HeatStatus heat={heat} busy={busy} onRun={onRun} />
          <label className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
            Temperatura máxima
            <select
              value={heat.alertAt ?? "off"}
              disabled={busy}
              onChange={(event) => {
                const alertAt = HEAT_ALERTS.find((entry) => String(entry) === event.target.value) ?? null;
                onRun((api) => api.setRemoteHeat?.({ on: true, alertAt, autoOff: heat.autoOff && alertAt !== null }));
              }}
              className="rounded-lg border border-white/[0.1] bg-[#111214] px-2 py-1 text-xs text-zinc-100"
            >
              {HEAT_ALERTS.map((entry) => (
                <option key={entry} value={entry}>
                  {entry} °C{entry === HEAT_ALERT_DEFAULT ? " (padrão)" : ""}
                </option>
              ))}
              <option value="off">Sem limite</option>
            </select>
          </label>
          <p className="text-xs text-zinc-400">Depois de 1 minuto acima dela, o celular recebe um aviso.</p>
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              checked={heat.autoOff}
              disabled={busy || heat.alertAt === null}
              onChange={(event) => {
                const autoOff = event.target.checked;
                onRun((api) => api.setRemoteHeat?.({ on: true, alertAt: heat.alertAt, autoOff }));
              }}
              className="mt-0.5 h-4 w-4 accent-sky-500"
            />
            <span>
              <span className="block text-xs text-zinc-100">Desligar o computador se não esfriar</span>
              <span className="block text-xs text-zinc-400">
                Depois de 1 minuto acima do máximo, avisa e espera mais 1 minuto. Se não baixar, para e salva os
                trabalhos e desliga. Os outros programas fecham sem salvar.
              </span>
            </span>
          </label>
        </div>
      )}
    </section>
  );
}

function HeatStatus({ heat, busy, onRun }: Parameters<typeof RemoteHeatCard>[0]) {
  if (heat.status === "reading")
    return (
      <p className="flex items-center gap-1.5 text-sm text-zinc-100" role="status">
        <Thermometer className="h-4 w-4 text-sky-300" />
        <span className="tabular-nums">{heat.celsius} °C</span>
        <span className="text-xs text-zinc-400">
          agora{heat.max ? `, o limite do processador é ${heat.max} °C` : ""}
        </span>
      </p>
    );
  if (heat.status === "installing")
    return (
      <p className="text-xs text-sky-200" role="status">
        Instalando o Core Temp. O Windows vai pedir a sua permissão.
      </p>
    );
  return (
    <div className="space-y-2">
      <p className="text-xs leading-relaxed text-zinc-300" role="status">
        {heat.status === "missing"
          ? "O Core Temp não está neste computador. Ele é gratuito para uso pessoal e vem do site oficial. Ao instalar, você aceita os termos dele em alcpu.com/CoreTemp/terms.html."
          : heat.canOpen
            ? "O Core Temp está fechado. O Windows pede permissão para abrir."
            : "Esperando o Core Temp abrir."}
      </p>
      {heat.problem && (
        <p role="alert" className="text-xs text-rose-300">
          {heat.problem}
        </p>
      )}
      {heat.status === "missing" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onRun((api) => api.installHeatProgram?.())}
          className={BUTTON}
        >
          Baixar e instalar
        </button>
      )}
      {heat.status === "closed" && heat.canOpen && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onRun((api) => api.openHeatProgram?.())}
          className={BUTTON}
        >
          Abrir o Core Temp
        </button>
      )}
    </div>
  );
}
