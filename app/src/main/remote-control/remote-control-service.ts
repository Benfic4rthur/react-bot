import { randomUUID } from "node:crypto";
import {
  hashToken,
  helloFrame,
  PHONE_LINK_MAX_PHONES,
  PHONE_LINK_PING,
  PHONE_LINK_PONG,
  PHONE_LINK_PROTOCOL,
  type PhoneAction,
  type PhoneJobCard,
  type PhoneJobView,
  type PhoneMessage,
  type PhoneProject,
  type PhoneQuota,
  type PhoneUpdate,
  pairingLink,
  type RemoteControlState,
  randomBytes,
  readPhoneFrame,
  readPhoneRequest,
  readRecord,
  roomForHost,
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
import { isString } from "@openbot/contracts/runtime-values";
import type { PhoneNotice } from "../../backend/jobs/job-phone-view";
import { DAILY_REQUESTS, nextQuotaReset } from "./cloudflare-quota";
import type { RemoteControlStore, SavedPhone, SavedRemoteControl } from "./remote-control-store";
import type { PushResult } from "./web-push";

const PAIRING_MS = 5 * 60_000;
const PAIRING_TRIES = 5;
const PING_MS = 30_000;
const SILENCE_MS = 75_000;
const REFRESH_MS = 1_000;
const TICK_MS = 5_000;
const BEAT_MS = 9_000;
const FIRST_RETRY_MS = 2_000;
const LAST_RETRY_MS = 60_000;
const QUOTA_MS = 5 * 60_000;
const REMEMBERED_ACTIONS = 100;
const PUSH_RETRY_MS = [5_000, 30_000];

export interface RemoteSocket {
  send(text: string): void;
  close(): void;
}

export interface RemoteSocketEvents {
  opened(): void;
  message(text: string): void;
  closed(): void;
}

export interface RemoteControlOptions {
  panelUrl: string;
  computerName: string;
  store: RemoteControlStore;
  jobs: {
    cards(): PhoneJobCard[];
    projects(): PhoneProject[];
    job(jobId: string): { view: PhoneJobView; messages: PhoneMessage[] };
  };
  act(action: PhoneAction): Promise<void>;
  readUsage(key: string): Promise<number>;
  connect(url: string, protocols: string[], events: RemoteSocketEvents): RemoteSocket;
  push(saved: SavedRemoteControl, phone: SavedPhone, text: string): Promise<PushResult>;
  drawCode(link: string): Promise<string>;
  phoneAdded(name: string): void;
  keepAwake(on: boolean): void;
  warn(message: string, error: unknown): void;
}

interface LivePhone {
  session: PhoneSession | null;
  verified: boolean;
  watching: string | null;
  sent: Map<string, string>;
  lastSentAt: number;
}

interface Pairing {
  secret: string;
  link: string;
  qr: string;
  hash: string;
  expiresAt: number;
  tries: number;
  timer: ReturnType<typeof setTimeout>;
}

export class RemoteControl {
  readonly #options: RemoteControlOptions;
  readonly #live = new Map<string, LivePhone>();
  readonly #listeners = new Set<(state: RemoteControlState) => void>();
  #saved: SavedRemoteControl | null = null;
  #pairing: Pairing | null = null;
  #socket: RemoteSocket | null = null;
  #connection: RemoteControlState["connection"] = "off";
  #incoming: Promise<void> = Promise.resolve();
  #outgoing: Promise<void> = Promise.resolve();
  #retryMs = FIRST_RETRY_MS;
  #heardAt = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #pingTimer: ReturnType<typeof setInterval> | null = null;
  #tickTimer: ReturnType<typeof setInterval> | null = null;
  #refreshTimer: ReturnType<typeof setTimeout> | null = null;
  #attempt = 0;
  #usage: { used: number | null; problem: string | null; checkedAt: number; day: string } | null = null;
  #readingUsage = false;
  readonly #actions = new Map<string, Promise<string | null>>();
  #disposed = false;

  constructor(options: RemoteControlOptions) {
    this.#options = options;
  }

  start(): void {
    if (!this.#available()) return;
    this.#sync();
  }

  subscribe(listener: (state: RemoteControlState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  state(): RemoteControlState {
    const available = this.#available();
    const saved = available ? this.#read() : null;
    return {
      available,
      panelUrl: this.#options.panelUrl,
      keepAwake: saved?.keepAwake ?? true,
      commands: saved?.commands ?? false,
      quota: this.#quota(),
      connection: this.#connection,
      phones: (saved?.phones ?? []).map(({ id, name, pairedAt, lastSeenAt, push }) => ({
        id,
        name,
        pairedAt,
        lastSeenAt,
        connected: this.#live.get(id)?.verified ?? false,
        notifications: push !== null,
      })),
      pairing: this.#pairing
        ? {
            link: this.#pairing.link,
            qr: this.#pairing.qr,
            expiresAt: new Date(this.#pairing.expiresAt).toISOString(),
          }
        : null,
    };
  }

  async startPairing(): Promise<RemoteControlState> {
    if (!this.#available()) throw new Error("O Remote Control ainda não está disponível nesta versão.");
    const saved = this.#read();
    if (saved.phones.length >= PHONE_LINK_MAX_PHONES)
      throw new Error(`O limite é de ${PHONE_LINK_MAX_PHONES} celulares. Desconecte um para conectar outro.`);
    const secret = toBase64Url(randomBytes(32));
    const link = pairingLink(this.#options.panelUrl, { room: await roomForHost(saved.hostToken), secret });
    const [qr, hash] = await Promise.all([this.#options.drawCode(link), pairingToken(secret).then(hashToken)]);
    this.#endPairing();
    this.#pairing = {
      secret,
      link,
      qr,
      hash,
      expiresAt: Date.now() + PAIRING_MS,
      tries: 0,
      timer: setTimeout(() => this.cancelPairing(), PAIRING_MS),
    };
    this.#sync();
    this.#sendAccess();
    this.#changed();
    return this.state();
  }

  cancelPairing(): RemoteControlState {
    if (this.#pairing) {
      this.#endPairing();
      this.#sendAccess();
      this.#sync();
      this.#changed();
    }
    return this.state();
  }

  removePhone(id: string): RemoteControlState {
    const saved = this.#read();
    this.#write({ ...saved, removalPending: true, phones: saved.phones.filter((phone) => phone.id !== id) });
    this.#live.delete(id);
    this.#sync();
    this.#sendAccess();
    this.#changed();
    return this.state();
  }

  setKeepAwake(keepAwake: boolean): RemoteControlState {
    this.#write({ ...this.#read(), keepAwake });
    this.#sync();
    this.#changed();
    return this.state();
  }

  setCommands(commands: boolean): RemoteControlState {
    this.#write({ ...this.#read(), commands });
    this.#refresh();
    this.#changed();
    return this.state();
  }

  async setQuotaKey(text: string): Promise<RemoteControlState> {
    const key = text.trim();
    const now = Date.now();
    const used = key ? await this.#options.readUsage(key) : null;
    this.#usage = key ? { used, problem: null, checkedAt: now, day: nextQuotaReset(now) } : null;
    this.#write({ ...this.#read(), quotaKey: key || null });
    this.#refresh();
    this.#changed();
    return this.state();
  }

  refreshQuota(): void {
    const key = this.#available() ? this.#read().quotaKey : null;
    const now = Date.now();
    const day = nextQuotaReset(now);
    if (!key || this.#readingUsage) return;
    if (this.#usage && this.#usage.day === day && now - this.#usage.checkedAt < QUOTA_MS) return;
    this.#readingUsage = true;
    const before = this.#usage?.day === day ? this.#usage.used : null;
    void this.#options
      .readUsage(key)
      .then((used) => ({ used, problem: null }))
      .catch((error: unknown) => ({ used: before, problem: messageOf(error) }))
      .then((usage) => {
        this.#readingUsage = false;
        if (this.#disposed || this.#read().quotaKey !== key) return;
        this.#usage = { ...usage, checkedAt: now, day };
        this.#changed();
      });
  }

  #quota(): PhoneQuota | null {
    if (!this.#available() || !this.#read().quotaKey) return null;
    const day = nextQuotaReset(Date.now());
    const usage = this.#usage?.day === day ? this.#usage : null;
    return {
      used: usage?.used ?? null,
      limit: DAILY_REQUESTS,
      resetsAt: day,
      checkedAt: usage ? new Date(usage.checkedAt).toISOString() : null,
      problem: usage?.problem ?? null,
    };
  }

  jobsChanged(): void {
    if (this.#refreshTimer || !this.#watched()) return;
    this.#refreshTimer = setTimeout(() => {
      this.#refreshTimer = null;
      this.#refresh();
    }, REFRESH_MS);
  }

  notify(notice: PhoneNotice): void {
    if (!this.#available()) return;
    for (const phone of this.#read().phones) {
      if (phone.push && !this.#live.get(phone.id)?.verified) void this.#push(phone.id, notice, 0);
    }
  }

  reconnect(): void {
    if (this.#connection === "off") return;
    this.#retryMs = FIRST_RETRY_MS;
    this.#drop();
    this.#open();
  }

  dispose(): void {
    this.#disposed = true;
    this.#endPairing();
    this.#drop();
    if (this.#refreshTimer) clearTimeout(this.#refreshTimer);
    this.#options.keepAwake(false);
    this.#listeners.clear();
  }

  #available(): boolean {
    return this.#options.panelUrl !== "";
  }

  #read(): SavedRemoteControl {
    if (!this.#saved) this.#saved = this.#options.store.read();
    return this.#saved;
  }

  #write(value: SavedRemoteControl): void {
    this.#options.store.write(value);
    this.#saved = value;
  }

  #changePhone(id: string, change: Partial<SavedPhone>): void {
    const saved = this.#read();
    if (!saved.phones.some((phone) => phone.id === id)) return;
    this.#write({ ...saved, phones: saved.phones.map((phone) => (phone.id === id ? { ...phone, ...change } : phone)) });
  }

  #changed(): void {
    const state = this.state();
    for (const listener of this.#listeners) listener(state);
  }

  #endPairing(): void {
    if (this.#pairing) clearTimeout(this.#pairing.timer);
    this.#pairing = null;
  }

  #sync(): void {
    const saved = this.#read();
    this.#options.keepAwake(saved.keepAwake && saved.phones.length > 0);
    const needed = saved.phones.length > 0 || this.#pairing !== null || saved.removalPending;
    if (needed && this.#connection === "off") this.#open();
    if (!needed && this.#connection !== "off") {
      this.#drop();
      this.#connection = "off";
    }
  }

  #open(): void {
    if (this.#disposed) return;
    this.#connection = "connecting";
    this.#attempt += 1;
    const attempt = this.#attempt;
    void roomForHost(this.#read().hostToken)
      .then((room) => {
        if (attempt !== this.#attempt) return;
        const url = `${this.#options.panelUrl.replace(/^http/u, "ws").replace(/\/+$/u, "")}/v1/room/${room}`;
        const current = (action: () => void) => () => {
          if (attempt === this.#attempt) action();
        };
        this.#socket = this.#options.connect(url, [PHONE_LINK_PROTOCOL, `host.pc.${this.#read().hostToken}`], {
          opened: current(() => this.#opened()),
          message: (text) => {
            if (attempt === this.#attempt) this.#received(text);
          },
          closed: current(() => this.#closed()),
        });
      })
      .catch((error: unknown) => {
        this.#options.warn("Unable to connect Remote Control:", error);
        if (attempt === this.#attempt) this.#closed();
      });
  }

  #opened(): void {
    this.#connection = "online";
    this.#retryMs = FIRST_RETRY_MS;
    this.#heardAt = Date.now();
    this.#pingTimer = setInterval(() => {
      if (Date.now() - this.#heardAt > SILENCE_MS) this.reconnect();
      else this.#socket?.send(PHONE_LINK_PING);
    }, PING_MS);
    this.#sendAccess();
    this.#changed();
  }

  #closed(): void {
    this.#drop();
    this.#connection = "offline";
    const wait = this.#retryMs * (0.75 + Math.random() / 2);
    this.#retryMs = Math.min(LAST_RETRY_MS, this.#retryMs * 2);
    this.#retryTimer = setTimeout(() => this.#open(), wait);
    this.#changed();
  }

  #drop(): void {
    this.#attempt += 1;
    const socket = this.#socket;
    this.#socket = null;
    if (this.#retryTimer) clearTimeout(this.#retryTimer);
    if (this.#pingTimer) clearInterval(this.#pingTimer);
    if (this.#tickTimer) clearInterval(this.#tickTimer);
    this.#retryTimer = null;
    this.#pingTimer = null;
    this.#tickTimer = null;
    for (const [id, live] of this.#live) {
      if (live.verified) this.#changePhone(id, { lastSeenAt: new Date().toISOString() });
    }
    this.#live.clear();
    socket?.close();
  }

  #sendAccess(): void {
    if (this.#connection !== "online") return;
    const { phones } = this.#read();
    const pairing = this.#pairing;
    const access = Promise.all(
      phones.map(async (phone) => ({ id: phone.id, hash: await hashToken(await phoneToken(phone.key)) })),
    );
    this.#queue(async () => {
      this.#socket?.send(
        JSON.stringify({
          t: "allow",
          phones: await access,
          pair: pairing ? { hash: pairing.hash, expiresAt: pairing.expiresAt } : null,
        }),
      );
      const saved = this.#read();
      if (!saved.removalPending || saved.phones !== phones) return;
      this.#write({ ...saved, removalPending: false });
      this.#sync();
      this.#changed();
    });
  }

  #queue(action: () => Promise<void>): void {
    this.#outgoing = this.#outgoing
      .then(action)
      .catch((error: unknown) => this.#options.warn("Unable to send to a phone:", error));
  }

  #received(text: string): void {
    this.#heardAt = Date.now();
    if (text === PHONE_LINK_PONG) return;
    this.#incoming = this.#incoming
      .then(() => this.#handle(text))
      .catch((error: unknown) => this.#options.warn("Ignored a message from a phone:", error));
  }

  async #handle(text: string): Promise<void> {
    const value = readRecord(text);
    if (!value || !isString(value.id)) return;
    if (value.t === "gone") {
      this.#left(value.id);
      return;
    }
    if (value.t !== "from" || !isString(value.data)) return;
    if (value.role === "pair") await this.#pair(value.id, value.data);
    else await this.#fromPhone(value.id, value.data);
  }

  #left(id: string): void {
    const live = this.#live.get(id);
    this.#live.delete(id);
    if (live?.verified) this.#changePhone(id, { lastSeenAt: new Date().toISOString() });
    if (!this.#watched() && this.#tickTimer) {
      clearInterval(this.#tickTimer);
      this.#tickTimer = null;
    }
    this.#changed();
  }

  async #pair(connection: string, data: string): Promise<void> {
    const pairing = this.#pairing;
    if (!pairing || pairing.expiresAt < Date.now()) return;
    const request = await openPairing(pairing.secret, data).catch(() => null);
    if (!request || !isString(request.name) || !isString(request.publicKey)) {
      pairing.tries += 1;
      if (pairing.tries >= PAIRING_TRIES) this.cancelPairing();
      return;
    }
    if (this.#pairing !== pairing) return;
    this.#endPairing();
    const keys = await createAgreementKeys();
    const phone: SavedPhone = {
      id: randomUUID(),
      name: phoneName(request.name),
      key: await agreePhoneKey(keys.privateKey, request.publicKey, pairing.secret),
      pairedAt: new Date().toISOString(),
      lastSeenAt: null,
      push: null,
    };
    const answer = await sealPairing(pairing.secret, {
      id: phone.id,
      publicKey: keys.publicKey,
      computer: this.#options.computerName,
    });
    const saved = this.#read();
    this.#write({ ...saved, phones: [...saved.phones, phone] });
    this.#sendAccess();
    this.#queue(async () => this.#socket?.send(JSON.stringify({ t: "to", id: connection, data: answer })));
    this.#sync();
    this.#options.phoneAdded(phone.name);
    this.#changed();
  }

  async #fromPhone(id: string, data: string): Promise<void> {
    const phone = this.#read().phones.find((entry) => entry.id === id);
    const frame = readPhoneFrame(data);
    if (!phone || !frame) return;
    if (frame.type === "hello") {
      const nonce = toBase64Url(randomBytes(16));
      const session = await PhoneSession.open("host", phone.key, frame.nonce, nonce);
      this.#live.set(id, { session, verified: false, watching: null, sent: new Map(), lastSentAt: 0 });
      this.#queue(async () => this.#socket?.send(JSON.stringify({ t: "to", id, data: helloFrame(nonce) })));
      return;
    }
    const live = this.#live.get(id);
    if (!live?.session) return;
    const plain = await live.session.open(frame.count, frame.body);
    const request = plain ? readPhoneRequest(plain) : null;
    if (!request) return;
    if (!live.verified) {
      live.verified = true;
      this.#changePhone(id, { lastSeenAt: new Date().toISOString() });
      this.#tickTimer ??= setInterval(() => this.#refresh(), TICK_MS);
      this.#changed();
    }
    if (request.k === "watch") {
      live.watching = request.jobId;
      live.sent.delete(`job:${request.jobId}`);
      live.sent.delete(`talk:${request.jobId}`);
    }
    if (request.k === "act") this.#act(id, request.id, request.action);
    if (request.k === "push") {
      this.#changePhone(id, { push: request.subscription });
      this.#changed();
    }
    if (request.k === "push-test") {
      const saved = this.#read();
      const current = saved.phones.find((entry) => entry.id === id);
      const text = JSON.stringify({ title: "TunaBot", body: "Os avisos estão funcionando.", jobId: "" });
      const result = current?.push ? await this.#options.push(saved, current, text) : "failed";
      this.#send(id, live, { k: "push-result", ok: result === "sent" });
    }
    this.#update(id, live);
  }

  #act(phoneId: string, actionId: string, action: PhoneAction): void {
    const key = `${phoneId}:${actionId}`;
    let running = this.#actions.get(key);
    if (!running) {
      running = this.#read().commands
        ? this.#options.act(action).then(
            () => null,
            (error: unknown) => messageOf(error),
          )
        : Promise.resolve("Os comandos pelo celular estão desligados no TunaBot do computador.");
      this.#actions.set(key, running);
      const oldest = this.#actions.keys().next().value;
      if (this.#actions.size > REMEMBERED_ACTIONS && oldest !== undefined) this.#actions.delete(oldest);
    }
    void running.then((problem) => {
      const live = this.#live.get(phoneId);
      if (!live?.verified) return;
      this.#update(phoneId, live);
      this.#send(phoneId, live, { k: "done", id: actionId, problem });
    });
  }

  #watched(): boolean {
    for (const live of this.#live.values()) if (live.verified) return true;
    return false;
  }

  #refresh(): void {
    if (this.#watched()) this.refreshQuota();
    for (const [id, live] of this.#live) if (live.verified) this.#update(id, live);
  }

  #update(id: string, live: LivePhone): void {
    const saved = this.#read();
    this.#sendChanged(id, live, "state", {
      k: "state",
      computer: this.#options.computerName,
      pushKey: saved.pushKeys.publicKey,
      pushOn: saved.phones.find((phone) => phone.id === id)?.push != null,
      jobs: this.#options.jobs.cards(),
      projects: this.#options.jobs.projects(),
      commands: saved.commands,
      quota: this.#quota(),
    });
    const jobId = live.watching;
    if (jobId) {
      const found = this.#job(jobId);
      this.#sendChanged(id, live, `job:${jobId}`, { k: "job", jobId, job: found?.view ?? null });
      if (found) this.#sendChanged(id, live, `talk:${jobId}`, { k: "talk", jobId, messages: found.messages });
    }
    if (Date.now() - live.lastSentAt >= BEAT_MS) this.#send(id, live, { k: "beat" });
  }

  #job(jobId: string): { view: PhoneJobView; messages: PhoneMessage[] } | null {
    try {
      return this.#options.jobs.job(jobId);
    } catch {
      return null;
    }
  }

  #sendChanged(id: string, live: LivePhone, slot: string, update: PhoneUpdate): void {
    const text = JSON.stringify(update);
    if (live.sent.get(slot) === text) return;
    live.sent.set(slot, text);
    this.#send(id, live, update);
  }

  #send(id: string, live: LivePhone, update: PhoneUpdate): void {
    live.lastSentAt = Date.now();
    this.#queue(async () => {
      if (!live.session || this.#live.get(id) !== live) return;
      const data = await live.session.seal(update);
      this.#socket?.send(JSON.stringify({ t: "to", id, data }));
    });
  }

  async #push(phoneId: string, notice: PhoneNotice, attempt: number): Promise<void> {
    const saved = this.#read();
    const phone = saved.phones.find((entry) => entry.id === phoneId);
    if (!phone?.push || this.#disposed) return;
    const text = JSON.stringify({ title: notice.title.slice(0, 120), body: notice.body, jobId: notice.jobId });
    const result = await this.#options.push(saved, phone, text);
    if (result === "gone") {
      this.#changePhone(phoneId, { push: null });
      this.#changed();
    }
    const wait = PUSH_RETRY_MS[attempt];
    if (result === "failed" && wait !== undefined)
      setTimeout(() => void this.#push(phoneId, notice, attempt + 1), wait).unref();
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "Não foi possível fazer isso agora.";
}

function phoneName(text: string): string {
  const clean = text
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .trim()
    .slice(0, 40);
  return clean || "Celular";
}
