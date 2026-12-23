import type { AgentReasoningEffort } from "./ipc-agent-identity";
import type { JobAgentRole, JobDetail, JobRoleAssignments, JobStageId, JobStatus, JobWorkflowRole } from "./ipc-jobs";

export interface StageDescriptor {
  id: JobStageId;
  stepNumber: number;
  shortLabel: string;
  title: string;
  workflowRole: JobWorkflowRole | null;
}

export const PIPELINE_STAGES: readonly StageDescriptor[] = [
  {
    id: "gpt_plan",
    stepNumber: 1,
    shortLabel: "Planejamento",
    title: "Coordenação e planejamento",
    workflowRole: "plan",
  },
  {
    id: "claude_implement",
    stepNumber: 2,
    shortLabel: "Implementação",
    title: "Implementação e testes",
    workflowRole: "implement",
  },
  {
    id: "antigravity_review",
    stepNumber: 3,
    shortLabel: "Revisão",
    title: "Revisão e regressões",
    workflowRole: "review",
  },
  {
    id: "gpt_evaluate",
    stepNumber: 4,
    shortLabel: "Avaliação",
    title: "Avaliação da revisão",
    workflowRole: "evaluate",
  },
  {
    id: "user_approval",
    stepNumber: 5,
    shortLabel: "Aprovação",
    title: "Aprovação final",
    workflowRole: null,
  },
] as const;

export const JOB_STATUS_LABELS: Readonly<Record<JobStatus, string>> = {
  awaiting_intake: "Aguardando tarefa e pasta",
  awaiting_confirmation: "Aguardando confirmação",
  awaiting_plan_approval: "Aguardando aprovação do plano",
  running: "Em execução",
  paused_interrupted: "Pausado · Retomar",
  awaiting_approval: "Aguardando sua aprovação",
  approved: "Aprovado",
  completed: "Concluído",
  failed: "Falhou · Retomar",
  cancelled: "Cancelado",
};

const DEFAULT_EFFORT_OPTIONS: readonly AgentReasoningEffort[] = ["low", "medium", "high", "xhigh", "max"];

const EFFORT_LABELS: Record<AgentReasoningEffort, string> = {
  none: "Nenhum",
  minimal: "Mínimo",
  low: "Baixo",
  medium: "Médio",
  high: "Alto",
  xhigh: "Extra alto",
  max: "Máximo",
  ultra: "Ultra",
  persistent: "Persistente",
};

export function effortLabel(effort: AgentReasoningEffort | null | undefined): string {
  if (!effort) return "Padrão";
  return EFFORT_LABELS[effort] ?? effort;
}

export function effortOptions(
  supported: readonly AgentReasoningEffort[] | undefined,
  current: AgentReasoningEffort,
): AgentReasoningEffort[] {
  const options = supported && supported.length > 0 ? [...supported] : [...DEFAULT_EFFORT_OPTIONS];
  return options.includes(current) ? options : [...options, current];
}

export function actorForStage(stage: JobStageId | null, assignments: JobRoleAssignments): JobAgentRole {
  switch (stage) {
    case "gpt_plan":
      return assignments.plan;
    case "claude_implement":
      return assignments.implement;
    case "antigravity_review":
      return assignments.review;
    case "gpt_evaluate":
      return assignments.evaluate;
    case "user_approval":
      return "user";
    default:
      return assignments.plan;
  }
}

const EXPECTED_STAGE_SECONDS: Readonly<Record<JobStageId, number>> = {
  gpt_plan: 90,
  claude_implement: 420,
  antigravity_review: 180,
  gpt_evaluate: 60,
  user_approval: 60,
};

export function estimateStageProgress(
  stage: JobStageId | null,
  stageStartedAt: string | null,
  liveActivity: JobDetail["liveActivity"],
  tokens: number,
  nowMs: number,
): { percent: number; hint: string } {
  const expected = stage ? EXPECTED_STAGE_SECONDS[stage] : 180;
  const startedMs = stageStartedAt ? Date.parse(stageStartedAt) : Number.NaN;
  const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, (nowMs - startedMs) / 1_000) : 0;
  const timeCurve = Math.round(5 + 77 * (1 - Math.exp(-elapsedSec / expected)));
  const tokenBoost = tokens > 0 ? Math.min(10, Math.round(Math.log10(tokens + 1) * 2)) : 0;
  const fallbackPercent = Math.min(90, Math.max(5, timeCurve + tokenBoost));
  const reported = liveActivity?.progressPercent;
  if (typeof reported === "number" && Number.isFinite(reported)) {
    const blended = Math.min(96, Math.max(reported, Math.min(reported + 6, fallbackPercent)));
    return {
      percent: blended,
      hint: liveActivity?.progressHint
        ? `Estimativa baseada em: ${liveActivity.progressHint}`
        : "Estimativa baseada nos marcos já concluídos nesta etapa",
    };
  }
  return {
    percent: fallbackPercent,
    hint: "Estimativa baseada no tempo decorrido e na atividade desta etapa",
  };
}

export const UNLISTED_PENDING_ISSUE =
  "A última revisão pediu correções, e a avaliação não disse o que ficou resolvido. Leia a revisão antes de aprovar.";

export function pendingIssues({ job, timeline, approvals, reviews }: JobDetail): string[] {
  if (job.status !== "awaiting_approval") return [];
  const pending = approvals.find((approval) => approval.status === "pending");
  const request = timeline.findLast(
    (event) => event.kind === "approval_request" && event.metadata.approvalId === pending?.id,
  );
  if (!pending || !request) return [];
  const listed = request.metadata.pendingIssues;
  if (Array.isArray(listed)) return listed.filter((issue) => typeof issue === "string");
  const review = reviews.reduce<JobDetail["reviews"][number] | null>(
    (latest, entry) => (!latest || entry.createdAt > latest.createdAt ? entry : latest),
    null,
  );
  return review?.verdict === "changes_requested" && review.round === job.revisionRound ? [UNLISTED_PENDING_ISSUE] : [];
}

export function pendingIssuesLabel(count: number): string {
  return count === 1 ? "sobrou 1 problema" : `sobraram ${count} problemas`;
}

const ROUND_STAGES = ["gpt_plan", "claude_implement", "antigravity_review", "gpt_evaluate"] as const;

export interface RoundProgress {
  round: number;
  percent: number;
  step: number;
  steps: number;
}

export function roundProgress(stage: JobStageId | null, revisionRound: number, stagePercent: number): RoundProgress {
  const round = stage === "gpt_plan" ? 1 : Math.max(1, revisionRound);
  const stages = round > 1 ? ROUND_STAGES.slice(1) : ROUND_STAGES;
  const index = Math.max(
    0,
    stage === "user_approval" ? stages.length - 1 : stages.findIndex((entry) => entry === stage),
  );
  const seconds = stages.map((entry) => EXPECTED_STAGE_SECONDS[entry]);
  const total = seconds.reduce((sum, value) => sum + value, 0);
  const before = seconds.slice(0, index).reduce((sum, value) => sum + value, 0);
  const now = ((seconds[index] ?? 0) * stagePercent) / 100;
  return {
    round,
    percent:
      index === stages.length - 1 && stagePercent >= 99
        ? 100
        : Math.min(99, Math.round(((before + now) / total) * 100)),
    step: index + 1,
    steps: stages.length,
  };
}

export function conversationText(
  event: JobDetail["timeline"][number],
  pendingId: string | undefined,
  preStart: boolean,
) {
  const { kind, metadata, body, stage } = event;
  if (kind === "user_message" && (preStart || stage !== "intake")) return body;
  if (kind === "agent_message" && (metadata.planProposal || metadata.maintenanceReady || metadata.liveAnswer))
    return body;
  if (kind === "decision" && (metadata.planApproved || metadata.planDismissed)) return body;
  if (kind === "decision" && stage === "intake") {
    if (typeof metadata.task === "string") return metadata.task;
    // Older jobs stored the confirmed request only inside the formatted event.
    if (metadata.followUp) return body.slice(body.indexOf("\n") + 1);
    return body.match(/\nTarefa: ([\s\S]*?)\nAgentes: /u)?.[1];
  }
  if (kind === "approval_request" && metadata.approvalId !== pendingId) {
    if (body.startsWith("Projeto: ") && body.includes("\nAgentes usados:"))
      return "Simulação concluída. O relatório completo está no registro.";
    return body;
  }
  if (kind === "approval_response" || kind === "stage_interrupted") return body;
  if (kind === "system_notice" && !metadata.executionMode) return body;
  if (metadata.githubPublish) return body;
  return null;
}

const NOTHING_TO_DO_LINE = /^[\s*`'"_#-]*NADA A FAZER[\s*`'"_.:!-]*$/iu;

const PROTOCOL_MARKER_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /^[\s*`'"_#-]*DECIS[ÃA]O:\s*PRONTO[\s_]+PARA[\s_]+APROVA[ÇC][ÃA]O[\s*`'"_.:!-]*$/iu,
    "**Decisão:** Pronto para aprovação",
  ],
  [/^[\s*`'"_#-]*DECIS[ÃA]O:\s*SOLICITAR[\s_]+CORRE[ÇC][ÕO]ES[\s*`'"_.:!-]*$/iu, "**Decisão:** Solicitar correções"],
  [
    /^[\s*`'"_#-]*VEREDICTO:\s*CORRE[ÇC][ÕO]ES[\s_]+NECESS[ÁA]RIAS[\s*`'"_.:!-]*$/iu,
    "**Veredicto:** Correções necessárias",
  ],
  [/^[\s*`'"_#-]*VEREDICTO:\s*APROVADO[\s*`'"_.:!-]*$/iu, "**Veredicto:** Aprovado"],
];

function formatProtocolMarkerLine(line: string): string {
  for (const [pattern, replacement] of PROTOCOL_MARKER_REPLACEMENTS) {
    if (pattern.test(line)) return replacement;
  }
  return line;
}

export function visibleMarkdown(text: string): string {
  return text
    .split(/\r?\n/u)
    .filter((line) => !NOTHING_TO_DO_LINE.test(line))
    .map(formatProtocolMarkerLine)
    .join("\n");
}

export function splitAtSentence(text: string, limit: number): { head: string; rest: string } {
  if (text.length <= limit) return { head: text, rest: "" };
  const start = text.slice(0, limit + 1);
  const sentence = [...start.matchAll(/[.!?…](?=\s)/gu)].at(-1);
  const end = sentence ? sentence.index + 1 : start.lastIndexOf(" ");
  const cut = end > 0 ? end : limit;
  return { head: text.slice(0, cut).trimEnd(), rest: text.slice(cut).trimStart() };
}

export function promptNote(text: string): string {
  return splitAtSentence(text.replace(/\s+/gu, " ").trim(), 2_000).head;
}

export function plainMarkdownPreview(text: string): string {
  return visibleMarkdown(text)
    .replace(/(?:^[ \t]*\|.*\|[ \t]*\n)?^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gmu, "")
    .replace(
      /^[ \t]*\|(.*)\|[ \t]*$/gmu,
      (_row, cells: string) =>
        `${cells
          .split("|")
          .map((cell) => cell.trim())
          .join(": ")}.`,
    )
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replaceAll("**", "")
    .replaceAll("__", "")
    .replaceAll("`", "")
    .replace(/^([ \t]*(?:#{1,6}|[-*+]|\d+[.)])[ \t]+.*[^\s.!?:;,…])[ \t]*$/gmu, "$1.")
    .replace(/^[#>*\s-]+/gmu, "")
    .replace(/\s+/gu, " ")
    .trim();
}
