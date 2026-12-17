import type { JobSummary } from "@openbot/contracts/ipc-jobs";
import { AlertTriangle, Trash2, X } from "lucide-react";

interface DeleteJobDialogProps {
  job: JobSummary | null;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (jobId: string) => void;
}

export function DeleteJobDialog({ job, busy = false, onCancel, onConfirm }: DeleteJobDialogProps) {
  if (!job) return null;

  const isDraft = job.status === "awaiting_intake" || job.status === "awaiting_confirmation";
  const isRunning = job.status === "running" || job.githubPublishStatus === "publishing";
  const isImportant = !isDraft;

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
        aria-labelledby="delete-job-dialog-title"
        className="relative w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#16171b] p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                isImportant
                  ? "border-rose-500/35 bg-rose-500/15 text-rose-300"
                  : "border-white/[0.1] bg-white/[0.05] text-zinc-300"
              }`}
            >
              {isImportant ? <AlertTriangle className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
            </div>
            <div>
              <h2 id="delete-job-dialog-title" className="text-sm font-semibold text-zinc-100">
                {isRunning
                  ? "Atenção: este trabalho está em andamento!"
                  : isImportant
                    ? "Tem certeza que quer excluir este trabalho?"
                    : "Excluir rascunho de trabalho?"}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                {isRunning
                  ? `O trabalho "${job.title}" está executando agora. Excluir vai interromper a execução e apagar toda a conversa, linha do tempo, testes e revisões salvos no ReactBot (os arquivos da sua pasta local não são apagados).`
                  : isImportant
                    ? `O trabalho "${job.title}" já possui histórico salvo (${job.projectName ?? "projeto local"}). Excluir remove permanentemente a conversa, decisões, revisões e aprovações deste trabalho.`
                    : `O rascunho "${job.title}" ainda não foi iniciado e será removido da sua lista.`}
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
            onClick={() => onConfirm(job.id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${
              isImportant ? "bg-rose-500 text-white hover:bg-rose-400" : "bg-rose-500/90 text-white hover:bg-rose-500"
            }`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {isRunning ? "Interromper e excluir" : isImportant ? "Sim, excluir trabalho" : "Excluir"}
          </button>
        </div>
      </div>
    </div>
  );
}
