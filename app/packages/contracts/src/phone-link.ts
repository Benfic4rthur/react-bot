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

export const HEAT_ALERTS = [80, 85, 90, 95, 100, 103] as const;
export const HEAT_ALERT_DEFAULT = 95;

export interface PhoneHeat {
  celsius: number | null;
  alertAt: number | null;
  autoOff: boolean;
}

export interface ComputerHeat extends PhoneHeat {
  status: "off" | "reading" | "closed" | "missing" | "installing";
  canOpen: boolean;
  max: number | null;
  problem: string | null;
}

export interface RemoteHeatInput extends HeatLimit {
  on: boolean;
}

export interface HeatLimit {
  alertAt: number | null;
  autoOff: boolean;
}

export interface PhonePower {
  offAt: string;
  stage: "counting" | "stopping";
  reason: "phone" | "heat";
}

export function readHeatLimit(value: DynamicRecord): HeatLimit | null {
  if (typeof value.autoOff !== "boolean") return null;
  if (value.alertAt === null) return { alertAt: null, autoOff: false };
  const alertAt = HEAT_ALERTS.find((entry) => entry === value.alertAt);
  return alertAt === undefined ? null : { alertAt, autoOff: value.autoOff };
}

export function readRemoteHeat(value: unknown): RemoteHeatInput {
  const limit = isDynamicRecord(value) ? readHeatLimit(value) : null;
  if (!limit || !isDynamicRecord(value) || typeof value.on !== "boolean")
    throw new Error("Expected the temperature settings.");
  return { on: value.on, ...limit };
}

export const FAREWELL_PUSHES = PHONE_LINK_MAX_PHONES;

export interface PreparedPush {
  endpoint: string;
  authorization: string;
  body: string;
}

export function isPushEndpoint(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.port === "" && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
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
  if (!isPushEndpoint(endpoint)) return null;
  try {
    if (fromBase64Url(p256dh).length !== 65 || fromBase64Url(auth).length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

export const PHONE_TEXT_LIMIT = 8_000;
export const PHONE_TITLE_LIMIT = 120;

const JOB_ACTIONS = [
  "pause",
  "keep-going",
  "resume",
  "next-stage",
  "send-again",
  "archive-job",
  "restore-job",
  "archive-project",
  "restore-project",
  "delete-job",
] as const;

const PROJECT_MOVES = ["archive", "restore", "delete"] as const;

export type PhoneJobAction = (typeof JOB_ACTIONS)[number];

export type PhoneProjectMove = (typeof PROJECT_MOVES)[number];

const POWER_ACTIONS = ["shut-down", "keep-on"] as const;

export type PhonePowerAction = (typeof POWER_ACTIONS)[number];

export type PhoneComputerAction = { type: "shut-down" } | { type: "keep-on" } | ({ type: "heat" } & HeatLimit);

export type PhoneAction = PhoneWorkAction | PhoneComputerAction;

export type PhoneWorkAction =
  | { type: "project"; projectId: string; move: PhoneProjectMove }
  | { type: "start"; projectId: string; text: string }
  | { type: "rename"; jobId: string; title: string }
  | { type: PhoneJobAction; jobId: string }
  | { type: "effort"; jobId: string; role: string; effort: string }
  | { type: "write"; jobId: string; mode: PhoneWriteMode; seen: string | null; text: string }
  | { type: "forward"; jobId: string; seen: string }
  | { type: "permission"; jobId: string; seen: string; allow: boolean }
  | { type: "approve"; jobId: string; seen: string; publish: boolean };

export function readPhoneAction(value: unknown): PhoneAction | null {
  if (!isDynamicRecord(value)) return null;
  const power = POWER_ACTIONS.find((entry) => entry === value.type);
  if (power) return { type: power };
  if (value.type === "heat") {
    const limit = readHeatLimit(value);
    return limit && { type: "heat", ...limit };
  }
  if (value.type === "project") {
    const move = PROJECT_MOVES.find((entry) => entry === value.move);
    return move && isShortText(value.projectId) ? { type: "project", projectId: value.projectId, move } : null;
  }
  if (value.type === "start") {
    const task = readText(value.text, PHONE_TEXT_LIMIT);
    return task && isShortText(value.projectId) ? { type: "start", projectId: value.projectId, text: task } : null;
  }
  if (!isShortText(value.jobId)) return null;
  const { jobId, seen, text, publish, mode } = value;
  const type = JOB_ACTIONS.find((entry) => entry === value.type);
  if (type) return { type, jobId };
  if (value.type === "rename") {
    const title = readText(value.title, PHONE_TITLE_LIMIT);
    return title ? { type: "rename", jobId, title } : null;
  }
  if (value.type === "effort") {
    const { role, effort } = value;
    return isShortText(role) && isShortText(effort) ? { type: "effort", jobId, role, effort } : null;
  }
  if (value.type === "forward") return isShortText(seen) ? { type: "forward", jobId, seen } : null;
  if (value.type === "permission")
    return isShortText(seen) && typeof value.allow === "boolean"
      ? { type: "permission", jobId, seen, allow: value.allow }
      : null;
  if (value.type === "approve")
    return isShortText(seen) && typeof publish === "boolean" ? { type: "approve", jobId, seen, publish } : null;
  if (value.type !== "write" || !isString(text) || !text.trim() || text.length > PHONE_TEXT_LIMIT) return null;
  if (seen !== null && !isShortText(seen)) return null;
  const known = WRITE_MODES.find((entry) => entry === mode);
  return known ? { type: "write", jobId, mode: known, seen, text: text.trim() } : null;
}

function readText(value: unknown, limit: number): string | null {
  return isString(value) && value.length <= limit ? value.trim() || null : null;
}

function isShortText(value: unknown): value is string {
  return isString(value) && value.length > 0 && value.length <= 200;
}

export type PhoneRequest =
  | { k: "act"; id: string; action: PhoneAction }
  | { k: "watch"; jobId: string | null }
  | { k: "push"; subscription: PhonePushSubscription | null }
  | { k: "push-test" };

export function readPhoneRequest(value: DynamicRecord): PhoneRequest | null {
  if (value.k === "watch") {
    if (value.jobId === null) return { k: "watch", jobId: null };
    return isString(value.jobId) && value.jobId.length <= 200 ? { k: "watch", jobId: value.jobId } : null;
  }
  if (value.k === "push-test") return { k: "push-test" };
  if (value.k === "act") {
    const action = readPhoneAction(value.action);
    return action && isShortText(value.id) ? { k: "act", id: value.id, action } : null;
  }
  if (value.k === "push") {
    if (value.subscription === null) return { k: "push", subscription: null };
    const subscription = readPushSubscription(value.subscription);
    return subscription ? { k: "push", subscription } : null;
  }
  return null;
}

const WRITE_MODES = ["plan", "adjust", "question", "change", "request", "note"] as const;

export type PhoneWriteMode = (typeof WRITE_MODES)[number];

export interface PhoneApproval {
  kind: "plan" | "delivery";
  id: string;
  choices: { label: string; warning: string; publish: boolean }[];
}

export const PHONE_FORCE_RESUME = "Continuar mesmo assim";

export interface PhoneJobControls {
  permission?: { id: string; title: string; detail: string | null } | null;
  approval: PhoneApproval | null;
  write: PhoneWriteMode | null;
  change: boolean;
  forward: { id: string; label: string } | null;
  pause: "ready" | "asked" | null;
  resume: string | null;
  nextStage: string | null;
  sendAgain: boolean;
}

export interface PhoneQuota {
  used: number | null;
  limit: number;
  resetsAt: string;
  checkedAt: string | null;
  problem: string | null;
}

export type PhoneTone = "work" | "wait" | "pause" | "good" | "bad" | "idle";

export interface PhoneMeter {
  percent: number;
  note: string;
}

export interface PhoneQuotaWindow {
  left: number;
  renewsAt: string | null;
}

export interface PhoneAgentQuota {
  fiveHours: PhoneQuotaWindow | null;
  week: PhoneQuotaWindow | null;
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
  archived?: "job" | "project" | null;
  projectId?: string | null;
  agent?: string | null;
  stageLabel?: string | null;
  agentQuota?: PhoneAgentQuota | null;
}

export interface PhoneProject {
  id: string;
  name: string;
  archived: boolean;
  jobCount: number;
}

export interface PhoneJobStep {
  label: string;
  state: "done" | "now" | "next";
}

export interface PhoneRoleEffort {
  role: string;
  label: string;
  agent: string;
  effort: string;
  options: { id: string; label: string }[];
  working: boolean;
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
  controls?: PhoneJobControls;
  efforts?: PhoneRoleEffort[];
}

export interface PhoneMessage {
  id: string;
  from: "you" | "agent" | "system";
  name: string;
  text: string;
  at: string;
}

export type PhoneUpdate =
  | {
      k: "state";
      computer: string;
      pushKey: string;
      pushOn: boolean;
      jobs: PhoneJobCard[];
      projects?: PhoneProject[];
      commands?: boolean;
      quota?: PhoneQuota | null;
      power?: PhonePower | null;
    }
  | { k: "job"; jobId: string; job: PhoneJobView | null }
  | { k: "talk"; jobId: string; messages: PhoneMessage[] }
  | { k: "push-result"; ok: boolean }
  | { k: "done"; id: string; problem: string | null }
  | { k: "beat"; heat?: PhoneHeat | null };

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
  commands: boolean;
  quota: PhoneQuota | null;
  heat: ComputerHeat;
  connection: "off" | "connecting" | "online" | "offline";
  phones: RemoteControlPhone[];
  pairing: { link: string; qr: string; expiresAt: string } | null;
}
