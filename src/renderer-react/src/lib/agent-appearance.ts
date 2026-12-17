import { useEffect, useState } from "react";
import type { CoreProviderId } from "./providers-api";

export type MascotShape = "droplet" | "pill" | "diamond" | "round" | "cloud" | "star";
export type MascotExpression = "curious" | "happy" | "focused" | "sparkle";
export type MascotMood = "idle" | "working" | "waiting" | "done";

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
