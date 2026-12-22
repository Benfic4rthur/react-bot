import { DurableObject } from "cloudflare:workers";
import {
  FAREWELL_PUSHES,
  fromBase64Url,
  hashToken,
  isPushEndpoint,
  PHONE_LINK_MAX_MESSAGE,
  PHONE_LINK_MAX_PHONES,
  PHONE_LINK_PING,
  PHONE_LINK_PONG,
  PHONE_LINK_PROTOCOL,
  PHONE_REPLACED_CODE,
  PHONE_REVOKED_CODE,
  type PreparedPush,
  readRecord,
  roomForHost,
} from "@openbot/contracts/phone-link";
import {
  type DynamicRecord,
  isDynamicRecord,
  isNumber,
  isString,
  isValueArray,
} from "@openbot/contracts/runtime-values";

interface Env {
  ROOMS: DurableObjectNamespace<PhoneRoom>;
  ASSETS: Fetcher;
}

type Role = "host" | "phone" | "pair";

interface Attachment {
  role: Role;
  id: string;
}

interface AllowedPhone {
  id: string;
  hash: string;
}

interface Access {
  phones: AllowedPhone[];
  pair: { hash: string; expiresAt: number } | null;
}

const HOST_SILENCE_MS = 100_000;
const FAREWELL_CHECK_MS = 130_000;
const FAREWELL_TTL_SECONDS = 12 * 60 * 60;
const MAX_PUSH_TEXT = 6_000;
const ROOM_PATH = /^\/v1\/room\/([A-Za-z0-9_-]{43})$/u;
const CREDENTIAL = /^(host|phone|pair)\.([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/u;

function securityHeaders(origin: string): Readonly<Record<string, string>> {
  return {
    "Content-Security-Policy": `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ${origin.replace(/^http/u, "ws")}; manifest-src 'self'; worker-src 'self'; media-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
    "Referrer-Policy": "no-referrer",
    "Strict-Transport-Security": "max-age=31536000",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const room = ROOM_PATH.exec(url.pathname)?.[1];
    if (room) {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
      const credential = readCredential(request);
      if (!credential) return new Response(null, { status: 401 });
      if (credential.role !== "host" && request.headers.get("Origin") !== url.origin)
        return new Response(null, { status: 403 });
      if (credential.role === "host" && (await roomForHost(credential.token)) !== room)
        return new Response(null, { status: 403 });
      return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
    }
    if (url.pathname.startsWith("/v1/")) return new Response(null, { status: 404 });
    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    for (const [name, value] of Object.entries(securityHeaders(url.origin))) response.headers.set(name, value);
    return response;
  },
} satisfies ExportedHandler<Env>;

function readCredential(request: Request): { role: Role; id: string; token: string } | null {
  const offered = (request.headers.get("Sec-WebSocket-Protocol") ?? "").split(",").map((entry) => entry.trim());
  if (offered[0] !== PHONE_LINK_PROTOCOL) return null;
  const match = CREDENTIAL.exec(offered[1] ?? "");
  const role = match?.[1];
  if (!match?.[2] || !match[3] || (role !== "host" && role !== "phone" && role !== "pair")) return null;
  return { role, id: match[2], token: match[3] };
}

export class PhoneRoom extends DurableObject<Env> {
  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PHONE_LINK_PING, PHONE_LINK_PONG));
  }

  override async fetch(request: Request): Promise<Response> {
    const credential = readCredential(request);
    if (!credential) return new Response(null, { status: 401 });
    if (credential.role !== "host" && !(await this.#admits(credential.role, credential.id, credential.token)))
      return refuse();
    const id = credential.role === "pair" ? crypto.randomUUID() : credential.id;
    const { 0: client, 1: server } = new WebSocketPair();
    const same = credential.role === "pair" ? "pair" : credential.role === "host" ? "host" : `phone:${id}`;
    for (const previous of this.ctx.getWebSockets(same)) previous.close(PHONE_REPLACED_CODE, "replaced");
    this.ctx.acceptWebSocket(server, credential.role === "phone" ? ["phone", same] : [same]);
    server.serializeAttachment({ role: credential.role, id } satisfies Attachment);
    if (credential.role === "host") {
      await this.ctx.storage.delete("farewell");
      this.#tellPhones(true, server);
      for (const phone of this.ctx.getWebSockets("phone")) {
        const attachment = readAttachment(phone);
        if (attachment) server.send(JSON.stringify({ t: "came", id: attachment.id }));
      }
    } else {
      const host = this.#host();
      server.send(JSON.stringify({ t: "host", online: host !== null }));
      if (credential.role === "phone") deliver(host, JSON.stringify({ t: "came", id }));
    }
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": PHONE_LINK_PROTOCOL },
    });
  }

  override async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const sender = readAttachment(socket);
    if (!sender || !isString(message) || message.length > PHONE_LINK_MAX_MESSAGE) {
      socket.close(1009, "message");
      return;
    }
    const value = readRecord(message);
    if (!value) return;
    if (sender.role !== "host") {
      if (value.t === "data" && isString(value.data))
        deliver(this.#host(), JSON.stringify({ t: "from", role: sender.role, id: sender.id, data: value.data }));
      return;
    }
    if (value.t === "allow") {
      const access = readAccess(value);
      if (access) await this.#allow(access);
      return;
    }
    if (value.t === "farewell") {
      const pushes = readFarewell(value.pushes);
      if (pushes.length === 0) await this.ctx.storage.delete("farewell");
      else {
        await this.ctx.storage.put("farewell", pushes);
        await this.ctx.storage.setAlarm(Date.now() + FAREWELL_CHECK_MS);
      }
      return;
    }
    if (value.t === "to" && isString(value.id) && isString(value.data)) {
      for (const target of [...this.ctx.getWebSockets(`phone:${value.id}`), ...this.ctx.getWebSockets("pair")]) {
        if (readAttachment(target)?.id === value.id) deliver(target, JSON.stringify({ t: "data", data: value.data }));
      }
    }
  }

  override async webSocketClose(socket: WebSocket): Promise<void> {
    this.#left(socket);
    await this.#sayFarewell(socket);
  }

  override async webSocketError(socket: WebSocket): Promise<void> {
    this.#left(socket);
    await this.#sayFarewell(socket);
  }

  override async alarm(): Promise<void> {
    await this.#sayFarewell();
    await this.ctx.storage.delete("farewell");
  }

  async #sayFarewell(gone?: WebSocket): Promise<void> {
    if (gone && readAttachment(gone)?.role !== "host") return;
    if (this.#host(gone)) return;
    const pushes = await this.ctx.storage.get<PreparedPush[]>("farewell");
    if (!pushes) return;
    await this.ctx.storage.delete("farewell");
    await Promise.all(pushes.map(sendFarewell));
  }

  #left(socket: WebSocket): void {
    const sender = readAttachment(socket);
    if (sender?.role === "host" && !this.#host(socket)) this.#tellPhones(false);
    if (sender?.role !== "phone") return;
    const others = this.ctx.getWebSockets(`phone:${sender.id}`).filter((other) => other !== socket && isOpen(other));
    if (others.length === 0) deliver(this.#host(), JSON.stringify({ t: "gone", id: sender.id }));
  }

  #host(except?: WebSocket): WebSocket | null {
    for (const host of this.ctx.getWebSockets("host")) {
      if (host === except || !isOpen(host)) continue;
      const seen = this.ctx.getWebSocketAutoResponseTimestamp(host)?.getTime();
      if (seen !== undefined && Date.now() - seen > HOST_SILENCE_MS) {
        host.close(1001, "silent");
        continue;
      }
      return host;
    }
    return null;
  }

  #tellPhones(online: boolean, except?: WebSocket): void {
    const text = JSON.stringify({ t: "host", online });
    for (const socket of this.ctx.getWebSockets()) {
      if (socket !== except && readAttachment(socket)?.role !== "host") deliver(socket, text);
    }
  }

  async #access(): Promise<Access> {
    return (await this.ctx.storage.get<Access>("access")) ?? { phones: [], pair: null };
  }

  async #admits(role: Role, id: string, token: string): Promise<boolean> {
    const [access, hash] = await Promise.all([this.#access(), hashToken(token)]);
    if (role === "pair") return access.pair?.hash === hash && access.pair.expiresAt > Date.now();
    return access.phones.some((phone) => phone.id === id && phone.hash === hash);
  }

  async #allow(access: Access): Promise<void> {
    if (access.phones.length === 0 && !access.pair) await this.ctx.storage.deleteAll();
    else await this.ctx.storage.put("access", access);
    const known = new Set(access.phones.map((phone) => phone.id));
    for (const phone of this.ctx.getWebSockets("phone")) {
      const id = readAttachment(phone)?.id;
      if (!id || !known.has(id)) phone.close(PHONE_REVOKED_CODE, "revoked");
    }
  }
}

function readFarewell(value: unknown): PreparedPush[] {
  if (!isValueArray(value)) return [];
  return value.slice(0, FAREWELL_PUSHES).flatMap((push) => {
    if (!isDynamicRecord(push)) return [];
    const { endpoint, authorization, body } = push;
    if (!isString(endpoint) || !isString(authorization) || !isString(body)) return [];
    if (!isPushEndpoint(endpoint) || !authorization.startsWith("vapid ")) return [];
    if (authorization.length > MAX_PUSH_TEXT || body.length > MAX_PUSH_TEXT) return [];
    return [{ endpoint, authorization, body }];
  });
}

async function sendFarewell({ endpoint, authorization, body }: PreparedPush): Promise<void> {
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: authorization,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(FAREWELL_TTL_SECONDS),
        Urgency: "high",
      },
      body: fromBase64Url(body),
    });
    await response.body?.cancel();
    if (!response.ok) console.warn("A farewell notice was refused:", response.status);
  } catch {
    console.warn("A farewell notice could not be sent.");
  }
}

function refuse(): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(PHONE_REVOKED_CODE, "revoked");
  return new Response(null, {
    status: 101,
    webSocket: client,
    headers: { "Sec-WebSocket-Protocol": PHONE_LINK_PROTOCOL },
  });
}

function deliver(socket: WebSocket | null, text: string): void {
  if (!socket || !isOpen(socket)) return;
  try {
    socket.send(text);
  } catch {
    socket.close(1011, "send");
  }
}

function isOpen(socket: WebSocket): boolean {
  return socket.readyState === WebSocket.OPEN;
}

function readAttachment(socket: WebSocket): Attachment | null {
  return parseAttachment(socket.deserializeAttachment());
}

function parseAttachment(value: unknown): Attachment | null {
  if (!isDynamicRecord(value) || !isString(value.id)) return null;
  const { role, id } = value;
  return role === "host" || role === "phone" || role === "pair" ? { role, id } : null;
}

function readAccess(value: DynamicRecord): Access | null {
  if (!isValueArray(value.phones) || value.phones.length > PHONE_LINK_MAX_PHONES) return null;
  const phones: AllowedPhone[] = [];
  for (const phone of value.phones) {
    if (!isDynamicRecord(phone) || !isString(phone.id) || !isString(phone.hash)) return null;
    phones.push({ id: phone.id, hash: phone.hash });
  }
  const { pair } = value;
  if (pair === null) return { phones, pair: null };
  if (!isDynamicRecord(pair) || !isString(pair.hash) || !isNumber(pair.expiresAt)) return null;
  return { phones, pair: { hash: pair.hash, expiresAt: pair.expiresAt } };
}
