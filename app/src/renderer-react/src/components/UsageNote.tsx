import type { JobTurnUsage } from "@openbot/contracts/ipc-jobs";
import { Gauge } from "lucide-react";
import { usageDetails, usageSummary } from "../lib/usage-format";

export function UsageNote({ usage, prefix }: { usage: JobTurnUsage | null | undefined; prefix?: string }) {
  if (!usage) return null;
  return (
    <span
      title={usageDetails(usage)}
      className="inline-flex cursor-help items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-300"
    >
      <Gauge size={12} />
      {prefix ? `${prefix} ` : ""}
      {usageSummary(usage)}
    </span>
  );
}
