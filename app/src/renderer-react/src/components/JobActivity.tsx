import type { JobDetail, JobTimelineEvent, JobTurnUsage } from "@openbot/contracts/ipc-jobs";
import { actorForStage } from "@openbot/contracts/job-view";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { providerLabel } from "../lib/stage-meta";
import { AgentAvatar } from "./AgentAvatar";
import { type LinkOpener, MarkdownMessage } from "./MarkdownMessage";
import { ReplyActions } from "./ReplyActions";

const roles = {
  gpt_plan: ["Orquestrador", "Analisando o pedido e preparando o plano", "Planejamento concluído"],
  claude_implement: ["Implementador", "Trabalhando nas alterações e nos testes", "Implementação concluída"],
  antigravity_review: ["Revisor", "Revisando as alterações e procurando regressões", "Revisão concluída"],
  gpt_evaluate: ["Avaliador", "Conferindo a revisão e decidindo o próximo passo", "Avaliação concluída"],
} as const;

const FLOW_ROLES: Record<string, string> = {
  onboarding: "Estudo do projeto",
  audit: "Auditoria",
  knowledge: "Memória do projeto",
};

const LONG_RECEIPT_CHARS = 480;
const LONG_RECEIPT_LINES = 8;

export function isStageReceiptEvent(event: JobTimelineEvent): boolean {
  const { stage, kind, metadata } = event;
  if (!stage || stage === "intake" || stage === "user_approval" || metadata.nothingToDo) return false;
  return kind === "stage_completed" || kind === "review_report" || (kind === "decision" && stage === "gpt_evaluate");
}

function isLongReceipt(body: string): boolean {
  const trimmed = body.trim();
  return trimmed.length > LONG_RECEIPT_CHARS || trimmed.split("\n").length > LONG_RECEIPT_LINES;
}

function cleanPreviewLine(line: string): string {
  return line
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replaceAll("**", "")
    .replaceAll("__", "")
    .replaceAll("`", "")
    .replace(/^[#*\s>-]+/u, "")
    .trim();
}

export function JobActivity({ detail }: { detail: JobDetail }) {
  const { job, timeline } = detail;
  const stage = job.currentStage;
  if (job.status !== "running" || !stage || stage === "user_approval") return null;
  const actor = actorForStage(stage, job.roleAssignments);
  const flow = detail.work?.flow ?? null;
  const runningPhase = flow?.phases.find((phase) => phase.state === "running") ?? null;
  const role = flow ? (FLOW_ROLES[flow.kind] ?? roles[stage][0]) : roles[stage][0];
  const fallback = runningPhase ? `${runningPhase.label} (somente leitura)` : roles[stage][1];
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
    </div>
  );
}

export function StageReceipt({
  event,
  usage,
  activeBlock,
  onOpenLink,
}: {
  event: JobTimelineEvent;
  usage?: JobTurnUsage | null;
  activeBlock?: number | null;
  onOpenLink?: LinkOpener;
}) {
  const isReceipt = isStageReceiptEvent(event);
  const long = isLongReceipt(event.body);
  const [expanded, setExpanded] = useState(() => !long);

  useEffect(() => {
    if (activeBlock !== null && activeBlock !== undefined) {
      setExpanded(true);
    }
  }, [activeBlock]);

  if (!isReceipt) return null;
  const { stage, metadata, body } = event;
  if (!stage || stage === "intake" || stage === "user_approval") return null;

  const flowKind = typeof metadata.flowKind === "string" ? metadata.flowKind : null;
  const [stageRole, , stageDone] = roles[stage];
  const role = flowKind ? (FLOW_ROLES[flowKind] ?? stageRole) : stageRole;
  const done = flowKind ? (event.title.split(":")[0] ?? stageDone) : stageDone;
  const text = body
    .split("\n")
    .map(cleanPreviewLine)
    .find((line) => line && !/^(?:VEREDICTO|DECIS[ÃA]O|Plano de investigação|Agente de coordenação)/iu.test(line));
  const summary =
    metadata.decision === "request_corrections"
      ? "Solicitou ajustes ao implementador."
      : metadata.decision === "ready_for_approval"
        ? "Encaminhou o resultado para sua aprovação."
        : text || event.title;

  return (
    <div className="group flex items-start gap-3 text-sm">
      <AgentAvatar agent={event.actor} size={26} />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          aria-expanded={expanded}
          className="flex w-full items-start gap-2 rounded-lg py-0.5 text-left transition hover:bg-white/[0.03]"
        >
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5 text-xs">
              <strong className="text-zinc-200">
                {role} · {providerLabel(event.actor)}
              </strong>
              <Check className="h-3 w-3 text-teal-300" />
              <span className="text-zinc-400">{done}</span>
              {long && (
                <span className="text-[11px] text-zinc-500">· {expanded ? "recolher" : "ver resposta completa"}</span>
              )}
            </span>
            {!expanded && <span className="mt-1 line-clamp-2 break-words leading-5 text-zinc-300">{summary}</span>}
          </span>
          {expanded ? (
            <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-zinc-500" />
          ) : (
            <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-zinc-500" />
          )}
        </button>

        {expanded && (
          <div className="mt-2">
            <MarkdownMessage text={body} activeBlock={activeBlock} onOpenLink={onOpenLink} />
          </div>
        )}

        <ReplyActions messageKey={event.id} text={body} usage={usage} alwaysVisible />
      </div>
    </div>
  );
}
