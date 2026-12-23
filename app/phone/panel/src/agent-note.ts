import { plainMarkdownPreview } from "@openbot/contracts/job-view";
import type { PhoneJobView } from "@openbot/contracts/phone-link";

type Tasks = PhoneJobView["tasks"];

const TASK_MARK = /(?:^|\s)(?:(?:[-*+•]|\d{1,2}[.)])\s+)?(\[(?:\s?|x|X|~|-|em andamento)\]|[☐☑☒✅⬜])\s+/u;
const LIST_TITLE = /(?:^|(?<=[.!?]\s))[^.!?]*:\s*$/u;
const OLD_NOTE_LIMIT = 600;

export function splitAgentNote(summary: string | null, known: Tasks): { note: string; tasks: Tasks } {
  const tasks = known.map(({ text, status }) => ({ text: plainMarkdownPreview(text), status }));
  const parts = (summary ?? "").split(TASK_MARK);
  if (parts.length < 3) return { note: (summary ?? "").trim(), tasks };
  const notes = [(parts[0] ?? "").replace(LIST_TITLE, "")];
  const listed: Tasks = [];
  for (let index = 1; index < parts.length; index += 2) {
    const text = (parts[index + 1] ?? "").trim();
    const task = tasks
      .filter((entry) => entry.text && text.startsWith(entry.text))
      .toSorted((first, second) => second.text.length - first.text.length)[0];
    if (task) notes.push(text.slice(task.text.length).replace(/^[\s.;,-]+/u, ""));
    else if (text) listed.push({ text, status: statusOf(parts[index] ?? "") });
  }
  if (/…$/u.test(summary ?? "") || (summary ?? "").length === OLD_NOTE_LIMIT) listed.pop();
  return {
    note: notes
      .map((entry) => entry.trim())
      .filter(Boolean)
      .join(" "),
    tasks: tasks.length > 0 ? tasks : listed,
  };
}

function statusOf(mark: string): Tasks[number]["status"] {
  if (/[xX☑☒✅]/u.test(mark)) return "completed";
  return /[~a-]/u.test(mark) ? "inProgress" : "pending";
}
