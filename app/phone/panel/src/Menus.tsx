import {
  PHONE_TEXT_LIMIT,
  PHONE_TITLE_LIMIT,
  type PhoneAction,
  type PhoneJobCard,
  type PhoneProject,
} from "@openbot/contracts/phone-link";
import { Archive, ArchiveRestore, MessageSquareText, Pencil, Plus, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { QuotaSheet } from "./AgentQuota";
import { ComputerSheet } from "./Computer";
import { EffortSheet } from "./Efforts";
import type { LinkView, PhoneLink } from "./link";
import { Sheet, SheetRow } from "./Sheet";

export type Menu =
  | { type: "job"; job: PhoneJobCard }
  | { type: "project"; project: PhoneProject; legacyJobId: string | null }
  | { type: "new"; project: PhoneProject | null }
  | { type: "computer" }
  | { type: "quota"; jobId: string }
  | { type: "effort"; jobId: string };

export interface SheetTools {
  link: PhoneLink;
  view: LinkView;
  onDone: (text: string) => void;
  onClose: () => void;
}

export function useSend({ link, view, onDone }: SheetTools) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = (action: PhoneAction, sent: string) => {
    setBusy(true);
    setProblem(null);
    void link.act(action).then((answer) => {
      setBusy(false);
      setProblem(answer);
      if (answer === null) onDone(sent);
    });
  };
  const status =
    busy || problem ? (
      <p role="status" className={`px-1 pt-3 text-sm ${problem ? "text-rose-300" : "text-zinc-400"}`}>
        {problem ?? "Enviando ao computador…"}
      </p>
    ) : null;
  return { send, status, disabled: busy || view.status !== "online" };
}

export function MenuSheet({
  menu,
  tools,
  onOpen,
  onDeleted,
  onNew,
}: {
  menu: Menu;
  tools: SheetTools;
  onOpen: ((jobId: string) => void) | null;
  onDeleted: (jobId: string) => void;
  onNew: (project: PhoneProject) => void;
}) {
  if (menu.type === "quota") return <QuotaSheet jobId={menu.jobId} tools={tools} />;
  if (menu.type === "computer") return <ComputerSheet tools={tools} />;
  if (!tools.view.commands)
    return (
      <Sheet label="Comandos desligados" onClose={tools.onClose}>
        <CommandsOff />
      </Sheet>
    );
  if (menu.type === "effort") return <EffortSheet jobId={menu.jobId} tools={tools} />;
  if (menu.type === "job") return <JobMenu job={menu.job} tools={tools} onOpen={onOpen} onDeleted={onDeleted} />;
  if (menu.type === "project")
    return <ProjectMenu project={menu.project} legacyJobId={menu.legacyJobId} tools={tools} onNew={onNew} />;
  return <NewJob chosen={menu.project} tools={tools} />;
}

export function CommandsOff() {
  return (
    <p className="px-1 pb-3 text-sm leading-relaxed text-zinc-300">
      Os comandos pelo celular estão desligados. Para usar os botões, ligue em Configurações, Remote Control, no TunaBot
      do computador.
    </p>
  );
}

function Heading({ title, note }: { title: string; note?: string | undefined }) {
  return (
    <div className="px-3 pb-3">
      <h2 className="line-clamp-2 text-lg font-semibold leading-snug">{title}</h2>
      {note && <p className="truncate text-sm text-zinc-500">{note}</p>}
    </div>
  );
}

function JobMenu({
  job,
  tools,
  onOpen,
  onDeleted,
}: {
  job: PhoneJobCard;
  tools: SheetTools;
  onOpen: ((jobId: string) => void) | null;
  onDeleted: (jobId: string) => void;
}) {
  const [step, setStep] = useState<"menu" | "delete" | "rename">("menu");
  const { send, status, disabled } = useSend(
    step === "delete"
      ? {
          ...tools,
          onDone: (text) => {
            onDeleted(job.id);
            tools.onDone(text);
          },
        }
      : tools,
  );
  const running = job.tone === "work";
  if (step === "rename")
    return (
      <Compose
        title="Renomear"
        send="Salvar"
        start={job.title}
        limit={PHONE_TITLE_LIMIT}
        rows={2}
        label="Nome do trabalho"
        disabled={disabled}
        status={status}
        onClose={tools.onClose}
        onSend={(title) => send({ type: "rename", jobId: job.id, title }, "Nome trocado.")}
      />
    );
  if (step === "delete")
    return (
      <Sheet label="Apagar trabalho" onClose={tools.onClose}>
        <Confirm
          title="Apagar este trabalho?"
          text={`A conversa e o histórico de "${job.title}" somem do computador e do celular, sem volta. Os arquivos do projeto continuam.`}
          action="Apagar"
          disabled={disabled}
          status={status}
          onBack={() => setStep("menu")}
          onConfirm={() => send({ type: "delete-job", jobId: job.id }, "Trabalho apagado.")}
        />
      </Sheet>
    );
  return (
    <Sheet label={job.title} onClose={tools.onClose}>
      <Heading title={job.title} note={job.project || undefined} />
      {onOpen && <SheetRow icon={MessageSquareText} label="Abrir" onClick={() => onOpen(job.id)} />}
      {tools.view.projects && (
        <SheetRow icon={Pencil} label="Renomear" disabled={disabled} onClick={() => setStep("rename")} />
      )}
      {job.archived ? (
        <SheetRow
          icon={ArchiveRestore}
          label={job.archived === "project" ? "Desarquivar com o projeto" : "Desarquivar"}
          disabled={disabled}
          onClick={() =>
            send(
              { type: job.archived === "project" ? "restore-project" : "restore-job", jobId: job.id },
              "Voltou para a lista.",
            )
          }
        />
      ) : (
        <SheetRow
          icon={Archive}
          label="Arquivar"
          note="Sai da lista. Nada é apagado."
          disabled={disabled}
          onClick={() => send({ type: "archive-job", jobId: job.id }, "Trabalho arquivado.")}
        />
      )}
      {tools.view.projects && (
        <SheetRow
          icon={Trash2}
          label="Apagar"
          note={running ? "Pause o trabalho antes de apagar." : undefined}
          danger
          disabled={disabled || running}
          onClick={() => setStep("delete")}
        />
      )}
      {status}
    </Sheet>
  );
}

function ProjectMenu({
  project,
  legacyJobId,
  tools,
  onNew,
}: {
  project: PhoneProject;
  legacyJobId: string | null;
  tools: SheetTools;
  onNew: (project: PhoneProject) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const { send, status, disabled } = useSend(tools);
  const move = (archive: boolean, sent: string) => {
    if (legacyJobId) send({ type: archive ? "archive-project" : "restore-project", jobId: legacyJobId }, sent);
    else send({ type: "project", projectId: project.id, move: archive ? "archive" : "restore" }, sent);
  };
  if (deleting)
    return (
      <Sheet label="Apagar projeto" onClose={tools.onClose}>
        <Confirm
          title="Apagar este projeto?"
          text={`"${project.name}" sai da lista do TunaBot. A pasta e os arquivos no computador continuam.`}
          action="Apagar"
          disabled={disabled}
          status={status}
          onBack={() => setDeleting(false)}
          onConfirm={() => send({ type: "project", projectId: project.id, move: "delete" }, "Projeto apagado.")}
        />
      </Sheet>
    );
  return (
    <Sheet label={project.name} onClose={tools.onClose}>
      <Heading title={project.name} note={jobCount(project.jobCount)} />
      {!legacyJobId && !project.archived && (
        <SheetRow icon={Plus} label="Novo trabalho" disabled={disabled} onClick={() => onNew(project)} />
      )}
      {project.archived ? (
        <SheetRow
          icon={ArchiveRestore}
          label="Desarquivar"
          note={project.jobCount > 0 ? "Volta para a lista com os trabalhos dele." : undefined}
          disabled={disabled}
          onClick={() => move(false, "Projeto de volta na lista.")}
        />
      ) : (
        <SheetRow
          icon={Archive}
          label="Arquivar"
          note="Sai da lista com os trabalhos dele. Nada é apagado."
          disabled={disabled}
          onClick={() => move(true, "Projeto arquivado.")}
        />
      )}
      {!legacyJobId && (
        <SheetRow
          icon={Trash2}
          label="Apagar"
          note={project.jobCount > 0 ? "Apague os trabalhos dele antes, incluindo os arquivados." : undefined}
          danger
          disabled={disabled || project.jobCount > 0}
          onClick={() => setDeleting(true)}
        />
      )}
      {status}
    </Sheet>
  );
}

function NewJob({ chosen, tools }: { chosen: PhoneProject | null; tools: SheetTools }) {
  const projects = (tools.view.projects ?? []).filter((project) => !project.archived);
  const [projectId, setProjectId] = useState(chosen?.id ?? projects[0]?.id ?? "");
  const { send, status, disabled } = useSend(tools);
  return (
    <Compose
      title="Novo trabalho"
      send="Começar"
      limit={PHONE_TEXT_LIMIT}
      rows={7}
      label="O que precisa ser feito?"
      hint="Os agentes montam o plano e esperam a sua aprovação antes de mexer nos arquivos."
      disabled={disabled || !projectId}
      status={status}
      onClose={tools.onClose}
      onSend={(text) => send({ type: "start", projectId, text }, "Trabalho começou. O plano chega para você aprovar.")}
    >
      <fieldset className="space-y-2">
        <legend className="px-1 text-sm text-zinc-400">Projeto</legend>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
          {projects.map((project) => (
            <button
              key={project.id}
              type="button"
              aria-pressed={project.id === projectId}
              onClick={() => setProjectId(project.id)}
              className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-medium transition ${project.id === projectId ? "bg-zinc-100 text-[#111214]" : "bg-white/[0.08] text-zinc-200"}`}
            >
              {project.name}
            </button>
          ))}
        </div>
      </fieldset>
    </Compose>
  );
}

export function Compose({
  title,
  send,
  start = "",
  limit,
  rows,
  label,
  hint,
  disabled,
  status,
  onClose,
  onSend,
  children,
}: {
  title: string;
  send: string;
  start?: string;
  limit: number;
  rows: number;
  label: string;
  hint?: string;
  disabled: boolean;
  status: ReactNode;
  onClose: () => void;
  onSend: (text: string) => void;
  children?: ReactNode;
}) {
  const [text, setText] = useState(start);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  return (
    <Sheet label={title} tall onClose={onClose}>
      <form
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain"
        onSubmit={(event) => {
          event.preventDefault();
          onSend(text);
        }}
      >
        <header className="sticky top-0 z-10 grid min-h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 bg-[#1c1d21]">
          <button type="button" onClick={onClose} className="min-h-11 justify-self-start px-1 text-base text-zinc-300">
            Cancelar
          </button>
          <h2 className="text-base font-semibold">{title}</h2>
          <button
            type="submit"
            disabled={disabled || !text.trim()}
            className="min-h-9 justify-self-end rounded-full bg-zinc-100 px-4 text-sm font-semibold text-[#111214] transition disabled:bg-white/10 disabled:text-zinc-500"
          >
            {send}
          </button>
        </header>
        {children}
        <div className={`flex flex-col gap-2 ${rows > 2 ? "min-h-52 flex-1" : "shrink-0"}`}>
          <label htmlFor="phone-writer" className="block px-1 text-sm text-zinc-400">
            {label}
          </label>
          <textarea
            ref={field}
            id="phone-writer"
            rows={rows}
            maxLength={limit}
            value={text}
            onChange={(event) => setText(event.target.value)}
            className={`field resize-none -outline-offset-2 ${rows > 2 ? "min-h-24 flex-1" : ""}`}
          />
          {hint && <p className="px-1 text-sm leading-relaxed text-zinc-500">{hint}</p>}
        </div>
        {status}
      </form>
    </Sheet>
  );
}

export function Confirm({
  title,
  text,
  action,
  safe = false,
  disabled,
  status,
  onBack,
  onConfirm,
}: {
  title: string;
  text: string;
  action: string;
  safe?: boolean;
  disabled: boolean;
  status: ReactNode;
  onBack: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="space-y-5 px-1">
      <div className="space-y-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="break-words text-sm leading-relaxed text-zinc-300">{text}</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={onBack} className="btn-quiet">
          Voltar
        </button>
        <button type="button" disabled={disabled} onClick={onConfirm} className={safe ? "btn" : "btn-danger"}>
          {action}
        </button>
      </div>
      {status}
    </div>
  );
}

export function jobCount(count: number): string {
  if (count === 0) return "Nenhum trabalho";
  return count === 1 ? "1 trabalho" : `${count} trabalhos`;
}
