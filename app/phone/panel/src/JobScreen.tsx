import { plainMarkdownPreview, splitAtSentence } from "@openbot/contracts/job-view";
import type { PhoneJobCard, PhoneJobView, PhoneMessage } from "@openbot/contracts/phone-link";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Gauge } from "lucide-react";
import { useState } from "react";
import { MarkdownMessage } from "../../../src/renderer-react/src/components/MarkdownMessage";
import { QuotaChip } from "./AgentQuota";
import { splitAgentNote } from "./agent-note";
import { HeatChip, HotNotice, PowerNotice } from "./Computer";
import { JobBar } from "./JobBar";
import type { LinkView, PhoneLink } from "./link";
import type { Menu } from "./Menus";
import { AwayNotice, agentColor, clock, duration, Face, JobFace, LinkState, Ring, TONES, useNow } from "./parts";

const LONG_MESSAGE = 700;
const NEXT_TASKS = 3;

type TaskStatus = PhoneJobView["tasks"][number]["status"];

const TASK_TEXT: Readonly<Record<TaskStatus, string>> = {
  completed: "text-zinc-500 line-through decoration-zinc-600",
  inProgress: "font-semibold text-zinc-50",
  pending: "text-zinc-300",
};

const TASK_STATE: Readonly<Record<TaskStatus, string>> = {
  completed: " (feita)",
  inProgress: " (fazendo agora)",
  pending: " (falta fazer)",
};

export function JobScreen({
  link,
  view,
  jobId,
  onBack,
  onRetry,
  onMenu,
  onDone,
}: {
  link: PhoneLink;
  view: LinkView;
  jobId: string;
  onBack: () => void;
  onRetry: () => void;
  onMenu: (menu: Menu) => void;
  onDone: (text: string) => void;
}) {
  const open = view.job?.id === jobId ? view.job : null;
  const job = open?.view ?? null;
  const card: PhoneJobCard | undefined = job ?? view.jobs?.find((entry) => entry.id === jobId);
  const { note, tasks } = splitAgentNote(job?.summary ?? null, job?.tasks ?? []);
  const openEffort = () => onMenu({ type: "effort", jobId });
  const missing = view.status === "online" && view.jobs !== null && !card;
  return (
    <main className="room-for-bar mx-auto min-h-dvh max-w-xl px-4">
      <header className="safe-top sticky top-0 z-10 -mx-4 flex items-center gap-1 bg-[#0e0f11]/90 px-1.5 pb-2 backdrop-blur-xl">
        <button type="button" onClick={onBack} aria-label="Voltar" className="icon-btn text-zinc-200">
          <ChevronLeft className="h-7 w-7" strokeWidth={1.8} />
        </button>
        <div className="min-w-0 flex-1 pr-1">
          <h1 className="line-clamp-2 break-words text-[15px] font-semibold leading-tight">
            {card?.title ?? "Trabalho"}
          </h1>
          {view.status !== "online" && <LinkState status={view.status} />}
        </div>
        <QuotaChip view={view} job={card ?? null} onOpen={() => card && onMenu({ type: "quota", jobId: card.id })} />
        <HeatChip view={view} onOpen={() => onMenu({ type: "computer" })} />
        <button
          type="button"
          aria-label="Opções do trabalho"
          disabled={!card}
          onClick={() => card && onMenu({ type: "job", job: card })}
          className="icon-btn text-zinc-200"
        >
          <Ellipsis className="h-6 w-6" />
        </button>
      </header>
      <div className="space-y-7 pt-3">
        <AwayNotice view={view} onRetry={onRetry} />
        <PowerNotice link={link} view={view} />
        <HotNotice view={view} onOpen={() => onMenu({ type: "computer" })} />
        {missing && <p className="py-16 text-center text-sm text-zinc-500">Este trabalho não existe mais.</p>}
        {job &&
          (job.tone === "work" ? (
            <Working job={job} note={note} tasks={tasks} onEffort={openEffort} />
          ) : (
            <Stopped job={job} onEffort={openEffort} />
          ))}
        {job && <Details job={job} />}
        {open?.messages && <Talk messages={open.messages} />}
        {!job && !missing && (view.status === "online" || view.status === "connecting") && (
          <div className="card h-80 animate-pulse" role="status" aria-label="Carregando trabalho" />
        )}
      </div>
      {job && <JobBar key={job.id} link={link} view={view} job={job} onDone={onDone} />}
    </main>
  );
}

function EffortButton({ job, onOpen }: { job: PhoneJobView; onOpen: () => void }) {
  if (!job.efforts?.length) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="mt-4 flex min-h-11 items-center gap-2 rounded-full bg-white/[0.1] pr-3 pl-4 text-[15px] font-semibold text-zinc-100 transition active:scale-[0.98] active:bg-white/[0.16]"
    >
      <Gauge className="h-[18px] w-[18px] text-zinc-300" strokeWidth={2} aria-hidden="true" />
      Esforço dos agentes
      <ChevronRight className="h-4 w-4 text-zinc-400" aria-hidden="true" />
    </button>
  );
}

function Working({
  job,
  note,
  tasks,
  onEffort,
}: {
  job: PhoneJobView;
  note: string;
  tasks: PhoneJobView["tasks"];
  onEffort: () => void;
}) {
  const now = useNow(15_000);
  const color = agentColor(job.agent);
  const percent = job.whole?.percent ?? job.percent ?? 0;
  return (
    <section
      className="card overflow-hidden px-5 pt-7 pb-5"
      aria-label="Andamento"
      style={{ backgroundImage: `radial-gradient(120% 60% at 50% 0%, ${color}2e, transparent)` }}
    >
      <div className="flex flex-col items-center text-center">
        <Ring percent={percent} color={color} size={148} width={8}>
          <Face name={job.agent} size={80} mood="working" />
        </Ring>
        <p
          className="mt-4 text-5xl font-bold leading-none tracking-tight tabular-nums"
          role="progressbar"
          aria-label="Trabalho inteiro da rodada"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          {percent}%
        </p>
        {job.whole?.note.startsWith("Rodada") && <p className="mt-1.5 text-sm text-zinc-400">{job.whole.note}</p>}
        <p className="mt-3 text-base text-zinc-100">
          <span className="font-semibold">{job.agent ?? "TunaBot"}</span>{" "}
          {job.action ? `está ${doing(job.action)}` : "está trabalhando"}
        </p>
        {job.startedAt && (
          <p className="mt-1 text-sm text-zinc-400">Trabalhando há {duration(Date.parse(job.startedAt), now)}</p>
        )}
        <EffortButton job={job} onOpen={onEffort} />
      </div>
      <Steps job={job} color={color} />
      {tasks.length > 0 && <Tasks tasks={tasks} color={color} />}
      {note && <Note text={note} />}
    </section>
  );
}

function Note({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const { head, rest } = splitAtSentence(plainMarkdownPreview(text), 260);
  return (
    <div className="mt-3 rounded-2xl bg-black/25 px-4 py-3 text-sm leading-relaxed text-zinc-200">
      {open || (!rest && text.includes("\n")) ? <MarkdownMessage text={text} /> : <p className="break-words">{head}</p>}
      {rest && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="-mb-2 min-h-11 font-semibold text-zinc-400 active:text-zinc-200"
        >
          {open ? "Ver menos" : "Ver mais"}
        </button>
      )}
    </div>
  );
}

function doing(action: string): string {
  return action.charAt(0).toLowerCase() + action.slice(1);
}

function Steps({ job, color }: { job: PhoneJobView; color: string }) {
  const index = job.steps.findIndex((step) => step.state === "now");
  const now = job.steps[index];
  const next = job.steps.find((step, position) => position > index && step.state === "next");
  if (!now) return null;
  return (
    <div className="mt-7">
      <ol className="flex gap-1.5" aria-label="Etapas">
        {job.steps.map((step) => (
          <li
            key={step.label}
            aria-current={step.state === "now" ? "step" : undefined}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.1]"
          >
            <span className="sr-only">
              {step.label}
              {step.state === "done" ? " (feita)" : step.state === "now" ? " (agora)" : " (falta)"}
            </span>
            {step.state !== "next" && (
              <span
                className="block h-full rounded-full transition-[width] duration-700"
                style={{
                  width: step.state === "done" ? "100%" : `${Math.max(8, job.stage?.percent ?? 8)}%`,
                  backgroundColor: color,
                }}
              />
            )}
          </li>
        ))}
      </ol>
      <p className="mt-2.5 flex justify-between gap-3 text-[13px]">
        <span className="min-w-0 font-medium text-zinc-200">
          {index + 1} de {job.steps.length} · {now.label}
        </span>
        {next && <span className="min-w-0 text-right text-zinc-500">Depois: {next.label}</span>}
      </p>
    </div>
  );
}

function Stopped({ job, onEffort }: { job: PhoneJobView; onEffort: () => void }) {
  return (
    <section className="card p-5" aria-label="Andamento">
      <div className="flex items-center gap-4">
        <JobFace job={job} size={64} />
        <div className="min-w-0">
          <p className={`text-lg font-semibold leading-snug ${TONES[job.tone]}`}>{job.statusLabel}</p>
          {job.waitingFor && (
            <p className="mt-1 text-sm leading-relaxed text-zinc-300">
              {job.waitingFor}
              {job.retryAt && ` Próxima tentativa às ${clock(job.retryAt)}.`}
            </p>
          )}
        </div>
      </div>
      <EffortButton job={job} onOpen={onEffort} />
    </section>
  );
}

function Tasks({ tasks, color }: { tasks: PhoneJobView["tasks"]; color: string }) {
  const seen = new Map<string, number>();
  const active = tasks.findIndex((task) => task.status === "inProgress");
  const nowIndex = active >= 0 ? active : tasks.findIndex((task) => task.status === "pending");
  const items = tasks.map((task, index) => {
    const repeat = (seen.get(task.text) ?? 0) + 1;
    seen.set(task.text, repeat);
    const status: TaskStatus = index === nowIndex ? "inProgress" : task.status;
    return { text: task.text, status, key: `${task.text}:${repeat}` };
  });
  const done = items.filter((task) => task.status === "completed").length;
  const now = items[nowIndex];
  const [open, setOpen] = useState(false);
  const numbered = items.map((task, index) => ({ ...task, number: index + 1 }));
  const next = numbered.filter((task) => task.status === "pending").slice(0, NEXT_TASKS);
  const shown = open ? numbered : next;
  return (
    <section className="mt-5 rounded-2xl bg-black/25 px-4 py-4" aria-label="Tarefas desta etapa">
      <h2 className="flex items-baseline justify-between gap-3 text-[15px] font-semibold text-zinc-100">
        Tarefas
        <span className="text-[13px] font-medium tabular-nums text-zinc-400">
          {done} de {items.length} {items.length === 1 ? "feita" : "feitas"}
        </span>
      </h2>
      {now && (
        <p className="mt-3 rounded-xl px-3 py-2.5 text-[15px] leading-snug" style={{ backgroundColor: `${color}26` }}>
          <span className="block text-[13px] text-zinc-300">
            Fazendo agora: tarefa {nowIndex + 1} de {items.length}
          </span>
          <span className="mt-0.5 block font-semibold text-zinc-50">{now.text}</span>
        </p>
      )}
      {!open && next.length > 0 && <h3 className="mt-4 text-[13px] text-zinc-400">Depois</h3>}
      <ol className={open ? "mt-4 space-y-3" : "mt-2 space-y-3"}>
        {shown.map((task) => (
          <li
            key={task.key}
            aria-current={task.status === "inProgress" ? "step" : undefined}
            className="flex gap-2.5 text-[15px] leading-snug"
          >
            <TaskMark status={task.status} color={color} />
            <span className="w-5 shrink-0 text-right tabular-nums text-zinc-500">{task.number}.</span>
            <span className={`min-w-0 break-words ${TASK_TEXT[task.status]}`}>
              {task.text}
              <span className="sr-only">{TASK_STATE[task.status]}</span>
            </span>
          </li>
        ))}
      </ol>
      {items.length > next.length + (now ? 1 : 0) && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="mt-2 -mb-2 flex min-h-11 w-full items-center gap-2 text-sm font-semibold text-zinc-200"
        >
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
          {open ? "Mostrar menos" : `Ver as ${items.length} tarefas`}
        </button>
      )}
    </section>
  );
}

function TaskMark({ status, color }: { status: TaskStatus; color: string }) {
  if (status === "completed")
    return (
      <span
        aria-hidden="true"
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-400/90 text-[#111214]"
      >
        <Check className="h-3 w-3" strokeWidth={3.5} />
      </span>
    );
  if (status === "inProgress")
    return (
      <span
        aria-hidden="true"
        className="h-5 w-5 shrink-0 animate-spin rounded-full border-[2.5px] border-white/15"
        style={{ borderTopColor: color }}
      />
    );
  return <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-full border-2 border-white/20" />;
}

function Details({ job }: { job: PhoneJobView }) {
  const { passed, failed } = job.tests;
  const rows: { label: string; value: string; bad?: boolean }[] = [];
  if (job.roadmap)
    rows.push({ label: `Etapa ${job.roadmap.number} de ${job.roadmap.total} do plano`, value: job.roadmap.title });
  if (job.changedFiles > 0) rows.push({ label: "Arquivos mudados", value: String(job.changedFiles) });
  if (passed + failed > 0)
    rows.push({
      label: "Testes",
      value: failed > 0 ? `${failed} com falha, ${passed} certos` : passed === 1 ? "1 passou" : `${passed} passaram`,
      bad: failed > 0,
    });
  if (rows.length === 0) return null;
  return (
    <section className="space-y-3" aria-label="Detalhes">
      <h2 className="title-2">Detalhes</h2>
      <dl className="card divide-y divide-white/[0.06] px-4">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-5 py-3.5 text-[15px]">
            <dt className="shrink-0 text-zinc-400">{row.label}</dt>
            <dd className={`text-right font-medium ${row.bad ? "text-rose-300" : "text-zinc-100"}`}>{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Talk({ messages }: { messages: PhoneMessage[] }) {
  if (messages.length === 0) return null;
  return (
    <section className="space-y-3" aria-label="Conversa">
      <h2 className="title-2 flex items-baseline justify-between">
        Conversa
        <span className="text-sm font-medium text-zinc-500">mais nova primeiro</span>
      </h2>
      <div className="space-y-5">
        {messages.toReversed().map((message) => (
          <Message key={message.id} message={message} />
        ))}
      </div>
    </section>
  );
}

function Message({ message }: { message: PhoneMessage }) {
  const [open, setOpen] = useState(false);
  const long = message.text.length > LONG_MESSAGE;
  const mine = message.from === "you";
  const at = new Date(message.at).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <article className={mine ? "ml-10" : ""}>
      <p className={`mb-1.5 flex items-center gap-2 px-1 text-xs text-zinc-500 ${mine ? "justify-end" : ""}`}>
        {!mine && <Face name={message.name} size={22} />}
        <span className="font-medium text-zinc-300">{message.name}</span>
        <time dateTime={message.at}>{at}</time>
      </p>
      <div className={`rounded-3xl px-4 py-3.5 ${mine ? "rounded-tr-lg bg-sky-500/20" : "rounded-tl-lg bg-[#17181b]"}`}>
        <div
          className={
            long && !open ? "max-h-56 overflow-hidden [mask-image:linear-gradient(black_60%,transparent)]" : ""
          }
        >
          <MarkdownMessage text={message.text} />
        </div>
        {long && (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            className="mt-1 -mb-1.5 flex min-h-11 items-center gap-2 text-sm font-semibold text-zinc-200"
          >
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
            {open ? "Mostrar menos" : "Ler tudo"}
          </button>
        )}
      </div>
    </article>
  );
}
