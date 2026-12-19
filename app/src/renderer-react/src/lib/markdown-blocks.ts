import { Marked, type Token, type Tokens } from "marked";

const markdown = new Marked({ gfm: true, breaks: true });

const NOTHING_TO_DO_LINE = /^[\s*`'"_#-]*NADA A FAZER[\s*`'"_.:!-]*$/iu;

const PROTOCOL_MARKER_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /^[\s*`'"_#-]*DECIS[ÃA]O:\s*PRONTO[\s_]+PARA[\s_]+APROVA[ÇC][ÃA]O[\s*`'"_.:!-]*$/iu,
    "**Decisão:** Pronto para aprovação",
  ],
  [/^[\s*`'"_#-]*DECIS[ÃA]O:\s*SOLICITAR[\s_]+CORRE[ÇC][ÕO]ES[\s*`'"_.:!-]*$/iu, "**Decisão:** Solicitar correções"],
  [
    /^[\s*`'"_#-]*VEREDICTO:\s*CORRE[ÇC][ÕO]ES[\s_]+NECESS[ÁA]RIAS[\s*`'"_.:!-]*$/iu,
    "**Veredicto:** Correções necessárias",
  ],
  [/^[\s*`'"_#-]*VEREDICTO:\s*APROVADO[\s*`'"_.:!-]*$/iu, "**Veredicto:** Aprovado"],
];

function formatProtocolMarkerLine(line: string): string {
  for (const [pattern, replacement] of PROTOCOL_MARKER_REPLACEMENTS) {
    if (pattern.test(line)) return replacement;
  }
  return line;
}

export function visibleMarkdown(text: string): string {
  return text
    .split(/\r?\n/u)
    .filter((line) => !NOTHING_TO_DO_LINE.test(line))
    .map(formatProtocolMarkerLine)
    .join("\n");
}

export function plainMarkdownPreview(text: string): string {
  return visibleMarkdown(text)
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replaceAll("**", "")
    .replaceAll("__", "")
    .replaceAll("`", "")
    .replace(/^[#>*\s-]+/gmu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

export function markdownBlocks(text: string): Token[] {
  return markdown.lexer(visibleMarkdown(text));
}

export function isListToken(token: Token): token is Tokens.List {
  return token.type === "list";
}

export function isTableToken(token: Token): token is Tokens.Table {
  return token.type === "table";
}
