import type { JobProjectSummary } from "@openbot/contracts/ipc-jobs";
import { Trash2 } from "lucide-react";
import { useEffect } from "react";

interface DeleteProjectDialogProps {
  project: JobProjectSummary | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (projectId: string) => void;
}

export function DeleteProjectDialog({ project, busy, onCancel, onConfirm }: DeleteProjectDialogProps) {
  useEffect(() => {
    if (!project) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [project, onCancel]);

  if (!project) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="Cancelar exclusão"
        onClick={onCancel}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-project-dialog-title"
        className="relative w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#16171b] p-5 shadow-2xl"
      >
        <h2 id="delete-project-dialog-title" className="text-sm font-semibold text-zinc-100">
          Excluir o projeto {project.name}?
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">
          Ele sai da lista do TunaBot, junto com as configurações e o estudo do Onboarding, se houver. A pasta e os
          arquivos no seu computador não são apagados:
        </p>
        <p className="mt-2 break-all rounded-lg border border-white/[0.07] bg-[#111214] px-3 py-2 font-mono text-[11px] text-zinc-300">
          {project.folderPath}
        </p>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-white/[0.1] bg-[#1e2026] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#272a32]"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirm(project.id)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-400 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Excluir projeto
          </button>
        </div>
      </div>
    </div>
  );
}
