import { AlertTriangle, Play } from "lucide-react";

interface ForceResumeDialogProps {
  open: boolean;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ForceResumeDialog({ open, busy, onCancel, onConfirm }: ForceResumeDialogProps) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Fechar aviso"
        onClick={onCancel}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="force-resume-dialog-title"
        className="relative w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#16171b] p-5 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-orange-400/35 bg-orange-400/15 text-orange-300">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div>
            <h2 id="force-resume-dialog-title" className="text-sm font-semibold text-zinc-100">
              Continuar com a franquia no fim?
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-zinc-300">
              Ela pode acabar no meio de uma alteração e deixar algo pela metade. Se isso acontecer, o trabalho pausa e
              continua sozinho quando a franquia renovar.
            </p>
          </div>
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-white/[0.1] bg-[#1e2026] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#272a32]"
          >
            Esperar renovar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 rounded-xl bg-orange-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-orange-300 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            Sim, continuar
          </button>
        </div>
      </div>
    </div>
  );
}
