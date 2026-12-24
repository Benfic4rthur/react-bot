import type { AgentProviderId } from "@openbot/contracts/ipc";
import { jobProviderDisplayName } from "@openbot/contracts/ipc";
import { QUOTA_PAUSE_MARKER, QuotaExhaustedError } from "../backend/jobs/job-quota-wait";

export interface QuotaWindowReading {
  usedPercent: number;
  resetsAt: number | null;
}

export type QuotaLevel = "fine" | "low" | "stop";

export interface QuotaState {
  level: QuotaLevel;
  left: number;
  drained: boolean;
  week: boolean;
  resetsAt: number;
}

export const QUOTA_CHECK_MS = 60_000;
export const QUOTA_GRACE_MS = 5 * 60_000;
export const QUOTA_DRAINED_GRACE_MS = 60_000;

const WEEK_FROM_MINUTES = 24 * 60;
const SHORT_WINDOW = { low: 6, stop: 3, drained: 1 };
const WEEK_WINDOW = { low: 3, stop: 1, drained: 0 };
const RANK: Record<QuotaLevel, number> = { fine: 0, low: 1, stop: 2 };

const PAUSE_MARKER_LINE = /^[\s#*_>]*PAUSA POR FRANQUIA[\s*_.:]*$/gimu;

function epochMs(value: number): number {
  return value > 1e12 ? value : value * 1_000;
}

export function quotaState(
  windows: ReadonlyMap<number, QuotaWindowReading> | null,
  now = Date.now(),
): QuotaState | null {
  let worst: QuotaState | null = null;
  for (const [minutes, reading] of windows ?? []) {
    if (reading.resetsAt === null) continue;
    const resetsAt = epochMs(reading.resetsAt);
    if (resetsAt <= now) continue;
    const week = minutes > WEEK_FROM_MINUTES;
    const limits = week ? WEEK_WINDOW : SHORT_WINDOW;
    const left = Math.max(0, 100 - reading.usedPercent);
    const level = left <= limits.stop ? "stop" : left <= limits.low ? "low" : "fine";
    const state = { level, left, drained: left <= limits.drained, week, resetsAt } satisfies QuotaState;
    if (
      !worst ||
      RANK[level] > RANK[worst.level] ||
      (level === worst.level && (level === "stop" ? resetsAt > worst.resetsAt : left < worst.left))
    )
      worst = state;
  }
  return worst;
}

function leftText({ left, week }: QuotaState): string {
  const amount = left < 1 ? "menos de 1%" : `${Math.floor(left)}%`;
  return `${amount} da franquia ${week ? "da semana" : "de 5 horas"}`;
}

export function quotaNotice(state: QuotaState): string {
  if (state.level === "stop")
    return [
      `Aviso do TunaBot: você só tem ${leftText(state)}. Pare agora, antes que ela acabe no meio de uma ação.`,
      "Não comece nenhuma tarefa nova nem teste demorado. Termine só a edição que já está aberta, deixando os arquivos gravados e sem nada pela metade. Se algo não der para terminar, deixe como estava antes.",
      "Atualize a lista de tarefas: marque como concluído só o que está pronto e conferido.",
      `Depois encerre com uma mensagem final curta que comece com a linha exata "${QUOTA_PAUSE_MARKER}" e, em seguida, diga em português o que ficou pronto, onde você parou e qual é o próximo passo. O TunaBot pausa o trabalho e continua daí quando a franquia renovar.`,
      "Só não escreva essa linha se o trabalho inteiro desta etapa já estiver terminado e conferido: nesse caso, entregue a resposta final normal.",
    ].join("\n");
  return [
    `Aviso do TunaBot: você tem ${leftText(state)}. Continue trabalhando, mas com cuidado para ela não acabar no meio de algo grande.`,
    "Antes de cada tarefa, estime quanto ela gasta. Não comece uma que provavelmente não cabe no que resta: escolha primeiro as menores que faltam, ou divida a grande em partes que fiquem prontas e gravadas uma a uma.",
    "Grave o progresso no disco a cada parte e mantenha a lista de tarefas em dia. Se nada mais couber, encerre com uma mensagem final curta que comece com a linha exata",
    `"${QUOTA_PAUSE_MARKER}"`,
    "e diga o que ficou pronto, onde você parou e qual é o próximo passo. Não pare só por causa deste aviso se ainda houver tarefa que caiba.",
  ].join("\n");
}

export function forcedQuotaNotice(state: QuotaState): string {
  return [
    `Aviso do TunaBot: você tem ${leftText(state)} e o usuário decidiu continuar mesmo assim. Trabalhe normalmente e não pare por causa disso.`,
    "Como ela pode acabar a qualquer momento, faça uma parte pequena por vez, grave cada uma pronta no disco e mantenha a lista de tarefas em dia.",
  ].join("\n");
}

export function readPauseNote(reply: string): string | null {
  const [before = "", ...notes] = reply.split(PAUSE_MARKER_LINE);
  if (notes.length === 0) return null;
  const parts = notes.map((note) => note.trim()).filter(Boolean);
  return [...new Set(parts)].join("\n\n") || before.trim();
}

export function quotaLowError(
  providerId: AgentProviderId,
  state: QuotaState,
  note: string | null,
): QuotaExhaustedError {
  const label = jobProviderDisplayName(providerId);
  return new QuotaExhaustedError(`${label} está com ${leftText(state)}.`, state.resetsAt, { early: true, note });
}

export interface QuotaWatchOptions {
  read(): Promise<ReadonlyMap<number, QuotaWindowReading> | null>;
  deliver(text: string): Promise<boolean>;
  onNotice(state: QuotaState, delivered: boolean): void;
  stop(state: QuotaState): void;
  startLevel: QuotaLevel;
  ignoreUntil?: number;
}

export class QuotaWatch {
  readonly #options: QuotaWatchOptions;
  readonly #timer: ReturnType<typeof setInterval>;
  #warned: QuotaLevel;
  #state: QuotaState | null = null;
  #stopAskedAt: number | null = null;
  #graceTimer: ReturnType<typeof setTimeout> | null = null;
  #reading = false;
  #ended = false;

  constructor(options: QuotaWatchOptions) {
    this.#options = options;
    this.#warned = options.startLevel;
    this.#timer = setInterval(() => void this.#check(), QUOTA_CHECK_MS);
  }

  get state(): QuotaState | null {
    return this.#state;
  }

  note(windows: ReadonlyMap<number, QuotaWindowReading> | null): void {
    const state = quotaState(windows);
    if (this.#ended || !state || state.level === "fine") return;
    if (state.resetsAt <= (this.#options.ignoreUntil ?? 0)) return;
    this.#state = state;
    if (RANK[state.level] > RANK[this.#warned]) {
      this.#warned = state.level;
      if (state.level === "stop") this.#stopAskedAt = Date.now();
      void this.#warn(state);
    }
    if (state.drained && this.#stopAskedAt !== null) this.#stopWithin(QUOTA_DRAINED_GRACE_MS);
  }

  end(): void {
    this.#ended = true;
    clearInterval(this.#timer);
    if (this.#graceTimer) clearTimeout(this.#graceTimer);
  }

  async #check(): Promise<void> {
    if (this.#reading || this.#ended) return;
    this.#reading = true;
    try {
      this.note(await this.#options.read());
    } finally {
      this.#reading = false;
    }
  }

  async #warn(state: QuotaState): Promise<void> {
    if (state.level === "stop") this.#stopWithin(QUOTA_GRACE_MS);
    const delivered = await this.#options.deliver(quotaNotice(state)).catch(() => false);
    if (this.#ended) return;
    this.#options.onNotice(state, delivered);
    if (!delivered && state.level === "stop") this.#stopWithin(0);
  }

  #stopWithin(graceMs: number): void {
    if (this.#ended || this.#stopAskedAt === null) return;
    if (this.#graceTimer) clearTimeout(this.#graceTimer);
    const remaining = Math.max(0, this.#stopAskedAt + graceMs - Date.now());
    this.#graceTimer = setTimeout(() => {
      if (!this.#ended && this.#state) this.#options.stop(this.#state);
    }, remaining);
  }
}
