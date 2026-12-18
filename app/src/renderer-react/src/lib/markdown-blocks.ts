import { Marked, type Token, type Tokens } from "marked";

const markdown = new Marked({ gfm: true, breaks: true });

const NOTHING_TO_DO_LINE = /^[\s*`'"_#-]*NADA A FAZER[\s*`'"_.:!-]*$/iu;

export function visibleMarkdown(text: string): string {
  return text
    .split(/\r?\n/u)
    .filter((line) => !NOTHING_TO_DO_LINE.test(line))
    .join("\n");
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
