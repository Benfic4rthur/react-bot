import type { PhoneJobCard, PhoneProject } from "@openbot/contracts/phone-link";
import { ChevronRight, Ellipsis, Folder, ListTodo, Plus, Settings } from "lucide-react";
import { type ReactNode, useState } from "react";
import { QuotaChip, workingCard } from "./AgentQuota";
import { HeatChip, HotNotice, PowerNotice } from "./Computer";
import type { LinkView, PhoneLink } from "./link";
import { jobCount, type Menu } from "./Menus";
import { AwayNotice, ago, JobFace, LinkState, TONES, useNow } from "./parts";
import { pushSupport } from "./push";

export type Tab = "jobs" | "projects" | "options";

const TABS = [
  { id: "jobs", label: "Trabalhos", icon: ListTodo },
  { id: "projects", label: "Projetos", icon: Folder },
  { id: "options", label: "Opções", icon: Settings },
] as const;

interface ListProps {
  view: LinkView;
  onOpen: (id: string) => void;
  onMenu: (menu: Menu) => void;
}

export function TabBar({ tab, waiting, onTab }: { tab: Tab; waiting: number; onTab: (tab: Tab) => void }) {
  return (
    <nav className="bar" aria-label="Seções">
      <div className="mx-auto grid max-w-xl grid-cols-3">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? "page" : undefined}
            onClick={() => onTab(id)}
            className={`flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] font-medium transition ${tab === id ? "text-zinc-50" : "text-zinc-500"}`}
          >
            <span className="relative">
              <Icon className="h-6 w-6" strokeWidth={tab === id ? 2.1 : 1.7} />
              {id === "jobs" && waiting > 0 && (
                <span className="absolute -top-1 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-bold text-[#111214]">
                  {waiting}
                  <span className="sr-only"> esperando você</span>
                </span>
              )}
            </span>
            {label}
          </button>
        ))}
      </div>
    </nav>
  );
}

export function Home({
  link,
  tab,
  view,
  onOpen,
  onMenu,
  onOptions,
  onRetry,
}: ListProps & { link: PhoneLink; tab: "jobs" | "projects"; onOptions: () => void; onRetry: () => void }) {
  const canStart = (view.projects ?? []).some((project) => !project.archived);
  const loading = view.jobs === null && (view.status === "connecting" || view.status === "online");
  const working = workingCard(view);
  const suggestPush = view.status === "online" && !view.pushOn && pushSupport() === "ready";
  return (
    <main className="room-for-bar mx-auto min-h-dvh max-w-xl px-4">
      <header className="safe-top sticky top-0 z-10 -mx-4 flex items-center gap-2 bg-[#0e0f11]/90 px-4 pb-3 backdrop-blur-xl">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[28px] font-bold leading-tight tracking-tight max-[374px]:text-xl">
            {tab === "jobs" ? "Trabalhos" : "Projetos"}
          </h1>
          <p className="flex items-center gap-2 text-xs text-zinc-500">
            <LinkState status={view.status} />
            <span className="truncate">{view.computer}</span>
          </p>
        </div>
        <QuotaChip view={view} job={working} onOpen={() => working && onMenu({ type: "quota", jobId: working.id })} />
        <HeatChip view={view} onOpen={() => onMenu({ type: "computer" })} />
        {canStart && (
          <button
            type="button"
            aria-label="Novo trabalho"
            onClick={() => onMenu({ type: "new", project: null })}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-[#111214] transition active:scale-95"
          >
            <Plus className="h-6 w-6" strokeWidth={2.2} />
          </button>
        )}
      </header>
      <div className="space-y-7 pt-2">
        <AwayNotice view={view} onRetry={onRetry} />
        <PowerNotice link={link} view={view} />
        <HotNotice view={view} onOpen={() => onMenu({ type: "computer" })} />
        {suggestPush && (
          <button type="button" onClick={onOptions} className="card flex w-full items-center gap-3 p-4 text-left">
            <span className="flex-1 text-sm text-zinc-200">
              Ligue os avisos para saber na hora quando um trabalho precisar de você.
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-zinc-500" />
          </button>
        )}
        {loading && <Loading />}
        {view.jobs && tab === "jobs" && <Jobs view={view} onOpen={onOpen} onMenu={onMenu} />}
        {view.jobs && tab === "projects" && <Projects view={view} onOpen={onOpen} onMenu={onMenu} />}
      </div>
    </main>
  );
}

function Jobs({ view, onOpen, onMenu }: ListProps) {
  const all = view.jobs ?? [];
  const jobs = all.filter((job) => !job.archived);
  const archived = all.filter((job) => job.archived);
  const waiting = jobs.filter((job) => job.needsYou);
  const working = jobs.filter((job) => !job.needsYou && job.tone === "work");
  const others = jobs.filter((job) => !job.needsYou && job.tone !== "work");
  const list = { onOpen, onMenu };
  return (
    <>
      {jobs.length === 0 && <Empty text="Nenhum trabalho por enquanto." />}
      <Group title="Precisam de você" jobs={waiting} {...list} />
      <Group title="Trabalhando agora" jobs={working} {...list} />
      <Group title={waiting.length + working.length > 0 ? "Outros" : "Todos"} jobs={others} {...list} />
      <Archived count={archived.length}>
        <Rows jobs={archived} {...list} />
      </Archived>
    </>
  );
}

function Group({ title, jobs, ...list }: { title: string; jobs: PhoneJobCard[] } & Omit<ListProps, "view">) {
  if (jobs.length === 0) return null;
  return (
    <section className="space-y-3">
      <h2 className="title-2">{title}</h2>
      <Rows jobs={jobs} {...list} />
    </section>
  );
}

function Rows({
  jobs,
  inProject = false,
  onOpen,
  onMenu,
}: { jobs: PhoneJobCard[]; inProject?: boolean } & Omit<ListProps, "view">) {
  const now = useNow(30_000);
  return (
    <ul className={inProject ? "" : "card overflow-hidden"}>
      {jobs.map((job, index) => (
        <li key={job.id} className="relative flex items-center">
          {index > 0 && (
            <span aria-hidden="true" className="absolute top-0 right-0 left-[4.75rem] h-px bg-white/[0.06]" />
          )}
          <button
            type="button"
            onClick={() => onOpen(job.id)}
            className="flex min-w-0 flex-1 items-center gap-3.5 py-3.5 pl-4 text-left transition active:bg-white/[0.04]"
          >
            <JobFace job={job} size={46} />
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-[15px] font-medium leading-snug text-zinc-50">{job.title}</span>
              <span className="mt-0.5 block text-[13px] leading-snug">
                <span className={TONES[job.tone]}>{doing(job)}</span>
              </span>
              <span className="mt-0.5 block truncate text-xs text-zinc-500">
                {!inProject && job.project ? `${job.project} · ` : ""}
                {ago(Date.parse(job.updatedAt), now)}
              </span>
            </span>
            {job.tone === "work" && job.percent !== null && (
              <span className="shrink-0 text-lg font-semibold tabular-nums text-zinc-100">{job.percent}%</span>
            )}
          </button>
          <button
            type="button"
            aria-label={`Opções de ${job.title}`}
            onClick={() => onMenu({ type: "job", job })}
            className="icon-btn mx-1"
          >
            <Ellipsis className="h-5 w-5" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function doing(job: PhoneJobCard): string {
  return job.tone === "work" && job.stageLabel ? job.stageLabel : job.statusLabel;
}

function Projects({ view, onOpen, onMenu }: ListProps) {
  const jobs = view.jobs ?? [];
  const legacy = view.projects === null;
  const projects = view.projects ?? projectsFrom(jobs);
  const loose = jobs.filter((job) => !job.project && !job.archived);
  const card = (project: PhoneProject) => {
    const own = jobs.filter((job) => (legacy ? job.project === project.name : job.projectId === project.id));
    return (
      <ProjectCard
        key={project.id}
        project={project}
        jobs={project.archived ? own : own.filter((job) => !job.archived)}
        legacyJobId={legacy ? (own[0]?.id ?? null) : null}
        onOpen={onOpen}
        onMenu={onMenu}
      />
    );
  };
  const open = projects.filter((project) => !project.archived);
  const archived = projects.filter((project) => project.archived);
  return (
    <>
      {open.length === 0 && <Empty text="Nenhum projeto por enquanto." />}
      {open.length > 0 && <div className="space-y-3">{open.map(card)}</div>}
      <Group title="Sem projeto" jobs={loose} onOpen={onOpen} onMenu={onMenu} />
      <Archived count={archived.length}>
        <div className="space-y-3">{archived.map(card)}</div>
      </Archived>
    </>
  );
}

function projectsFrom(jobs: PhoneJobCard[]): PhoneProject[] {
  const names = new Set(jobs.map((job) => job.project).filter((name) => name !== ""));
  return [...names].map((name) => {
    const own = jobs.filter((job) => job.project === name);
    return { id: name, name, jobCount: own.length, archived: own.every((job) => job.archived === "project") };
  });
}

function ProjectCard({
  project,
  jobs,
  legacyJobId,
  onOpen,
  onMenu,
}: { project: PhoneProject; jobs: PhoneJobCard[]; legacyJobId: string | null } & Omit<ListProps, "view">) {
  const [open, setOpen] = useState(jobs.some((job) => job.needsYou || job.tone === "work"));
  const working = jobs.filter((job) => job.tone === "work").length;
  const waiting = jobs.filter((job) => job.needsYou).length;
  return (
    <section className="card overflow-hidden" aria-label={project.name}>
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={open}
          disabled={jobs.length === 0}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 items-center gap-3.5 py-4 pl-4 text-left"
        >
          <span
            aria-hidden="true"
            className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-2xl bg-white/[0.07] text-sm font-semibold text-sky-200"
          >
            {project.name.slice(0, 2).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-semibold text-zinc-50">{project.name}</span>
            <span className="block truncate text-[13px] text-zinc-500">
              {waiting > 0 && (
                <span className="text-amber-300">{waiting === 1 ? "1 espera você" : `${waiting} esperam você`} · </span>
              )}
              {working > 0 && <span className="text-sky-300">{working} rodando · </span>}
              {jobCount(jobs.length)}
            </span>
          </span>
          {jobs.length > 0 && (
            <ChevronRight
              className={`h-5 w-5 shrink-0 text-zinc-600 transition-transform ${open ? "rotate-90" : ""}`}
            />
          )}
        </button>
        <button
          type="button"
          aria-label={`Opções do projeto ${project.name}`}
          onClick={() => onMenu({ type: "project", project, legacyJobId })}
          className="icon-btn mx-1"
        >
          <Ellipsis className="h-5 w-5" />
        </button>
      </div>
      {open && jobs.length > 0 && (
        <div className="border-t border-white/[0.06]">
          <Rows inProject jobs={jobs} onOpen={onOpen} onMenu={onMenu} />
        </div>
      )}
    </section>
  );
}

function Archived({ count, children }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  return (
    <section className="space-y-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2 px-1 text-left text-[15px] font-medium text-zinc-400"
      >
        <ChevronRight className={`h-4 w-4 transition-transform ${open ? "rotate-90" : ""}`} />
        Arquivados ({count})
      </button>
      {open && children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <img src="/icon-192.png" alt="" width={64} height={64} className="rounded-[24%] opacity-80" />
      <p className="text-sm text-zinc-500">{text}</p>
    </div>
  );
}

function Loading() {
  return (
    <div className="space-y-3" role="status" aria-label="Carregando">
      {["a", "b", "c"].map((key) => (
        <div key={key} className="card h-20 animate-pulse" />
      ))}
    </div>
  );
}
