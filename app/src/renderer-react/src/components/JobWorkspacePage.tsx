import type {
  JobDetail,
  JobExecutionMode,
  JobRoleAssignments,
  JobStageId,
  JobTimelineEventKind,
  ReactBotUpdateState,
} from "@openbot/contracts/ipc-jobs";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  FileCode2,
  FolderOpen,
  Globe,
  Lock,
  PauseCircle,
  Play,
  Plus,
  RotateCcw,
  Settings,
  ShieldCheck,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { GitHubConnectorRepository, GitHubConnectorStatus } from "../lib/github-api";
import { actorForStage, PIPELINE_STAGES, providerLabel, STATUS_META, stageLabel } from "../lib/stage-meta";
import { AgentAvatar } from "./AgentAvatar";
import { AgentRoleConfig, findUnavailableAssignedRoles } from "./AgentRoleConfig";
import { DeleteJobDialog } from "./DeleteJobDialog";
import { GitHubMark, GitHubRepoPicker } from "./GitHubRepoPicker";
import { TimelineItem } from "./TimelineItem";
import { UpdateHeaderControl } from "./UpdateHeaderControl";

type TimelineFilter = "all" | "conversation" | "actions" | "files" | "tests" | "review" | "approvals";

interface JobWorkspacePageProps {
  detail: JobDetail;
  githubStatus: GitHubConnectorStatus;
  githubRepositories: GitHubConnectorRepository[];
  githubBusy: boolean;
  updateState?: ReactBotUpdateState | null;
  busy: boolean;
  onBack: () => void;
  onPickFolder: () => void;
  onSendMessage: (text: string) => void;
  onChangeRoles: (roleAssignments: JobRoleAssignments) => void;
  onChangeGitHubRepo: (repoFullName: string | null, repoPrivate: boolean | null) => void;
  onRefreshGitHubRepos: () => void;
  onConfirmStart: (input: {
    taskDescription: string;
    folderPath: string;
    executionMode: JobExecutionMode;
    roleAssignments: JobRoleAssignments;
    githubRepoFullName?: string | null;
    githubRepoPrivate?: boolean | null;
  }) => void;
  onResume: () => void;
  onDecideApproval: (input: {
    approved: boolean;
    note?: string;
    publishToGitHub?: boolean;
    githubRepoFullName?: string | null;
    githubRepoPrivate?: boolean | null;
  }) => void;
  onChangeMode: (mode: JobExecutionMode) => void;
  onOpenProviders: () => void;
  onInstallUpdate?: () => void;
  onDeleteJob: () => void;
}

const FILTER_OPTIONS: ReadonlyArray<{ id: TimelineFilter; label: string }> = [
  { id: "all", label: "Tudo" },
  { id: "conversation", label: "Conversa" },
  { id: "actions", label: "Ações" },
  { id: "files", label: "Arquivos" },
  { id: "tests", label: "Testes" },
  { id: "review", label: "Revisão" },
  { id: "approvals", label: "Aprovações" },
];

export function JobWorkspacePage({
  detail,
  githubStatus,
  githubRepositories,
  githubBusy,
  updateState = null,
  busy,
  onBack,
  onPickFolder,
  onSendMessage,
  onChangeRoles,
  onChangeGitHubRepo,
  onRefreshGitHubRepos,
  onConfirmStart,
  onResume,
  onDecideApproval,
  onChangeMode,
  onOpenProviders,
  onInstallUpdate,
  onDeleteJob,
}: JobWorkspacePageProps) {
  const { job, stageRuns, timeline, changedFiles, testResults, reviews, approvals, providerStatus } = detail;
  const [composerText, setComposerText] = useState("");
  const [draftTaskInput, setDraftTaskInput] = useState(job.draftTask || job.taskDescription);
  const [approvalNote, setApprovalNote] = useState("");
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    setDraftTaskInput(job.draftTask || job.taskDescription);
  }, [job.draftTask, job.taskDescription]);

  const statusMeta = STATUS_META[job.status];
  const isPreStart = job.status === "awaiting_intake" || job.status === "awaiting_confirmation";
  const isInterrupted = job.status === "paused_interrupted" || job.status === "failed";
  const isAwaitingApproval = job.status === "awaiting_approval";
  const selectedFolder = job.draftFolderPath ?? job.projectPath ?? "";
  const unavailableRoles = findUnavailableAssignedRoles(job.roleAssignments, providerStatus);
  const canConfirm =
    isPreStart &&
    draftTaskInput.trim().length > 0 &&
    selectedFolder.trim().length > 0 &&
    unavailableRoles.length === 0 &&
    !busy;

  const filteredTimeline = timeline.filter((event) => matchesFilter(event.kind, filter));
  const pendingApproval = approvals.find((entry) => entry.status === "pending") ?? null;
  const coordinatorLabel = providerLabel(job.roleAssignments.plan);

  function stageState(stageId: JobStageId): "done" | "active" | "interrupted" | "pending" {
    if (job.status === "approved") return "done";
    if (stageId === "user_approval") {
      if (job.status === "awaiting_approval") return "active";
      return "pending";
    }
    if ((job.status === "paused_interrupted" || job.status === "failed") && job.interruptedStage === stageId) {
      return "interrupted";
    }
    if (job.status === "running" && job.currentStage === stageId) return "active";
    const completed = stageRuns.some((run) => run.stage === stageId && run.status === "completed");
    return completed ? "done" : "pending";
  }

  function handleSend(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = composerText.trim();
    if (!trimmed || busy) return;
    onSendMessage(trimmed);
    setComposerText("");
  }

  return (
    <div className="flex h-full flex-col bg-[#111214]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-[#131417] px-5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            data-testid="back-to-home-button"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1a1c20] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#23262c]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Projetos
          </button>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.06] px-2 py-0.5 text-xs font-medium text-blue-300">
                <FolderOpen className="h-3.5 w-3.5" />
                {job.projectName ?? "Pasta pendente"}
              </span>
              <span
                data-testid="job-status-badge"
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusMeta.badgeClass}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                {statusMeta.label}
              </span>
              <span className="rounded-md bg-white/[0.05] px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                Rodada {job.revisionRound}/{job.maxRevisionRounds}
              </span>
              {job.githubRepoFullName && (
                <span
                  data-testid="job-github-badge"
                  className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-zinc-200"
                >
                  <GitHubMark className="h-3 w-3 text-zinc-300" />
                  {job.githubRepoFullName}
                  {job.githubRepoPrivate === true && <Lock className="h-2.5 w-2.5 text-amber-300" />}
                  {job.githubRepoPrivate === false && <Globe className="h-2.5 w-2.5 text-emerald-300" />}
                </span>
              )}
              {job.githubPublishStatus === "publishing" && (
                <span className="rounded-full border border-blue-400/30 bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-medium text-blue-200">
                  Publicando no GitHub...
                </span>
              )}
              {job.githubPublishStatus === "published" && (
                <span
                  data-testid="job-github-published-badge"
                  className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200"
                >
                  Publicado no GitHub
                </span>
              )}
              {job.githubPublishStatus === "failed" && (
                <span className="rounded-full border border-rose-400/30 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-200">
                  Falha ao publicar no GitHub
                </span>
              )}
            </div>
            <h1 className="mt-1 truncate text-sm font-semibold text-zinc-100">{job.title}</h1>
            {selectedFolder && (
              <p className="truncate font-mono text-[11px] text-zinc-500" title={selectedFolder}>
                {selectedFolder}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onInstallUpdate && <UpdateHeaderControl updateState={updateState} onInstallUpdate={onInstallUpdate} />}

          <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#191a1e] p-0.5 text-xs">
            <button
              type="button"
              disabled={busy || job.status === "running"}
              onClick={() => onChangeMode("local_sandbox")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                job.executionMode === "local_sandbox"
                  ? "bg-white/[0.12] text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Sandbox local
            </button>
            <button
              type="button"
              disabled={busy || job.status === "running"}
              onClick={() => onChangeMode("openbot_live")}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                job.executionMode === "openbot_live"
                  ? "bg-blue-500/20 text-blue-200"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              OpenBot real
            </button>
          </div>

          {isInterrupted && (
            <button
              type="button"
              onClick={onResume}
              disabled={busy || unavailableRoles.length > 0}
              data-testid="resume-job-button"
              className="inline-flex items-center gap-1.5 rounded-lg bg-orange-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-orange-300 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retomar de onde parou
            </button>
          )}

          <button
            type="button"
            onClick={onOpenProviders}
            data-testid="job-header-settings-button"
            title="Configurações (GitHub, GPT, Claude, Antigravity, Avatares e Som)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#191a1e] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#23262c]"
          >
            <Settings className="h-3.5 w-3.5 text-zinc-400" />
            Configurações
          </button>

          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            disabled={busy}
            title="Excluir este trabalho"
            className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#191a1e] p-2 text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      <section className="border-b border-white/[0.07] bg-[#121316] px-5 py-2.5">
        <ol className="grid grid-cols-2 gap-2 md:grid-cols-5">
          {PIPELINE_STAGES.map((stage) => {
            const state = stageState(stage.id);
            const actor = actorForStage(stage.id, job.roleAssignments);
            const assignedLabel = providerLabel(actor);
            return (
              <li
                key={stage.id}
                data-testid={`stage-pill-${stage.id}`}
                data-state={state}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-xs transition ${
                  state === "done"
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
                    : state === "active"
                      ? "border-blue-400/35 bg-blue-500/12 text-zinc-100"
                      : state === "interrupted"
                        ? "border-orange-400/35 bg-orange-500/12 text-orange-200"
                        : "border-white/[0.06] bg-[#16171b] text-zinc-400"
                }`}
              >
                {state === "done" ? (
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                ) : (
                  <AgentAvatar
                    agent={actor}
                    size={26}
                    mood={
                      state === "active"
                        ? stage.id === "user_approval"
                          ? "waiting"
                          : "working"
                        : stage.id !== "user_approval"
                          ? "sleeping"
                          : "idle"
                    }
                    className={state === "pending" ? "opacity-75" : ""}
                  />
                )}
                <div className="min-w-0">
                  <div className="truncate font-medium">{stage.shortLabel}</div>
                  <div className="truncate text-[10px] opacity-80">
                    {state === "active"
                      ? stage.id === "user_approval"
                        ? "Sua vez de aprovar"
                        : `${assignedLabel} · trabalhando...`
                      : state === "pending" && stage.id !== "user_approval"
                        ? `${assignedLabel} · Zzz`
                        : assignedLabel}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-[1fr_320px]">
        <div className="flex min-h-0 flex-col">
          <div className="flex-1 overflow-y-auto px-5 py-5">
            <div className="mx-auto max-w-3xl space-y-4">
              {isPreStart && (
                <section
                  data-testid="intake-confirmation-panel"
                  className="rounded-2xl border border-white/[0.1] bg-[#17181c] p-5"
                >
                  <div className="flex items-center gap-3">
                    <AgentAvatar agent={job.roleAssignments.plan} size={32} />
                    <div>
                      <h2 className="text-sm font-medium text-zinc-100">
                        Confirme tarefa, pasta e agentes antes de iniciar
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Coordenação atual: {coordinatorLabel}. O fluxo permanece pausado até sua confirmação explícita.
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 space-y-4">
                    <div>
                      <label htmlFor="job-task-input" className="block text-xs font-medium text-zinc-300">
                        1. O que você precisa fazer neste trabalho
                      </label>
                      <textarea
                        id="job-task-input"
                        data-testid="intake-task-input"
                        rows={3}
                        value={draftTaskInput}
                        onChange={(event) => setDraftTaskInput(event.target.value)}
                        placeholder="Descreva a tarefa (ou responda no chat abaixo)"
                        className="mt-1.5 w-full rounded-xl border border-white/[0.09] bg-[#111214] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
                      />
                    </div>

                    <div>
                      <span className="block text-xs font-medium text-zinc-300">2. Pasta local do projeto</span>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={onPickFolder}
                          disabled={busy}
                          data-testid="pick-folder-button"
                          className="inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#202228] px-3.5 py-2 text-xs font-medium text-zinc-100 transition hover:bg-[#282b33]"
                        >
                          <FolderOpen className="h-4 w-4 text-blue-300" />
                          {selectedFolder ? "Trocar pasta do sistema" : "Escolher pasta do sistema"}
                        </button>
                        <span
                          data-testid="selected-folder-path"
                          className="min-w-0 flex-1 truncate rounded-xl border border-white/[0.07] bg-[#111214] px-3 py-2 font-mono text-xs text-zinc-300"
                        >
                          {selectedFolder || "Nenhuma pasta selecionada"}
                        </span>
                      </div>
                    </div>

                    <div>
                      <span className="block text-xs font-medium text-zinc-300">
                        3. Repositório GitHub (opcional — público ou privado)
                      </span>
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        Se você escolher um repositório, ao final do trabalho o agente perguntará se deve subir as
                        atualizações com autonomia para escolher a estratégia mais segura.
                      </p>
                      <div className="mt-1.5">
                        <GitHubRepoPicker
                          value={job.githubRepoFullName}
                          valuePrivate={job.githubRepoPrivate}
                          githubStatus={githubStatus}
                          repositories={githubRepositories}
                          loadingRepos={githubBusy}
                          disabled={busy}
                          testId="job-intake-github-picker"
                          onSelect={onChangeGitHubRepo}
                          onRefreshRepos={onRefreshGitHubRepos}
                          onOpenGitHubSettings={onOpenProviders}
                        />
                      </div>
                    </div>

                    <div className="border-t border-white/[0.07] pt-3">
                      <AgentRoleConfig
                        title="4. Agentes escolhidos para este trabalho"
                        subtitle="Esta escolha fica salva neste trabalho e não é afetada por mudanças futuras no padrão."
                        assignments={job.roleAssignments}
                        providers={providerStatus}
                        disabled={busy}
                        compact
                        testIdPrefix="job-role-select"
                        onChange={onChangeRoles}
                      />
                    </div>

                    {unavailableRoles.length > 0 && (
                      <div
                        data-testid="unavailable-provider-warning"
                        className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-950/30 p-3.5 text-xs text-rose-200"
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                          <div>
                            <div className="font-medium">
                              Início bloqueado: há provedor(es) escolhido(s) indisponível(is)
                            </div>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-rose-200/90">
                              {unavailableRoles.map((problem) => (
                                <li key={problem.role}>
                                  {problem.roleTitle}: {problem.providerLabel} ({problem.reason})
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={onOpenProviders}
                          className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/25"
                        >
                          Resolver provedores
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
                    <p className="text-xs text-zinc-400">
                      {unavailableRoles.length > 0
                        ? "Troque o provedor indisponível ou conecte a conta para liberar o início."
                        : canConfirm
                          ? "Tudo conferido. Confirme para iniciar a sequência com os agentes escolhidos."
                          : "Informe a tarefa e escolha a pasta para liberar o botão de início."}
                    </p>
                    <button
                      type="button"
                      disabled={!canConfirm}
                      data-testid="confirm-start-button"
                      onClick={() =>
                        onConfirmStart({
                          taskDescription: draftTaskInput.trim(),
                          folderPath: selectedFolder,
                          executionMode: job.executionMode,
                          roleAssignments: job.roleAssignments,
                          githubRepoFullName: job.githubRepoFullName,
                          githubRepoPrivate: job.githubRepoPrivate,
                        })
                      }
                      className="inline-flex items-center gap-2 rounded-xl bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#111214] transition hover:bg-white disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-zinc-500"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Confirmar tarefa e pasta para iniciar
                    </button>
                  </div>
                </section>
              )}

              {isInterrupted && (
                <section
                  data-testid="interrupted-resume-panel"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-orange-400/30 bg-[#1b1612] p-4"
                >
                  <div className="flex items-start gap-3">
                    <PauseCircle className="mt-0.5 h-5 w-5 shrink-0 text-orange-300" />
                    <div>
                      <h2 className="text-sm font-medium text-orange-200">
                        Trabalho pausado em {stageLabel(job.interruptedStage ?? job.currentStage)}
                      </h2>
                      <p className="mt-0.5 text-xs text-zinc-300">
                        Todo o histórico e os agentes escolhidos estão salvos em disco. Retome exatamente desta etapa.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onResume}
                    disabled={busy || unavailableRoles.length > 0}
                    className="inline-flex items-center gap-2 rounded-xl bg-orange-400 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-orange-300 disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retomar trabalho
                  </button>
                </section>
              )}

              {isAwaitingApproval && pendingApproval && (
                <section
                  data-testid="final-approval-panel"
                  className="rounded-2xl border border-teal-400/30 bg-[#141c1b] p-5"
                >
                  <div className="flex items-center gap-2.5 text-teal-200">
                    <CheckCircle2 className="h-5 w-5" />
                    <h2 className="text-sm font-medium">{pendingApproval.title}</h2>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-zinc-200">
                    {pendingApproval.summary}
                  </p>

                  <div className="mt-3 rounded-xl border border-white/[0.08] bg-[#111214]/90 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                        <GitHubMark className="h-3.5 w-3.5" />
                        Publicação no GitHub após aprovação
                      </span>
                      <span className="text-[11px] text-zinc-400">
                        O agente escolhe a forma mais segura de subir sem quebrar o repositório
                      </span>
                    </div>
                    <div className="mt-2">
                      <GitHubRepoPicker
                        value={job.githubRepoFullName}
                        valuePrivate={job.githubRepoPrivate}
                        githubStatus={githubStatus}
                        repositories={githubRepositories}
                        loadingRepos={githubBusy}
                        disabled={busy}
                        testId="approval-github-picker"
                        onSelect={onChangeGitHubRepo}
                        onRefreshRepos={onRefreshGitHubRepos}
                        onOpenGitHubSettings={onOpenProviders}
                      />
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    data-testid="approval-note-input"
                    value={approvalNote}
                    onChange={(event) => setApprovalNote(event.target.value)}
                    placeholder="Observação opcional ou ajuste desejado"
                    className="mt-3 w-full rounded-xl border border-white/[0.1] bg-[#111214] px-3.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-teal-400 focus:outline-none"
                  />

                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      data-testid="request-changes-button"
                      onClick={() => {
                        onDecideApproval({ approved: false, note: approvalNote.trim() || undefined });
                        setApprovalNote("");
                      }}
                      className="rounded-xl border border-white/[0.12] bg-[#1d1f24] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#262930] disabled:opacity-50"
                    >
                      Solicitar ajustes
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      data-testid="approve-final-button"
                      onClick={() => {
                        onDecideApproval({
                          approved: true,
                          note: approvalNote.trim() || undefined,
                          publishToGitHub: false,
                        });
                        setApprovalNote("");
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                        job.githubRepoFullName
                          ? "border border-white/[0.14] bg-[#1d1f24] text-zinc-100 hover:bg-[#262930]"
                          : "bg-[#f3f4f6] text-[#111214] hover:bg-white"
                      }`}
                    >
                      <Check className="h-4 w-4" />
                      {job.githubRepoFullName ? "Aprovar apenas localmente" : "Aprovar resultado"}
                    </button>
                    {job.githubRepoFullName && (
                      <button
                        type="button"
                        disabled={busy}
                        data-testid="approve-and-publish-button"
                        onClick={() => {
                          onDecideApproval({
                            approved: true,
                            note: approvalNote.trim() || undefined,
                            publishToGitHub: true,
                            githubRepoFullName: job.githubRepoFullName,
                            githubRepoPrivate: job.githubRepoPrivate,
                          });
                          setApprovalNote("");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#111214] hover:bg-white disabled:opacity-50"
                      >
                        <Upload className="h-4 w-4" />
                        Aprovar e subir no GitHub
                      </button>
                    )}
                  </div>
                </section>
              )}

              <div className="flex flex-wrap items-center gap-1 border-b border-white/[0.07] pb-2.5">
                {FILTER_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setFilter(option.id)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      filter === option.id
                        ? "bg-white/[0.12] text-white"
                        : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
                <span className="ml-auto text-xs text-zinc-500">{filteredTimeline.length} evento(s)</span>
              </div>

              <div className="space-y-3" data-testid="job-timeline-list">
                {filteredTimeline.map((event) => (
                  <TimelineItem key={event.id} event={event} />
                ))}
              </div>
            </div>
          </div>

          <div className="px-5 pb-4 pt-2">
            <form
              onSubmit={handleSend}
              className="mx-auto flex max-w-3xl items-center gap-2 rounded-full border border-white/[0.1] bg-[#191b1f] px-2.5 py-1.5 shadow-sm"
            >
              {isPreStart && (
                <button
                  type="button"
                  onClick={onPickFolder}
                  disabled={busy}
                  title="Escolher pasta local do sistema"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <Plus className="h-4 w-4" />
                </button>
              )}
              <input
                type="text"
                data-testid="job-chat-input"
                value={composerText}
                onChange={(event) => setComposerText(event.target.value)}
                placeholder={
                  isPreStart
                    ? `Escreva para ${coordinatorLabel} (Coordenação)...`
                    : "Escreva uma orientação nesta linha do tempo..."
                }
                className="h-8 flex-1 bg-transparent px-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || composerText.trim().length === 0}
                data-testid="job-chat-send"
                aria-label="Enviar mensagem"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#f3f4f6] text-[#111214] transition hover:bg-white disabled:bg-white/[0.1] disabled:text-zinc-500"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>

        <aside className="hidden min-h-0 flex-col gap-3.5 overflow-y-auto border-l border-white/[0.07] bg-[#131417] p-4 xl:flex">
          <section className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
            <h3 className="text-xs font-medium text-zinc-300">Agentes deste trabalho</h3>
            <dl className="mt-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-500">Planejamento</dt>
                <dd className="font-medium text-zinc-200">{providerLabel(job.roleAssignments.plan)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-500">Implementação</dt>
                <dd className="font-medium text-zinc-200">{providerLabel(job.roleAssignments.implement)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-500">Revisão</dt>
                <dd className="font-medium text-zinc-200">{providerLabel(job.roleAssignments.review)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-zinc-500">Avaliação</dt>
                <dd className="font-medium text-zinc-200">{providerLabel(job.roleAssignments.evaluate)}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
            <h3 className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <FileCode2 className="h-3.5 w-3.5 text-violet-300" />
              Arquivos alterados ({changedFiles.length})
            </h3>
            {changedFiles.length === 0 ? (
              <p className="mt-2 text-xs text-zinc-500">Nenhum arquivo registrado ainda.</p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {changedFiles.map((file) => (
                  <li key={file.id} className="rounded-xl border border-white/[0.06] bg-[#111214] p-2.5 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] uppercase text-blue-300">{file.changeType}</span>
                      <code className="truncate font-mono text-zinc-200">{file.filePath}</code>
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-400">{file.summary}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
            <h3 className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <Terminal className="h-3.5 w-3.5 text-emerald-300" />
              Testes ({testResults.length})
            </h3>
            {testResults.length === 0 ? (
              <p className="mt-2 text-xs text-zinc-500">Os resultados aparecerão após a etapa de implementação.</p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {testResults.map((result) => (
                  <li key={result.id} className="rounded-xl border border-white/[0.06] bg-[#111214] p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <code className="truncate font-mono text-zinc-200">{result.command}</code>
                      <span
                        className={
                          result.status === "passed"
                            ? "rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
                            : "rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-300"
                        }
                      >
                        {result.status.toUpperCase()}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400">
                      {result.passedCount} aprovados · {result.failedCount} falhas
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
            <h3 className="flex items-center gap-2 text-xs font-medium text-zinc-300">
              <ShieldCheck className="h-3.5 w-3.5 text-teal-300" />
              Revisões ({reviews.length})
            </h3>
            {reviews.length === 0 ? (
              <p className="mt-2 text-xs text-zinc-500">A revisão de regressões aparecerá aqui.</p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {reviews.map((review) => (
                  <li key={review.id} className="rounded-xl border border-white/[0.06] bg-[#111214] p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-200">
                        Rodada {review.round} · {providerLabel(review.reviewer)}
                      </span>
                      <span
                        className={
                          review.verdict === "approved"
                            ? "rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-medium text-teal-300"
                            : "rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300"
                        }
                      >
                        {review.verdict === "approved" ? "APROVADA" : "AJUSTES"}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-3 text-[11px] text-zinc-400">{review.summary}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      <DeleteJobDialog
        job={confirmingDelete ? job : null}
        busy={busy}
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={() => {
          setConfirmingDelete(false);
          onDeleteJob();
        }}
      />
    </div>
  );
}

function matchesFilter(kind: JobTimelineEventKind, filter: TimelineFilter): boolean {
  if (filter === "all") return true;
  if (filter === "conversation") return kind === "user_message" || kind === "agent_message" || kind === "decision";
  if (filter === "actions") {
    return (
      kind === "agent_action" || kind === "stage_started" || kind === "stage_completed" || kind === "stage_interrupted"
    );
  }
  if (filter === "files") return kind === "files_changed";
  if (filter === "tests") return kind === "test_result";
  if (filter === "review") return kind === "review_report";
  if (filter === "approvals") return kind === "approval_request" || kind === "approval_response";
  return true;
}
