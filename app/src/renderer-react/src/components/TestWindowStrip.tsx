import type { TestWindowAction, TestWindowState } from "@openbot/contracts/ipc-jobs";
import { Eye, EyeOff, Volume2, VolumeX } from "lucide-react";
import { useEffect, useState } from "react";
import { resolveDesktopJobsApi } from "../lib/jobs-api";

const REFRESH_MS = 1_500;
const BUTTON =
  "flex shrink-0 items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.06] px-2 py-1 font-medium text-zinc-100 transition hover:bg-white/[0.12]";

export function TestWindowStrip() {
  const [state, setState] = useState<TestWindowState | null>(null);

  useEffect(() => {
    const api = resolveDesktopJobsApi();
    if (!api?.getTestWindow) return;
    let active = true;
    const refresh = () => {
      void api
        .getTestWindow?.()
        .then((next) => {
          if (active) setState(next);
        })
        .catch(() => undefined);
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  if (!state || state.windows === 0) return null;

  const control = (action: TestWindowAction) => {
    void resolveDesktopJobsApi()
      ?.controlTestWindow?.(action)
      .then(setState)
      .catch(() => undefined);
  };

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-400/25 bg-emerald-500/[0.07] px-2.5 py-1.5 text-[11px]">
      <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
      <span className="min-w-0 break-words font-medium text-emerald-100">
        Teste aberto{state.title ? `: ${state.title}` : ""}
      </span>
      <div className="ml-auto flex flex-wrap gap-1.5">
        <button type="button" className={BUTTON} onClick={() => control(state.visible ? "hide" : "show")}>
          {state.visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          {state.visible ? "Esconder janela" : "Mostrar janela"}
        </button>
        <button type="button" className={BUTTON} onClick={() => control(state.muted ? "sound" : "mute")}>
          {state.muted ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          {state.muted ? "Ligar o som" : "Tirar o som"}
        </button>
      </div>
    </div>
  );
}
