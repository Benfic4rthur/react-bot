import type { PhoneJobView, PhoneMessage } from "@openbot/contracts/phone-link";
import { useState } from "react";
import { MarkdownMessage } from "../../../src/renderer-react/src/components/MarkdownMessage";
import { Commands } from "./Commands";
import type { LinkView, PhoneLink } from "./link";
import { AwayNotice, clock, duration, LinkState, Meter, TONES, useNow } from "./parts";

const LONG_MESSAGE = 700;

export function JobScreen({
  link,
  view,
  jobId,
  onBack,
  onRetry,
}: {
  link: PhoneLink;
  view: LinkView;
  jobId: string;
  onBack: () => void;
  onRetry: () => void;
}) {
  const open = view.job?.id === jobId ? view.job : null;
  const job = open?.view ?? null;
  const card = view.jobs?.find((entry) => entry.id === jobId);
  const missing = view.status === "online" && view.jobs !== null && !card && !job;
  return (
    <main className="safe-bottom mx-auto min-h-dvh max-w-xl px-4">
      <header className="safe-top sticky top-0 z-10 -mx-4 flex items-center gap-1 bg-[#0e0f11]/90 px-2 pb-3 backdrop-blur">
        <button
          type="button"
          onClick={onBack}
          aria-label="Voltar"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-2xl text-zinc-300 active:bg-white/10"
        >
          ‹
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold">{job?.title ?? card?.title ?? "Trabalho"}</h1>
          <LinkState status={view.status} />
        </div>
      </header>
      <div className="space-y-4 pt-2">
        <AwayNotice view={view} onRetry={onRetry} />
        {missing && <p className="py-16 text-center text-sm text-zinc-500">Este trabalho não existe mais.</p>}
        {job && <JobCard job={job} />}
        {job && <Commands key={job.id} link={link} view={view} job={job} />}
        {job && job.tasks.length > 0 && <Tasks tasks={job.tasks} />}
        {open?.messages && <Talk messages={open.messages} />}
        {!job && !missing && view.status !== "away" && view.status !== "offline" && (
          <div className="card h-48 animate-pulse" role="status" aria-label="Carregando trabalho" />
        )}
      </div>
    </main>
  );
}

function JobCard({ job }: { job: PhoneJobView }) {
  const now = useNow(15_000);
  return (
    <section className="card space-y-4 p-4" aria-label="Andamento">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-1 text-xs ${TONES[job.tone]}`}>{job.statusLabel}</span>
        {job.project && <span className="truncate text-xs text-zinc-500">{job.project}</span>}
        {job.startedAt && (
          <span className="ml-auto text-xs tabular-nums text-zinc-400">{duration(Date.parse(job.startedAt), now)}</span>
        )}
      </div>
      {job.waitingFor && (
        <p className="rounded-xl bg-amber-500/10 px-3 py-2.5 text-sm text-amber-100">
          {job.waitingFor}
          {job.retryAt && ` Próxima tentativa às ${clock(job.retryAt)}.`}
        </p>
      )}
      {job.agent && (
        <p className="text-sm text-zinc-200">
          <span className="font-medium">{job.agent}</span>
          {job.stageLabel && <span className="text-zinc-400"> em {job.stageLabel.toLowerCase()}</span>}
          {job.action && <span className="text-zinc-400"> · {job.action.toLowerCase()}</span>}
        </p>
      )}
      {job.whole && (
        <Meter label="Trabalho inteiro" percent={job.whole.percent} note={job.whole.note} bar="bg-teal-400" />
      )}
      {job.stage && <Meter label="Esta etapa" percent={job.stage.percent} note={job.stage.note} bar="bg-sky-400" />}
      <ol className="flex flex-wrap gap-x-3 gap-y-1.5 text-xs" aria-label="Etapas">
        {job.steps.map((step) => (
          <li
            key={step.label}
            aria-current={step.state === "now" ? "step" : undefined}
            className={
              step.state === "done"
                ? "text-emerald-300"
                : step.state === "now"
                  ? "font-semibold text-zinc-100"
                  : "text-zinc-600"
            }
          >
            {step.state === "done" ? "✓ " : ""}
            {step.label}
          </li>
        ))}
      </ol>
      {job.summary && (
        <p className="border-t border-white/[0.07] pt-3 text-sm leading-relaxed text-zinc-300">{job.summary}</p>
      )}
      {(job.roadmap || job.changedFiles > 0 || job.tests.passed + job.tests.failed > 0) && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500">
          {job.roadmap && (
            <span>
              Plano: etapa {job.roadmap.number} de {job.roadmap.total}, {job.roadmap.title}
            </span>
          )}
          {job.changedFiles > 0 && (
            <span>{job.changedFiles === 1 ? "1 arquivo mudado" : `${job.changedFiles} arquivos mudados`}</span>
          )}
          {job.tests.passed > 0 && (
            <span className="text-emerald-300/80">
              {job.tests.passed === 1 ? "1 teste passou" : `${job.tests.passed} testes passaram`}
            </span>
          )}
          {job.tests.failed > 0 && (
            <span className="text-rose-300">
              {job.tests.failed === 1 ? "1 teste falhou" : `${job.tests.failed} testes falharam`}
            </span>
          )}
        </p>
      )}
    </section>
  );
}

function Tasks({ tasks }: { tasks: PhoneJobView["tasks"] }) {
  const keys = new Map<string, number>();
  return (
    <details className="card p-4" open>
      <summary className="cursor-pointer text-sm font-medium">Tarefas desta etapa</summary>
      <ul className="mt-3 space-y-2 text-sm">
        {tasks.map(({ text, status }) => {
          const repeat = (keys.get(text) ?? 0) + 1;
          keys.set(text, repeat);
          return (
            <li key={`${text}:${repeat}`} className="flex gap-2.5">
              <span
                aria-hidden="true"
                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${status === "completed" ? "bg-emerald-400" : status === "inProgress" ? "animate-pulse bg-sky-400" : "bg-white/15"}`}
              />
              <span
                className={
                  status === "completed" ? "text-zinc-500" : status === "inProgress" ? "text-zinc-100" : "text-zinc-400"
                }
              >
                {text}
                <span className="sr-only">
                  {status === "completed" ? " (feita)" : status === "inProgress" ? " (em andamento)" : " (falta)"}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function Talk({ messages }: { messages: PhoneMessage[] }) {
  if (messages.length === 0) return null;
  return (
    <section className="space-y-3" aria-label="Conversa">
      <h2 className="px-1 pt-2 text-xs font-medium text-zinc-500">Conversa, da mais nova para a mais antiga</h2>
      {messages.toReversed().map((message) => (
        <Message key={message.id} message={message} />
      ))}
    </section>
  );
}

function Message({ message }: { message: PhoneMessage }) {
  const [open, setOpen] = useState(false);
  const long = message.text.length > LONG_MESSAGE;
  const mine = message.from === "you";
  return (
    <article className={`rounded-2xl p-4 ${mine ? "ml-6 bg-sky-500/15" : "card"}`}>
      <p className="mb-2 flex justify-between gap-3 text-xs text-zinc-500">
        <span className="font-medium text-zinc-400">{message.name}</span>
        <time dateTime={message.at}>
          {new Date(message.at).toLocaleString("pt-BR", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </p>
      <div
        className={long && !open ? "max-h-48 overflow-hidden [mask-image:linear-gradient(black_60%,transparent)]" : ""}
      >
        <MarkdownMessage text={message.text} />
      </div>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} className="mt-2 min-h-10 text-sm font-medium text-sky-300">
          {open ? "Mostrar menos" : "Ler tudo"}
        </button>
      )}
    </article>
  );
}
