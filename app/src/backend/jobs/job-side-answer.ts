import type { JobDetail, JobLiveActivity, JobStageId, JobTimelineEvent } from "@openbot/contracts/ipc-jobs";
import { promptNote } from "@openbot/contracts/job-view";

const ANSWER_EXCERPT = 600;
const PLAN_EXCERPT = 6_000;
const TASK_EXCERPT = 4_000;
const EARLIER_ANSWERS = 4;

const STAGE_WORK: Readonly<Record<JobStageId, string>> = {
  gpt_plan: "planejamento",
  claude_implement: "implementação e testes",
  antigravity_review: "revisão e busca de regressões",
  gpt_evaluate: "avaliação da revisão",
  user_approval: "aprovação do usuário",
};

export function workerNote(question: string): string {
  return [
    "O usuário mandou esta mensagem agora, durante o seu trabalho:",
    question,
    "Pedido ou observação passa a valer já e tem prioridade sobre o plano e sobre mensagens anteriores onde houver diferença. Ajuste a lista de tarefas e continue. Se ela cancelar algo que você já começou, desfaça só essa parte, sem perder o resto.",
    "Se o seu papel agora for planejar, revisar ou avaliar, não altere arquivos: leve a mensagem em conta na sua entrega.",
    "Se for só uma pergunta, não responda: outro agente já responde ao usuário. Não encerre o trabalho por causa desta mensagem.",
  ].join("\n\n");
}

export function noteDestination(stage: JobStageId | null, isAnalysis: boolean, deliveredTo: string | null): string {
  if (isAnalysis) return "Ela fica no histórico e não muda esta análise.";
  if (deliveredTo) return `${deliveredTo} já recebeu e leva em conta agora, sem parar o trabalho.`;
  if (stage === "gpt_plan") return "Ela vai para quem implementar, depois que você aprovar o plano.";
  if (stage === "claude_implement")
    return "Ela vai para quem revisa e avalia, que pode mandar corrigir. Quem está implementando agora ainda não recebeu: para entregar já, clique em Pausar com segurança e depois em Retomar.";
  if (stage === "antigravity_review") return "Ela vai para quem avalia a revisão, que pode mandar corrigir.";
  return "Os agentes já estão no fim. Para virar mudança, use Solicitar ajustes na hora de aprovar.";
}

function currentRequest(timeline: readonly JobTimelineEvent[]): readonly JobTimelineEvent[] {
  const start = timeline.findLastIndex((event) => event.metadata.followUp === true);
  return timeline.slice(start + 1);
}

function answersByQuestion(events: readonly JobTimelineEvent[]): Map<unknown, string> {
  return new Map(
    events
      .filter((event) => event.metadata.liveAnswer === true && event.metadata.failed !== true)
      .map((event) => [event.metadata.questionId, event.body]),
  );
}

function shortened(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}… (cortado)` : text;
}

export function userNotes(timeline: readonly JobTimelineEvent[]): string | null {
  const events = currentRequest(timeline);
  const notes = events.filter((event) => event.kind === "user_message" && event.metadata.note === true);
  if (notes.length === 0) return null;
  const answers = answersByQuestion(events);
  return [
    "Mensagens que o usuário enviou durante este trabalho, da mais antiga para a mais nova. Pedido ou observação vale como parte da tarefa e tem prioridade sobre o plano onde os dois divergirem. Pergunta que já tem resposta serve só de contexto.",
    ...notes.map((note, index) => {
      const answer = answers.get(note.id);
      return `${index + 1}. ${note.body}${answer ? `\n   Resposta já dada: ${shortened(answer, ANSWER_EXCERPT)}` : ""}`;
    }),
  ].join("\n");
}

function activityLines(activity: JobLiveActivity | null | undefined): string[] {
  if (!activity) return ["Ainda não há registro do que o agente está fazendo nesta etapa."];
  const mark = { completed: "[x]", inProgress: "[em andamento]", pending: "[ ]" };
  return [
    activity.current ? `Ação de agora: ${activity.current.kind} ${activity.current.detail}` : "",
    activity.tasks?.length
      ? `Lista de tarefas dele:\n${activity.tasks.map((task) => `${mark[task.status]} ${task.text}`).join("\n")}`
      : "",
    activity.updates.length
      ? `O que ele contou, do mais antigo ao mais novo:\n- ${activity.updates.map(promptNote).join("\n- ")}`
      : "",
    activity.summary ? `Última mensagem dele: ${activity.summary}` : "",
  ].filter(Boolean);
}

export function sideAnswerPrompt(input: {
  detail: JobDetail;
  question: string;
  questionId: string;
  workerLabel: string;
  isAnalysis: boolean;
  hasFiles: boolean;
  delivered: boolean;
}): string {
  const { detail, question, questionId, workerLabel } = input;
  const { job } = detail;
  const events = currentRequest(detail.timeline);
  const answers = answersByQuestion(events);
  const earlier = events
    .filter((event) => event.metadata.note === true && event.id !== questionId && answers.has(event.id))
    .slice(-EARLIER_ANSWERS)
    .map((event) => `Usuário: ${event.body}\nResposta: ${shortened(answers.get(event.id) ?? "", ANSWER_EXCERPT)}`);
  const plan = detail.stageRuns.findLast((run) => run.stage === "gpt_plan" && run.status === "completed");
  const stage = job.currentStage ? STAGE_WORK[job.currentStage] : "trabalho";
  return [
    `O usuário mandou uma mensagem enquanto outro agente trabalha em "${job.title}". Quem trabalha é ${workerLabel}, na parte de ${stage}. Você não é ele: responda ao usuário no lugar dele, sem parar o trabalho.`,
    input.hasFiles
      ? "A pasta que você recebeu é uma cópia do projeto, tirada agora. Só leia. Não altere arquivos, não rode testes, não instale nada e não abra programas nem janelas."
      : "Não foi possível copiar a pasta do projeto agora. Responda só com as informações abaixo e diga o que não deu para conferir.",
    `Pedido do trabalho:\n${shortened(job.taskDescription, TASK_EXCERPT)}`,
    plan ? `Plano aprovado:\n${shortened(plan.outputSummary, PLAN_EXCERPT)}` : "",
    `Andamento agora:\n${activityLines(detail.liveActivity).join("\n")}`,
    earlier.length > 0 ? `Conversa anterior durante este trabalho:\n${earlier.join("\n\n")}` : "",
    `Mensagem do usuário:\n${question}`,
    [
      "Como responder:",
      "- Em português do Brasil, simples e curto, começando pela resposta. Consulte só os arquivos necessários.",
      `- Fale de ${workerLabel} na terceira pessoa. Separe o que você viu do que é suposição e diga quando não souber.`,
      `- Se a mensagem pedir mudança, não prometa que já foi feita. Diga exatamente o destino dela: ${noteDestination(job.currentStage, input.isAnalysis, input.delivered ? workerLabel : null)}`,
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}
