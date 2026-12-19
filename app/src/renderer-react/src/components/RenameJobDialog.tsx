import type { JobSummary } from "@openbot/contracts/ipc-jobs";
import { Check, Pencil, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface RenameJobDialogProps {
  job: JobSummary | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (jobId: string, title: string) => void;
}

export function RenameJobDialog({ job, busy = false, onCancel, onConfirm }: RenameJobDialogProps) {
  const [title, setTitle] = useState(job?.title ?? "");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!job) return;
    setTitle(job.title);
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [job]);

  if (!job) return null;

  const trimmed = title.trim();
  const canSave = !busy && trimmed.length > 0 && trimmed !== job.title;

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!job || !canSave) return;
    onConfirm(job.id, trimmed);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Cancelar renomeação"
        onClick={onCancel}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-job-dialog-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
        className="relative w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#16171b] p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.05] text-zinc-200">
              <Pencil className="h-4 w-4" />
            </div>
            <div>
              <h2 id="rename-job-dialog-title" className="text-sm font-semibold text-zinc-100">
                Renomear trabalho
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                O novo nome aparece na barra lateral, nos cards e na janela deste trabalho.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fechar"
            className="rounded-lg p-1 text-zinc-500 transition hover:bg-white/[0.06] hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4">
          <label htmlFor="rename-job-input" className="block text-xs font-medium text-zinc-300">
            Novo nome
          </label>
          <input
            ref={inputRef}
            id="rename-job-input"
            type="text"
            maxLength={120}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Digite o nome do trabalho"
            className="mt-1.5 h-10 w-full rounded-xl border border-white/[0.1] bg-[#111214] px-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
          />

          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-xl border border-white/[0.1] bg-[#1e2026] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#272a32]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!canSave}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#111214] transition hover:bg-white disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-zinc-500"
            >
              <Check className="h-3.5 w-3.5" />
              Salvar nome
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
