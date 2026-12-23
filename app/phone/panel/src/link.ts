import {
  helloFrame,
  type PairingCode,
  PHONE_LINK_PROTOCOL,
  PHONE_REPLACED_CODE,
  PHONE_REVOKED_CODE,
  type PhoneAction,
  type PhoneHeat,
  type PhoneJobCard,
  type PhoneJobView,
  type PhoneMessage,
  type PhonePower,
  type PhoneProject,
  type PhoneQuota,
  type PhoneRequest,
  type PhoneUpdate,
  randomBytes,
  readPhoneFrame,
  readRecord,
  toBase64Url,
} from "@openbot/contracts/phone-link";
import {
  agreePhoneKey,
  createAgreementKeys,
  openPairing,
  PhoneSession,
  pairingToken,
  phoneToken,
  sealPairing,
} from "@openbot/contracts/phone-link-crypto";
import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";

const SAVED_KEY = "tunabot.phone";
const PAIR_TIMEOUT_MS = 25_000;
const HOST_SILENCE_MS = 25_000;
const ANSWER_MS = 6_000;
const HIDDEN_GRACE_MS = 10_000;
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 20_000;
const ACTION_TIMEOUT_MS = 25_000;

export interface SavedLink {
  room: string;
  id: string;
  key: string;
  computer: string;
}

export function readSavedLink(): SavedLink | null {
  const saved = readRecord(localStorage.getItem(SAVED_KEY) ?? "");
  if (!saved || !isString(saved.room) || !isString(saved.id) || !isString(saved.key)) return null;
  return {
    room: saved.room,
    id: saved.id,
    key: saved.key,
    computer: isString(saved.computer) ? saved.computer : "Computador",
  };
}

export function forgetLink(): void {
  localStorage.removeItem(SAVED_KEY);
}

function openSocket(room: string, credential: string): WebSocket {
  const url = `${location.origin.replace(/^http/u, "ws")}/v1/room/${room}`;
  return new WebSocket(url, [PHONE_LINK_PROTOCOL, credential]);
}

export async function pairPhone(code: PairingCode, name: string): Promise<SavedLink> {
  const [token, keys] = await Promise.all([pairingToken(code.secret), createAgreementKeys()]);
  const request = await sealPairing(code.secret, { name, publicKey: keys.publicKey });
  const answer = await new Promise<DynamicRecord>((resolve, reject) => {
    const socket = openSocket(code.room, `pair.new.${token}`);
    const finish = (action: () => void) => {
      clearTimeout(timer);
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
      action();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("O computador não respondeu. Confira se o TunaBot está aberto."))),
      PAIR_TIMEOUT_MS,
    );
    let asked = false;
    socket.onmessage = (event) => {
      const value = readRecord(String(event.data));
      if (value?.t === "host" && value.online === true && !asked) {
        asked = true;
        socket.send(JSON.stringify({ t: "data", data: request }));
      }
      if (value?.t !== "data" || !isString(value.data)) return;
      openPairing(code.secret, value.data)
        .then((opened) => opened && finish(() => resolve(opened)))
        .catch(() => undefined);
    };
    socket.onclose = (event) =>
      finish(() =>
        reject(
          new Error(
            event.code === PHONE_REVOKED_CODE
              ? "Este QR Code venceu ou já foi usado. Gere outro no TunaBot."
              : "Não foi possível conectar. Confira a internet do celular.",
          ),
        ),
      );
  });
  if (!isString(answer.id) || !isString(answer.publicKey)) throw new Error("O computador respondeu algo inesperado.");
  const saved: SavedLink = {
    room: code.room,
    id: answer.id,
    key: await agreePhoneKey(keys.privateKey, answer.publicKey, code.secret),
    computer: isString(answer.computer) ? answer.computer : "Computador",
  };
  localStorage.setItem(SAVED_KEY, JSON.stringify(saved));
  void navigator.storage?.persist?.();
  return saved;
}

export type LinkStatus = "connecting" | "online" | "away" | "offline" | "revoked" | "replaced";

const HEAT_TRAIL_MS = 6 * 60_000;

export interface HeatPoint {
  at: number;
  celsius: number;
}

export interface LinkView {
  status: LinkStatus;
  computer: string;
  pushKey: string | null;
  pushOn: boolean;
  jobs: PhoneJobCard[] | null;
  projects: PhoneProject[] | null;
  job: { id: string; view: PhoneJobView | null; messages: PhoneMessage[] | null } | null;
  heardAt: number | null;
  pushTest: boolean | null;
  commands: boolean;
  quota: PhoneQuota | null;
  heat: PhoneHeat | null;
  heatTrail: HeatPoint[];
  power: PhonePower | null | undefined;
}

interface WaitingAction {
  action: PhoneAction;
  askedAt: number;
  finish: (problem: string | null) => void;
}

export class PhoneLink {
  readonly #saved: SavedLink;
  readonly #listeners = new Set<() => void>();
  #view: LinkView;
  #socket: WebSocket | null = null;
  #session: PhoneSession | null = null;
  #nonce = "";
  #watching: string | null = null;
  #incoming: Promise<void> = Promise.resolve();
  #outgoing: Promise<void> = Promise.resolve();
  #retryMs = FIRST_RETRY_MS;
  #retryTimer: number | undefined;
  #silenceTimer: number | undefined;
  #hiddenTimer: number | undefined;
  #stopped = false;
  #attempt = 0;
  #startedAt = 0;
  readonly #actions = new Map<string, WaitingAction>();

  constructor(saved: SavedLink) {
    this.#saved = saved;
    this.#view = {
      status: "connecting",
      computer: saved.computer,
      pushKey: null,
      pushOn: false,
      jobs: null,
      projects: null,
      job: null,
      heardAt: null,
      pushTest: null,
      commands: false,
      quota: null,
      heat: null,
      heatTrail: [],
      power: undefined,
    };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly snapshot = (): LinkView => this.#view;

  start(): void {
    this.#stopped = false;
    document.addEventListener("visibilitychange", this.#visibility);
    window.addEventListener("online", this.#wake);
    window.addEventListener("pageshow", this.#wake);
    if (!document.hidden) this.#connect();
  }

  stop(): void {
    this.#stopped = true;
    document.removeEventListener("visibilitychange", this.#visibility);
    window.removeEventListener("online", this.#wake);
    window.removeEventListener("pageshow", this.#wake);
    clearTimeout(this.#hiddenTimer);
    this.#drop();
  }

  watch(jobId: string | null): void {
    if (this.#watching === jobId) return;
    this.#watching = jobId;
    this.#set({ job: jobId ? { id: jobId, view: null, messages: null } : null });
    this.#ask({ k: "watch", jobId });
  }

  savePush(subscription: Extract<PhoneRequest, { k: "push" }>["subscription"]): void {
    this.#ask({ k: "push", subscription });
  }

  act(action: PhoneAction): Promise<string | null> {
    if (this.#view.status !== "online") return Promise.resolve("Sem conexão com o computador. Tente de novo.");
    return new Promise((resolve) => {
      const id = toBase64Url(randomBytes(16));
      const finish = (problem: string | null) => {
        clearTimeout(timer);
        this.#actions.delete(id);
        resolve(problem);
      };
      const timer = setTimeout(
        () => finish("O computador não confirmou. Veja como o trabalho ficou antes de tentar de novo."),
        ACTION_TIMEOUT_MS,
      );
      this.#actions.set(id, { action, askedAt: Date.now(), finish });
      this.#ask({ k: "act", id, action });
    });
  }

  testPush(): void {
    this.#set({ pushTest: null });
    this.#ask({ k: "push-test" });
  }

  readonly retry = (): void => {
    this.#retryMs = FIRST_RETRY_MS;
    this.#connect();
  };

  readonly #wake = (): void => {
    if (document.hidden || this.#stopped) return;
    if (this.#view.status === "connecting" && Date.now() - this.#startedAt < ANSWER_MS) return;
    if (this.#view.status !== "online" && this.#view.status !== "revoked") this.retry();
  };

  readonly #visibility = (): void => {
    clearTimeout(this.#hiddenTimer);
    if (document.hidden) {
      this.#hiddenTimer = window.setTimeout(() => {
        this.#drop();
        this.#set({ status: "connecting" });
      }, HIDDEN_GRACE_MS);
      return;
    }
    const heard = this.#view.heardAt ?? 0;
    if (!this.#socket || Date.now() - heard > HOST_SILENCE_MS) this.#wakeAlways();
  };

  #wakeAlways(): void {
    if (this.#view.status !== "revoked") this.retry();
  }

  #set(change: Partial<LinkView>): void {
    this.#view = { ...this.#view, ...change };
    for (const listener of this.#listeners) listener();
  }

  #drop(): void {
    this.#attempt += 1;
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#silenceTimer);
    const socket = this.#socket;
    this.#socket = null;
    this.#session = null;
    if (!socket) return;
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
  }

  #connect(): void {
    this.#drop();
    if (this.#stopped) return;
    this.#set({ status: "connecting" });
    this.#startedAt = Date.now();
    const attempt = this.#attempt;
    this.#silenceTimer = window.setTimeout(() => this.#tryLater("offline"), HOST_SILENCE_MS);
    void phoneToken(this.#saved.key).then((token) => {
      if (attempt !== this.#attempt) return;
      const socket = openSocket(this.#saved.room, `phone.${this.#saved.id}.${token}`);
      this.#socket = socket;
      socket.onmessage = (event) => {
        const text = String(event.data);
        this.#incoming = this.#incoming
          .then(() => (this.#socket === socket ? this.#received(text) : undefined))
          .catch(() => {
            if (this.#socket === socket) this.#hello();
          });
      };
      socket.onclose = (event) => this.#closed(event.code);
    });
  }

  #closed(code: number): void {
    this.#drop();
    if (code === PHONE_REVOKED_CODE) {
      this.#set({ status: "revoked" });
      return;
    }
    if (code === PHONE_REPLACED_CODE) {
      this.#set({ status: "replaced" });
      return;
    }
    this.#tryLater("offline");
  }

  #tryLater(status: "offline" | "away"): void {
    this.#drop();
    this.#set({ status });
    if (document.hidden) return;
    this.#retryTimer = window.setTimeout(() => this.#connect(), this.#retryMs);
    this.#retryMs = Math.min(LAST_RETRY_MS, this.#retryMs * 2);
  }

  #hello(): void {
    this.#session = null;
    this.#nonce = toBase64Url(randomBytes(16));
    this.#send(helloFrame(this.#nonce));
    clearTimeout(this.#silenceTimer);
    this.#silenceTimer = window.setTimeout(() => {
      if (Date.now() - this.#startedAt > HOST_SILENCE_MS) this.#tryLater("away");
      else this.#hello();
    }, ANSWER_MS);
  }

  #expectHost(): void {
    clearTimeout(this.#silenceTimer);
    this.#silenceTimer = window.setTimeout(() => {
      this.#set({ status: "connecting" });
      this.#startedAt = Date.now();
      this.#hello();
    }, HOST_SILENCE_MS);
  }

  #send(data: string): void {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify({ t: "data", data }));
  }

  #ask(request: PhoneRequest): void {
    const session = this.#session;
    if (!session) return;
    this.#outgoing = this.#outgoing
      .then(async () => {
        const data = await session.seal(request);
        if (this.#session === session) this.#send(data);
      })
      .catch(() => undefined);
  }

  async #received(text: string): Promise<void> {
    const value = readRecord(text);
    if (!value) return;
    if (value.t === "host") {
      if (value.online === true) {
        this.#hello();
        return;
      }
      this.#session = null;
      clearTimeout(this.#silenceTimer);
      this.#set({ status: "away" });
      return;
    }
    if (value.t !== "data" || !isString(value.data)) return;
    const frame = readPhoneFrame(value.data);
    if (!frame) return;
    if (frame.type === "hello") {
      this.#session = await PhoneSession.open("phone", this.#saved.key, this.#nonce, frame.nonce);
      this.#ask({ k: "watch", jobId: this.#watching });
      for (const [id, { action, askedAt }] of this.#actions)
        if (Date.now() - askedAt < ACTION_TIMEOUT_MS) this.#ask({ k: "act", id, action });
      return;
    }
    if (!this.#session) return;
    const update = await this.#session.open(frame.count, frame.body);
    if (!update) return;
    this.#retryMs = FIRST_RETRY_MS;
    this.#expectHost();
    this.#apply(asUpdate(update));
  }

  #trail(heat: PhoneHeat | null): HeatPoint[] {
    if (heat?.celsius == null) return [];
    const now = Date.now();
    return [
      ...this.#view.heatTrail.filter((point) => point.at > now - HEAT_TRAIL_MS),
      { at: now, celsius: heat.celsius },
    ];
  }

  #apply(update: PhoneUpdate): void {
    const heard = { status: "online", heardAt: Date.now() } as const;
    if (update.k === "state") {
      this.#set({
        ...heard,
        computer: update.computer,
        pushKey: update.pushKey,
        pushOn: update.pushOn,
        jobs: update.jobs,
        projects: update.projects ?? null,
        commands: update.commands ?? false,
        quota: update.quota ?? null,
        power: update.power,
      });
      return;
    }
    if (update.k === "done") {
      this.#set(heard);
      this.#actions.get(update.id)?.finish(update.problem);
      return;
    }
    if (update.k === "push-result") {
      this.#set({ ...heard, pushTest: update.ok });
      return;
    }
    if (update.k === "beat" && update.heat !== undefined) {
      this.#set({ ...heard, heat: update.heat, heatTrail: this.#trail(update.heat) });
      return;
    }
    const { job } = this.#view;
    if (update.k === "beat" || !job || job.id !== update.jobId) {
      this.#set(heard);
      return;
    }
    this.#set({
      ...heard,
      job: update.k === "job" ? { ...job, view: update.job } : { ...job, messages: update.messages },
    });
  }
}

function asUpdate(value: DynamicRecord): PhoneUpdate {
  if (!isUpdate(value)) throw new Error("Unknown update from the computer.");
  return value;
}

function isUpdate(value: object): value is PhoneUpdate {
  return "k" in value && ["state", "job", "talk", "push-result", "done", "beat"].includes(String(value.k));
}
