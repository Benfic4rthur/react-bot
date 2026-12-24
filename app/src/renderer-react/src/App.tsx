import {
  type AccountUsage,
  type AgentStatus,
  DISCONNECTED_GITHUB_CONNECTOR,
  type DownloadableProviderId,
} from "@openbot/contracts/ipc";
import {
  cloneRoleModelConfigs,
  DEFAULT_JOB_ROLE_ASSIGNMENTS,
  DEFAULT_JOB_ROLE_MODEL_CONFIGS,
  type JobArchive,
  type JobDetail,
  type JobExecutionMode,
  type JobRoleAssignments,
  type JobRoleModelConfigs,
  type JobWorkspaceOverview,
  type SetArchivedInput,
  type TunaBotUpdateState,
} from "@openbot/contracts/ipc-jobs";
import { AlertCircle, Download, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppRail } from "./components/AppRail";
import { JobWorkspacePage } from "./components/JobWorkspacePage";
import { ProvidersPanel } from "./components/ProvidersPanel";
import { WorkspaceHome } from "./components/WorkspaceHome";
import { playApprovalChime, useApprovalSoundPreference } from "./lib/agent-appearance";
import { startBackgroundSetup } from "./lib/background-setup";
import {
  type GitHubBridgeApi,
  type GitHubConnectorRepository,
  type GitHubConnectorStatus,
  resolveDesktopGitHubApi,
} from "./lib/github-api";
import { type JobsApi, resolveDesktopJobsApi } from "./lib/jobs-api";
import {
  buildProviderQuotaSummaries,
  CORE_PROVIDERS,
  type CoreProviderId,
  mergeAccountUsage,
  type ProviderQuotaSummary,
  type ProvidersBridgeApi,
  resolveDesktopProvidersApi,
} from "./lib/providers-api";
import { readerCache } from "./lib/reader-cache";

export interface AppProps {
  api?: JobsApi | null;
  providersApi?: ProvidersBridgeApi;
  githubApi?: GitHubBridgeApi;
}

function withArchived(workspace: JobWorkspaceOverview, input: SetArchivedInput): JobArchive {
  const jobs = new Set(workspace.archive?.jobs);
  const projects = new Set(workspace.archive?.projects);
  const target = input.kind === "job" ? jobs : projects;
  for (const id of input.ids) {
    if (input.archived) target.add(id);
    else target.delete(id);
  }
  if (input.kind === "project" && input.archived)
    for (const job of workspace.jobs) if (job.projectId && input.ids.includes(job.projectId)) jobs.add(job.id);
  return { jobs: [...jobs], projects: [...projects] };
}

export function App({ api: injectedApi, providersApi: injectedProvidersApi, githubApi: injectedGitHubApi }: AppProps) {
  const api = injectedApi !== undefined ? injectedApi : resolveDesktopJobsApi();
  const providersApi = useMemo(() => injectedProvidersApi ?? resolveDesktopProvidersApi(), [injectedProvidersApi]);
  const githubApi = useMemo(() => injectedGitHubApi ?? resolveDesktopGitHubApi(), [injectedGitHubApi]);

  const [workspace, setWorkspace] = useState<JobWorkspaceOverview>({
    projects: [],
    jobs: [],
    providerStatus: [],
    defaultRoleAssignments: { ...DEFAULT_JOB_ROLE_ASSIGNMENTS },
    defaultRoleModelConfigs: cloneRoleModelConfigs(DEFAULT_JOB_ROLE_MODEL_CONFIGS),
  });
  const [providers, setProviders] = useState<ProviderQuotaSummary[]>(() => buildProviderQuotaSummaries(null, null));
  const [githubStatus, setGitHubStatus] = useState<GitHubConnectorStatus>(DISCONNECTED_GITHUB_CONNECTOR);
  const [githubRepositories, setGitHubRepositories] = useState<GitHubConnectorRepository[]>([]);
  const [githubBusy, setGitHubBusy] = useState(false);
  const [section, setSection] = useState<"workspace" | "providers">("workspace");
  const [focusedProvider, setFocusedProvider] = useState<CoreProviderId | null>(null);
  const [busyProvider, setBusyProvider] = useState<CoreProviderId | "refresh" | "roles" | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [activeJob, setActiveJobState] = useState<JobDetail | null>(null);
  const setActiveJob = useCallback((next: JobDetail | null | ((prev: JobDetail | null) => JobDetail | null)) => {
    setActiveJobState((prev) => {
      const value = typeof next === "function" ? next(prev) : next;
      return value && prev && isOlderJobDetail(value, prev) ? prev : value;
    });
  }, []);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [updateState, setUpdateState] = useState<TunaBotUpdateState | null>(null);
  const [updatePromptSnoozed, setUpdatePromptSnoozed] = useState(false);

  const latestStatusRef = useRef<AgentStatus | null>(null);
  const [readyProviders, setReadyProviders] = useState("");
  const shownProvidersRef = useRef("");
  const latestUsageRef = useRef<AccountUsage | null>(null);
  const connectedKeyRef = useRef<string>("");
  const usageInFlightRef = useRef(false);
  const providersInFlightRef = useRef(false);
  const lastAutoUsageAtRef = useRef(0);
  const seenAwaitingApprovalRef = useRef<Set<string>>(new Set());
  const soundPref = useApprovalSoundPreference();

  const applyProviderSnapshots = useCallback((status: AgentStatus | null, usage: AccountUsage | null) => {
    latestStatusRef.current = status;
    setReadyProviders(connectedProvidersKey(status));
    latestUsageRef.current = usage;
    setProviders(buildProviderQuotaSummaries(status, usage));
  }, []);

  const archiveSaves = useRef({ open: 0, version: 0 });
  const loadWorkspace = useCallback(async () => {
    if (!api) return;
    try {
      const { version } = archiveSaves.current;
      const overview = await api.getWorkspace();
      const isStale = archiveSaves.current.open > 0 || archiveSaves.current.version !== version;
      setWorkspace((current) => (isStale ? { ...overview, archive: current.archive } : overview));
    } catch (error) {
      setErrorMessage(toErrorMessage(error));
    }
  }, [api]);

  const saveArchived = useCallback(
    (input: SetArchivedInput, onSaved?: () => void) => {
      if (!api?.setArchived) return;
      archiveSaves.current.open += 1;
      archiveSaves.current.version += 1;
      setWorkspace((current) => ({ ...current, archive: withArchived(current, input) }));
      void api
        .setArchived(input)
        .then(() => onSaved?.())
        .catch((error) => setErrorMessage(toErrorMessage(error)))
        .finally(() => {
          archiveSaves.current.open -= 1;
          void loadWorkspace();
        });
    },
    [api, loadWorkspace],
  );

  const loadUsageOnly = useCallback(
    async (force = false) => {
      if (usageInFlightRef.current) return;
      const now = Date.now();
      if (!force && now - lastAutoUsageAtRef.current < 2_000) return;
      usageInFlightRef.current = true;
      lastAutoUsageAtRef.current = now;
      try {
        const usage = await providersApi.getUsage();
        if (usage !== null) {
          applyProviderSnapshots(latestStatusRef.current, mergeAccountUsage(latestUsageRef.current, usage));
        }
      } catch {
      } finally {
        usageInFlightRef.current = false;
      }
    },
    [providersApi, applyProviderSnapshots],
  );

  const loadProviders = useCallback(async () => {
    if (providersInFlightRef.current) return;
    providersInFlightRef.current = true;
    try {
      const [status, usage] = await Promise.all([providersApi.getStatus(), providersApi.getUsage()]);
      const nextStatus = status ?? latestStatusRef.current;
      const nextUsage = usage ? mergeAccountUsage(latestUsageRef.current, usage) : latestUsageRef.current;
      connectedKeyRef.current = connectedProvidersKey(nextStatus);
      applyProviderSnapshots(nextStatus, nextUsage);
    } catch {
    } finally {
      providersInFlightRef.current = false;
    }
  }, [providersApi, applyProviderSnapshots]);

  const loadGitHubRepositories = useCallback(async () => {
    setGitHubBusy(true);
    try {
      const result = await githubApi.repositories();
      setGitHubRepositories(result.repositories);
    } catch {
    } finally {
      setGitHubBusy(false);
    }
  }, [githubApi]);

  const loadGitHub = useCallback(async () => {
    try {
      const status = await githubApi.status();
      setGitHubStatus(status);
      if (status.state === "connected") {
        const result = await githubApi.repositories();
        setGitHubRepositories(result.repositories);
      } else {
        setGitHubRepositories([]);
      }
    } catch {}
  }, [githubApi]);

  const visibleJobId =
    section === "workspace" && activeJob?.job.status !== "running" && activeJob?.job.id === activeJobId
      ? activeJobId
      : null;
  useEffect(() => {
    if (!visibleJobId || !api?.markJobViewed) return;
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") {
        timer = window.setTimeout(() => {
          if (document.visibilityState === "visible") void api.markJobViewed?.(visibleJobId).catch(() => undefined);
        }, 400);
      }
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [api, visibleJobId]);

  const loadGeneration = useRef(0);
  const loadJob = useCallback(
    async (jobId: string) => {
      if (!api) return;
      try {
        const generation = ++loadGeneration.current;
        const detail = await api.getJob(jobId);
        if (generation !== loadGeneration.current) return;
        setActiveJob(detail);
      } catch (error) {
        setErrorMessage(toErrorMessage(error));
      }
    },
    [api, setActiveJob],
  );

  useEffect(() => {
    if (api) startBackgroundSetup();
  }, [api]);

  useEffect(() => {
    void loadWorkspace();
    void loadProviders();
    void loadGitHub();
  }, [loadWorkspace, loadProviders, loadGitHub]);

  useEffect(() => {
    return githubApi.subscribe((nextStatus) => {
      setGitHubStatus(nextStatus);
      if (nextStatus.state === "connected") {
        void loadGitHubRepositories();
      } else {
        setGitHubRepositories([]);
      }
    });
  }, [githubApi, loadGitHubRepositories]);

  useEffect(() => {
    if (!activeJobId) {
      setActiveJob(null);
      return;
    }
    void loadJob(activeJobId);
  }, [activeJobId, loadJob, setActiveJob]);

  useEffect(() => {
    if (readyProviders === shownProvidersRef.current) return;
    shownProvidersRef.current = readyProviders;
    void loadWorkspace();
    if (activeJobId) void loadJob(activeJobId);
  }, [readyProviders, activeJobId, loadWorkspace, loadJob]);

  useEffect(() => {
    if (!api) return;
    let active = true;
    void api
      .getUpdateState?.()
      .then((state) => {
        if (active && state) {
          setUpdateState(state);
          if (state.phase === "error") setErrorMessage(state.error);
        }
      })
      .catch(() => undefined);
    const unsubUpdate = api.onUpdateEvent?.((state) => {
      setUpdateState(state);
    });
    return () => {
      active = false;
      unsubUpdate?.();
    };
  }, [api]);

  useEffect(() => {
    if (!api) return;
    return api.onEvent((event) => {
      void loadWorkspace();
      if (event.type === "open-job" && event.jobId) {
        setSection("workspace");
        if (event.jobId !== activeJobId) {
          loadGeneration.current++;
          setActiveJob(null);
          setActiveJobId(event.jobId);
          return;
        }
      }
      if (activeJobId && (!event.jobId || event.jobId === activeJobId)) {
        void loadJob(activeJobId);
      }
      if (event.type === "workspace-updated" && document.visibilityState === "visible") {
        void loadUsageOnly(false);
      }
    });
  }, [api, activeJobId, loadWorkspace, loadJob, loadUsageOnly, setActiveJob]);

  useEffect(() => {
    const awaitingIds = workspace.jobs
      .filter((job) => job.status === "awaiting_approval" || job.status === "awaiting_plan_approval")
      .map((job) => job.id);
    const prev = seenAwaitingApprovalRef.current;
    const newlyAwaiting = awaitingIds.some((id) => !prev.has(id));
    seenAwaitingApprovalRef.current = new Set(awaitingIds);

    if (!soundPref.enabled || awaitingIds.length === 0) return;
    if (newlyAwaiting) {
      playApprovalChime();
    }
    if (soundPref.repeatMinutes <= 0) return;

    const timer = setInterval(() => {
      playApprovalChime();
    }, soundPref.repeatMinutes * 60_000);
    return () => clearInterval(timer);
  }, [workspace.jobs, soundPref.enabled, soundPref.repeatMinutes]);

  useEffect(() => {
    let settleTicks = 0;
    const unsub = providersApi.subscribe((update) => {
      let nextStatus = latestStatusRef.current;
      let nextUsage = latestUsageRef.current;
      let needsUsageFetch = false;

      if (update.status) {
        nextStatus = update.status;
        const nextConnectedKey = connectedProvidersKey(nextStatus);
        if (nextConnectedKey !== connectedKeyRef.current) {
          connectedKeyRef.current = nextConnectedKey;
          needsUsageFetch = true;
        }
      }
      if (update.usage) {
        nextUsage = mergeAccountUsage(nextUsage, update.usage);
      }
      if (update.status || update.usage) {
        applyProviderSnapshots(nextStatus, nextUsage);
      }
      if (update.reloadStatus) {
        void loadProviders();
        void loadWorkspace();
        return;
      }
      if (needsUsageFetch) {
        void loadUsageOnly(true);
      } else if (update.reloadUsage && hasMissingUsageForAvailable(nextStatus, nextUsage)) {
        void loadUsageOnly(false);
      }
    });

    const settleTimer = setInterval(() => {
      settleTicks += 1;
      if (settleTicks > 30) {
        clearInterval(settleTimer);
        return;
      }
      if (isAnyCoreProviderChecking(latestStatusRef.current)) {
        void loadProviders();
        void loadWorkspace();
      } else {
        clearInterval(settleTimer);
      }
    }, 1500);

    const periodicTimer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadProviders();
      }
    }, 30_000);

    const onWindowFocus = () => {
      void loadUsageOnly(false);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void loadUsageOnly(false);
      }
    };
    window.addEventListener("focus", onWindowFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      unsub();
      clearInterval(settleTimer);
      clearInterval(periodicTimer);
      window.removeEventListener("focus", onWindowFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [providersApi, loadProviders, loadUsageOnly, loadWorkspace, applyProviderSnapshots]);

  async function runAction<T>(work: () => Promise<T>, onDone?: (result: T) => void): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const result = await work();
      onDone?.(result);
    } catch (error) {
      setErrorMessage(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function runProviderAction(
    target: CoreProviderId | "refresh" | "roles",
    work: () => Promise<unknown>,
  ): Promise<void> {
    setBusyProvider(target);
    setErrorMessage(null);
    try {
      await work();
      await loadProviders();
      await loadWorkspace();
    } catch (error) {
      setErrorMessage(toErrorMessage(error));
    } finally {
      setBusyProvider(null);
    }
  }

  async function runGitHubAction(work: () => Promise<unknown>): Promise<void> {
    setGitHubBusy(true);
    setErrorMessage(null);
    try {
      await work();
      await loadGitHub();
    } catch (error) {
      setErrorMessage(toErrorMessage(error));
    } finally {
      setGitHubBusy(false);
    }
  }

  async function snoozeUpdatePrompt(): Promise<void> {
    setUpdatePromptSnoozed(true);
    if (!api?.downloadUpdateInBackground) return;
    try {
      setUpdateState(await api.downloadUpdateInBackground());
    } catch (error) {
      setErrorMessage(toErrorMessage(error));
    }
  }

  async function handleCheckForUpdates(): Promise<void> {
    if (!api?.checkForUpdates) return;
    try {
      const next = await api.checkForUpdates();
      setUpdateState(next);
      setUpdatePromptSnoozed(false);
    } catch (error) {
      setErrorMessage(toErrorMessage(error));
    }
  }

  async function handleDownloadAndInstallUpdate(): Promise<void> {
    if (!api?.downloadAndInstallUpdate) return;
    try {
      const next = await api.downloadAndInstallUpdate();
      if (next.phase === "error") setErrorMessage(next.error);
      setUpdateState(next);
    } catch (error) {
      setErrorMessage(toErrorMessage(error));
    }
  }

  function handleCreateJob(projectId?: string) {
    if (!api) return;
    void runAction(
      () => api.createJob(projectId ? { projectId } : undefined),
      (detail) => {
        setSection("workspace");
        setActiveJobId(detail.job.id);
        setActiveJob(detail);
        void loadWorkspace();
      },
    );
  }

  function handleOpenMaintenanceFromJob(sourceJob: JobDetail["job"], existingJobId?: string) {
    if (!api) return;
    if (existingJobId) {
      setSection("workspace");
      setActiveJobId(existingJobId);
      return;
    }
    void runAction(
      async () => {
        const created = await api.createJob({
          ...(sourceJob.projectId ? { projectId: sourceJob.projectId } : {}),
          jobKind: "maintenance",
          executionMode: sourceJob.executionMode,
          roleAssignments: sourceJob.roleAssignments,
          roleModelConfigs: sourceJob.roleModelConfigs,
        });
        const folderPath = sourceJob.projectPath ?? sourceJob.draftFolderPath;
        if (!folderPath) return created;
        const baseName =
          sourceJob.projectName ||
          folderPath
            .replace(/[\\/]+$/u, "")
            .split(/[\\/]/u)
            .at(-1) ||
          "Projeto";
        return api.confirmJobStart({
          jobId: created.job.id,
          jobKind: "maintenance",
          title: `Manutenção ${baseName}`,
          taskDescription: "",
          folderPath,
          executionMode: sourceJob.executionMode,
          roleAssignments: sourceJob.roleAssignments,
          roleModelConfigs: sourceJob.roleModelConfigs,
          githubRepoFullName: sourceJob.githubRepoFullName,
          githubRepoPrivate: sourceJob.githubRepoPrivate,
        });
      },
      (detail) => {
        setSection("workspace");
        setActiveJobId(detail.job.id);
        setActiveJob(detail);
        void loadWorkspace();
      },
    );
  }

  if (!api) {
    return (
      <div className="flex h-full items-center justify-center bg-[#111214] p-6">
        <div className="max-w-md rounded-2xl border border-white/[0.08] bg-[#16171b] p-6 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-amber-400" />
          <h1 className="mt-3 text-base font-medium text-zinc-100">Ponte Electron do OpenBot não detectada</h1>
          <p className="mt-2 text-xs leading-relaxed text-zinc-400">
            Abra o TunaBot pelo aplicativo instalado para conectar ao motor local do OpenBot, ao SQLite e ao seletor
            nativo de pastas.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full bg-[#111214]">
      <AppRail
        activeSection={section}
        providers={providers}
        onOpenWorkspace={() => {
          setSection("workspace");
          setSelectedProjectId(null);
          setActiveJobId(null);
          setActiveJob(null);
          void loadWorkspace();
        }}
        onOpenProviders={(focus) => {
          setFocusedProvider(focus ?? null);
          setSection("providers");
          void loadProviders();
          void loadWorkspace();
        }}
        onHoverProviderRing={() => void loadUsageOnly(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {updateState &&
          (updateState.phase === "available" ||
            updateState.phase === "ready-to-install" ||
            updateState.phase === "installing") &&
          (!updatePromptSnoozed || updateState.phase === "installing") && (
            <section
              aria-label="Atualização do TunaBot"
              className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-500/30 bg-blue-950/55 px-5 py-2.5 text-xs text-blue-100"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {updateState.phase === "installing" ? (
                  <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-blue-300" />
                ) : (
                  <Download className="h-4 w-4 shrink-0 text-blue-300" />
                )}
                <div className="min-w-0">
                  {updateState.phase === "ready-to-install" && (
                    <span>
                      Atualização <strong className="font-semibold text-white">v{updateState.latestVersion}</strong>{" "}
                      baixada e pronta (você está na v{updateState.currentVersion}). Deseja instalar agora?
                    </span>
                  )}
                  {updateState.phase === "available" && (
                    <span>
                      Nova versão do TunaBot disponível:{" "}
                      <strong className="font-semibold text-white">v{updateState.latestVersion}</strong> (você está na v
                      {updateState.currentVersion}). Deseja atualizar agora?
                    </span>
                  )}
                  {updateState.phase === "installing" && (
                    <span>
                      Aplicando atualização{" "}
                      <strong className="font-semibold text-white">v{updateState.latestVersion}</strong> e reiniciando o
                      TunaBot...
                    </span>
                  )}
                </div>
              </div>

              {(updateState.phase === "available" || updateState.phase === "ready-to-install") && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDownloadAndInstallUpdate()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f3f4f6] px-3 py-1.5 text-xs font-semibold text-[#111214] transition hover:bg-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {updateState.phase === "ready-to-install" ? "Instalar agora" : "Baixar e instalar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void snoozeUpdatePrompt()}
                    className="rounded-lg border border-blue-400/25 px-2.5 py-1.5 text-xs text-blue-200 transition hover:bg-blue-400/10"
                  >
                    Agora não
                  </button>
                </div>
              )}
            </section>
          )}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 border-b border-rose-500/35 bg-rose-950/50 px-5 py-2.5 text-xs text-rose-200"
          >
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
              {errorMessage}
            </span>
            <button type="button" onClick={() => setErrorMessage(null)} className="text-rose-300 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1">
          {section === "providers" ? (
            <ProvidersPanel
              onGoHome={() => {
                setSection("workspace");
                setActiveJobId(null);
                setActiveJob(null);
                void loadWorkspace();
              }}
              providers={providers}
              roleProviderAvailability={workspace.providerStatus}
              defaultRoleAssignments={workspace.defaultRoleAssignments}
              defaultRoleModelConfigs={workspace.defaultRoleModelConfigs}
              githubStatus={githubStatus}
              githubRepositories={githubRepositories}
              githubBusy={githubBusy}
              focusedProvider={focusedProvider}
              busyProvider={busyProvider}
              hasActiveJob={Boolean(activeJob)}
              onReturnToJob={() => setSection("workspace")}
              updateState={updateState}
              onCheckForUpdates={() => void handleCheckForUpdates()}
              onInstallUpdate={() => void handleDownloadAndInstallUpdate()}
              onRefresh={() => void runProviderAction("refresh", () => providersApi.refreshProviders())}
              onConnect={(provider) => void runProviderAction(provider, () => providersApi.connectProvider(provider))}
              onToggleOn={(provider, on) =>
                void runProviderAction(provider, () => providersApi.setProviderOn(provider, on))
              }
              onSignOut={(provider) => void runProviderAction(provider, () => providersApi.signOutProvider(provider))}
              onDownload={(provider: DownloadableProviderId) =>
                void runProviderAction(provider === "codex" ? "codex" : "claude", () =>
                  providersApi.downloadRuntime(provider),
                )
              }
              onSaveDefaultRoles={(next: JobRoleAssignments) =>
                void runProviderAction("roles", () => api.setDefaultRoleAssignments(next))
              }
              onSaveDefaultRoleModelConfigs={(next: JobRoleModelConfigs) =>
                void runProviderAction("roles", () => api.setDefaultRoleModelConfigs(next))
              }
              autoEscalateReviewEffort={workspace.autoEscalateReviewEffort ?? true}
              onToggleAutoEscalateReviewEffort={
                api.setAutoEscalateReviewEffort
                  ? (enabled: boolean) =>
                      void runProviderAction("roles", async () => {
                        const saved = await api.setAutoEscalateReviewEffort?.(enabled);
                        setWorkspace((current) => ({
                          ...current,
                          autoEscalateReviewEffort: typeof saved === "boolean" ? saved : enabled,
                        }));
                      })
                  : undefined
              }
              onConnectGitHub={() => void runGitHubAction(() => githubApi.connect())}
              onCancelGitHub={() => void runGitHubAction(() => githubApi.cancel())}
              onDisconnectGitHub={() => void runGitHubAction(() => githubApi.disconnect())}
              onOpenGitHubVerification={() => void runGitHubAction(() => githubApi.openVerification())}
              onOpenGitHubInstall={() => void runGitHubAction(() => githubApi.openInstall())}
              onRefreshGitHubRepos={() => void loadGitHubRepositories()}
            />
          ) : activeJob ? (
            <JobWorkspacePage
              key={activeJob.job.id}
              detail={activeJob}
              githubStatus={githubStatus}
              githubRepositories={githubRepositories}
              githubBusy={githubBusy}
              updateState={updateState}
              busy={busy}
              onBack={() => {
                setActiveJobId(null);
                setActiveJob(null);
                void loadWorkspace();
              }}
              onPickFolder={() =>
                void runAction(
                  () => api.pickProjectFolder({ jobId: activeJob.job.id }),
                  (result) => {
                    setActiveJob(result.detail);
                    void loadWorkspace();
                  },
                )
              }
              onWorkAction={(work) =>
                void runAction(
                  () => work(api),
                  (detail) => {
                    if (detail && detail.job.id !== activeJob.job.id) {
                      setSection("workspace");
                      setActiveJobId(detail.job.id);
                    }
                    if (detail) setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onSendMessage={(text, onSent, attachments, options) =>
                void runAction(
                  () =>
                    api.sendMessage({
                      jobId: activeJob.job.id,
                      text,
                      ...(attachments ? { attachments } : {}),
                      ...options,
                    }),
                  (detail) => {
                    onSent();
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onChangeRoles={(roleAssignments) => {
                setActiveJob((prev) => (prev ? { ...prev, job: { ...prev.job, roleAssignments } } : prev));
                void runAction(
                  () => api.setJobRoleAssignments({ jobId: activeJob.job.id, roleAssignments }),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                );
              }}
              onChangeRoleModelConfigs={(roleModelConfigs) => {
                setActiveJob((prev) => (prev ? { ...prev, job: { ...prev.job, roleModelConfigs } } : prev));
                void runAction(
                  () => api.setJobRoleModelConfigs({ jobId: activeJob.job.id, roleModelConfigs }),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                );
              }}
              onSaveProjectAgentConfig={() => {
                const projectId = activeJob.job.projectId;
                if (!projectId) return;
                void runAction(
                  () =>
                    api.setProjectAgentConfig({
                      projectId,
                      roleAssignments: activeJob.job.roleAssignments,
                      roleModelConfigs: activeJob.job.roleModelConfigs,
                    }),
                  () => {
                    void loadJob(activeJob.job.id);
                    void loadWorkspace();
                  },
                );
              }}
              onResetProjectAgentConfig={() => {
                const projectId = activeJob.job.projectId;
                if (!projectId) return;
                void runAction(
                  () =>
                    api.setProjectAgentConfig({
                      projectId,
                      roleAssignments: null,
                      roleModelConfigs: null,
                    }),
                  () => {
                    void loadJob(activeJob.job.id);
                    void loadWorkspace();
                  },
                );
              }}
              onChangeGitHubRepo={(repoFullName, repoPrivate) => {
                setActiveJob((prev) =>
                  prev
                    ? {
                        ...prev,
                        job: {
                          ...prev.job,
                          githubRepoFullName: repoFullName,
                          githubRepoPrivate: repoPrivate,
                        },
                      }
                    : prev,
                );
                void runAction(
                  () => api.setJobGitHubRepo({ jobId: activeJob.job.id, repoFullName, repoPrivate }),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                );
              }}
              onChangeProjectGitHubRepo={(repoFullName, repoPrivate) => {
                const { id: jobId, projectId } = activeJob.job;
                void runAction(
                  async () => {
                    if (projectId) await api.setProjectGitHubRepo({ projectId, repoFullName, repoPrivate });
                    return api.setJobGitHubRepo({ jobId, repoFullName, repoPrivate });
                  },
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                );
              }}
              onRefreshGitHubRepos={() => void loadGitHubRepositories()}
              onConfirmStart={(input) =>
                void runAction(
                  () =>
                    api.confirmJobStart({
                      jobId: activeJob.job.id,
                      jobKind: input.jobKind,
                      title: input.title,
                      taskDescription: input.taskDescription,
                      folderPath: input.folderPath,
                      executionMode: input.executionMode,
                      roleAssignments: input.roleAssignments,
                      roleModelConfigs: input.roleModelConfigs,
                      githubRepoFullName: input.githubRepoFullName,
                      githubRepoPrivate: input.githubRepoPrivate,
                      ...(input.attachments ? { attachments: input.attachments } : {}),
                    }),
                  (detail) => {
                    input.onStarted();
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onApprovePlan={() =>
                void runAction(
                  () => api.approveJobPlan({ jobId: activeJob.job.id }),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onDismissPlan={() =>
                void runAction(
                  () => api.dismissJobPlan(activeJob.job.id),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onResume={() =>
                void runAction(
                  () => api.resumeJob(activeJob.job.id),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onCancelQuotaWait={() =>
                void runAction(
                  () => api.cancelQuotaWait(activeJob.job.id),
                  (detail) => setActiveJob(detail),
                )
              }
              onAnswerPermission={(permissionId, allow) =>
                void runAction(
                  () => api.answerPermission({ jobId: activeJob.job.id, permissionId, allow }),
                  (detail) => setActiveJob(detail),
                )
              }
              onSafePause={(enabled) =>
                void runAction(
                  () => (enabled ? api.requestSafePause(activeJob.job.id) : api.cancelSafePause(activeJob.job.id)),
                  (detail) => setActiveJob(detail),
                )
              }
              onDecideApproval={(input) =>
                void runAction(
                  () =>
                    api.decideApproval({
                      jobId: activeJob.job.id,
                      approved: input.approved,
                      note: input.note,
                      publishToGitHub: input.publishToGitHub,
                      githubRepoFullName: input.githubRepoFullName,
                      githubRepoPrivate: input.githubRepoPrivate,
                    }),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onChangeMode={(executionMode: JobExecutionMode) =>
                void runAction(
                  () => api.setExecutionMode({ jobId: activeJob.job.id, executionMode }),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onOpenProviders={() => {
                setFocusedProvider(null);
                setSection("providers");
                void loadProviders();
                void loadGitHub();
              }}
              onInstallUpdate={() => void handleDownloadAndInstallUpdate()}
              onOpenGitHubRepo={(fullName) => {
                void api.openGitHubRepo?.(fullName).catch((error: unknown) => setErrorMessage(toErrorMessage(error)));
              }}
              existingMaintenanceJob={
                activeJob.job.projectId
                  ? (workspace.jobs.find(
                      (candidate) =>
                        candidate.projectId === activeJob.job.projectId &&
                        candidate.jobKind === "maintenance" &&
                        candidate.id !== activeJob.job.id,
                    ) ?? null)
                  : null
              }
              onOpenMaintenanceJob={(existingJobId) => handleOpenMaintenanceFromJob(activeJob.job, existingJobId)}
              onRenameJob={(title) =>
                void runAction(
                  () => api.renameJob({ jobId: activeJob.job.id, title }),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onDeleteJob={() =>
                void runAction(
                  () => api.deleteJob(activeJob.job.id),
                  () => {
                    void readerCache.update(activeJob.job.id, new Set()).catch(() => undefined);
                    setActiveJobId(null);
                    setActiveJob(null);
                    void loadWorkspace();
                  },
                )
              }
            />
          ) : (
            <WorkspaceHome
              archive={workspace.archive}
              onSetArchived={saveArchived}
              projects={workspace.projects}
              jobs={workspace.jobs}
              providers={providers}
              defaultRoleAssignments={workspace.defaultRoleAssignments}
              updateState={updateState}
              selectedProjectId={selectedProjectId}
              busy={busy}
              onSelectProject={setSelectedProjectId}
              onCreateJob={handleCreateJob}
              onOpenJob={(jobId) => setActiveJobId(jobId)}
              onRenameJob={(jobId, title) =>
                void runAction(
                  () => api.renameJob({ jobId, title }),
                  (detail) => {
                    if (activeJobId === jobId) setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onDeleteProject={(projectId, onDeleted) =>
                void runAction(
                  () => api.deleteProject(projectId),
                  () => {
                    onDeleted();
                    void loadWorkspace();
                  },
                )
              }
              onDeleteJob={(jobId) =>
                void runAction(
                  () => api.deleteJob(jobId),
                  () => {
                    void readerCache.update(jobId, new Set()).catch(() => undefined);
                    if (activeJobId === jobId) {
                      setActiveJobId(null);
                      setActiveJob(null);
                    }
                    void loadWorkspace();
                  },
                )
              }
              onOpenProviders={(focus) => {
                setFocusedProvider(focus ?? null);
                setSection("providers");
                void loadProviders();
                void loadWorkspace();
                void loadGitHub();
              }}
              onInstallUpdate={() => void handleDownloadAndInstallUpdate()}
              onRefresh={() => {
                void runAction(() => loadWorkspace());
                void loadProviders();
                void loadGitHub();
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function connectedProvidersKey(status: AgentStatus | null): string {
  if (!status?.providers) return "";
  return status.providers
    .filter((item) => item.state === "available" && item.connectionState !== "connecting" && !item.off)
    .map((item) => item.id)
    .sort()
    .join(",");
}

function isAnyCoreProviderChecking(status: AgentStatus | null): boolean {
  if (!status) return true;
  if (status.phase === "starting" || status.phase === "restarting") return true;
  const list = status.providers ?? [];
  return CORE_PROVIDERS.some((core) => {
    const found = list.find((entry) => entry.id === core.id);
    if (!found) return true;
    return found.state === "checking" || found.state === "not-started" || found.connectionState === "connecting";
  });
}

function hasMissingUsageForAvailable(status: AgentStatus | null, usage: AccountUsage | null): boolean {
  if (!status?.providers) return false;
  const limits = usage?.limits ?? [];
  return CORE_PROVIDERS.some((core) => {
    const found = status.providers?.find((entry) => entry.id === core.id);
    if (!found || found.off || found.state !== "available") return false;
    return !limits.some((limit) => limit.id === core.id || limit.id.startsWith(`${core.id}:`));
  });
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isOlderJobDetail(next: JobDetail, current: JobDetail): boolean {
  if (next.job.id !== current.job.id) return false;
  if (next.job.updatedAt !== current.job.updatedAt) return next.job.updatedAt < current.job.updatedAt;
  return next.timeline.length < current.timeline.length;
}
