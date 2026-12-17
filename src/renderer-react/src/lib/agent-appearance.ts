import { useEffect, useState } from "react";
import type { CoreProviderId } from "./providers-api";

export type MascotShape = "droplet" | "pill" | "diamond" | "round" | "cloud" | "star";
export type MascotExpression = "curious" | "happy" | "focused" | "sparkle";
export type MascotMood = "idle" | "sleeping" | "working" | "waiting" | "done";

export interface AgentAppearance {
  shape: MascotShape;
  color: string;
  expression: MascotExpression;
}

export type AgentAppearanceMap = Record<CoreProviderId, AgentAppearance>;

export const MASCOT_SHAPES: ReadonlyArray<{ id: MascotShape; label: string }> = [
  { id: "droplet", label: "Gota" },
  { id: "pill", label: "Pílula" },
  { id: "diamond", label: "Diamante" },
  { id: "round", label: "Redondo" },
  { id: "cloud", label: "Nuvem" },
  { id: "star", label: "Estrela" },
];

export const MASCOT_EXPRESSIONS: ReadonlyArray<{ id: MascotExpression; label: string }> = [
  { id: "curious", label: "Curioso" },
  { id: "happy", label: "Feliz" },
  { id: "focused", label: "Focado" },
  { id: "sparkle", label: "Brilhante" },
];

export const MASCOT_COLORS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: "#3b82f6", label: "Azul" },
  { hex: "#8b5cf6", label: "Roxo" },
  { hex: "#2dd4bf", label: "Turquesa" },
  { hex: "#22c55e", label: "Verde" },
  { hex: "#f59e0b", label: "Âmbar" },
  { hex: "#f97316", label: "Laranja" },
  { hex: "#fb7185", label: "Coral" },
  { hex: "#06b6d4", label: "Ciano" },
];

export const DEFAULT_AGENT_APPEARANCES: AgentAppearanceMap = {
  codex: { shape: "droplet", color: "#3b82f6", expression: "curious" },
  claude: { shape: "pill", color: "#8b5cf6", expression: "curious" },
  antigravity: { shape: "diamond", color: "#2dd4bf", expression: "curious" },
};

const STORAGE_KEY = "reactbot:agent-appearances:v1";
const listeners = new Set<() => void>();
let cachedMap: AgentAppearanceMap | null = null;

function isValidShape(value: unknown): value is MascotShape {
  return MASCOT_SHAPES.some((item) => item.id === value);
}

function isValidExpression(value: unknown): value is MascotExpression {
  return MASCOT_EXPRESSIONS.some((item) => item.id === value);
}

function normalizeEntry(value: unknown, fallback: AgentAppearance): AgentAppearance {
  if (!value || typeof value !== "object") return { ...fallback };
  const record = value as Record<string, unknown>;
  return {
    shape: isValidShape(record.shape) ? record.shape : fallback.shape,
    color: typeof record.color === "string" && /^#[0-9a-f]{6}$/iu.test(record.color) ? record.color : fallback.color,
    expression: isValidExpression(record.expression) ? record.expression : fallback.expression,
  };
}

export function readAgentAppearances(): AgentAppearanceMap {
  if (cachedMap) return cachedMap;
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      cachedMap = {
        codex: normalizeEntry(parsed.codex, DEFAULT_AGENT_APPEARANCES.codex),
        claude: normalizeEntry(parsed.claude, DEFAULT_AGENT_APPEARANCES.claude),
        antigravity: normalizeEntry(parsed.antigravity, DEFAULT_AGENT_APPEARANCES.antigravity),
      };
      return cachedMap;
    }
  } catch {
  }
  cachedMap = {
    codex: { ...DEFAULT_AGENT_APPEARANCES.codex },
    claude: { ...DEFAULT_AGENT_APPEARANCES.claude },
    antigravity: { ...DEFAULT_AGENT_APPEARANCES.antigravity },
  };
  return cachedMap;
}

export function updateAgentAppearance(provider: CoreProviderId, patch: Partial<AgentAppearance>): AgentAppearanceMap {
  const current = readAgentAppearances();
  const next: AgentAppearanceMap = {
    ...current,
    [provider]: {
      ...current[provider],
      ...patch,
    },
  };
  cachedMap = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
  }
  for (const listener of listeners) listener();
  return next;
}

export function resetAgentAppearances(): AgentAppearanceMap {
  cachedMap = {
    codex: { ...DEFAULT_AGENT_APPEARANCES.codex },
    claude: { ...DEFAULT_AGENT_APPEARANCES.claude },
    antigravity: { ...DEFAULT_AGENT_APPEARANCES.antigravity },
  };
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
  }
  for (const listener of listeners) listener();
  return cachedMap;
}

export function useAgentAppearances(): AgentAppearanceMap {
  const [map, setMap] = useState<AgentAppearanceMap>(() => readAgentAppearances());
  useEffect(() => {
    const onChange = () => setMap(readAgentAppearances());
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);
  return map;
}

export function coreProviderForRole(role: string): CoreProviderId | null {
  if (role === "gpt" || role === "codex") return "codex";
  if (role === "claude") return "claude";
  if (role === "antigravity") return "antigravity";
  return null;
}

export type UserAvatarMode = "mascot" | "photo" | "initial";

export interface UserAvatarProfile {
  mode: UserAvatarMode;
  photoDataUrl: string | null;
  shape: MascotShape;
  color: string;
  expression: MascotExpression;
  initial: string;
}

export const DEFAULT_USER_AVATAR: UserAvatarProfile = {
  mode: "mascot",
  photoDataUrl: null,
  shape: "round",
  color: "#f59e0b",
  expression: "happy",
  initial: "A",
};

const USER_AVATAR_KEY = "reactbot:user-avatar:v1";
const userAvatarListeners = new Set<() => void>();
let cachedUserAvatar: UserAvatarProfile | null = null;

export function readUserAvatar(): UserAvatarProfile {
  if (cachedUserAvatar) return cachedUserAvatar;
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(USER_AVATAR_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const mode: UserAvatarMode =
        parsed.mode === "photo" || parsed.mode === "mascot" || parsed.mode === "initial"
          ? parsed.mode
          : DEFAULT_USER_AVATAR.mode;
      const photoDataUrl =
        typeof parsed.photoDataUrl === "string" && parsed.photoDataUrl.startsWith("data:image/")
          ? parsed.photoDataUrl
          : null;
      cachedUserAvatar = {
        mode: mode === "photo" && !photoDataUrl ? "mascot" : mode,
        photoDataUrl,
        shape: isValidShape(parsed.shape) ? parsed.shape : DEFAULT_USER_AVATAR.shape,
        color:
          typeof parsed.color === "string" && /^#[0-9a-f]{6}$/iu.test(parsed.color)
            ? parsed.color
            : DEFAULT_USER_AVATAR.color,
        expression: isValidExpression(parsed.expression) ? parsed.expression : DEFAULT_USER_AVATAR.expression,
        initial:
          typeof parsed.initial === "string" && parsed.initial.trim().length > 0
            ? parsed.initial.trim().slice(0, 2).toUpperCase()
            : DEFAULT_USER_AVATAR.initial,
      };
      return cachedUserAvatar;
    }
  } catch {
  }
  cachedUserAvatar = { ...DEFAULT_USER_AVATAR };
  return cachedUserAvatar;
}

export function updateUserAvatar(patch: Partial<UserAvatarProfile>): UserAvatarProfile {
  const next: UserAvatarProfile = { ...readUserAvatar(), ...patch };
  cachedUserAvatar = next;
  try {
    window.localStorage.setItem(USER_AVATAR_KEY, JSON.stringify(next));
  } catch {
  }
  for (const listener of userAvatarListeners) listener();
  return next;
}

export function resetUserAvatar(): UserAvatarProfile {
  cachedUserAvatar = { ...DEFAULT_USER_AVATAR };
  try {
    window.localStorage.removeItem(USER_AVATAR_KEY);
  } catch {
  }
  for (const listener of userAvatarListeners) listener();
  return cachedUserAvatar;
}

export function useUserAvatar(): UserAvatarProfile {
  const [profile, setProfile] = useState<UserAvatarProfile>(() => readUserAvatar());
  useEffect(() => {
    const onChange = () => setProfile(readUserAvatar());
    userAvatarListeners.add(onChange);
    return () => {
      userAvatarListeners.delete(onChange);
    };
  }, []);
  return profile;
}

export type ApprovalSoundRepeatMinutes = 0 | 1 | 3 | 5 | 10 | 15;

export interface ApprovalSoundPreference {
  enabled: boolean;
  repeatMinutes: ApprovalSoundRepeatMinutes;
}

export const APPROVAL_SOUND_INTERVALS: ReadonlyArray<{ value: ApprovalSoundRepeatMinutes; label: string }> = [
  { value: 0, label: "Apenas uma vez" },
  { value: 1, label: "A cada 1 min" },
  { value: 3, label: "A cada 3 min" },
  { value: 5, label: "A cada 5 min" },
  { value: 10, label: "A cada 10 min" },
  { value: 15, label: "A cada 15 min" },
];

export const DEFAULT_APPROVAL_SOUND: ApprovalSoundPreference = {
  enabled: true,
  repeatMinutes: 3,
};

const SOUND_PREF_KEY = "reactbot:approval-sound:v1";
const soundListeners = new Set<() => void>();
let cachedSoundPref: ApprovalSoundPreference | null = null;

function isValidRepeat(value: unknown): value is ApprovalSoundRepeatMinutes {
  return value === 0 || value === 1 || value === 3 || value === 5 || value === 10 || value === 15;
}

export function readApprovalSoundPreference(): ApprovalSoundPreference {
  if (cachedSoundPref) return cachedSoundPref;
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(SOUND_PREF_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      cachedSoundPref = {
        enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : DEFAULT_APPROVAL_SOUND.enabled,
        repeatMinutes: isValidRepeat(parsed.repeatMinutes)
          ? parsed.repeatMinutes
          : DEFAULT_APPROVAL_SOUND.repeatMinutes,
      };
      return cachedSoundPref;
    }
  } catch {
  }
  cachedSoundPref = { ...DEFAULT_APPROVAL_SOUND };
  return cachedSoundPref;
}

export function updateApprovalSoundPreference(patch: Partial<ApprovalSoundPreference>): ApprovalSoundPreference {
  const next: ApprovalSoundPreference = { ...readApprovalSoundPreference(), ...patch };
  cachedSoundPref = next;
  try {
    window.localStorage.setItem(SOUND_PREF_KEY, JSON.stringify(next));
  } catch {
  }
  for (const listener of soundListeners) listener();
  return next;
}

export function useApprovalSoundPreference(): ApprovalSoundPreference {
  const [pref, setPref] = useState<ApprovalSoundPreference>(() => readApprovalSoundPreference());
  useEffect(() => {
    const onChange = () => setPref(readApprovalSoundPreference());
    soundListeners.add(onChange);
    return () => {
      soundListeners.delete(onChange);
    };
  }, []);
  return pref;
}

export function playApprovalChime(): void {
  try {
    const AudioCtx =
      typeof window !== "undefined"
        ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [587.33, 880];
    notes.forEach((freq, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + index * 0.14);
      gain.gain.setValueAtTime(0.0001, now + index * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.14, now + index * 0.14 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.14 + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + index * 0.14);
      osc.stop(now + index * 0.14 + 0.45);
    });
    setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 900);
  } catch {
  }
}

export async function resizeImageFileToDataUrl(file: File, maxSize = 160): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Não foi possível ler a imagem selecionada."));
    reader.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error("Formato de imagem inválido."));
    element.src = dataUrl;
  });
  const side = Math.min(img.width, img.height);
  const sx = Math.max(0, Math.floor((img.width - side) / 2));
  const sy = Math.max(0, Math.floor((img.height - side) / 2));
  const canvas = document.createElement("canvas");
  canvas.width = maxSize;
  canvas.height = maxSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
  return canvas.toDataURL("image/jpeg", 0.88);
}
