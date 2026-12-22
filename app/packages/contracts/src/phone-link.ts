import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "./runtime-values";

export const PHONE_LINK_PROTOCOL = "tunabot.v1";
export const PHONE_LINK_MAX_MESSAGE = 512 * 1024;
export const PHONE_LINK_MAX_PHONES = 8;
export const PHONE_LINK_PING = "ping";
export const PHONE_LINK_PONG = "pong";
export const PHONE_REVOKED_CODE = 4003;
export const PHONE_REPLACED_CODE = 4001;

export type PhoneLinkBytes = Uint8Array<ArrayBuffer>;

export function randomBytes(length: number): PhoneLinkBytes {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

export function fromBase64Url(text: string): PhoneLinkBytes {
  if (!/^[A-Za-z0-9_-]*$/u.test(text)) throw new Error("Invalid base64url text.");
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function hashToken(token: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
}

export function roomForHost(hostToken: string): Promise<string> {
  return hashToken(`tunabot-room:${hostToken}`);
}

export interface PairingCode {
  room: string;
  secret: string;
}

export function pairingLink(panelUrl: string, code: PairingCode): string {
  return `${panelUrl.replace(/\/+$/u, "")}/#c=${code.room}.${code.secret}`;
}

export function readPairingLink(text: string): PairingCode | null {
  const match = /(?:^|#c=)([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})$/u.exec(text.trim());
  return match?.[1] && match[2] ? { room: match[1], secret: match[2] } : null;
}

export type PhoneFrame = { type: "hello"; nonce: string } | { type: "sealed"; count: number; body: string };

export function helloFrame(nonce: string): string {
  return JSON.stringify({ h: nonce });
}

export function readPhoneFrame(text: string): PhoneFrame | null {
  const value = readRecord(text);
  if (!value) return null;
  if (isString(value.h) && /^[A-Za-z0-9_-]{22}$/u.test(value.h)) return { type: "hello", nonce: value.h };
  if (isNumber(value.n) && isString(value.c)) return { type: "sealed", count: value.n, body: value.c };
  return null;
}

export function readRecord(text: string): DynamicRecord | null {
  try {
    const value = JSON.parse(text);
    return isDynamicRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export interface PhonePushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const PUSH_HOSTS = [
  /^(?:[a-z0-9-]+\.)*push\.apple\.com$/u,
  /^fcm\.googleapis\.com$/u,
  /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/u,
  /^(?:[a-z0-9-]+\.)*notify\.windows\.com$/u,
];

export function readPushSubscription(value: unknown): PhonePushSubscription | null {
  if (!isDynamicRecord(value)) return null;
  const { endpoint, p256dh, auth } = value;
  if (!isString(endpoint) || !isString(p256dh) || !isString(auth) || endpoint.length > 2_048) return null;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.port !== "" || !PUSH_HOSTS.some((host) => host.test(url.hostname)))
      return null;
    if (fromBase64Url(p256dh).length !== 65 || fromBase64Url(auth).length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

export type PhoneRequest =
  | { k: "watch"; jobId: string | null }
  | { k: "push"; subscription: PhonePushSubscription | null }
  | { k: "push-test" };

export function readPhoneRequest(value: DynamicRecord): PhoneRequest | null {
  if (value.k === "watch") {
    if (value.jobId === null) return { k: "watch", jobId: null };
    return isString(value.jobId) && value.jobId.length <= 200 ? { k: "watch", jobId: value.jobId } : null;
  }
  if (value.k === "push-test") return { k: "push-test" };
  if (value.k === "push") {
    if (value.subscription === null) return { k: "push", subscription: null };
    const subscription = readPushSubscription(value.subscription);
    return subscription ? { k: "push", subscription } : null;
  }
  return null;
}

export type PhoneTone = "work" | "wait" | "pause" | "good" | "bad" | "idle";

export interface PhoneMeter {
  percent: number;
  note: string;
}

export interface PhoneJobCard {
  id: string;
  title: string;
  project: string;
  statusLabel: string;
  tone: PhoneTone;
  needsYou: boolean;
  percent: number | null;
  updatedAt: string;
}

export interface PhoneJobStep {
  label: string;
  state: "done" | "now" | "next";
}

export interface PhoneJobView extends PhoneJobCard {
  agent: string | null;
  stageLabel: string | null;
  whole: PhoneMeter | null;
  stage: PhoneMeter | null;
  startedAt: string | null;
  steps: PhoneJobStep[];
  tasks: { text: string; status: "pending" | "inProgress" | "completed" }[];
  action: string | null;
  summary: string | null;
  waitingFor: string | null;
  retryAt: string | null;
  roadmap: { number: number; total: number; title: string } | null;
  changedFiles: number;
  tests: { passed: number; failed: number };
}

export interface PhoneMessage {
  id: string;
  from: "you" | "agent" | "system";
  name: string;
  text: string;
  at: string;
}

export type PhoneUpdate =
  | { k: "state"; computer: string; pushKey: string; pushOn: boolean; jobs: PhoneJobCard[] }
  | { k: "job"; jobId: string; job: PhoneJobView | null }
  | { k: "talk"; jobId: string; messages: PhoneMessage[] }
  | { k: "push-result"; ok: boolean }
  | { k: "beat" };

export interface RemoteControlPhone {
  id: string;
  name: string;
  pairedAt: string;
  lastSeenAt: string | null;
  connected: boolean;
  notifications: boolean;
}

export interface RemoteControlState {
  available: boolean;
  panelUrl: string;
  keepAwake: boolean;
  connection: "off" | "connecting" | "online" | "offline";
  phones: RemoteControlPhone[];
  pairing: { link: string; qr: string; expiresAt: string } | null;
}
