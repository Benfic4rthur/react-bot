import type { JobPermission } from "@openbot/contracts/ipc-jobs";
import { Check, ShieldQuestion, X } from "lucide-react";

export function PermissionCard({
  permission,
  busy,
  onAnswer,
}: {
  permission: JobPermission;
  busy: boolean;
  onAnswer: (permissionId: string, allow: boolean) => void;
}) {
  return (
    <section
      aria-label="Pedido de permissão"
      className="flex flex-col gap-3 rounded-2xl border border-amber-400/40 bg-[#1c1912] p-4"
    >
      <div className="flex items-start gap-3">
        <ShieldQuestion className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium text-amber-100">{permission.title}</h2>
          <p className="mt-0.5 text-xs text-zinc-300">
            O trabalho espera a sua resposta. Se você recusar, ele continua sem fazer isso.
          </p>
          {permission.detail && (
            <pre className="mt-2.5 max-h-36 overflow-auto rounded-lg border border-white/[0.08] bg-black/30 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-zinc-300">
              {permission.detail}
            </pre>
          )}
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={() => onAnswer(permission.id, false)}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.14] bg-[#1d1f24] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#262930] disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" />
          Recusar
        </button>
        <button
          type="button"
          onClick={() => onAnswer(permission.id, true)}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-200 disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" />
          Permitir
        </button>
      </div>
    </section>
  );
}
