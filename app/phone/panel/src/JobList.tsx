import type { PhoneJobCard } from "@openbot/contracts/phone-link";
import { useState } from "react";
import type { LinkView } from "./link";
import { AwayNotice, ago, LinkState, TONES, useNow } from "./parts";
import { pushSupport } from "./push";

export function JobList({
  view,
  onOpen,
  onOptions,
  onRetry,
}: {
  view: LinkView;
  onOpen: (id: string) => void;
  onOptions: () => void;
  onRetry: () => void;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const jobs = (view.jobs ?? []).filter((job) => !job.archived);
  const archived = (view.jobs ?? []).filter((job) => job.archived);
  const waiting = jobs.filter((job) => job.needsYou);
  const working = jobs.filter((job) => job.tone === "work");
  const others = jobs.filter((job) => !job.needsYou && job.tone !== "work");
  const suggestPush = view.status === "online" && !view.pushOn && pushSupport() === "ready";
  return (
    <main className="safe-bottom mx-auto min-h-dvh max-w-xl px-4">
      <header className="safe-top sticky top-0 z-10 -mx-4 flex items-center gap-3 bg-[#0e0f11]/90 px-4 pb-3 backdrop-blur">
        <img src="/icon-192.png" alt="" width={40} height={40} className="rounded-[24%]" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-base font-semibold">{view.computer}</h1>
          <LinkState status={view.status} />
        </div>
        <button
          type="button"
          onClick={onOptions}
          className="min-h-11 rounded-xl px-3 text-sm text-zinc-300 active:bg-white/10"
        >
          Opções
        </button>
      </header>
      <div className="space-y-6 pt-2">
        <AwayNotice view={view} onRetry={onRetry} />
        {suggestPush && (
          <button type="button" onClick={onOptions} className="card w-full p-4 text-left text-sm text-sky-200">
            Ligue os avisos para saber na hora quando um trabalho precisar de você.
          </button>
        )}
        {view.jobs === null && view.status !== "away" && view.status !== "offline" && <Loading />}
        {view.jobs?.length === 0 && (
          <p className="py-16 text-center text-sm text-zinc-500">Nenhum trabalho por enquanto.</p>
        )}
        <Section title="Precisam de você" jobs={waiting} onOpen={onOpen} />
        <Section title="Trabalhando agora" jobs={working} onOpen={onOpen} />
        <Section title={waiting.length + working.length > 0 ? "Outros" : "Trabalhos"} jobs={others} onOpen={onOpen} />
        {archived.length > 0 && (
          <button
            type="button"
            aria-expanded={showArchived}
            onClick={() => setShowArchived(!showArchived)}
            className="min-h-11 w-full rounded-xl px-1 text-left text-sm text-zinc-400 active:bg-white/5"
          >
            {showArchived ? "Esconder arquivados" : `Ver arquivados (${archived.length})`}
          </button>
        )}
        {showArchived && <Section title="Arquivados" jobs={archived} onOpen={onOpen} />}
      </div>
    </main>
  );
}

function Section({ title, jobs, onOpen }: { title: string; jobs: PhoneJobCard[]; onOpen: (id: string) => void }) {
  const now = useNow(30_000);
  if (jobs.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-xs font-medium text-zinc-500">{title}</h2>
      <ul className="space-y-2">
        {jobs.map((job) => (
          <li key={job.id}>
            <button
              type="button"
              onClick={() => onOpen(job.id)}
              className="card w-full space-y-2.5 p-4 text-left active:bg-[#1d1f23]"
            >
              <span className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  {job.project && <span className="block truncate text-xs text-zinc-500">{job.project}</span>}
                  <span className="line-clamp-2 text-[15px] font-medium leading-snug">{job.title}</span>
                </span>
                <span className="shrink-0 text-xs text-zinc-500">{ago(Date.parse(job.updatedAt), now)}</span>
              </span>
              <span className="flex items-center gap-3">
                <span className={`rounded-full px-2.5 py-1 text-xs ${TONES[job.tone]}`}>{job.statusLabel}</span>
                {job.percent !== null && (
                  <>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                      <span className="block h-full rounded-full bg-teal-400" style={{ width: `${job.percent}%` }} />
                    </span>
                    <span className="text-xs tabular-nums text-zinc-300">{job.percent}%</span>
                  </>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Loading() {
  return (
    <div className="space-y-2" role="status" aria-label="Carregando trabalhos">
      {["a", "b", "c"].map((key) => (
        <div key={key} className="card h-24 animate-pulse" />
      ))}
    </div>
  );
}
