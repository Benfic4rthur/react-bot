import { basename } from "node:path";
import { getArray, isRecord, type ThreadItem } from "../protocol";
import { shellCommand } from "./step-labels";

const CONTENT_PROGRAMS = new Set(
  "cat head tail less more bat sed awk jq wc nl stat file diff rg grep egrep fgrep ag ack ls find fd tree get-content gc select-string sls get-childitem gci".split(
    " ",
  ),
);
const NEUTRAL_PROGRAMS = new Set(
  "cd pwd echo printf true sort uniq cut tr column tac rev basename dirname realpath test [ set-location write-output select-object measure-object".split(
    " ",
  ),
);
const GIT_READS = new Set("status log diff show blame grep ls-files ls-tree cat-file rev-parse shortlog".split(" "));
const CODEX_READS = new Set(["read", "listFiles", "search"]);
const HARMLESS_REDIRECT = /\d*>{1,2}\s*(?:&\d|\/dev\/null|\$null)|&>\s*\/dev\/null/giu;
const SHELL_WRAPPER = /^(?:\S*[\\/])?(?:ba|z|da)?sh(?:\.exe)?\s+-l?c\s+(['"])([\s\S]*)\1\s*$/u;
const WRITING_ARGUMENTS: Record<string, RegExp> = {
  sed: /^(?:-[a-zA-Z]*i|--in-place)/u,
  find: /^-(?:delete|exec|execdir|ok|okdir|fprint|fls)/u,
  fd: /^(?:-x|-X|--exec)/u,
  sort: /^(?:-o|--output)/u,
  git: /^(?:--output|--ext-diff)/u,
};

export function onlyReadsFiles(item: ThreadItem): boolean {
  const actions = getArray(item, "commandActions").filter(isRecord);
  if (actions.length > 0) return actions.every((action) => CODEX_READS.has(String(action.type)));
  const command = shellCommand(item);
  return command !== null && commandOnlyReads(command);
}

export function commandOnlyReads(line: string): boolean {
  const command = SHELL_WRAPPER.exec(line.trim())?.[2] ?? line;
  const parts = splitCommand(command);
  if (!parts) return false;
  let readsContent = false;
  for (const words of parts) {
    const program = basename((words[0] ?? "").replaceAll("\\", "/"))
      .replace(/\.exe$/iu, "")
      .toLowerCase();
    const args = words.slice(1);
    if (args.some((arg) => WRITING_ARGUMENTS[program]?.test(arg))) return false;
    if (program === "awk" && args.some((arg) => /system\s*\(|>|\|/u.test(arg))) return false;
    if (program === "sed" && args.some((arg) => /(?:^|[;\d$}/])\s*[wWe]\s/u.test(arg))) return false;
    if (program === "git") {
      const sub = args.find(
        (arg, index) => !arg.startsWith("-") && args[index - 1] !== "-C" && args[index - 1] !== "-c",
      );
      if (!sub || !GIT_READS.has(sub)) return false;
      readsContent = true;
    } else if (CONTENT_PROGRAMS.has(program)) readsContent = true;
    else if (!NEUTRAL_PROGRAMS.has(program)) return false;
  }
  return readsContent;
}

function splitCommand(command: string): string[][] | null {
  const text = command.replace(/\\\r?\n/gu, " ");
  const parts: string[][] = [];
  let words: string[] = [];
  let word: string | null = null;
  let quote: string | null = null;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endPart = () => {
    endWord();
    if (words.length > 0) parts.push(words);
    words = [];
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (quote) {
      if (char === quote) quote = null;
      else if (quote === '"' && (char === "`" || (char === "$" && text[index + 1] === "("))) return null;
      else if (quote === '"' && char === "\\") {
        index += 1;
        word = `${word ?? ""}${text[index] ?? ""}`;
      } else word = `${word ?? ""}${char}`;
      continue;
    }
    HARMLESS_REDIRECT.lastIndex = index;
    const redirect: RegExpExecArray | null = word === null ? HARMLESS_REDIRECT.exec(text) : null;
    if (redirect?.index === index) {
      index += redirect[0].length - 1;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      word ??= "";
    } else if (char === "\\") {
      index += 1;
      word = `${word ?? ""}\\${text[index] ?? ""}`;
    } else if (/[<>`(){}]/u.test(char) || (char === "$" && text[index + 1] === "(")) {
      if (char === "{" || char === "}") word = `${word ?? ""}${char}`;
      else return null;
    } else if (/[;|&\n]/u.test(char)) endPart();
    else if (/\s/u.test(char)) endWord();
    else word = `${word ?? ""}${char}`;
  }
  if (quote) return null;
  endPart();
  return parts;
}
