import { visibleMarkdown } from "@openbot/contracts/job-view";
import { Marked, type Token, type Tokens } from "marked";

const markdown = new Marked({ gfm: true, breaks: true });

export function markdownBlocks(text: string): Token[] {
  return markdown.lexer(visibleMarkdown(text));
}

export function isListToken(token: Token): token is Tokens.List {
  return token.type === "list";
}

export function isTableToken(token: Token): token is Tokens.Table {
  return token.type === "table";
}
