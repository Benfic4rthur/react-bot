import type { ReaderStyle } from "@openbot/contracts/ipc-jobs";
import type { Token, Tokens } from "marked";
import { isFlowchartSource } from "./flowchart";
import { isListToken, isTableToken, markdownBlocks } from "./markdown-blocks";

export interface SpokenChunk {
  text: string;
  style: ReaderStyle;
  pauseMs: number;
  block: number;
}

const SENTENCE_PAUSE_MS = 220;
const PARAGRAPH_PAUSE_MS = 450;
const HEADING_PAUSE_MS = 700;
const ITEM_PAUSE_MS = 320;
const FIRST_CHUNK_TARGET = 70;
const MAX_CHUNK = 260;

const FILE_EXTENSIONS =
  "ts|tsx|js|jsx|mjs|cjs|json|md|py|css|scss|html|yml|yaml|txt|pdf|docx|doc|xlsx|csv|sql|sh|ps1|exe|zip|png|jpg|svg|toml|lock|env|rs|go|java|kt|cs|cpp|h";
const FILE_NAME = new RegExp(`\\b([\\w-]+(?:[\\\\/][\\w.-]+)*)\\.(${FILE_EXTENSIONS})\\b`, "giu");
const VERSION = /\bv?(\d+(?:\.\d+){2,})\b/gu;
const URL_PATTERN = /\bhttps?:\/\/\S+/giu;
const EMOJI = /\p{Extended_Pictographic}|\p{So}|\u{FE0F}|\u{FE0E}|\u{200D}|\u{20E3}/gu;

export function spokenScript(text: string): SpokenChunk[] {
  const chunks: SpokenChunk[] = [];
  let block = -1;
  for (const token of markdownBlocks(text)) {
    block += 1;
    for (const line of blockLines(token)) {
      for (const piece of splitSentences(normalize(line.text))) {
        chunks.push({ text: piece, style: line.style, pauseMs: SENTENCE_PAUSE_MS, block });
      }
      const last = chunks.at(-1);
      if (last?.block === block) last.pauseMs = line.pauseMs;
    }
  }
  return shortenFirst(chunks);
}

interface SpokenLine {
  text: string;
  style: ReaderStyle;
  pauseMs: number;
}

function blockLines(token: Token): SpokenLine[] {
  if (isListToken(token)) return listLines(token, "normal");
  if (isTableToken(token)) return tableLines(token);
  switch (token.type) {
    case "heading":
      return [{ text: ensureStop(inlineText(token.tokens)), style: "heading", pauseMs: HEADING_PAUSE_MS }];
    case "paragraph":
      return [{ text: inlineText(token.tokens), style: "normal", pauseMs: PARAGRAPH_PAUSE_MS }];
    case "text":
      return [
        {
          text: "tokens" in token && token.tokens ? inlineText(token.tokens) : token.text,
          style: "normal",
          pauseMs: PARAGRAPH_PAUSE_MS,
        },
      ];
    case "blockquote":
      return quoteLines(token.tokens ?? []);
    case "code":
      return codeLines(token.lang ?? "", token.text);
    case "html":
      return [{ text: token.text.replace(/<[^>]*>/gu, " "), style: "normal", pauseMs: PARAGRAPH_PAUSE_MS }];
  }
  return [];
}

function listLines(list: Tokens.List, style: ReaderStyle): SpokenLine[] {
  const lines: SpokenLine[] = [];
  let position = Number(list.start) || 1;
  for (const item of list.items) {
    const nested: SpokenLine[] = [];
    const own: string[] = [];
    for (const child of item.tokens) {
      if (isListToken(child)) nested.push(...listLines(child, style));
      else if (child.type === "text" || child.type === "paragraph")
        own.push("tokens" in child && child.tokens ? inlineText(child.tokens) : child.text);
    }
    const prefix = list.ordered ? `${position}: ` : "";
    if (own.length > 0) lines.push({ text: ensureStop(prefix + own.join(" ")), style, pauseMs: ITEM_PAUSE_MS });
    lines.push(...nested);
    position += 1;
  }
  const last = lines.at(-1);
  if (last) last.pauseMs = PARAGRAPH_PAUSE_MS;
  return lines;
}

// Decode standalone status marks before normalize() removes decorative emoji.
function statusMark(value: string): boolean | undefined {
  if (/^[✅✔✓☑][\uFE0E\uFE0F]?$/u.test(value)) return true;
  if (/^[❌❎✖✗✘][\uFE0E\uFE0F]?$/u.test(value)) return false;
  return undefined;
}

function tableLines(table: Tokens.Table): SpokenLine[] {
  const headers = table.header.map((cell) => inlineText(cell.tokens).trim());
  const rows = table.rows.length;
  const lines: SpokenLine[] = [
    { text: `Tabela com ${rows} ${rows === 1 ? "linha" : "linhas"}.`, style: "normal", pauseMs: ITEM_PAUSE_MS },
  ];
  for (const row of table.rows) {
    const values = row.map((cell) => inlineText(cell.tokens).trim());
    const [label, value] = values;
    const available = statusMark(value ?? "");
    if (values.length === 2 && label && available !== undefined && /^disponíve(?:l|is)\??$/iu.test(headers[1] ?? "")) {
      const adjective = /^\p{L}+s\s+\p{L}+s\b/iu.test(label) ? "disponíveis" : "disponível";
      lines.push({
        text: `${label}, ${available ? "" : "não "}${adjective}.`,
        style: "normal",
        pauseMs: ITEM_PAUSE_MS,
      });
      continue;
    }
    const parts = values
      .map((value, column) => {
        if (!value) return "";
        const header = headers[column];
        const mark = statusMark(value);
        const spoken = mark === undefined ? value : mark ? "sim" : "não";
        return header ? `${header}: ${spoken}` : spoken;
      })
      .filter(Boolean);
    if (parts.length > 0) lines.push({ text: ensureStop(parts.join("; ")), style: "normal", pauseMs: ITEM_PAUSE_MS });
  }
  const last = lines.at(-1);
  if (last) last.pauseMs = PARAGRAPH_PAUSE_MS;
  return lines;
}

function quoteLines(tokens: Token[]): SpokenLine[] {
  const lines = tokens.flatMap((child) => blockLines(child)).map((line) => ({ ...line, style: "quote" as const }));
  const first = lines[0];
  if (first) first.text = `Citação: ${first.text}`;
  return lines;
}

function codeLines(lang: string, source: string): SpokenLine[] {
  if (lang.trim().toLowerCase() === "mermaid" || isFlowchartSource(lang, source)) return mermaidLines(source);
  return [{ text: "Trecho de código, pulado na leitura.", style: "normal", pauseMs: PARAGRAPH_PAUSE_MS }];
}

const NODE_DEFINITION =
  /([A-Za-z0-9_]+)\s*(\[\[|\[\(|\(\[|\(\(|\[|\{\{|\{|\(|>)\s*"?([^\]})>"]+)"?\s*(\]\]|\)\]|\]\)|\)\)|\]|\}\}|\}|\))/gu;
const EDGE =
  /([A-Za-z0-9_]+)(?:\s*(?:\[\[|\[\(|\(\[|\(\(|\[|\{\{|\{|\(|>)[^\]})]*(?:\]\]|\)\]|\]\)|\)\)|\]|\}\}|\}|\)))?\s*(?:-->|---|-\.->|==>)\s*(?:\|\s*"?([^|"]+)"?\s*\|)?\s*([A-Za-z0-9_]+)/gu;
const LABELED_EDGE = /([A-Za-z0-9_]+)[^-\n]*?--\s*([^->\n]+?)\s*-->\s*([A-Za-z0-9_]+)/gu;

function mermaidLines(source: string): SpokenLine[] {
  const labels = new Map<string, string>();
  for (const match of source.matchAll(NODE_DEFINITION)) {
    const [, id, , label] = match;
    if (id && label) labels.set(id, label.trim());
  }
  const steps: string[] = [];
  const name = (id: string) => (labels.get(id) ?? id).replace(/[.!?]+$/u, "");
  for (const line of source.split(/\r?\n/u)) {
    const labeled = [...line.matchAll(LABELED_EDGE)];
    const matches = labeled.length > 0 ? labeled : [...line.matchAll(EDGE)];
    for (const match of matches) {
      const [, from, condition, to] = match;
      if (!from || !to) continue;
      const when = condition?.trim() ? `se ${condition.trim()}, ` : "";
      steps.push(`De ${name(from)}, ${when}vai para ${name(to)}.`);
    }
  }
  if (steps.length === 0) {
    return [{ text: "Diagrama, pulado na leitura.", style: "normal", pauseMs: PARAGRAPH_PAUSE_MS }];
  }
  return [
    { text: "Fluxograma.", style: "heading", pauseMs: ITEM_PAUSE_MS },
    ...steps.map((text) => ({ text, style: "normal" as const, pauseMs: ITEM_PAUSE_MS })),
  ];
}

function inlineText(tokens: Token[] | undefined): string {
  return (tokens ?? []).map(inlineTokenText).join("");
}

function inlineTokenText(token: Token): string {
  switch (token.type) {
    case "strong":
    case "em":
    case "del":
    case "link":
      return inlineText(token.tokens);
    case "codespan":
      return codeWords(token.text);
    case "br":
      return " ";
    case "image":
      return "";
    case "html":
      return token.text.replace(/<[^>]*>/gu, " ");
    case "text":
      return "tokens" in token && token.tokens ? inlineText(token.tokens) : token.text;
    case "escape":
      return token.text;
  }
  return token.raw;
}

function codeWords(code: string): string {
  if (/[{};=()]|=>/u.test(code) && code.length > 24) return "um trecho de código";
  return (code.split(/[\\/]/u).at(-1) ?? code)
    .replace(/(\w)\.(\w)/gu, "$1 ponto $2")
    .replace(/[_/\\]+/gu, " ")
    .replace(/(\w)-(\w)/gu, "$1 $2");
}

function normalize(text: string): string {
  return text
    .replace(EMOJI, "")
    .replace(URL_PATTERN, "link")
    .replace(VERSION, (_match, digits: string) => digits.split(".").join(" ponto "))
    .replace(
      FILE_NAME,
      (_match, base: string, extension: string) =>
        `${(base.split(/[\\/]/u).at(-1) ?? base).replace(/[_-]+/gu, " ")} ponto ${extension}`,
    )
    .replace(/\s*(?:→|->|=>)\s*/gu, ", depois ")
    .replace(/\s+&\s+/gu, " e ")
    .replace(/[*#`|]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function ensureStop(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  return /[.!?:;]$/u.test(trimmed) ? trimmed : `${trimmed}.`;
}

function splitSentences(text: string): string[] {
  if (!text) return [];
  const sentences = text.split(/(?<=[^\d\s][.!?;])\s+(?=\S)/u);
  return sentences.flatMap((sentence) => splitLong(sentence.trim())).filter((piece) => /[\p{L}\p{N}]/u.test(piece));
}

function splitLong(sentence: string): string[] {
  if (sentence.length <= MAX_CHUNK) return [sentence];
  const pieces: string[] = [];
  let rest = sentence;
  while (rest.length > MAX_CHUNK) {
    const window = rest.slice(0, MAX_CHUNK);
    const cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf(": "));
    const at = cut > MAX_CHUNK / 3 ? cut + 1 : window.lastIndexOf(" ");
    const end = at > 0 ? at : MAX_CHUNK;
    pieces.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

function shortenFirst(chunks: SpokenChunk[]): SpokenChunk[] {
  const first = chunks[0];
  if (!first || first.text.length <= FIRST_CHUNK_TARGET) return chunks;
  const comma = first.text.indexOf(", ", 15);
  if (comma < 0 || comma > FIRST_CHUNK_TARGET * 1.6) return chunks;
  const head: SpokenChunk = { ...first, text: first.text.slice(0, comma + 1), pauseMs: 0 };
  const tail: SpokenChunk = { ...first, text: first.text.slice(comma + 2) };
  return [head, tail, ...chunks.slice(1)];
}
