import {
  JOB_AUDIT_SEVERITY_LABELS,
  JOB_PULL_REQUEST_STATUS_LABELS,
  type JobAudit,
  type JobPullRequest,
  type JobPullRequestStatus,
  PROJECT_GIT_STRATEGY_LABELS,
  type ProjectGitStrategy,
} from "@openbot/contracts/ipc-job-work";
import { appReleaseFailed, type JobDetail } from "@openbot/contracts/ipc-jobs";
import {
  BookOpen,
  CheckCircle2,
  Circle,
  GitBranch,
  GitPullRequest,
  Loader2,
  RefreshCw,
  ScanSearch,
  Wrench,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import tunabotMascotUrl from "../assets/tunabot-icon.png";
import { resolveDesktopJobsApi } from "../lib/jobs-api";
import type { JobWorkRunner } from "./JobOnboardingForm";
import { type LinkOpener, MarkdownMessage } from "./MarkdownMessage";

const FLOW_LABELS = {
  onboarding: "Imersão técnica no projeto",
  audit: "Auditoria",
  knowledge: "Atualização da memória do projeto",
} as const;

const PR_TONE: Record<JobPullRequestStatus, string> = {
  awaiting_review: "bg-sky-500/15 text-sky-200",
  changes_requested: "bg-amber-500/15 text-amber-200",
  checks_failed: "bg-rose-500/15 text-rose-200",
  approved: "bg-teal-500/15 text-teal-200",
  merged: "bg-violet-500/20 text-violet-200",
  closed: "bg-zinc-500/20 text-zinc-300",
};

const SEVERITY_TONE: Record<string, string> = {
  critical: "bg-rose-600/25 text-rose-100",
  high: "bg-rose-500/15 text-rose-200",
  medium: "bg-amber-500/15 text-amber-200",
  low: "bg-sky-500/15 text-sky-200",
  info: "bg-zinc-500/20 text-zinc-300",
};

const CONFIDENCE_LABELS = { confirmed: "Confirmado", suspected: "Suspeita", disputed: "Contestado" } as const;

const STRATEGIES: ProjectGitStrategy[] = ["current_branch", "branch_push", "branch_pr", "local_only"];

const AUDITABLE = new Set(["completed", "approved", "awaiting_approval", "awaiting_plan_approval"]);

const CELEBRATED_KEY = "tunabot.celebratedPullRequests";

const buttonClass =
  "inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-medium text-zinc-100 transition hover:bg-white/[0.1] disabled:cursor-not-allowed disabled:opacity-50";

function readCelebrated(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CELEBRATED_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function Confetti({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onDone, 4200);
    return () => window.clearTimeout(timer);
  }, [onDone]);
  const pieces = useMemo(
    () =>
      Array.from({ length: 60 }, (_, index) => ({
        id: index,
        left: (index * 37) % 100,
        delay: (index % 12) * 0.12,
        color: ["#68e3eb", "#f472b6", "#facc15", "#a78bfa", "#34d399"][index % 5],
        balloon: index % 10 === 0,
      })),
    [],
  );
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-50 overflow-hidden motion-reduce:hidden">
      <style>{`@keyframes tb-fall{from{transform:translateY(-10vh) rotate(0)}to{transform:translateY(110vh) rotate(540deg)}}@keyframes tb-rise{from{transform:translateY(110vh)}to{transform:translateY(-20vh)}}`}</style>
      {pieces.map((piece) =>
        piece.balloon ? (
          <span
            key={piece.id}
            className="absolute bottom-0 text-3xl"
            style={{ left: `${piece.left}%`, animation: `tb-rise 4s ${piece.delay}s ease-out both` }}
          >
            🎈
          </span>
        ) : (
          <span
            key={piece.id}
            className="absolute top-0 h-3 w-1.5 rounded-sm"
            style={{
              left: `${piece.left}%`,
              background: piece.color,
              animation: `tb-fall 3.4s ${piece.delay}s linear both`,
            }}
          />
        ),
      )}
    </div>
  );
}

function PullRequestCard({
  pull,
  busy,
  onRun,
  onOpenLink,
}: {
  pull: JobPullRequest;
  busy: boolean;
  onRun: JobWorkRunner;
  onOpenLink: LinkOpener;
}) {
  const needsWork = pull.status === "changes_requested" || pull.status === "checks_failed";
  return (
    <div className="rounded-xl border border-white/[0.07] bg-[#111214] p-3 text-[11px] text-zinc-300">
      <div className="flex flex-wrap items-center gap-2">
        <GitPullRequest className="h-3.5 w-3.5 text-zinc-400" />
        <button
          type="button"
          onClick={() => void onOpenLink(pull.url)}
          className="font-medium text-zinc-100 underline-offset-2 hover:underline"
        >
          #{pull.number} {pull.title}
        </button>
        <span className={`rounded-full px-2 py-0.5 font-medium ${PR_TONE[pull.status]}`}>
          {JOB_PULL_REQUEST_STATUS_LABELS[pull.status]}
        </span>
      </div>
      <p className="mt-1 text-zinc-500">
        {pull.headBranch} → {pull.baseBranch}
        {pull.checks.passed + pull.checks.failed + pull.checks.pending > 0 &&
          ` · CI: ${pull.checks.passed} ok, ${pull.checks.failed} com falha, ${pull.checks.pending} rodando`}
        {pull.lastSyncedAt && ` · verificado ${new Date(pull.lastSyncedAt).toLocaleString("pt-BR")}`}
      </p>
      {pull.syncError && <p className="mt-1 text-amber-300">{pull.syncError}</p>}
      {needsWork && (
        <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-500/[0.06] p-2">
          <img
            src={tunabotMascotUrl}
            alt="TunaBot desapontado"
            className="h-9 w-9 rounded-full opacity-80 grayscale-[40%]"
          />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-amber-100">
              {pull.status === "checks_failed"
                ? "O CI falhou neste pull request."
                : "Pediram alterações no pull request."}
            </p>
            <ul className="mt-1 space-y-1">
              {pull.feedback.slice(0, 4).map((item) => (
                <li key={item.id} className="text-zinc-300">
                  <span className="text-zinc-500">{item.author}</span>
                  {item.path && (
                    <code className="ml-1 text-zinc-400">
                      {item.path}
                      {item.line ? `:${item.line}` : ""}
                    </code>
                  )}
                  : {item.body.slice(0, 220)}
                </li>
              ))}
              {pull.feedback.length > 4 && <li className="text-zinc-500">+{pull.feedback.length - 4} itens</li>}
            </ul>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onRun(
                  (api) =>
                    api.resolvePullRequestFeedback?.({ jobId: pull.jobId, pullId: pull.id }) ?? Promise.resolve(null),
                )
              }
              className={`${buttonClass} mt-2`}
            >
              <Wrench className="h-3 w-3" />
              Resolver feedback do PR
            </button>
          </div>
        </div>
      )}
      {pull.status === "approved" && (
        <p className="mt-1.5 text-teal-200">Aprovado. O merge ainda não foi feito: ele fica com a equipe.</p>
      )}
      {pull.status === "merged" && (
        <p className="mt-1.5 text-violet-200">Merge feito. Esta branch não será mais usada.</p>
      )}
      {pull.status === "closed" && <p className="mt-1.5 text-zinc-400">Fechado sem merge.</p>}
    </div>
  );
}

function AuditReport({
  audit,
  busy,
  canFix,
  onRun,
}: {
  audit: JobAudit;
  busy: boolean;
  canFix: boolean;
  onRun: JobWorkRunner;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const report = audit.report;
  if (audit.status === "failed") return <p className="text-[11px] text-rose-300">A auditoria falhou: {audit.error}</p>;
  if (audit.status === "cancelled") return <p className="text-[11px] text-zinc-500">Auditoria cancelada.</p>;
  if (!report) return null;
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div className="space-y-2 text-[11px] text-zinc-300">
      <p className="text-zinc-500">
        {audit.scope === "project" ? "Projeto inteiro" : `Alterações desde ${audit.baseRef ?? "a base"}`} ·{" "}
        {new Date(audit.createdAt).toLocaleString("pt-BR")}
      </p>
      <MarkdownMessage text={report.summary} />
      {report.coverage && <p className="text-zinc-400">Cobertura: {report.coverage}</p>}
      {report.limitations && <p className="text-zinc-400">Limites: {report.limitations}</p>}
      {report.findings.length === 0 ? (
        <p className="text-zinc-400">
          Nenhum problema encontrado dentro da cobertura acima. Isso não garante que o código esteja livre de falhas.
        </p>
      ) : (
        <ul className="space-y-2">
          {report.findings.map((finding) => (
            <li key={finding.id} className="rounded-lg border border-white/[0.07] bg-[#0d0e10] p-2.5">
              <div className="flex items-start gap-2">
                {canFix && (
                  <input
                    type="checkbox"
                    aria-label={`Corrigir: ${finding.title}`}
                    checked={selected.has(finding.id)}
                    onChange={() => toggle(finding.id)}
                    className="mt-0.5"
                  />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 font-medium ${SEVERITY_TONE[finding.severity] ?? SEVERITY_TONE.info}`}
                    >
                      {JOB_AUDIT_SEVERITY_LABELS[finding.severity]}
                    </span>
                    <span className="text-zinc-500">{CONFIDENCE_LABELS[finding.confidence]}</span>
                    <span className="font-medium text-zinc-100">{finding.title}</span>
                  </span>
                  {finding.files.length > 0 && (
                    <code className="mt-1 block break-all text-zinc-400">
                      {finding.files.map((file) => (file.line ? `${file.path}:${file.line}` : file.path)).join(", ")}
                    </code>
                  )}
                  <span className="mt-1 block">Evidência: {finding.evidence}</span>
                  {finding.impact && <span className="block text-zinc-400">Impacto: {finding.impact}</span>}
                  {finding.verification && (
                    <span className="block text-zinc-400">Como verificar: {finding.verification}</span>
                  )}
                  {finding.recommendation && (
                    <span className="block text-zinc-400">Sugestão: {finding.recommendation}</span>
                  )}
                  {finding.contestNote && (
                    <span className="block text-zinc-500">Validação cruzada: {finding.contestNote}</span>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {report.unresolved.length > 0 && <p className="text-zinc-500">Em aberto: {report.unresolved.join(" · ")}</p>}
      {canFix && report.findings.length > 0 && (
        <button
          type="button"
          disabled={busy || selected.size === 0}
          onClick={() =>
            onRun(
              (api) =>
                api.fixAuditFindings?.({ jobId: audit.jobId, auditId: audit.id, findingIds: [...selected] }) ??
                Promise.resolve(null),
            )
          }
          className={buttonClass}
        >
          <Wrench className="h-3 w-3" />
          Corrigir problemas encontrados ({selected.size})
        </button>
      )}
    </div>
  );
}

export function JobWorkPanel({
  detail,
  busy,
  onRun,
  onOpenLink,
}: {
  detail: JobDetail;
  busy: boolean;
  onRun: JobWorkRunner;
  onOpenLink: LinkOpener;
}) {
  const { job, work } = detail;
  const [owner, setOwner] = useState<"own" | "collaborative" | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  const [policyDraft, setPolicyDraft] = useState<{ strategy: ProjectGitStrategy; base: string } | null>(null);
  const mergedIds = (work?.pullRequests ?? [])
    .filter((pull) => pull.status === "merged" && pull.celebratedAt)
    .map((pull) => pull.id)
    .join(",");
  useEffect(() => {
    if (!mergedIds) return;
    const seen = readCelebrated();
    const fresh = mergedIds.split(",").filter((id) => !seen.includes(id));
    if (fresh.length === 0) return;
    window.localStorage.setItem(CELEBRATED_KEY, JSON.stringify([...seen, ...fresh].slice(-200)));
    setCelebrate(true);
  }, [mergedIds]);

  if (!work) return null;
  const isOnboarding = job.jobKind === "onboarding";
  const isMaintenance = job.jobKind === "maintenance";
  const flow = work.flow;

  const running = job.status === "running" || Boolean(flow);
  const canAudit = isMaintenance && AUDITABLE.has(job.status) && !flow && Boolean(job.projectPath);
  const usesBranches =
    work.policy !== null && work.policy.strategy !== "current_branch" && work.policy.strategy !== "local_only";
  const collaborative = (work.policy?.ownership ?? owner) === "collaborative";
  const activePulls = work.pullRequests.filter((pull) => pull.status !== "merged" && pull.status !== "closed");
  const pastPulls = work.pullRequests.filter((pull) => pull.status === "merged" || pull.status === "closed").slice(-3);

  return (
    <section
      id="job-work"
      aria-label="Projeto e Git"
      className="space-y-3 rounded-2xl border border-white/[0.1] bg-[#17181c] p-4"
    >
      {celebrate && <Confetti onDone={() => setCelebrate(false)} />}

      {flow && (
        <div>
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-medium text-zinc-100">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-300" />
              {FLOW_LABELS[flow.kind]}
            </h3>
            {
              <button
                type="button"
                disabled={busy}
                onClick={() => onRun((api) => api.cancelAudit?.(job.id) ?? Promise.resolve(null))}
                className={buttonClass}
              >
                {flow.kind === "audit"
                  ? "Cancelar auditoria"
                  : flow.kind === "onboarding"
                    ? "Cancelar Onboarding"
                    : "Cancelar atualização"}
              </button>
            }
          </div>
          <ol className="mt-2 space-y-1 text-[11px]">
            {flow.phases.map((phase) => (
              <li key={phase.id} className="flex items-center gap-1.5 text-zinc-300">
                {phase.state === "done" ? (
                  <CheckCircle2 className="h-3 w-3 text-teal-300" />
                ) : phase.state === "running" ? (
                  <Loader2 className="h-3 w-3 animate-spin text-violet-300" />
                ) : (
                  <Circle className="h-3 w-3 text-zinc-600" />
                )}
                <span className={phase.state === "pending" ? "text-zinc-500" : ""}>{phase.label}</span>
              </li>
            ))}
          </ol>
          <p className="mt-1.5 text-[11px] text-zinc-500">Somente leitura: nenhum arquivo do projeto é alterado.</p>
        </div>
      )}

      {isOnboarding && work.knowledge && !flow && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-medium text-zinc-100">
              <BookOpen className="h-3.5 w-3.5 text-violet-300" />
              Relatório de onboarding
            </h3>
            <button
              type="button"
              disabled={busy}
              onClick={() => onRun((api) => api.openMaintenanceFromOnboarding?.(job.id) ?? Promise.resolve(null))}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#f3f4f6] px-3 py-1.5 text-[11px] font-semibold text-[#111214] hover:bg-white disabled:opacity-50"
            >
              <Wrench className="h-3 w-3" />
              {work.maintenanceJobId ? "Ir para o projeto de manutenção" : "Abrir projeto de manutenção"}
            </button>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">
            Revisão analisada: {work.knowledge.commitSha?.slice(0, 10) ?? "sem Git"} ·{" "}
            {new Date(work.knowledge.updatedAt).toLocaleString("pt-BR")}
          </p>
          <div className="mt-2 space-y-1.5">
            {work.knowledge.sections.map((section, index) => (
              <details
                key={section.id}
                open={index === 0}
                className="rounded-lg border border-white/[0.07] bg-[#111214] px-3 py-2"
              >
                <summary className="cursor-pointer text-[12px] font-medium text-zinc-200">{section.title}</summary>
                <div className="mt-2 text-[12px] text-zinc-300">
                  <MarkdownMessage text={section.markdown} onOpenLink={onOpenLink} />
                </div>
              </details>
            ))}
          </div>
        </div>
      )}

      {isMaintenance && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-medium text-zinc-100">
              <GitBranch className="h-3.5 w-3.5 text-teal-300" />
              Git do projeto
            </h3>
            {!policyDraft && (
              <button
                type="button"
                disabled={busy || running}
                onClick={() =>
                  setPolicyDraft({
                    strategy: work.policy?.strategy ?? "local_only",
                    base: work.policy?.baseBranch ?? "",
                  })
                }
                className={buttonClass}
              >
                Alterar
              </button>
            )}
          </div>
          <p className="text-[11px] text-zinc-300">
            {!work.policy ? "Política ainda não definida" : collaborative ? "Projeto colaborativo" : "Projeto próprio"}{" "}
            ·{" "}
            {work.policy
              ? PROJECT_GIT_STRATEGY_LABELS[work.policy.strategy]
              : "Confirme a propriedade e configure o Git antes de iniciar uma tarefa."}
            {work.policy?.baseBranch && ` · base ${work.policy?.baseBranch}`}
            {work.policy?.repoFullName && ` · ${work.policy?.repoFullName}`}
          </p>
          {collaborative && (
            <p className="text-[11px] text-zinc-500">
              Cada tarefa ganha uma branch e um pull request. Sem escrita direta na base e sem merge automático.
            </p>
          )}
          {policyDraft && (
            <div className="flex flex-wrap items-end gap-2">
              {!work.policy && (
                <select
                  aria-label="Propriedade do projeto"
                  className={buttonClass}
                  value={owner ?? ""}
                  onChange={(e) => {
                    const value = e.target.value;
                    setOwner(value === "own" || value === "collaborative" ? value : null);
                    setConfirmed(false);
                    setPolicyDraft({
                      ...policyDraft,
                      strategy: value === "collaborative" ? "branch_pr" : "local_only",
                    });
                  }}
                >
                  <option value="">Escolha a propriedade</option>
                  <option value="own">Próprio</option>
                  <option value="collaborative">Colaborativo / externo</option>
                </select>
              )}
              {!work.policy && collaborative && (
                <label>
                  <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Uso de
                  IA autorizado pela equipe
                </label>
              )}
              <select
                disabled={collaborative}
                aria-label="Estratégia de branches"
                value={policyDraft.strategy}
                onChange={(event) => {
                  const next = STRATEGIES.find((item) => item === event.target.value);
                  if (next) setPolicyDraft({ ...policyDraft, strategy: next });
                }}
                className="h-8 rounded-lg border border-white/[0.09] bg-[#111214] px-2 text-[11px] text-zinc-100"
              >
                {STRATEGIES.map((item) => (
                  <option key={item} value={item}>
                    {PROJECT_GIT_STRATEGY_LABELS[item]}
                  </option>
                ))}
              </select>
              <input
                aria-label="Branch base"
                value={policyDraft.base}
                onChange={(event) => setPolicyDraft({ ...policyDraft, base: event.target.value })}
                placeholder="branch base"
                className="h-8 w-32 rounded-lg border border-white/[0.09] bg-[#111214] px-2 text-[11px] text-zinc-100"
              />
              <button
                type="button"
                disabled={busy || (!work.policy && (!owner || (collaborative && !confirmed)))}
                onClick={() => {
                  const draft = policyDraft;
                  setPolicyDraft(null);
                  onRun(
                    (api) =>
                      api.setProjectGitPolicy?.({
                        jobId: job.id,
                        ...(owner ? { ownership: owner, aiPolicyConfirmed: confirmed } : {}),
                        strategy: draft.strategy,
                        baseBranch: draft.base.trim() || null,
                      }) ?? Promise.resolve(null),
                  );
                }}
                className={buttonClass}
              >
                Salvar
              </button>
              <button type="button" onClick={() => setPolicyDraft(null)} className={buttonClass}>
                Cancelar
              </button>
            </div>
          )}
          {work.branch ? (
            <p className="text-[11px] text-zinc-300">
              Branch da tarefa: <code className="text-teal-200">{work.branch.branch}</code> (a partir de{" "}
              {work.branch.baseBranch})
            </p>
          ) : (
            usesBranches && (
              <p className="text-[11px] text-zinc-500">
                A próxima tarefa ganha uma branch nova logo depois que você aprovar o plano.
              </p>
            )
          )}
          {job.status === "approved" &&
            (job.githubPublishStatus === "failed" ||
              (job.githubPublishStatus === "published" && appReleaseFailed(detail))) && (
              <button
                type="button"
                disabled={busy || running}
                onClick={() => onRun((api) => api.retryTaskPublish?.(job.id) ?? Promise.resolve(null))}
                className={buttonClass}
              >
                <RefreshCw className="h-3 w-3" />
                Publicar novamente
              </button>
            )}
        </div>
      )}

      {isMaintenance && work.pullRequests.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-medium text-zinc-100">
              <GitPullRequest className="h-3.5 w-3.5 text-sky-300" />
              Pull requests
            </h3>
            <button
              type="button"
              disabled={busy}
              onClick={() => onRun((api) => api.syncPullRequests?.(job.id) ?? Promise.resolve(null))}
              className={buttonClass}
            >
              <RefreshCw className="h-3 w-3" />
              Verificar agora
            </button>
          </div>
          {[...activePulls, ...pastPulls].map((pull) => (
            <PullRequestCard key={pull.id} pull={pull} busy={busy || running} onRun={onRun} onOpenLink={onOpenLink} />
          ))}
        </div>
      )}

      {isMaintenance && work.branches.length > 0 && (
        <details>
          <summary>Tarefas, branches e PRs</summary>
          {work.branches.map((branch) => (
            <p key={branch.id} className="break-all text-xs">
              {branch.taskTitle} · {branch.branch} → {branch.baseBranch} · {branch.state}{" "}
              {work.pullRequests
                .filter((pr) => pr.branchId === branch.id)
                .map((pr) => "PR #" + pr.number)
                .join(", ")}
            </p>
          ))}
        </details>
      )}
      {isMaintenance && work.knowledge && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-3 text-[11px]">
          <span className="flex items-center gap-1.5 text-zinc-400">
            <BookOpen className="h-3.5 w-3.5" />
            Memória do projeto de {new Date(work.knowledge.updatedAt).toLocaleDateString("pt-BR")}
            {work.knowledge.stale ? (
              <span className="flex items-center gap-1 text-amber-300">
                <XCircle className="h-3 w-3" /> o código mudou desde então
              </span>
            ) : (
              <span className="text-teal-300">em dia</span>
            )}
          </span>
          <button
            type="button"
            disabled={busy || !canAudit}
            onClick={() => onRun((api) => api.refreshProjectKnowledge?.(job.id) ?? Promise.resolve(null))}
            className={buttonClass}
          >
            Atualizar memória
          </button>
        </div>
      )}
    </section>
  );
}

function compareFindings(previous: JobAudit, current: JobAudit) {
  function index(audit: JobAudit) {
    return new Map(
      (audit.report?.findings ?? []).map((item) => [
        JSON.stringify([item.category, item.title.trim().toLowerCase(), item.files.map((file) => file.path).sort()]),
        item.title,
      ]),
    );
  }
  const before = index(previous),
    after = index(current);
  return [
    ["Novos", [...after].filter(([key]) => !before.has(key)).map(([, title]) => title)],
    ["Persistentes", [...after].filter(([key]) => before.has(key)).map(([, title]) => title)],
    [
      "Possivelmente resolvidos (não reencontrados)",
      [...before].filter(([key]) => !after.has(key)).map(([, title]) => title),
    ],
  ] as const;
}

export function AuditMenu({
  detail,
  busy,
  onRun,
}: {
  detail: JobDetail;
  busy: boolean;
  onRun: JobWorkRunner | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { job, work } = detail;
  const [eligibility, setEligibility] = useState<import("@openbot/contracts/ipc-job-work").AuditEligibility | null>(
    null,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const audits = work?.audits ?? [];
  const audit = audits.find((item) => item.id === selected) ?? audits.at(-1);
  const comparable = audit
    ? audits.filter(
        (item) =>
          item.report &&
          item.scope === audit.scope &&
          item.baseRef === audit.baseRef &&
          item.branchId === audit.branchId,
      )
    : [];
  const previous = audit ? comparable[comparable.indexOf(audit) - 1] : undefined;
  const ready =
    !!onRun &&
    !!job.confirmedAt &&
    !!job.projectPath &&
    !!job.projectId &&
    !busy &&
    !work?.flow &&
    job.githubPublishStatus !== "publishing" &&
    AUDITABLE.has(job.status);
  const query = open && ready ? [job.id, job.updatedAt, refresh].join(":") : null;
  useEffect(() => {
    if (!query) return;
    let active = true;
    const api = resolveDesktopJobsApi();
    setEligibility(null);
    void api
      ?.auditEligibility?.(job.id)
      .then((result) => {
        if (active) setEligibility(result);
      })
      .catch(() => {
        if (active)
          setEligibility({
            project: true,
            available: false,
            local: 0,
            commits: 0,
            untracked: 0,
            reason: "Falha na consulta Git. Atualize para tentar novamente.",
          });
      });
    return () => {
      active = false;
    };
  }, [query, job.id]);
  function run(scope: "project" | "changes") {
    setSelected(null);
    onRun?.((api) => api.startAudit?.({ jobId: job.id, scope }) ?? Promise.resolve(null));
  }
  return (
    <>
      <button
        type="button"
        className={buttonClass}
        onClick={() => {
          setEligibility(null);
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <ScanSearch className="h-4 w-4" />
        Auditar
      </button>
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        aria-label="Auditar projeto"
        className="m-auto max-h-[85vh] w-[min(680px,92vw)] overflow-auto rounded-xl border border-white/15 bg-[#17181c] p-5 text-sm text-zinc-100 backdrop:bg-black/60"
      >
        <header className="mb-4 flex items-center justify-between">
          <strong>Auditar · {job.projectName}</strong>
          <button type="button" className={buttonClass} onClick={() => dialog.current?.close()}>
            Fechar
          </button>
        </header>
        {work?.flow ? (
          <div>
            {FLOW_LABELS[work.flow.kind]}
            <ol>
              {work.flow.phases.map((p) => (
                <li key={p.id}>
                  {p.state === "done" ? "✓" : p.state === "running" ? "→" : "·"} {p.label}
                </li>
              ))}
            </ol>
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => onRun?.((api) => api.cancelAudit?.(job.id) ?? Promise.resolve(null))}
            >
              Cancelar análise
            </button>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={buttonClass} disabled={!ready} onClick={() => run("project")}>
                Projeto completo
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={!ready || !eligibility?.available}
                onClick={() => run("changes")}
              >
                Alterações da tarefa/branch
              </button>
              <button type="button" className={buttonClass} onClick={() => setRefresh((n) => n + 1)}>
                Atualizar diff
              </button>
            </div>
            <p className="mt-3 text-xs text-zinc-400">
              Projeto completo analisa uma cópia da pasta do projeto com as mudanças locais. Alterações compara a pasta
              da tarefa ou a branch atual com a base e inclui arquivos novos.
            </p>
            <p className="my-3 text-xs text-zinc-400">
              {!ready
                ? "Aguarde o término da etapa ou publicação."
                : eligibility
                  ? [
                      eligibility.commits + " commits",
                      eligibility.local + " alterações locais",
                      eligibility.untracked + " não rastreados",
                      eligibility.reason,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Consultando Git…"}
            </p>
          </>
        )}
        <h3 className="mt-4">Histórico de relatórios</h3>
        {!audit ? (
          <p>Nenhuma auditoria.</p>
        ) : (
          <>
            <select
              className="my-3 w-full bg-zinc-900 p-2"
              aria-label="Relatório"
              value={audit.id}
              onChange={(e) => setSelected(e.target.value)}
            >
              {[...audits].reverse().map((a) => (
                <option key={a.id} value={a.id}>
                  {new Date(a.createdAt).toLocaleString("pt-BR")} ·{" "}
                  {a.scope === "project" ? "Projeto completo" : "Alterações"} · {a.headSha?.slice(0, 8)} · {a.status}
                </option>
              ))}
            </select>
            {previous &&
              compareFindings(previous, audit).map(([label, names]) => (
                <details key={label}>
                  <summary>
                    {label} ({names.length})
                  </summary>
                  {names.join(" · ")}
                </details>
              ))}
            {onRun && (
              <AuditReport
                key={audit.id}
                audit={audit}
                busy={busy}
                onRun={onRun}
                canFix={
                  ready &&
                  audit.status === "completed" &&
                  comparable.at(-1)?.id === audit.id &&
                  (audit.scope === "project" || audit.branchId === (work?.branch?.id ?? null)) &&
                  (job.status === "approved" ||
                    job.status === "completed" ||
                    (job.status === "awaiting_approval" && audit.scope === "changes"))
                }
              />
            )}
          </>
        )}
      </dialog>
    </>
  );
}
