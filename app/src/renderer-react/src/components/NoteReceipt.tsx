import type { JobTimelineEvent } from "@openbot/contracts/ipc-jobs";
import { Check, CheckCheck } from "lucide-react";
import { formatShortTime } from "../lib/stage-meta";

export function NoteReceipt({ timeline, index }: { timeline: readonly JobTimelineEvent[]; index: number }) {
  const receipt = timeline[index + 1];
  if (!timeline[index]?.metadata.note || !receipt?.title.endsWith("registrou sua observação")) return null;
  const delivered = timeline.slice(index + 2).find((event) => event.kind === "stage_started");
  const Icon = delivered ? CheckCheck : Check;
  return (
    <p
      role="status"
      className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-500/[0.08] px-2.5 py-1.5 text-xs text-emerald-200"
    >
      <Icon className="mt-px h-3.5 w-3.5 shrink-0" />
      <span>{delivered ? `Recado entregue ao agente às ${formatShortTime(delivered.createdAt)}.` : receipt.body}</span>
    </p>
  );
}
