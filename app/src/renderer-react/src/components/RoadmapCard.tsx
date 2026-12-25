import { improvesBetweenStages } from "@openbot/contracts/ipc-job-work";
import { appReleaseFailed, type JobDetail } from "@openbot/contracts/ipc-jobs";
import { ArrowRight, CheckCircle2, ChevronDown, Circle, ListChecks, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import type { JobWorkRunner } from "./JobOnboardingForm";

interface RoadmapCardProps {
  detail: JobDetail;
  busy: boolean;
  onRun: JobWorkRunner;
  onOpenJob?: ((jobId?: string) => void) | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RoadmapCard({ detail, busy, onRun, onOpenJob, open, onOpenChange }: RoadmapCardProps) {
  const { job } = detail;
  const roadmap = detail.work?.roadmap;
  const [confirmingStop, setConfirmingStop] = useState(false);
  if (!roadmap || job.jobKind === "onboarding") return null;
  const total = roadmap.stages.length;
  const done = roadmap.stages.filter((stage) => stage.done).length;
  const current = roadmap.current === null ? null : roadmap.stages[roadmap.current];
  const number = (roadmap.current ?? 0) + 1;
  const active = roadmap.activeJobId !== null;
  const elsewhere = job.jobKind === "task" && roadmap.lastJobId !== job.id;
  if (elsewhere) {
    if (!active || !current) return null;
    return (
      <section
        aria-label="Etapas do projeto"
        className="flex flex-col gap-3 rounded-2xl border border-sky-400/30 bg-[#17181c] p-4"
      >
        <h2 className="text-sm font-medium text-zinc-100">
          A etapa {number} de {total} já começou: {current.title}
        </h2>
        <button
          type="button"
          disabled={busy}
          onClick={() => onOpenJob?.(roadmap.lastJobId)}
          className="self-end inline-flex items-center gap-2 rounded-xl bg-sky-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-sky-300 disabled:opacity-50"
        >
          <ArrowRight className="h-3.5 w-3.5" />
          Abrir a etapa {number}
        </button>
      </section>
    );
  }
  const improvement = improvesBetweenStages(job, roadmap);
  const mine = roadmap.activeJobId === job.id || improvement;
  const notSent = mine && job.status === "approved" && job.githubPublishStatus === "failed";
  const canContinue =
    Boolean(current) &&
    !active &&
    !notSent &&
    (job.status === "approved" || job.status === "completed") &&
    !detail.work?.flow;
  const publishing = job.githubPublishStatus === "publishing";
  const versionMissing =
    job.status === "approved" && job.githubPublishStatus === "published" && appReleaseFailed(detail);
  const sending = roadmap.activeJobId === job.id && job.status === "approved" && publishing;
  const title = !current
    ? `As ${total} etapas do projeto foram concluídas`
    : notSent
      ? improvement
        ? "A melhoria foi aprovada, mas ainda não subiu para o GitHub"
        : `A etapa ${number} foi aprovada, mas ainda não subiu para o GitHub`
      : sending
        ? `Enviando a etapa ${number} para o GitHub`
        : active
          ? `Etapa ${number} de ${total}: ${current.title}`
          : `${done > 0 ? `${done} de ${total} etapas prontas. ` : ""}Próxima: etapa ${number}, ${current.title}`;

  return (
    <section
      aria-label="Etapas do projeto"
      className={`rounded-2xl border p-4 ${canContinue || notSent ? "border-amber-400/35 bg-[#1c1913]" : "border-white/[0.1] bg-[#17181c]"}`}
    >
      <div className="flex flex-col gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <ListChecks className={`mt-0.5 h-4 w-4 shrink-0 ${canContinue ? "text-amber-300" : "text-sky-300"}`} />
          <div className="min-w-0">
            <h2 className="text-sm font-medium text-zinc-100">{title}</h2>
            {notSent && (
              <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                {job.githubPublishSummary ? `${job.githubPublishSummary} ` : ""}
                Ela continua salva neste computador. A próxima etapa só começa depois do envio.
              </p>
            )}
            {versionMissing && (
              <p className="mt-1 text-xs leading-relaxed text-amber-200">
                O código está no GitHub, mas a versão para o aplicativo se atualizar não foi publicada. O motivo está na
                conversa.
              </p>
            )}
            {canContinue && (
              <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                O projeto ainda não terminou. Ao continuar, o planejador recebe o pedido original e prepara o plano
                desta etapa para você aprovar.
              </p>
            )}
          </div>
        </div>
        {notSent && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onRun((api) => api.retryTaskPublish?.(job.id) ?? Promise.resolve(null))}
            className="inline-flex items-center gap-2 self-end rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-200 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Enviar de novo
          </button>
        )}
        {versionMissing && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onRun((api) => api.retryTaskPublish?.(job.id) ?? Promise.resolve(null))}
            className="inline-flex items-center gap-2 self-end rounded-xl border border-white/[0.14] bg-[#1d1f24] px-4 py-2 text-xs font-semibold text-zinc-100 transition hover:bg-[#262930] disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Publicar a versão
          </button>
        )}
        {canContinue && (
          <button
            type="button"
            disabled={busy || publishing}
            onClick={() => onRun((api) => api.continueRoadmap?.(job.id) ?? Promise.resolve(null))}
            className="inline-flex items-center gap-2 self-end rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {publishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}
            {publishing ? "Aguardando o envio ao GitHub" : `Continuar para a etapa ${number}`}
          </button>
        )}
      </div>

      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className="mt-2.5 inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} />
        {open ? "Esconder etapas" : "Ver todas as etapas"}
      </button>
      {open && (
        <>
          <ol className="mt-2 space-y-1.5 text-xs">
            {roadmap.stages.map((stage, index) => (
              <li key={`${stage.title}:${stage.goal}`} className="flex items-start gap-2">
                {stage.done ? (
                  <CheckCircle2 aria-label="Feita" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
                ) : index === roadmap.current && active ? (
                  <Loader2 aria-label="Em andamento" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" />
                ) : (
                  <Circle aria-label="Pendente" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-600" />
                )}
                <span className={stage.done ? "text-zinc-400" : "text-zinc-200"}>
                  {index + 1}. {stage.title}
                  {stage.goal && <span className="text-zinc-500"> · {stage.goal}</span>}
                </span>
              </li>
            ))}
          </ol>
          {(!active || notSent) && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              {confirmingStop ? (
                <>
                  <span>O TunaBot vai esquecer esta lista. Os arquivos do projeto não mudam.</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onRun((api) => api.stopRoadmap?.(job.id) ?? Promise.resolve(null))}
                    className="rounded-lg border border-rose-400/30 px-2.5 py-1 text-rose-200 hover:bg-rose-500/10 disabled:opacity-50"
                  >
                    Encerrar lista
                  </button>
                  <button type="button" onClick={() => setConfirmingStop(false)} className="hover:text-zinc-200">
                    Cancelar
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setConfirmingStop(true)} className="hover:text-zinc-200">
                  Parar de acompanhar as etapas
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
