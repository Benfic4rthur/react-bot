import type { DownloadableProviderId } from "@openbot/contracts/ipc";
import {
  DEFAULT_JOB_ROLE_ASSIGNMENTS,
  type JobDetail,
  type JobExecutionMode,
  type JobRoleAssignments,
  type JobWorkspaceOverview,
} from "@openbot/contracts/ipc-jobs";
import { AlertCircle, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppRail } from "./components/AppRail";
import { JobWorkspacePage } from "./components/JobWorkspacePage";
import { ProvidersPanel } from "./components/ProvidersPanel";
import { WorkspaceHome } from "./components/WorkspaceHome";
import { type JobsApi, resolveDesktopJobsApi } from "./lib/jobs-api";
import {
  type CoreProviderId,
  type ProviderQuotaSummary,
  type ProvidersBridgeApi,
  buildProviderQuotaSummaries,
  resolveDesktopProvidersApi,
} from "./lib/providers-api";

export interface AppProps {
  api?: JobsApi | null;
  providersApi?: ProvidersBridgeApi;
}

export function App({ api: injectedApi, providersApi: injectedProvidersApi }: AppProps) {
  const api = injectedApi !== undefined ? injectedApi : resolveDesktopJobsApi();
  const providersApi = useMemo(
    () => injectedProvidersApi ?? resolveDesktopProvidersApi(),
    [injectedProvidersApi],
  );

  const [workspace, setWorkspace] = useState<JobWorkspaceOverview>({
    projects: [],
    jobs: [],
    providerStatus: [],
    defaultRoleAssignments: { ...DEFAULT_JOB_ROLE_ASSIGNMENTS },
  });
  const [providers, setProviders] = useState<ProviderQuotaSummary[]>(() => buildProviderQuotaSummaries(null, null));
  const [section, setSection] = useState<"workspace" | "providers">("workspace");
  const [focusedProvider, setFocusedProvider] = useState<CoreProviderId | null>(null);
  const [busyProvider, setBusyProvider] = useState<CoreProviderId | "refresh" | "roles" | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<JobDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!api) return;
    try {
      const overview = await api.getWorkspace();
      setWorkspace(overview);
    } catch (error) {
      setErrorMessage(toErrorMessage(error));
    }
  }, [api]);

  const loadProviders = useCallback(async () => {
    try {
      const [status, usage] = await Promise.all([providersApi.getStatus(), providersApi.getUsage()]);
      setProviders(buildProviderQuotaSummaries(status, usage));
    } catch {
    }
  }, [providersApi]);

  const loadJob = useCallback(
    async (jobId: string) => {
      if (!api) return;
      try {
        const detail = await api.getJob(jobId);
        setActiveJob(detail);
      } catch (error) {
        setErrorMessage(toErrorMessage(error));
      }
    },
    [api],
  );

  useEffect(() => {
    void loadWorkspace();
    void loadProviders();
  }, [loadWorkspace, loadProviders]);

  useEffect(() => {
    if (!activeJobId) {
      setActiveJob(null);
      return;
    }
    void loadJob(activeJobId);
  }, [activeJobId, loadJob]);

  useEffect(() => {
    if (!api) return;
    return api.onEvent((event) => {
      void loadWorkspace();
      if (activeJobId && (!event.jobId || event.jobId === activeJobId)) {
        void loadJob(activeJobId);
      }
    });
  }, [api, activeJobId, loadWorkspace, loadJob]);

  useEffect(() => {
    const unsub = providersApi.subscribe(() => {
      void loadProviders();
    });
    const timer = setInterval(() => {
      void loadProviders();
    }, 60_000);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [providersApi, loadProviders]);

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

  if (!api) {
    return (
      <div className="flex h-full items-center justify-center bg-[#111214] p-6">
        <div className="max-w-md rounded-2xl border border-white/[0.08] bg-[#16171b] p-6 text-center">
          <AlertCircle className="mx-auto h-8 w-8 text-amber-400" />
          <h1 className="mt-3 text-base font-medium text-zinc-100">Ponte Electron do OpenBot não detectada</h1>
          <p className="mt-2 text-xs leading-relaxed text-zinc-400">
            Abra o ReactBot pelo aplicativo instalado para conectar ao motor local do OpenBot, ao SQLite e ao seletor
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
        onCreateJob={() => handleCreateJob(selectedProjectId ?? undefined)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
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
              providers={providers}
              roleProviderAvailability={workspace.providerStatus}
              defaultRoleAssignments={workspace.defaultRoleAssignments}
              focusedProvider={focusedProvider}
              busyProvider={busyProvider}
              onRefresh={() =>
                void runProviderAction("refresh", () => providersApi.refreshProviders())
              }
              onConnect={(provider) =>
                void runProviderAction(provider, () => providersApi.connectProvider(provider))
              }
              onToggleOn={(provider, on) =>
                void runProviderAction(provider, () => providersApi.setProviderOn(provider, on))
              }
              onSignOut={(provider) =>
                void runProviderAction(provider, () => providersApi.signOutProvider(provider))
              }
              onDownload={(provider: DownloadableProviderId) =>
                void runProviderAction(provider === "codex" ? "codex" : "claude", () =>
                  providersApi.downloadRuntime(provider),
                )
              }
              onSaveDefaultRoles={(next: JobRoleAssignments) =>
                void runProviderAction("roles", () => api.setDefaultRoleAssignments(next))
              }
            />
          ) : activeJob ? (
            <JobWorkspacePage
              detail={activeJob}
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
              onSendMessage={(text) =>
                void runAction(
                  () => api.sendMessage({ jobId: activeJob.job.id, text }),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                )
              }
              onChangeRoles={(roleAssignments) => {
                setActiveJob((prev) =>
                  prev ? { ...prev, job: { ...prev.job, roleAssignments } } : prev,
                );
                void runAction(
                  () => api.setJobRoleAssignments({ jobId: activeJob.job.id, roleAssignments }),
                  (detail) => {
                    setActiveJob(detail);
                    void loadWorkspace();
                  },
                );
              }}
              onConfirmStart={(input) =>
                void runAction(
                  () =>
                    api.confirmJobStart({
                      jobId: activeJob.job.id,
                      taskDescription: input.taskDescription,
                      folderPath: input.folderPath,
                      executionMode: input.executionMode,
                      roleAssignments: input.roleAssignments,
                    }),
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
              onDecideApproval={(approved, note) =>
                void runAction(
                  () => api.decideApproval({ jobId: activeJob.job.id, approved, note }),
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
              }}
              onDeleteJob={() =>
                void runAction(
                  () => api.deleteJob(activeJob.job.id),
                  () => {
                    setActiveJobId(null);
                    setActiveJob(null);
                    void loadWorkspace();
                  },
                )
              }
            />
          ) : (
            <WorkspaceHome
              projects={workspace.projects}
              jobs={workspace.jobs}
              providers={providers}
              defaultRoleAssignments={workspace.defaultRoleAssignments}
              selectedProjectId={selectedProjectId}
              busy={busy}
              onSelectProject={setSelectedProjectId}
              onCreateJob={handleCreateJob}
              onOpenJob={(jobId) => setActiveJobId(jobId)}
              onOpenProviders={(focus) => {
                setFocusedProvider(focus ?? null);
                setSection("providers");
                void loadProviders();
                void loadWorkspace();
              }}
              onRefresh={() => {
                void runAction(() => loadWorkspace());
                void loadProviders();
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
