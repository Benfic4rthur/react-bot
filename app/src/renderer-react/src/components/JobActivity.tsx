import type { JobDetail, JobTimelineEvent, JobTurnUsage } from "@openbot/contracts/ipc-jobs";
import { Check, ChevronRight } from "lucide-react";
import { actorForStage, providerLabel } from "../lib/stage-meta";
import { formatTokens } from "../lib/usage-format";
import { AgentAvatar } from "./AgentAvatar";
import { UsageNote } from "./UsageNote";

const roles = {
  gpt_plan: ["Orquestrador", "Analisando o pedido e preparando o plano", "Planejamento concluído"],
  claude_implement: ["Implementador", "Trabalhando nas alterações e nos testes", "Implementação concluída"],
  antigravity_review: ["Revisor", "Revisando as alterações e procurando regressões", "Revisão concluída"],
  gpt_evaluate: ["Avaliador", "Conferindo a revisão e decidindo o próximo passo", "Avaliação concluída"],
} as const;

export function JobActivity({ detail }: { detail: JobDetail }) {
  const { job, timeline } = detail;
  const stage = job.currentStage;
  if (job.status !== "running" || !stage || stage === "user_approval") return null;
  const actor = actorForStage(stage, job.roleAssignments);
  const [role, fallback] = roles[stage];
  const latest = [...timeline]
    .reverse()
    .find((event) => event.kind === "stage_started" || event.kind === "agent_action");
  const action = latest?.kind === "agent_action" && latest.stage === stage ? latest.title : fallback;
  return (
    <div
      role="status"
      aria-label="Atividade atual"
      className="mx-auto flex w-full max-w-3xl flex-col items-center gap-1 py-3 text-center"
    >
      <div aria-hidden="true" className="relative mb-1 flex h-20 w-24 justify-center">
        <AgentAvatar agent={actor} size={68} mood="working" />
        <svg aria-hidden="true" viewBox="0 0 96 34" className="absolute bottom-0 w-20" fill="none">
          <rect x="14" y="1" width="68" height="29" rx="5" fill="#252c36" stroke="#657182" strokeWidth="2" />
          <path d="M40 10L46 15L40 20" stroke="#87ead7" strokeWidth="2.5" strokeLinecap="round" />
          <path className="motion-safe:animate-pulse" d="M50 20H57" stroke="#87ead7" strokeWidth="2.5" />
          <path d="M5 29H91L85 33H11Z" fill="#94a3b8" />
        </svg>
      </div>
      <p className="text-lg font-semibold text-zinc-100">
        {role} · {providerLabel(actor)}
      </p>
      <p className="line-clamp-2 px-5 text-sm text-teal-200">{action}…</p>
      {detail.liveUsage && detail.liveUsage.stage === stage && (
        <p className="text-xs tabular-nums text-zinc-400">
          Gastando agora: {formatTokens(detail.liveUsage.newTokens + detail.liveUsage.outputTokens)}
        </p>
      )}
    </div>
  );
}

export function StageReceipt({ event, usage }: { event: JobTimelineEvent; usage?: JobTurnUsage | null }) {
  const { stage, kind, metadata, body } = event;
  if (!stage || stage === "intake" || stage === "user_approval" || metadata.nothingToDo) return null;
  if (kind !== "stage_completed" && kind !== "review_report" && !(kind === "decision" && stage === "gpt_evaluate"))
    return null;
  const [role, , done] = roles[stage];
  const text = body
    .split("\n")
    .map((line) =>
      line
        .replaceAll("**", "")
        .replace(/^[#*\s-]+/u, "")
        .trim(),
    )
    .find((line) => line && !/^(?:VEREDICTO|DECISAO|Plano de investigação|Agente de coordenação)/iu.test(line));
  const summary =
    metadata.decision === "request_corrections"
      ? "Solicitou ajustes ao implementador."
      : metadata.decision === "ready_for_approval"
        ? "Encaminhou o resultado para sua aprovação."
        : text || event.title;
  return (
    <details className="group text-sm">
      <summary className="flex cursor-pointer list-none items-start gap-3 rounded-lg py-1 hover:bg-white/[0.03]">
        <AgentAvatar agent={event.actor} size={26} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5 text-xs">
            <strong className="text-zinc-200">
              {role} · {providerLabel(event.actor)}
            </strong>
            <Check className="h-3 w-3 text-teal-300" />
            <span className="text-zinc-400">{done}</span>
          </span>
          <span className="mt-1 line-clamp-2 break-words leading-5 text-zinc-300 group-open:hidden">{summary}</span>
          {usage && kind === "stage_completed" && (
            <span className="mt-0.5 block">
              <UsageNote usage={usage} />
            </span>
          )}
        </span>
        <ChevronRight className="mt-1 h-4 w-4 text-zinc-500 group-open:rotate-90" />
      </summary>
      <p className="ml-10 whitespace-pre-wrap break-words text-sm leading-6 text-zinc-300">{body}</p>
    </details>
  );
}
