import type {
  JobProjectSummary,
  JobProviderAvailability,
  JobRoleAssignments,
  JobRoleModelConfigs,
  JobSummary,
  TunaBotUpdateState,
} from "@openbot/contracts/ipc-jobs";
import { actorForStage, PIPELINE_STAGES } from "@openbot/contracts/job-view";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Compass,
  Folder,
  Gauge,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Wrench,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { GitHubConnectorRepository, GitHubConnectorStatus } from "../lib/github-api";
import {
  type CoreProviderId,
  type ProviderQuotaSummary,
  providerStateLabel,
  quotaToneColor,
  windowRingCaption,
} from "../lib/providers-api";
import { formatShortTime, jobStatusMeta, providerLabel } from "../lib/stage-meta";
import { AgentAvatar, ProviderQuotaRings } from "./AgentAvatar";
import { AgentRoleConfig } from "./AgentRoleConfig";
import { DeleteJobDialog } from "./DeleteJobDialog";
import { DeleteProjectDialog } from "./DeleteProjectDialog";
import { GitHubRepoPicker } from "./GitHubRepoPicker";
import { RenameJobDialog } from "./RenameJobDialog";
import { UpdateHeaderControl } from "./UpdateHeaderControl";

interface WorkspaceHomeProps {
  projects: JobProjectSummary[];
  jobs: JobSummary[];
  providers: ProviderQuotaSummary[];
  roleProviderAvailability: JobProviderAvailability[];
  defaultRoleAssignments: JobRoleAssignments;
  defaultRoleModelConfigs: JobRoleModelConfigs;
  githubStatus: GitHubConnectorStatus;
  githubRepositories: GitHubConnectorRepository[];
  githubBusy: boolean;
  updateState?: TunaBotUpdateState | null;
  selectedProjectId: string | null;
  busy: boolean;
  onSelectProject: (projectId: string | null) => void;
  onCreateJob: (projectId?: string) => void;
  onOpenJob: (jobId: string) => void;
  onRenameJob: (jobId: string, title: string) => void;
  onDeleteJob: (jobId: string) => void;
  onDeleteProject: (projectId: string, onDeleted: () => void) => void;
  onOpenProviders: (focus?: CoreProviderId) => void;
  onInstallUpdate?: () => void;
  onSetProjectGitHubRepo: (projectId: string, repoFullName: string | null, repoPrivate: boolean | null) => void;
  onSetProjectAgentConfig: (
    projectId: string,
    roleAssignments: JobRoleAssignments | null,
    roleModelConfigs: JobRoleModelConfigs | null,
  ) => void;
  onRefreshGitHubRepos: () => void;
  onRefresh: () => void;
}

type JobFilterTab = "all" | "active" | "approval" | "archived";
type CenterJobsTab = "recent" | "archived";
type HomeContextMenu =
  | { kind: "job"; job: JobSummary; x: number; y: number }
  | { kind: "project"; project: JobProjectSummary; x: number; y: number };

export function WorkspaceHome({
  projects,
  jobs,
  providers,
  roleProviderAvailability,
  defaultRoleAssignments,
  defaultRoleModelConfigs,
  githubStatus,
  githubRepositories,
  githubBusy,
  updateState = null,
  selectedProjectId,
  busy,
  onSelectProject,
  onCreateJob,
  onOpenJob,
  onRenameJob,
  onDeleteJob,
  onDeleteProject,
  onOpenProviders,
  onInstallUpdate,
  onSetProjectGitHubRepo,
  onSetProjectAgentConfig,
  onRefreshGitHubRepos,
  onRefresh,
}: WorkspaceHomeProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState<JobFilterTab>("all");
  const [centerTab, setCenterTab] = useState<CenterJobsTab>("recent");
  const [contextMenu, setContextMenu] = useState<HomeContextMenu | null>(null);
  const [pendingRenameJob, setPendingRenameJob] = useState<JobSummary | null>(null);
  const [pendingDeleteJob, setPendingDeleteJob] = useState<JobSummary | null>(null);
  const [pendingDeleteProject, setPendingDeleteProject] = useState<JobProjectSummary | null>(null);
  const [showProjectAgents, setShowProjectAgents] = useState(false);
  const [quotaExpanded, setQuotaExpanded] = useState(() => readStoredBoolean(QUOTA_EXPANDED_STORAGE_KEY, false));
  const [archivedJobIds, setArchivedJobIds] = useState<ReadonlySet<string>>(() =>
    readStoredStringSet(ARCHIVED_JOBS_STORAGE_KEY),
  );
  const [archivedProjectIds, setArchivedProjectIds] = useState<ReadonlySet<string>>(() =>
    readStoredStringSet(ARCHIVED_PROJECTS_STORAGE_KEY),
  );

  function toggleQuotaExpanded() {
    setQuotaExpanded((current) => {
      writeStoredBoolean(QUOTA_EXPANDED_STORAGE_KEY, !current);
      return !current;
    });
  }

  function setJobArchived(jobId: string, archived: boolean) {
    setArchivedJobIds((current) => {
      const next = new Set(current);
      if (archived) next.add(jobId);
      else next.delete(jobId);
      writeStoredStringSet(ARCHIVED_JOBS_STORAGE_KEY, next);
      return next;
    });
  }

  function setProjectArchived(projectId: string, archived: boolean) {
    setArchivedProjectIds((current) => {
      const next = new Set(current);
      if (archived) next.add(projectId);
      else next.delete(projectId);
      writeStoredStringSet(ARCHIVED_PROJECTS_STORAGE_KEY, next);
      return next;
    });
    if (archived) {
      const projectJobIds = jobs.filter((job) => job.projectId === projectId).map((job) => job.id);
      if (projectJobIds.length > 0) {
        setArchivedJobIds((current) => {
          const next = new Set(current);
          for (const id of projectJobIds) next.add(id);
          writeStoredStringSet(ARCHIVED_JOBS_STORAGE_KEY, next);
          return next;
        });
      }
      if (selectedProjectId === projectId) {
        onSelectProject(null);
      }
    }
  }

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [contextMenu]);

  function openJobContextMenu(event: React.MouseEvent, job: JobSummary) {
    event.preventDefault();
    event.stopPropagation();
    const x = Math.min(event.clientX, window.innerWidth - 220);
    const y = Math.min(event.clientY, window.innerHeight - 170);
    setContextMenu({ kind: "job", job, x: Math.max(8, x), y: Math.max(8, y) });
  }

  function openProjectContextMenu(event: React.MouseEvent, project: JobProjectSummary) {
    event.preventDefault();
    event.stopPropagation();
    const x = Math.min(event.clientX, window.innerWidth - 220);
    const y = Math.min(event.clientY, window.innerHeight - 190);
    setContextMenu({ kind: "project", project, x: Math.max(8, x), y: Math.max(8, y) });
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const selectedProject = selectedProjectId
    ? (projects.find((project) => project.id === selectedProjectId) ?? null)
    : null;

  const isJobArchived = (job: JobSummary): boolean =>
    archivedJobIds.has(job.id) || (job.projectId !== null && archivedProjectIds.has(job.projectId));

  const matchesSearchAndStatus = (job: JobSummary): boolean => {
    if (filterTab === "active") {
      const finished = (job.status === "approved" || job.status === "completed") && !job.projectStage;
      if (finished || job.status === "cancelled") return false;
    }
    if (filterTab === "approval" && job.status !== "awaiting_approval" && job.status !== "awaiting_plan_approval")
      return false;
    if (normalizedQuery) {
      const hay =
        `${job.title} ${job.projectName ?? ""} ${job.projectPath ?? ""} ${job.lastEventPreview ?? ""}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) return false;
    }
    return true;
  };

  const filteredProjects = projects.filter((project) => {
    const projectArchived = archivedProjectIds.has(project.id);
    if (filterTab === "archived") {
      const hasArchivedJobs = jobs.some((job) => job.projectId === project.id && archivedJobIds.has(job.id));
      if (!projectArchived && !hasArchivedJobs) return false;
    } else if (projectArchived) {
      return false;
    }
    if (!normalizedQuery) return true;
    return (
      project.name.toLowerCase().includes(normalizedQuery) || project.folderPath.toLowerCase().includes(normalizedQuery)
    );
  });

  const scopedJobs = jobs.filter((job) => {
    if (selectedProjectId && job.projectId !== selectedProjectId) return false;
    return matchesSearchAndStatus(job);
  });

  const recentJobs = scopedJobs.filter((job) => !isJobArchived(job));
  const archivedJobs = scopedJobs.filter((job) => isJobArchived(job));
  const shownCenterJobs = centerTab === "archived" ? archivedJobs : recentJobs;

  const activeProviderIds = new Set<string>(
    jobs
      .filter((job) => job.status === "running" || job.githubPublishStatus === "publishing")
      .map((job) =>
        job.githubPublishStatus === "publishing"
          ? job.roleAssignments.evaluate
          : actorForStage(job.currentStage, job.roleAssignments),
      ),
  );

  const [collapsedProjectIds, setCollapsedProjectIds] = useState<ReadonlySet<string>>(() =>
    readStoredStringSet(COLLAPSED_PROJECTS_STORAGE_KEY),
  );

  function toggleProject(projectId: string) {
    setCollapsedProjectIds((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      writeStoredStringSet(COLLAPSED_PROJECTS_STORAGE_KEY, next);
      return next;
    });
  }

  const treeJobs = jobs.filter((job) => {
    if (!matchesSearchAndStatus(job)) return false;
    if (filterTab === "archived") {
      return isJobArchived(job);
    }
    return !isJobArchived(job);
  });
  const knownProjectIds = new Set(projects.map((project) => project.id));
  const orphanJobs = treeJobs.filter((job) => !job.projectId || !knownProjectIds.has(job.projectId));

  function renderJobRow(job: JobSummary) {
    const status = jobStatusMeta(job);
    const stageActor = actorForStage(job.currentStage, job.roleAssignments);
    const jobArchived = isJobArchived(job);
    const isMaintenance = job.jobKind === "maintenance";
    return (
      <button
        key={job.id}
        type="button"
        onClick={() => onOpenJob(job.id)}
        onContextMenu={(event) => openJobContextMenu(event, job)}
        title="Clique para abrir · Botão direito para opções"
        className="group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/[0.06]"
      >
        <AgentAvatar
          agent={stageActor}
          size={18}
          mood={job.status === "running" || job.githubPublishStatus === "publishing" ? "working" : "idle"}
        />
        <span
          className={`min-w-0 flex-1 truncate text-xs ${jobArchived ? "text-zinc-500 group-hover:text-zinc-200" : "text-zinc-300 group-hover:text-white"}`}
        >
          {job.title}
        </span>
        {jobArchived && (
          <span title="Arquivado dos recentes" className="shrink-0 text-zinc-500">
            <Archive className="h-3 w-3" />
          </span>
        )}
        <span
          title={job.jobKind === "onboarding" ? "Onboarding" : isMaintenance ? "Manutenção" : "Criação"}
          className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-medium ${
            job.jobKind === "onboarding"
              ? "bg-violet-500/15 text-violet-300"
              : isMaintenance
                ? "bg-amber-500/15 text-amber-300"
                : "bg-sky-500/15 text-sky-300"
          }`}
        >
          {job.jobKind === "onboarding" ? "Onboard." : isMaintenance ? "Manut." : "Criação"}
        </span>
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${status.dotClass}`} title={status.label} />
      </button>
    );
  }

  return (
    <div className="grid h-full min-h-0 grid-cols-1 bg-[#111214] lg:grid-cols-[288px_1fr]">
      <aside className="flex min-h-0 flex-col border-b border-white/[0.07] bg-[#131417] lg:border-r lg:border-b-0">
        <div className="flex items-center gap-2 px-3.5 pt-3.5 pb-2.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Pesquisar"
              className="h-9 w-full rounded-xl border border-white/[0.07] bg-[#1a1b1f] pr-3 pl-8 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-white/20 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => onCreateJob(selectedProject?.id)}
            disabled={busy}
            title="Novo trabalho"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#1a1b1f] text-zinc-200 transition hover:bg-[#24262c] disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-nowrap items-center gap-0.5 px-3 pb-2.5 text-[11px]">
          {(
            [
              { id: "all", label: "Todos" },
              { id: "active", label: "Ativos" },
              { id: "approval", label: "Aprovação" },
              { id: "archived", label: "Arquivados" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setFilterTab(tab.id);
                if (tab.id === "archived") {
                  setCenterTab("archived");
                } else if (centerTab === "archived") {
                  setCenterTab("recent");
                }
              }}
              className={`shrink-0 whitespace-nowrap rounded-lg px-2 py-1 font-medium transition ${
                filterTab === tab.id
                  ? "bg-white/[0.11] text-zinc-100"
                  : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-4">
          <div className="flex items-center justify-between px-2 pt-1 pb-1.5 text-[11px] font-medium text-zinc-500">
            <span>
              {filterTab === "archived" ? "Arquivados" : "Projetos"} ({filteredProjects.length})
            </span>
            {selectedProjectId !== null && (
              <button
                type="button"
                onClick={() => onSelectProject(null)}
                className="rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 transition hover:bg-white/[0.05] hover:text-zinc-200"
              >
                Ver todos
              </button>
            )}
          </div>

          {filteredProjects.length === 0 && orphanJobs.length === 0 ? (
            <p className="px-3 py-2 text-xs leading-relaxed text-zinc-500">
              {filterTab === "archived"
                ? "Nenhum projeto ou trabalho arquivado."
                : "Escolha a pasta de um projeto ao criar um trabalho para ele aparecer agrupado aqui."}
            </p>
          ) : (
            filteredProjects.map((project) => {
              const active = selectedProjectId === project.id;
              const expanded = !collapsedProjectIds.has(project.id);
              const projectArchived = archivedProjectIds.has(project.id);
              const projectJobs = treeJobs.filter((job) => job.projectId === project.id);
              return (
                <section key={project.id} aria-label={project.name} className="rounded-xl">
                  <div
                    className={`group flex items-center gap-1 rounded-xl pr-1 transition ${
                      active ? "bg-white/[0.09]" : "hover:bg-white/[0.04]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleProject(project.id)}
                      aria-expanded={expanded}
                      aria-label={expanded ? `Recolher ${project.name}` : `Expandir ${project.name}`}
                      className="flex h-8 w-6 shrink-0 items-center justify-center text-zinc-500 hover:text-zinc-200"
                    >
                      <ChevronRight className={`h-3.5 w-3.5 transition ${expanded ? "rotate-90" : ""}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectProject(project.id)}
                      onContextMenu={(event) => openProjectContextMenu(event, project)}
                      title={`${project.folderPath} · Botão direito para opções`}
                      className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#23262e] text-[10px] font-semibold text-blue-300">
                        {project.name.slice(0, 2).toUpperCase()}
                      </span>
                      <span
                        className={`min-w-0 flex-1 truncate text-[13px] font-medium ${projectArchived ? "text-zinc-400" : "text-zinc-100"}`}
                      >
                        {project.name}
                      </span>
                      {projectArchived && (
                        <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">
                          Arq.
                        </span>
                      )}
                      {project.awaitingApprovalCount > 0 && !projectArchived && (
                        <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                          {project.awaitingApprovalCount}
                        </span>
                      )}
                    </button>
                    {project.jobCount === 0 && (
                      <button
                        type="button"
                        onClick={() => setPendingDeleteProject(project)}
                        disabled={busy}
                        aria-label={`Excluir projeto ${project.name}`}
                        title="Excluir projeto vazio"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-500 opacity-0 transition focus-visible:opacity-100 group-hover:opacity-100 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onCreateJob(project.id)}
                      disabled={busy}
                      title={`Novo trabalho em ${project.name}`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-500 opacity-0 transition group-hover:opacity-100 hover:bg-white/[0.08] hover:text-zinc-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {expanded && (
                    <div className="mt-0.5 ml-4 space-y-0.5 border-l border-white/[0.06] pl-2">
                      {projectJobs.length === 0 ? (
                        <p className="px-2 py-1 text-[11px] text-zinc-500">Nenhum trabalho</p>
                      ) : (
                        projectJobs.map(renderJobRow)
                      )}
                    </div>
                  )}
                </section>
              );
            })
          )}

          {orphanJobs.length > 0 && (
            <section aria-label="Sem projeto" className="pt-2">
              <div className="px-2 pb-1 text-[11px] font-medium text-zinc-500">Sem projeto</div>
              <div className="space-y-0.5">{orphanJobs.map(renderJobRow)}</div>
            </section>
          )}
        </div>
      </aside>

      <main className="flex min-h-0 flex-col bg-[#111214]">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] px-6 py-3.5">
          <div className="flex items-center gap-3">
            <AgentAvatar agent="tunabot" size={28} />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold tracking-tight text-zinc-100">
                  {selectedProject ? `TunaBot · ${selectedProject.name}` : "TunaBot · Projetos e Trabalhos"}
                </h1>
                {updateState?.currentVersion && (
                  <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[11px] font-medium text-zinc-400">
                    (v{updateState.currentVersion})
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                {selectedProject
                  ? selectedProject.folderPath
                  : "Trabalhos isolados por pasta com agentes configuráveis por etapa"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onInstallUpdate && <UpdateHeaderControl updateState={updateState} onInstallUpdate={onInstallUpdate} />}

            {selectedProject && (
              <>
                <GitHubRepoPicker
                  value={selectedProject.githubRepoFullName}
                  valuePrivate={selectedProject.githubRepoPrivate}
                  githubStatus={githubStatus}
                  repositories={githubRepositories}
                  loadingRepos={githubBusy}
                  disabled={busy}
                  compact
                  onSelect={(repoFullName, repoPrivate) =>
                    onSetProjectGitHubRepo(selectedProject.id, repoFullName, repoPrivate)
                  }
                  onRefreshRepos={onRefreshGitHubRepos}
                  onOpenGitHubSettings={() => onOpenProviders()}
                />
                <button
                  type="button"
                  onClick={() => setShowProjectAgents((current) => !current)}
                  aria-pressed={showProjectAgents}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    showProjectAgents || selectedProject.roleAssignments || selectedProject.roleModelConfigs
                      ? "border-blue-400/30 bg-blue-500/12 text-blue-200 hover:bg-blue-500/20"
                      : "border-white/[0.08] bg-[#18191d] text-zinc-300 hover:bg-[#202228]"
                  }`}
                >
                  <Gauge className="h-3.5 w-3.5" />
                  Agentes do projeto
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onRefresh}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#18191d] px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-[#202228] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Atualizar
            </button>

            <button
              type="button"
              onClick={() => onCreateJob(selectedProject?.id)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#f3f4f6] px-3.5 py-1.5 text-xs font-semibold text-[#111214] transition hover:bg-white disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Novo trabalho
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-5xl space-y-6">
            {selectedProject && showProjectAgents && (
              <section
                aria-label={`Configuração de agentes de ${selectedProject.name}`}
                className="rounded-2xl border border-white/[0.08] bg-[#16171b] p-5"
              >
                <AgentRoleConfig
                  title={`Agentes, modelo e esforço · ${selectedProject.name}`}
                  subtitle="Novos trabalhos criados neste projeto herdam esta configuração automaticamente."
                  assignments={selectedProject.roleAssignments ?? defaultRoleAssignments}
                  modelConfigs={selectedProject.roleModelConfigs ?? defaultRoleModelConfigs}
                  providers={roleProviderAvailability}
                  disabled={busy}
                  compact
                  idPrefix={`project-role-select-${selectedProject.id}`}
                  hasProjectDefault={Boolean(selectedProject.roleAssignments || selectedProject.roleModelConfigs)}
                  projectDefaultLabel={
                    selectedProject.roleAssignments || selectedProject.roleModelConfigs
                      ? "Configuração própria"
                      : "Usando padrão global"
                  }
                  onChange={(nextRoles) =>
                    onSetProjectAgentConfig(
                      selectedProject.id,
                      nextRoles,
                      selectedProject.roleModelConfigs ?? defaultRoleModelConfigs,
                    )
                  }
                  onChangeModelConfigs={(nextModels) =>
                    onSetProjectAgentConfig(
                      selectedProject.id,
                      selectedProject.roleAssignments ?? defaultRoleAssignments,
                      nextModels,
                    )
                  }
                  onResetProjectDefault={() => onSetProjectAgentConfig(selectedProject.id, null, null)}
                />
              </section>
            )}
            <div className="space-y-4">
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={toggleQuotaExpanded}
                  aria-expanded={quotaExpanded}
                  className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-zinc-400 transition hover:text-zinc-200"
                >
                  {quotaExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  Franquias
                </button>
              </div>
              <section aria-label="Provedores e franquias" className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {providers.map((provider) => {
                  const ringEntries = provider.ringWindows.map((win) => ({
                    key: win.key,
                    remainingPercent: win.remainingPercent,
                    caption: windowRingCaption(win),
                    title: quotaExpanded
                      ? `${win.label}: ${win.remainingPercent}% livre${win.resetText ? ` · ${win.resetText}` : ""}`
                      : "",
                    color: quotaToneColor(win.remainingPercent, provider.accentHex),
                  }));
                  const isProviderWorking = activeProviderIds.has(provider.id);
                  const statusLine = provider.available
                    ? provider.windows.length > 0
                      ? `${provider.windows.length} janela(s) ativa(s)`
                      : "Conectado · ver detalhes"
                    : providerStateLabel(provider);
                  return (
                    <button
                      key={provider.id}
                      type="button"
                      onClick={() => onOpenProviders(provider.id)}
                      className="group relative flex flex-col rounded-2xl border border-white/[0.07] bg-[#16171b] p-4 text-left transition hover:border-white/[0.15] hover:bg-[#1a1c21]"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <AgentAvatar
                            agent={provider.id}
                            size={36}
                            mood={isProviderWorking ? "working" : "sleeping"}
                          />
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-zinc-100">{provider.name}</div>
                            <div className="truncate text-[11px] text-zinc-400">{statusLine}</div>
                          </div>
                        </div>
                        <ProviderQuotaRings
                          entries={ringEntries}
                          available={provider.available}
                          fallbackColor={provider.accentHex}
                          size={36}
                          strokeWidth={2.75}
                        />
                      </div>
                      {!quotaExpanded && provider.windows.length > 0 && (
                        <QuotaResetPopover windows={provider.windows} accentHex={provider.accentHex} />
                      )}

                      <div
                        aria-hidden={!quotaExpanded}
                        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${quotaExpanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
                      >
                        <div className="min-h-0 overflow-hidden">
                          {provider.windows.length > 0 ? (
                            <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-2.5">
                              {provider.windows.slice(0, 3).map((win) => (
                                <div key={win.key}>
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="truncate text-zinc-300">{win.shortLabel}</span>
                                    <span className="shrink-0 font-mono text-zinc-400">
                                      {win.remainingPercent}%{win.resetText ? ` · ${win.resetText}` : ""}
                                    </span>
                                  </div>
                                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                                    <div
                                      className="h-full rounded-full transition-all"
                                      style={{
                                        width: `${win.remainingPercent}%`,
                                        backgroundColor: quotaToneColor(win.remainingPercent, provider.accentHex),
                                      }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="mt-3 border-t border-white/[0.06] pt-2.5 text-[11px] text-zinc-500">
                              {provider.available
                                ? "Clique para consultar ou atualizar franquias."
                                : (provider.message ?? "Clique para conectar ou verificar este provedor.")}
                            </p>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </section>
            </div>

            {recentJobs.length === 0 && archivedJobs.length === 0 ? (
              <section className="rounded-2xl border border-white/[0.08] bg-[#16171b] p-8">
                <div className="flex flex-col items-start gap-6 md:flex-row md:items-center md:justify-between">
                  <div className="flex items-start gap-4">
                    <AgentAvatar agent="tunabot" size={56} className="shadow-lg" />
                    <div>
                      <h2 className="text-lg font-medium tracking-tight text-zinc-100">
                        {selectedProject
                          ? `Nenhum trabalho em ${selectedProject.name}`
                          : "Comece um trabalho isolado por projeto"}
                      </h2>
                      <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-zinc-400">
                        O agente de coordenação pergunta o que você precisa fazer e em qual pasta local trabalhar. Você
                        pode manter o padrão ou escolher outros agentes para cada etapa antes de confirmar o início.
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => onCreateJob(selectedProject?.id)}
                      disabled={busy}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#f3f4f6] px-4 py-2.5 text-sm font-medium text-[#111214] transition hover:bg-white disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" />
                      Novo trabalho
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenProviders()}
                      className="inline-flex items-center gap-2 rounded-xl border border-white/[0.1] bg-[#1e2025] px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-[#252830]"
                    >
                      <Gauge className="h-4 w-4 text-zinc-400" />
                      Configurar agentes
                    </button>
                  </div>
                </div>

                <div className="mt-7 grid grid-cols-1 gap-2.5 border-t border-white/[0.07] pt-6 sm:grid-cols-5">
                  {PIPELINE_STAGES.map((stage) => {
                    const actor = actorForStage(stage.id, defaultRoleAssignments);
                    return (
                      <div key={stage.id} className="rounded-xl border border-white/[0.06] bg-[#121316] p-3">
                        <div className="flex items-center gap-2">
                          <AgentAvatar agent={actor} size={22} />
                          <span className="truncate text-xs font-medium text-zinc-200">{stage.shortLabel}</span>
                        </div>
                        <p className="mt-1.5 truncate text-[11px] text-zinc-400">{providerLabel(actor)}</p>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : (
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5" role="tablist" aria-label="Lista de trabalhos">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={centerTab === "recent"}
                      onClick={() => setCenterTab("recent")}
                      className={`rounded-xl px-3 py-1.5 text-sm font-medium transition ${
                        centerTab === "recent"
                          ? "bg-white/[0.1] text-zinc-100"
                          : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                      }`}
                    >
                      {selectedProject ? `Trabalhos em ${selectedProject.name}` : "Trabalhos recentes"} (
                      {recentJobs.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={centerTab === "archived"}
                      onClick={() => setCenterTab("archived")}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition ${
                        centerTab === "archived"
                          ? "bg-white/[0.1] text-zinc-100"
                          : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                      }`}
                    >
                      <Archive className="h-3.5 w-3.5" />
                      Trabalhos arquivados ({archivedJobs.length})
                    </button>
                  </div>
                </div>

                {shownCenterJobs.length === 0 ? (
                  <div className="rounded-2xl border border-white/[0.07] bg-[#16171b] p-6 text-center text-xs text-zinc-400">
                    {centerTab === "archived" ? (
                      <p>Nenhum trabalho arquivado. Clique com o botão direito em um trabalho para arquivá-lo.</p>
                    ) : (
                      <div className="flex flex-col items-center gap-3">
                        <p>Todos os trabalhos visíveis estão arquivados.</p>
                        <button
                          type="button"
                          onClick={() => setCenterTab("archived")}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.1]"
                        >
                          <Archive className="h-3.5 w-3.5" />
                          Ver trabalhos arquivados ({archivedJobs.length})
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {shownCenterJobs.map((job) => {
                      const status = jobStatusMeta(job);
                      const stageActor = actorForStage(job.currentStage, job.roleAssignments);
                      const isMaintenance = job.jobKind === "maintenance";
                      const shortStage = job.currentStage
                        ? (PIPELINE_STAGES.find((entry) => entry.id === job.currentStage)?.shortLabel ?? "Alinhamento")
                        : "Alinhamento";

                      return (
                        <article
                          key={job.id}
                          onContextMenu={(event) => openJobContextMenu(event, job)}
                          className="group relative rounded-2xl border border-white/[0.08] bg-[#16181d] transition hover:border-white/[0.16] hover:bg-[#1a1d23]"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenJob(job.id)}
                            className="flex w-full cursor-pointer flex-col rounded-2xl p-4 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                          >
                            <div className="flex items-center pr-9">
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] font-medium text-zinc-200">
                                {job.jobKind === "onboarding" ? (
                                  <Compass className="h-3 w-3 text-violet-300" />
                                ) : isMaintenance ? (
                                  <Wrench className="h-3 w-3 text-amber-300" />
                                ) : (
                                  <Sparkles className="h-3 w-3 text-sky-300" />
                                )}
                                {job.jobKind === "onboarding" ? "Onboarding" : isMaintenance ? "Manutenção" : "Criação"}
                              </span>
                            </div>

                            <h3 className="mt-3 line-clamp-2 text-[15px] font-semibold tracking-tight text-zinc-100 group-hover:text-white">
                              {job.title}
                            </h3>

                            <div className="mt-1.5 flex items-center gap-1.5 text-xs text-zinc-400">
                              <Folder className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                              <span className="truncate">{job.projectName ?? "Pasta pendente"}</span>
                            </div>

                            <div className="mt-3">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${status.badgeClass}`}
                              >
                                <span className={`h-1.5 w-1.5 rounded-full ${status.dotClass}`} />
                                {status.label}
                              </span>
                            </div>

                            <div className="mt-4 flex w-full items-center justify-between gap-3 border-t border-white/[0.07] pt-3 text-xs">
                              <span className="flex min-w-0 items-center gap-2">
                                <AgentAvatar
                                  agent={stageActor}
                                  size={20}
                                  mood={
                                    job.status === "running" || job.githubPublishStatus === "publishing"
                                      ? "working"
                                      : "idle"
                                  }
                                />
                                <span className="truncate font-medium text-zinc-200">{providerLabel(stageActor)}</span>
                                <span className="shrink-0 text-zinc-500">·</span>
                                <span className="truncate text-zinc-400">{shortStage}</span>
                              </span>
                              <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-zinc-400">
                                {formatShortTime(job.updatedAt)}
                                <ChevronRight className="h-3.5 w-3.5 text-zinc-500 transition group-hover:translate-x-0.5 group-hover:text-zinc-200" />
                              </span>
                            </div>
                          </button>
                          <button
                            type="button"
                            aria-label={`Mais opções para ${job.title}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              const rect = event.currentTarget.getBoundingClientRect();
                              const x = Math.min(rect.right - 208, window.innerWidth - 220);
                              const y = Math.min(rect.bottom + 6, window.innerHeight - 170);
                              setContextMenu({ kind: "job", job, x: Math.max(8, x), y: Math.max(8, y) });
                            }}
                            className="absolute top-3.5 right-3.5 z-10 flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/[0.08] hover:text-zinc-100"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </main>

      {contextMenu && (
        <div
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-52 rounded-xl border border-white/[0.12] bg-[#181a1f] p-1.5 shadow-2xl"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape") setContextMenu(null);
          }}
        >
          {contextMenu.kind === "job" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.job;
                  setContextMenu(null);
                  onOpenJob(target.id);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]"
              >
                <ArrowRight className="h-3.5 w-3.5 text-zinc-400" />
                Abrir / Configurar
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.job;
                  setContextMenu(null);
                  setPendingRenameJob(target);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]"
              >
                <Pencil className="h-3.5 w-3.5 text-zinc-400" />
                Renomear trabalho
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.job;
                  const currentlyArchived = isJobArchived(target);
                  setContextMenu(null);
                  setJobArchived(target.id, !currentlyArchived);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]"
              >
                {isJobArchived(contextMenu.job) ? (
                  <>
                    <ArchiveRestore className="h-3.5 w-3.5 text-zinc-400" />
                    Desarquivar trabalho
                  </>
                ) : (
                  <>
                    <Archive className="h-3.5 w-3.5 text-zinc-400" />
                    Arquivar trabalho
                  </>
                )}
              </button>
              <div className="my-1 h-px bg-white/[0.07]" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.job;
                  setContextMenu(null);
                  setPendingDeleteJob(target);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-rose-300 transition hover:bg-rose-500/15"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir trabalho
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.project;
                  setContextMenu(null);
                  onCreateJob(target.id);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]"
              >
                <Plus className="h-3.5 w-3.5 text-zinc-400" />
                Novo trabalho
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.project;
                  const currentlyArchived = archivedProjectIds.has(target.id);
                  setContextMenu(null);
                  setProjectArchived(target.id, !currentlyArchived);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08]"
              >
                {archivedProjectIds.has(contextMenu.project.id) ? (
                  <>
                    <ArchiveRestore className="h-3.5 w-3.5 text-zinc-400" />
                    Desarquivar projeto
                  </>
                ) : (
                  <>
                    <Archive className="h-3.5 w-3.5 text-zinc-400" />
                    Arquivar projeto
                  </>
                )}
              </button>
              <div className="my-1 h-px bg-white/[0.07]" />
              <button
                type="button"
                role="menuitem"
                disabled={contextMenu.project.jobCount > 0}
                onClick={() => {
                  const target = contextMenu.project;
                  setContextMenu(null);
                  setPendingDeleteProject(target);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-rose-300 transition hover:bg-rose-500/15 disabled:cursor-not-allowed disabled:text-zinc-500 disabled:hover:bg-transparent"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir projeto
              </button>
              {contextMenu.project.jobCount > 0 && (
                <p className="px-2.5 pb-1.5 text-[10px] leading-snug text-zinc-500">
                  Tem trabalhos, incluindo arquivados. Exclua os trabalhos antes.
                </p>
              )}
            </>
          )}
        </div>
      )}

      <RenameJobDialog
        job={pendingRenameJob}
        busy={busy}
        onCancel={() => setPendingRenameJob(null)}
        onConfirm={(jobId, title) => {
          setPendingRenameJob(null);
          onRenameJob(jobId, title);
        }}
      />

      <DeleteProjectDialog
        project={pendingDeleteProject}
        busy={busy}
        onCancel={() => setPendingDeleteProject(null)}
        onConfirm={(projectId) => {
          setPendingDeleteProject(null);
          onDeleteProject(projectId, () => {
            setProjectArchived(projectId, false);
            if (selectedProjectId === projectId) onSelectProject(null);
          });
        }}
      />

      <DeleteJobDialog
        job={pendingDeleteJob}
        busy={busy}
        onCancel={() => setPendingDeleteJob(null)}
        onConfirm={(jobId) => {
          setPendingDeleteJob(null);
          onDeleteJob(jobId);
        }}
      />
    </div>
  );
}

const QUOTA_EXPANDED_STORAGE_KEY = "reactbot.homeQuotaExpanded";
const COLLAPSED_PROJECTS_STORAGE_KEY = "reactbot.homeCollapsedProjects";
const ARCHIVED_JOBS_STORAGE_KEY = "reactbot.homeArchivedJobs";
const ARCHIVED_PROJECTS_STORAGE_KEY = "reactbot.homeArchivedProjects";

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {}
  return fallback;
}

function writeStoredBoolean(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? "true" : "false");
  } catch {}
}

function readStoredStringSet(key: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((entry): entry is string => typeof entry === "string" && entry.length > 0));
  } catch {
    return new Set();
  }
}

function writeStoredStringSet(key: string, values: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify([...values]));
  } catch {}
}

function QuotaResetPopover({
  windows,
  accentHex,
}: {
  windows: ReadonlyArray<{ key: string; shortLabel: string; remainingPercent: number; resetText?: string | null }>;
  accentHex: string;
}) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-1/2 top-full z-30 mt-2 w-64 -translate-x-1/2 translate-y-1 rounded-xl border border-white/[0.12] bg-[#1c1e23]/95 p-3 opacity-0 shadow-xl shadow-black/40 backdrop-blur transition duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100"
    >
      <span className="absolute -top-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-l border-t border-white/[0.12] bg-[#1c1e23]" />
      <span className="mb-2 block text-[11px] font-medium uppercase tracking-wide text-zinc-500">
        Renovação da franquia
      </span>
      <span className="block space-y-2">
        {windows.slice(0, 3).map((win) => (
          <span key={win.key} className="flex items-center justify-between gap-3 text-xs">
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: quotaToneColor(win.remainingPercent, accentHex) }}
              />
              <span className="truncate text-zinc-200">{win.shortLabel}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="font-mono text-zinc-100">{win.remainingPercent}%</span>
              <span className="ml-1.5 text-zinc-400">
                {win.resetText ? win.resetText.replace(/^em /u, "renova em ") : "sem data"}
              </span>
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}
