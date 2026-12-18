import type { JobExecutionMode } from "@openbot/contracts/ipc-jobs";
import { FlaskConical, Zap } from "lucide-react";

export function JobModeToggle({
  mode,
  locked,
  onChangeMode,
}: {
  mode: JobExecutionMode;
  locked: boolean;
  onChangeMode: (mode: JobExecutionMode) => void;
}) {
  const live = mode === "openbot_live";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={live}
      aria-label="Agentes reais"
      disabled={locked}
      onClick={() => onChangeMode(live ? "local_sandbox" : "openbot_live")}
      title={
        live
          ? "Agentes reais: podem editar os arquivos do projeto. Clique para mudar para Simulação."
          : "Simulação: simula as etapas sem mexer nos arquivos. Clique para usar Agentes reais."
      }
      className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#191a1e] py-1.5 pl-1.5 pr-2.5 text-xs font-medium text-zinc-200 transition hover:bg-[#23262c] disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        style={{ width: 30, height: 18 }}
        className={`flex shrink-0 items-center rounded-full ring-1 ring-inset transition-colors duration-300 ${
          live ? "bg-sky-500/25 ring-sky-400/40" : "bg-amber-500/20 ring-amber-400/35"
        }`}
      >
        <span
          style={{ width: 14, height: 14, marginLeft: 2, transform: `translateX(${live ? 12 : 0}px)` }}
          className={`flex items-center justify-center rounded-full transition-[transform,background-color] duration-300 ease-out ${
            live ? "bg-sky-300 text-sky-950" : "bg-amber-300 text-amber-950"
          }`}
        >
          {live ? <Zap size={9} strokeWidth={2.5} /> : <FlaskConical size={9} strokeWidth={2.5} />}
        </span>
      </span>
      <span className="relative grid">
        <span
          className={`col-start-1 row-start-1 transition-all duration-300 ${live ? "translate-y-0 opacity-100" : "-translate-y-1.5 opacity-0"}`}
        >
          Agentes reais
        </span>
        <span
          className={`col-start-1 row-start-1 transition-all duration-300 ${live ? "translate-y-1.5 opacity-0" : "translate-y-0 opacity-100"}`}
        >
          Simulação
        </span>
      </span>
    </button>
  );
}
