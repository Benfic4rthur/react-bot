import type { PhoneJobCard, PhoneJobView, PhoneMessage } from "@openbot/contracts/phone-link";
import { Check, ChevronDown, ChevronLeft, Ellipsis } from "lucide-react";
import { type ReactNode, useState } from "react";
import { MarkdownMessage } from "../../../src/renderer-react/src/components/MarkdownMessage";
import { JobBar } from "./JobBar";
import type { LinkView, PhoneLink } from "./link";
import type { Menu } from "./Menus";
import { AwayNotice, agentColor, clock, duration, Face, JobFace, LinkState, Ring, TONES, useNow } from "./parts";

const LONG_MESSAGE = 700;
const FEW_TASKS = 4;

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
  const missing = view.status === "online" && view.jobs !== null && !card;
  return (
    <main className="room-for-bar mx-auto min-h-dvh max-w-xl px-4">
      <header className="safe-top sticky top-0 z-10 -mx-4 flex items-center gap-1 bg-[#0e0f11]/90 px-1.5 pb-2 backdrop-blur-xl">
        <button type="button" onClick={onBack} aria-label="Voltar" className="icon-btn text-zinc-200">
          <ChevronLeft className="h-7 w-7" strokeWidth={1.8} />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <h1 className="truncate text-base font-semibold">{card?.title ?? "Trabalho"}</h1>
          {view.status === "online" && card?.project ? (
            <p className="truncate text-xs text-zinc-500">{card.project}</p>
          ) : (
            <LinkState status={view.status} />
          )}
        </div>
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
        {missing && <p className="py-16 text-center text-sm text-zinc-500">Este trabalho não existe mais.</p>}
        {job && (job.tone === "work" ? <Working job={job} /> : <Stopped job={job} />)}
        {job && job.tasks.length > 0 && <Tasks tasks={job.tasks} color={agentColor(job.agent)} />}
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

function Working({ job }: { job: PhoneJobView }) {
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
          aria-label="Trabalho inteiro"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          {percent}%
        </p>
        <p className="mt-3 text-base text-zinc-100">
          <span className="font-semibold">{job.agent ?? "TunaBot"}</span>{" "}
          {job.action ? `está ${doing(job.action)}` : "está trabalhando"}
        </p>
        {job.startedAt && (
          <p className="mt-1 text-sm text-zinc-400">Trabalhando há {duration(Date.parse(job.startedAt), now)}</p>
        )}
      </div>
      <Steps job={job} color={color} />
      {job.summary && <Clamp text={job.summary} />}
    </section>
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
        <span className="min-w-0 truncate font-medium text-zinc-200">
          {index + 1} de {job.steps.length} · {now.label}
        </span>
        {next && <span className="min-w-0 truncate text-zinc-500">Depois: {next.label}</span>}
      </p>
    </div>
  );
}

function Clamp({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
      className="mt-5 block w-full rounded-2xl bg-black/25 px-4 py-3 text-left"
    >
      <span className={`text-sm leading-relaxed text-zinc-200 ${open ? "" : "line-clamp-4"}`}>{text}</span>
    </button>
  );
}

function Stopped({ job }: { job: PhoneJobView }) {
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
    </section>
  );
}

function Tasks({ tasks, color }: { tasks: PhoneJobView["tasks"]; color: string }) {
  const [showAll, setShowAll] = useState(false);
  const keys = new Map<string, number>();
  const items = tasks.map((task) => {
    const repeat = (keys.get(task.text) ?? 0) + 1;
    keys.set(task.text, repeat);
    return { ...task, key: `${task.text}:${repeat}` };
  });
  const done = items.filter((task) => task.status === "completed");
  const now = items.filter((task) => task.status === "inProgress");
  const next = items.filter((task) => task.status === "pending");
  const hideDone = done.length > FEW_TASKS && !showAll;
  return (
    <section className="space-y-3" aria-label="Tarefas desta etapa">
      <h2 className="title-2 flex items-baseline justify-between">
        Tarefas
        <span className="text-sm font-medium tabular-nums text-zinc-500">
          {done.length} de {items.length} feitas
        </span>
      </h2>
      <div className="card overflow-hidden">
        {now.length > 0 && (
          <TaskGroup title="Fazendo agora">
            {now.map((task) => (
              <li key={task.key} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="mt-0.5 h-5 w-5 shrink-0 animate-spin rounded-full border-[2.5px] border-white/10"
                  style={{ borderTopColor: color }}
                />
                <span className="text-[15px] font-medium leading-snug text-zinc-50">{task.text}</span>
              </li>
            ))}
          </TaskGroup>
        )}
        {next.length > 0 && (
          <TaskGroup title={`Falta fazer (${next.length})`}>
            {next.map((task) => (
              <li key={task.key} className="flex gap-3">
                <span aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 rounded-full border-2 border-white/15" />
                <span className="text-[15px] leading-snug text-zinc-300">{task.text}</span>
              </li>
            ))}
          </TaskGroup>
        )}
        {done.length > 0 && (
          <TaskGroup title={`Feitas (${done.length})`}>
            {!hideDone &&
              done.map((task) => (
                <li key={task.key} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-400/90 text-[#111214]"
                  >
                    <Check className="h-3 w-3" strokeWidth={3.5} />
                  </span>
                  <span className="text-[15px] leading-snug text-zinc-500">{task.text}</span>
                </li>
              ))}
            {done.length > FEW_TASKS && (
              <li>
                <button
                  type="button"
                  onClick={() => setShowAll(!showAll)}
                  className="-my-1.5 flex min-h-11 items-center gap-2 text-sm font-medium text-zinc-300"
                >
                  <ChevronDown className={`h-4 w-4 transition-transform ${showAll ? "rotate-180" : ""}`} />
                  {showAll ? "Esconder" : "Mostrar"}
                </button>
              </li>
            )}
          </TaskGroup>
        )}
      </div>
    </section>
  );
}

function TaskGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-t border-white/[0.06] p-4 first:border-t-0">
      <h3 className="mb-3 text-[13px] font-medium text-zinc-500">{title}</h3>
      <ul className="space-y-3.5">{children}</ul>
    </div>
  );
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
