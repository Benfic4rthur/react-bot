import type { DatabaseSync } from "node:sqlite";
import type { ProjectRoadmapInfo, ProjectRoadmapStage } from "@openbot/contracts/ipc-job-work";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { parseJsonText } from "./job-git";

export interface ProjectRoadmap {
  projectId: string;
  brief: string;
  stages: ProjectRoadmapStage[];
  current: number | null;
  activeJobId: string | null;
  lastJobId: string;
}

export interface ParsedRoadmap {
  stages: ProjectRoadmapStage[];
  current: number | null;
}

const HEADING = /^[\s#*_]*ETAPAS DO PROJETO[\s*_:]*$/iu;
const NO_STAGES = /^[\s#*_]*ETAPAS DO PROJETO[\s*_]*:[\s*_]*NENHUMA[\s*_.]*$/imu;
const STAGE_LINE = /^\s*(?:[-*]\s+)?\**\d+[.)]\**\s*[*`]*\[\s*(FEITA|AGORA|DEPOIS)\s*\][*`]*\s*(.+)$/iu;
const MAX_STAGES = 60;

export function parseRoadmap(plan: string): ParsedRoadmap | null {
  const lines = plan.split(/\r?\n/u);
  const start = lines.findLastIndex((line) => HEADING.test(line));
  if (start < 0) return null;
  const stages: ProjectRoadmapStage[] = [];
  let current: number | null = null;
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) continue;
    const match = STAGE_LINE.exec(line);
    if (!match) {
      if (stages.length > 0) break;
      continue;
    }
    const state = (match[1] ?? "").toUpperCase();
    const text = (match[2] ?? "").replaceAll("**", "").trim();
    const cut = text.indexOf(" — ");
    if (state === "AGORA" && current === null) current = stages.length;
    stages.push({
      title: (cut > 0 ? text.slice(0, cut) : text).trim().slice(0, 200),
      goal: cut > 0 ? text.slice(cut + 3).trim() : "",
      done: state === "FEITA",
    });
  }
  if (stages.length < 2 || stages.length > MAX_STAGES) return null;
  current ??= nextStage(stages);
  return { stages, current };
}

export function dropsRoadmap(plan: string): boolean {
  return NO_STAGES.test(plan);
}

export function nextStage(stages: readonly ProjectRoadmapStage[]): number | null {
  const index = stages.findIndex((stage) => !stage.done);
  return index < 0 ? null : index;
}

function stageLines(roadmap: Pick<ProjectRoadmap, "stages" | "current" | "activeJobId">): string {
  return roadmap.stages
    .map((stage, index) => {
      const state = stage.done ? "FEITA" : index === roadmap.current && roadmap.activeJobId ? "AGORA" : "DEPOIS";
      return `${index + 1}. [${state}] ${stage.title}${stage.goal ? ` — ${stage.goal}` : ""}`;
    })
    .join("\n");
}

const PLANNING_RULE = [
  "Etapas do projeto: quando o pedido for grande demais para uma entrega só, ou quando o usuário pedir divisão em etapas, divida o projeto inteiro em etapas que possam ser entregues e testadas uma a uma, e detalhe no plano só a etapa de agora. Pedido pequeno ou médio, que cabe em uma entrega só, segue sem etapas e sem o bloco abaixo: não divida por organização, só por tamanho.",
  "Sempre que houver etapas, termine o plano com este bloco exato, com TODAS as etapas do projeto, uma por linha, porque o TunaBot lê esse bloco para continuar o trabalho depois:",
  "ETAPAS DO PROJETO",
  "1. [FEITA] Título curto — o que a etapa entrega",
  "2. [AGORA] Título curto — o que a etapa entrega",
  "3. [DEPOIS] Título curto — o que a etapa entrega",
  "Use [FEITA] só para o que já foi entregue e conferido, [AGORA] em uma única etapa e [DEPOIS] nas outras. Não junte etapas nem corte funcionalidades do pedido original para diminuir a lista. Se o projeto já tiver um documento de etapas, siga a divisão dele.",
].join("\n");

export function planningRoadmapNote(roadmap: ProjectRoadmap | null, jobId: string, improvement = false): string {
  if (!roadmap) return PLANNING_RULE;
  if (improvement)
    return `${improvementNote(roadmap)} Planeje o pedido inteiro em uma entrega só e não escreva o bloco ETAPAS DO PROJETO. Se o usuário pedir para começar a próxima etapa, responda que ela começa pelo botão Continuar.`;
  const active = roadmap.activeJobId === jobId;
  return [
    PLANNING_RULE,
    `Etapas já registradas deste projeto:\n${stageLines(roadmap)}`,
    active
      ? "Planeje a etapa marcada com [AGORA], a não ser que o usuário peça outra divisão, e repita o bloco completo no fim do plano. Se o usuário pedir para fazer tudo de uma vez, sem etapas, planeje o pedido inteiro e troque o bloco pela linha exata ETAPAS DO PROJETO: NENHUMA" +
        (roadmap.stages.some((stage) => stage.done) ? `\n\n${STAGE_VERSION_RULE}` : "")
      : "Se o pedido atual for executar uma dessas etapas, marque-a com [AGORA] e repita o bloco completo. Se for outro assunto, como um ajuste ou uma correção, não escreva o bloco.",
  ].join("\n\n");
}

export const IMPROVEMENT_VERSION_RULE =
  "Número da versão: se o projeto tiver um no formato 1.2.3, uma melhoria entre etapas aumenta só o último número, uma vez por pedido, a partir da versão atual (0.5.0 vira 0.5.1, e o pedido seguinte vira 0.5.2). Os outros números só mudam quando uma etapa fica pronta. Correções deste mesmo pedido continuam no mesmo número. Se o usuário pedir outro número, use o dele.";

const STAGE_VERSION_RULE =
  "Número da versão: se o projeto tiver um no formato 1.2.3, a etapa aumenta o número do meio, uma vez só, e zera o último (0.5.0 ou 0.5.2 vira 0.6.0). Correções desta mesma etapa continuam no mesmo número. Se o pedido ou o projeto definir outra regra de versão, siga essa regra.";

export function improvementNote(roadmap: ProjectRoadmap): string {
  return `Este projeto é feito em etapas. O pedido de agora é uma melhoria no que já foi entregue, feita antes da próxima etapa. Ele não é uma etapa: não comece nenhuma etapa pendente e não trate a falta delas como defeito. Lista completa, para referência:\n${stageLines(roadmap)}\n${IMPROVEMENT_VERSION_RULE}\n`;
}

export function stageRoadmapNote(roadmap: ProjectRoadmap | null, jobId: string): string | null {
  if (roadmap?.activeJobId !== jobId || roadmap.current === null) return null;
  const stage = roadmap.stages[roadmap.current];
  if (!stage) return null;
  return `Este projeto é feito em etapas. O trabalho de agora é SOMENTE a etapa ${roadmap.current + 1} de ${roadmap.stages.length}: ${stage.title}. Não comece as próximas etapas, e não trate a falta delas como defeito. Lista completa, para referência:\n${stageLines(roadmap)}${roadmap.stages.some((entry) => entry.done) ? `\n${STAGE_VERSION_RULE}` : ""}`;
}

export function continueTask(roadmap: ProjectRoadmap, index: number): string {
  const stage = roadmap.stages[index];
  if (!stage) throw new Error("Etapa não encontrada.");
  return [
    `Etapa ${index + 1} de ${roadmap.stages.length}: ${stage.title}`,
    stage.goal ? `O que ela entrega: ${stage.goal}` : null,
    "Confira no projeto o que as etapas anteriores deixaram pronto e faça somente esta etapa, seguindo o pedido original.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function parseStages(raw: string): ProjectRoadmapStage[] {
  const parsed = parseJsonText(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item) =>
    isDynamicRecord(item) && typeof item.title === "string"
      ? [{ title: item.title, goal: typeof item.goal === "string" ? item.goal : "", done: item.done === true }]
      : [],
  );
}

export class ProjectRoadmapStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    this.#db.exec(`CREATE TABLE IF NOT EXISTS project_roadmaps (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      brief TEXT NOT NULL,
      stages_json TEXT NOT NULL,
      current_index INTEGER,
      active_job_id TEXT,
      last_job_id TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
  }

  get(projectId: string | null): ProjectRoadmap | null {
    if (!projectId) return null;
    const row = this.#db
      .prepare(
        `SELECT r.*, (SELECT id FROM jobs WHERE id = r.active_job_id) AS live_job_id,
                COALESCE(
                  (SELECT id FROM jobs WHERE id = r.last_job_id),
                  (SELECT id FROM jobs WHERE project_id = r.project_id AND job_kind = 'task'
                     AND status IN ('approved', 'completed') ORDER BY created_at DESC LIMIT 1),
                  r.last_job_id
                ) AS home_job_id
         FROM project_roadmaps r WHERE r.project_id = ?`,
      )
      .get(projectId);
    if (!row) return null;
    const stages = parseStages(String(row.stages_json));
    if (stages.length === 0) return null;
    return {
      projectId,
      brief: String(row.brief),
      stages,
      current: typeof row.current_index === "number" ? row.current_index : null,
      activeJobId: typeof row.live_job_id === "string" ? row.live_job_id : null,
      lastJobId: String(row.home_job_id),
    };
  }

  save(roadmap: ProjectRoadmap, now: string): void {
    this.#db
      .prepare(
        `INSERT INTO project_roadmaps (project_id, brief, stages_json, current_index, active_job_id, last_job_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id) DO UPDATE SET brief = excluded.brief, stages_json = excluded.stages_json,
          current_index = excluded.current_index, active_job_id = excluded.active_job_id,
          last_job_id = excluded.last_job_id, updated_at = excluded.updated_at`,
      )
      .run(
        roadmap.projectId,
        roadmap.brief,
        JSON.stringify(roadmap.stages),
        roadmap.current,
        roadmap.activeJobId,
        roadmap.lastJobId,
        now,
      );
  }

  remove(projectId: string): void {
    this.#db.prepare("DELETE FROM project_roadmaps WHERE project_id = ?").run(projectId);
  }

  detach(projectId: string | null, jobId: string, now: string): void {
    const roadmap = this.get(projectId);
    if (roadmap?.activeJobId !== jobId) return;
    this.save({ ...roadmap, activeJobId: null, current: nextStage(roadmap.stages) }, now);
  }

  finishStage(projectId: string | null, jobId: string, now: string): void {
    const roadmap = this.get(projectId);
    if (roadmap?.activeJobId !== jobId) return;
    const stages = roadmap.stages.map((stage, index) => (index === roadmap.current ? { ...stage, done: true } : stage));
    const current = nextStage(stages);
    this.save({ ...roadmap, stages, activeJobId: null, current }, now);
  }

  info(projectId: string | null): ProjectRoadmapInfo | null {
    const roadmap = this.get(projectId);
    if (!roadmap) return null;
    return {
      stages: roadmap.stages,
      current: roadmap.current,
      activeJobId: roadmap.activeJobId,
      lastJobId: roadmap.lastJobId,
    };
  }

  pendingByJob(): Map<string, { number: number; total: number }> {
    const pending = new Map<string, { number: number; total: number }>();
    for (const row of this.#db.prepare("SELECT project_id FROM project_roadmaps").all()) {
      const roadmap = this.get(String(row.project_id));
      if (roadmap && roadmap.current !== null && !roadmap.activeJobId)
        pending.set(roadmap.lastJobId, { number: roadmap.current + 1, total: roadmap.stages.length });
    }
    return pending;
  }
}
