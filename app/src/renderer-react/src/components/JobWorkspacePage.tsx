import { improvesBetweenStages } from "@openbot/contracts/ipc-job-work";
import type {
  JobDeliverableAction,
  JobDeliverableStatus,
  JobDetail,
  JobExecutionMode,
  JobKind,
  JobLiveAction,
  JobLiveActionKind,
  JobLiveTally,
  JobLiveTask,
  JobMessageAttachment,
  JobQuotaWait,
  JobRoleAssignments,
  JobRoleModelConfigs,
  JobStageId,
  JobTimelineEventKind,
  LaunchJobDeliverableResult,
  TunaBotUpdateState,
} from "@openbot/contracts/ipc-jobs";
import {
  jobProviderDisplayName,
  type OpenJobLinkResult,
  splitJobMessageAttachments,
  workingRole,
} from "@openbot/contracts/ipc-jobs";
import {
  actorForStage,
  conversationText,
  estimateStageProgress,
  PIPELINE_STAGES,
  pendingIssues,
  pendingIssuesLabel,
  plainMarkdownPreview,
  roundProgress,
  splitAtSentence,
  visibleMarkdown,
} from "@openbot/contracts/job-view";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  FileCode2,
  FolderOpen,
  Loader2,
  Mic,
  PanelRight,
  Paperclip,
  PauseCircle,
  Pencil,
  PencilLine,
  Play,
  RotateCcw,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDictation } from "../lib/dictation";
import { DICTATION_SILENCE_SECONDS, useDictationSendMode } from "../lib/dictation-preference";
import type { GitHubConnectorRepository, GitHubConnectorStatus } from "../lib/github-api";
import { useJobViewMode } from "../lib/job-view-preference";
import { resolveDesktopJobsApi } from "../lib/jobs-api";
import { previewUrlFor } from "../lib/preview-url";
import { readPrivateUpdates, savePrivateUpdates } from "../lib/private-updates";
import { prefetchReading, useReaderPlayer } from "../lib/reader-player";
import { formatRoleRuntimeSummary, jobStatusMeta, providerLabel, stageLabel } from "../lib/stage-meta";
import { formatTokens, usageForTimelineEvent } from "../lib/usage-format";
import { AgentAvatar } from "./AgentAvatar";
import { AgentRoleConfig, findUnavailableAssignedRoles } from "./AgentRoleConfig";
import { DeleteJobDialog } from "./DeleteJobDialog";
import { ForceResumeDialog } from "./ForceResumeDialog";
import { GitHubMark, GitHubRepoPicker } from "./GitHubRepoPicker";
import { isStageReceiptEvent, JobActivity, StageReceipt } from "./JobActivity";
import {
  DraftAttachmentList,
  type FilePreviewApi,
  type FilePreviewSource,
  filesFromClipboard,
  JOB_ATTACHMENT_ACCEPT,
  PROGRESS_MIN_BYTES,
  ProgressChip,
  SentAttachmentList,
  useJobAttachmentDraft,
} from "./JobAttachments";
import { JobDeliverableCard } from "./JobDeliverableCard";
import { JobModeToggle } from "./JobModeToggle";
import { JobOnboardingForm, type JobWorkRunner } from "./JobOnboardingForm";
import { JobUsageSummaryCard, usageTaskScopes } from "./JobUsageSummaryCard";
import { AuditMenu, JobWorkPanel } from "./JobWorkPanel";
import { MarkdownMessage } from "./MarkdownMessage";
import { NoteReceipt } from "./NoteReceipt";
import { PermissionCard } from "./PermissionCard";
import { PreviewPanel } from "./PreviewPanel";
import { PrivateUpdatesDialog } from "./PrivateUpdatesDialog";
import { RenameJobDialog } from "./RenameJobDialog";
import { ReplyActions } from "./ReplyActions";
import { RoadmapCard } from "./RoadmapCard";
import { TestWindowStrip } from "./TestWindowStrip";
import { TimelineItem } from "./TimelineItem";
import { UpdateHeaderControl } from "./UpdateHeaderControl";

type TimelineFilter = "all" | "conversation" | "actions" | "files" | "tests" | "review" | "approvals";

interface JobWorkspacePageProps {
  detail: JobDetail;
  githubStatus: GitHubConnectorStatus;
  githubRepositories: GitHubConnectorRepository[];
  githubBusy: boolean;
  updateState?: TunaBotUpdateState | null;
  busy: boolean;
  onBack: () => void;
  onPickFolder: () => void;
  onSendMessage: (
    text: string,
    onSent: () => void,
    attachments?: JobMessageAttachment[],
    options?: { newBranch?: boolean; change?: boolean; forwardOf?: string },
  ) => void;
  onWorkAction?: JobWorkRunner;
  onChangeRoles: (roleAssignments: JobRoleAssignments) => void;
  onChangeRoleModelConfigs: (roleModelConfigs: JobRoleModelConfigs) => void;
  onSaveProjectAgentConfig: () => void;
  onResetProjectAgentConfig: () => void;
  onChangeGitHubRepo: (repoFullName: string | null, repoPrivate: boolean | null) => void;
  onChangeProjectGitHubRepo: (repoFullName: string | null, repoPrivate: boolean | null) => void;
  onRefreshGitHubRepos: () => void;
  onConfirmStart: (input: {
    jobKind: JobKind;
    title?: string;
    taskDescription: string;
    folderPath: string;
    executionMode: JobExecutionMode;
    roleAssignments: JobRoleAssignments;
    roleModelConfigs: JobRoleModelConfigs;
    githubRepoFullName?: string | null;
    githubRepoPrivate?: boolean | null;
    attachments?: JobMessageAttachment[];
    onStarted: () => void;
  }) => void;
  onApprovePlan: () => void;
  onDismissPlan: () => void;
  onResume: () => void;
  onSafePause?: (enabled: boolean) => void;
  onAnswerPermission?: (permissionId: string, allow: boolean) => void;
  onCancelQuotaWait?: () => void;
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
  onRenameJob: (title: string) => void;
  onDeleteJob: () => void;
  onOpenGitHubRepo?: (fullName: string) => void;
  existingMaintenanceJob?: { id: string; title: string } | null;
  onOpenMaintenanceJob?: (existingJobId?: string) => void;
}

const DETAILS_PANEL_STORAGE_KEY = "reactbot.detailsPanelOpen";
const DETAILS_TITLE_STORAGE_KEY = "reactbot.detailsTitleOpen";
const DETAILS_DELIVERABLE_STORAGE_KEY = "reactbot.detailsDeliverableOpen";
const DETAILS_AGENTS_STORAGE_KEY = "reactbot.detailsAgentsOpen";
const DETAILS_FILES_STORAGE_KEY = "reactbot.detailsFilesOpen";
const DETAILS_TESTS_STORAGE_KEY = "reactbot.detailsTestsOpen";
const DETAILS_REVIEWS_STORAGE_KEY = "reactbot.detailsReviewsOpen";

function taskDraftKey(jobId: string): string {
  return `tunabot.task-draft.${jobId}`;
}

function readTaskDraft(jobId: string): string | null {
  try {
    return window.sessionStorage.getItem(taskDraftKey(jobId));
  } catch {
    return null;
  }
}

function writeTaskDraft(jobId: string, text: string | null): void {
  try {
    if (text === null) window.sessionStorage.removeItem(taskDraftKey(jobId));
    else window.sessionStorage.setItem(taskDraftKey(jobId), text);
  } catch {}
}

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
  onChangeRoleModelConfigs,
  onSaveProjectAgentConfig,
  onResetProjectAgentConfig,
  onChangeGitHubRepo,
  onChangeProjectGitHubRepo,
  onRefreshGitHubRepos,
  onConfirmStart,
  onApprovePlan,
  onDismissPlan,
  onResume,
  onSafePause,
  onAnswerPermission,
  onCancelQuotaWait,
  onDecideApproval,
  onChangeMode,
  onOpenProviders,
  onInstallUpdate,
  onRenameJob,
  onDeleteJob,
  onOpenGitHubRepo,
  existingMaintenanceJob = null,
  onOpenMaintenanceJob,
  onWorkAction,
}: JobWorkspacePageProps) {
  const reader = useReaderPlayer();
  useEffect(() => {
    document.title = `TunaBot — ${detail.job.title}`;
    return () => {
      document.title = "TunaBot — Projetos e Trabalhos";
    };
  }, [detail.job.title]);
  const detailed = useJobViewMode() === "detailed";
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const openPreview = useCallback((target: string) => {
    const url = previewUrlFor(target);
    if (!url) return false;
    setPreviewUrl(url);
    return true;
  }, []);
  const openPreviewExternally = useCallback(
    (url: string) =>
      void resolveDesktopJobsApi()
        ?.openJobLink?.({ jobId: detail.job.id, target: url })
        .catch(() => undefined),
    [detail.job.id],
  );
  const seenTimeline = useRef(detail.timeline.length);
  useEffect(() => {
    const fresh = detail.timeline.slice(seenTimeline.current);
    seenTimeline.current = detail.timeline.length;
    for (const event of fresh.toReversed()) {
      if (event.actor === "user") continue;
      const url = firstLocalUrl(event.body);
      if (url) {
        openPreview(url);
        return;
      }
    }
  }, [detail.timeline, openPreview]);
  const openLink = useCallback(
    async (target: string): Promise<OpenJobLinkResult> => {
      if (openPreview(target)) return "opened";
      const api = resolveDesktopJobsApi();
      if (!api?.openJobLink) return "blocked";
      return api.openJobLink({ jobId: detail.job.id, target });
    },
    [detail.job.id, openPreview],
  );
  const filePreviewApi = useMemo((): FilePreviewApi | undefined => {
    const api = resolveDesktopJobsApi();
    const previewJobFile = api?.previewJobFile;
    const openJobFileExternally = api?.openJobFileExternally;
    const releaseJobFilePreview = api?.releaseJobFilePreview;
    if (!previewJobFile || !openJobFileExternally || !releaseJobFilePreview) return undefined;
    const jobId = detail.job.id;
    const toSource = (source: FilePreviewSource) =>
      "target" in source
        ? { jobId, target: source.target, name: null, dataBase64: null }
        : { jobId, target: null, name: source.name, dataBase64: source.dataBase64 };
    return {
      load: (source) => previewJobFile(toSource(source)),
      openExternally: (source) => openJobFileExternally(toSource(source)),
      release: (pageUrl) => void releaseJobFilePreview(pageUrl).catch(() => undefined),
    };
  }, [detail.job.id]);
  const { job, stageRuns, timeline, changedFiles, testResults, reviews, approvals, providerStatus } = detail;
  const isPreStart = job.status === "awaiting_intake" || job.status === "awaiting_confirmation";
  const [composerText, setComposerText] = useState(() =>
    isPreStart ? (readTaskDraft(job.id) ?? (job.draftTask || job.taskDescription)) : "",
  );
  useEffect(() => {
    writeTaskDraft(job.id, isPreStart ? composerText : null);
  }, [job.id, isPreStart, composerText]);
  const attachmentDraft = useJobAttachmentDraft();
  const [sendingAttachments, setSendingAttachments] = useState<{ name: string; size: number } | null>(null);
  useEffect(() => {
    if (!busy) setSendingAttachments(null);
  }, [busy]);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement>(null);
  const dictationBase = useRef("");
  const pendingSendAfterDictation = useRef(false);
  const dictationSendMode = useDictationSendMode();
  const composerForm = useRef<HTMLFormElement>(null);
  const [changeModeFor, setChangeModeFor] = useState<string | null>(null);
  const [improvingFor, setImprovingFor] = useState<string | null>(null);
  const [autoSendNonce, setAutoSendNonce] = useState(0);
  const dictation = useDictation((text) => setComposerText(dictationBase.current + text), {
    silenceSeconds: dictationSendMode === "silence" ? DICTATION_SILENCE_SECONDS : null,
    onFinished: (reason, finalText) => {
      const shouldSend =
        !isPreStart && (pendingSendAfterDictation.current || (reason === "silence" && finalText.length > 0));
      pendingSendAfterDictation.current = false;
      if (shouldSend) setAutoSendNonce(Date.now());
    },
  });
  useEffect(() => {
    if (autoSendNonce) composerForm.current?.requestSubmit();
  }, [autoSendNonce]);
  useEffect(() => {
    const textarea = composerTextareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    const nextHeight = composerText.length === 0 ? 48 : Math.max(48, Math.min(textarea.scrollHeight, 240));
    textarea.style.height = `${nextHeight}px`;
    if (textarea.scrollHeight > 240) {
      textarea.scrollTop = textarea.scrollHeight;
    }
  }, [composerText]);
  const toggleDictation = () => {
    pendingSendAfterDictation.current = false;
    if (dictation.phase === "idle") dictationBase.current = composerText.trim() ? `${composerText.trimEnd()} ` : "";
    dictation.toggle();
  };
  const [jobKind, setJobKind] = useState<JobKind>(job.jobKind);
  const [maintenanceTitle, setMaintenanceTitle] = useState("");
  const [nextInNewBranch, setNextInNewBranch] = useState(false);
  const [maintenanceTitleEdited, setMaintenanceTitleEdited] = useState(false);
  const [approvalNote, setApprovalNote] = useState("");
  const [filter, setFilter] = useState<TimelineFilter>("conversation");
  const [renamingJob, setRenamingJob] = useState(false);
  const [titleDraft, setTitleDraft] = useState(job.title);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmingForce, setConfirmingForce] = useState(false);
  const resume = () => (detail.quotaWait?.early ? setConfirmingForce(true) : onResume());
  const [showDetails, setShowDetails] = useState(() => readStoredBoolean(DETAILS_PANEL_STORAGE_KEY, true));
  const [showDetailsTitle, setShowDetailsTitle] = useState(() => readStoredBoolean(DETAILS_TITLE_STORAGE_KEY, true));
  const [showDetailsDeliverable, setShowDetailsDeliverable] = useState(() =>
    readStoredBoolean(DETAILS_DELIVERABLE_STORAGE_KEY, true),
  );
  const [showDetailsAgents, setShowDetailsAgents] = useState(() =>
    readStoredBoolean(DETAILS_AGENTS_STORAGE_KEY, false),
  );
  const [showDetailsFiles, setShowDetailsFiles] = useState(() => readStoredBoolean(DETAILS_FILES_STORAGE_KEY, true));
  const [showDetailsTests, setShowDetailsTests] = useState(() => readStoredBoolean(DETAILS_TESTS_STORAGE_KEY, true));
  const [showDetailsReviews, setShowDetailsReviews] = useState(() =>
    readStoredBoolean(DETAILS_REVIEWS_STORAGE_KEY, true),
  );
  const [deliverable, setDeliverable] = useState<JobDeliverableStatus | null>(null);
  const [configuringUpdates, setConfiguringUpdates] = useState(false);
  const [updatesNoticeClosed, setUpdatesNoticeClosed] = useState(false);
  const [deliverableLoading, setDeliverableLoading] = useState(false);
  const [launchingDeliverable, setLaunchingDeliverable] = useState<JobDeliverableAction | null>(null);
  const [deliverableFeedback, setDeliverableFeedback] = useState<LaunchJobDeliverableResult | null>(null);

  const refreshDeliverable = useCallback(async () => {
    const api = resolveDesktopJobsApi();
    if (!api?.inspectDeliverable) return;
    setDeliverableLoading(true);
    try {
      const next = await api.inspectDeliverable(job.id);
      setDeliverable(next);
    } catch {
      setDeliverable(null);
    } finally {
      setDeliverableLoading(false);
    }
  }, [job.id]);

  useEffect(() => {
    if ((!job.projectPath && !job.draftFolderPath) || job.status === "awaiting_intake") {
      setDeliverable(null);
      return;
    }
    void refreshDeliverable();
  }, [job.status, job.projectPath, job.draftFolderPath, refreshDeliverable]);

  const inspectedRepo = useRef(job.githubRepoFullName);
  useEffect(() => {
    if (inspectedRepo.current === job.githubRepoFullName) return;
    inspectedRepo.current = job.githubRepoFullName;
    void refreshDeliverable();
  }, [job.githubRepoFullName, refreshDeliverable]);

  const handleLaunchDeliverable = useCallback(
    async (action: JobDeliverableAction) => {
      const api = resolveDesktopJobsApi();
      if (!api?.launchDeliverable) return;
      setLaunchingDeliverable(action);
      setDeliverableFeedback(null);
      try {
        const result = await api.launchDeliverable({ jobId: job.id, action });
        setDeliverableFeedback(result);
        if (result.url && previewUrlFor(result.url)) {
          setPreviewUrl(result.url);
        }
        if (action === "run_installer" || action === "start_local_web") {
          void refreshDeliverable();
        }
      } catch (error) {
        setDeliverableFeedback({
          outcome: "failed",
          message: error instanceof Error ? error.message : "Não foi possível abrir a aplicação.",
          url: null,
        });
      } finally {
        setLaunchingDeliverable(null);
      }
    },
    [job.id, refreshDeliverable],
  );

  const quickDeliverableAction: { action: JobDeliverableAction; label: string } | null =
    deliverable?.kind === "desktop_app"
      ? deliverable.updateVersion
        ? { action: "run_installer", label: `Atualizar programa (${deliverable.updateVersion})` }
        : deliverable.installed
          ? { action: "open_installed", label: "Abrir aplicativo" }
          : deliverable.installerPath
            ? { action: "run_installer", label: "Instalar aplicativo (.exe)" }
            : deliverable.unpackedExecutablePath
              ? { action: "open_unpacked", label: "Testar aplicativo" }
              : null
      : deliverable?.kind === "web_app"
        ? deliverable.githubPagesUrl || deliverable.webUrl
          ? { action: "open_web", label: deliverable.githubPagesUrl ? "Abrir site" : "Abrir prévia" }
          : deliverable.canStartLocalDev
            ? { action: "start_local_web", label: "Abrir prévia local" }
            : null
        : null;

  function toggleDetails() {
    setShowDetails((current) => {
      const next = !current;
      writeStoredBoolean(DETAILS_PANEL_STORAGE_KEY, next);
      return next;
    });
  }

  function toggleDetailsTitle() {
    setShowDetailsTitle((current) => {
      const next = !current;
      writeStoredBoolean(DETAILS_TITLE_STORAGE_KEY, next);
      return next;
    });
  }

  function toggleDetailsDeliverable() {
    setShowDetailsDeliverable((current) => {
      const next = !current;
      writeStoredBoolean(DETAILS_DELIVERABLE_STORAGE_KEY, next);
      return next;
    });
  }

  function toggleDetailsAgents() {
    setShowDetailsAgents((current) => {
      const next = !current;
      writeStoredBoolean(DETAILS_AGENTS_STORAGE_KEY, next);
      return next;
    });
  }

  function toggleDetailsFiles() {
    setShowDetailsFiles((current) => {
      const next = !current;
      writeStoredBoolean(DETAILS_FILES_STORAGE_KEY, next);
      return next;
    });
  }

  function toggleDetailsTests() {
    setShowDetailsTests((current) => {
      const next = !current;
      writeStoredBoolean(DETAILS_TESTS_STORAGE_KEY, next);
      return next;
    });
  }

  function toggleDetailsReviews() {
    setShowDetailsReviews((current) => {
      const next = !current;
      writeStoredBoolean(DETAILS_REVIEWS_STORAGE_KEY, next);
      return next;
    });
  }

  useEffect(() => {
    setJobKind(job.jobKind);
  }, [job.jobKind]);

  const prevJobTitleRef = useRef(job.title);
  useEffect(() => {
    if (prevJobTitleRef.current !== job.title) {
      prevJobTitleRef.current = job.title;
      setTitleDraft(job.title);
    }
  }, [job.title]);

  const statusMeta = jobStatusMeta(job);
  const isFinished = job.status === "approved" || job.status === "completed";
  const isAwaitingPlanApproval = job.status === "awaiting_plan_approval";
  const publishing = job.githubPublishStatus === "publishing";
  const roadmap = detail.work?.roadmap;
  const policy = detail.work?.policy;
  const canPublish = Boolean(
    job.githubRepoFullName && (job.jobKind !== "maintenance" || policy) && policy?.strategy !== "local_only",
  );
  const stageNumber = roadmap?.activeJobId === job.id && roadmap.current !== null ? roadmap.current + 1 : 0;
  const improvement = improvesBetweenStages(job, roadmap);
  const stageGoesToGitHub = (stageNumber > 0 || improvement) && canPublish;
  const isLockedApprovedCreation = job.jobKind === "task" && job.status === "approved" && !publishing;
  const canImprove = isLockedApprovedCreation && improvement && job.githubPublishStatus !== "failed";
  const improving = canImprove && improvingFor === job.id;
  useEffect(() => {
    if (improving) composerTextareaRef.current?.focus();
  }, [improving]);
  const currentRuns = stageRuns.slice(stageRuns.map((run) => run.stage).lastIndexOf("gpt_plan"));
  const isInterrupted = job.status === "paused_interrupted" || job.status === "failed";
  const isAwaitingApproval = job.status === "awaiting_approval";
  const selectedFolder = job.draftFolderPath ?? job.projectPath ?? "";
  const selectedFolderName = job.projectName ?? folderBaseName(selectedFolder);
  const autoMaintenanceName = selectedFolderName ? `Manutenção ${selectedFolderName}` : "";

  useEffect(() => {
    if (!maintenanceTitleEdited) {
      setMaintenanceTitle(autoMaintenanceName);
    }
  }, [autoMaintenanceName, maintenanceTitleEdited]);

  const unavailableRoles = findUnavailableAssignedRoles(job.roleAssignments, providerStatus);
  const isMaintenanceDraft = jobKind === "maintenance";
  const isOnboardingDraft = jobKind === "onboarding";
  const isTaskIntake = isPreStart && !isOnboardingDraft;
  const offerNewBranch =
    job.jobKind === "maintenance" &&
    Boolean(detail.work?.branch) &&
    detail.work?.branch?.state === "active" &&
    (job.status === "approved" || job.status === "completed");
  const inputPending = dictation.phase !== "idle" || attachmentDraft.reading.length > 0;
  const hasTask = composerText.trim().length > 0 || attachmentDraft.attachments.length > 0;
  const canConfirm =
    isPreStart &&
    selectedFolder.trim().length > 0 &&
    (isMaintenanceDraft || (hasTask && !inputPending && unavailableRoles.length === 0)) &&
    !busy;

  const agentConfigPanel = (
    <AgentRoleConfig
      title={`${isOnboardingDraft ? "5" : "4"}. Agentes, modelo e esforço para este trabalho`}
      subtitle="Esta escolha fica salva neste trabalho. Você também pode salvar como padrão deste projeto."
      assignments={job.roleAssignments}
      modelConfigs={job.roleModelConfigs}
      providers={providerStatus}
      disabled={busy}
      compact
      idPrefix="job-role-select"
      hasProjectDefault={Boolean(detail.project?.roleAssignments || detail.project?.roleModelConfigs)}
      projectDefaultLabel={
        detail.project?.roleAssignments || detail.project?.roleModelConfigs ? "Padrão do projeto ativo" : undefined
      }
      onChange={onChangeRoles}
      onChangeModelConfigs={onChangeRoleModelConfigs}
      onSaveAsProjectDefault={job.projectId ? onSaveProjectAgentConfig : undefined}
      onResetProjectDefault={job.projectId ? onResetProjectAgentConfig : undefined}
    />
  );

  const sandbox = job.executionMode === "local_sandbox";
  const conversation = filter === "conversation";
  const scrollArea = useRef<HTMLDivElement>(null);
  const lastEvent = timeline.at(-1)?.id;
  useEffect(() => {
    const area = scrollArea.current;
    if (area && conversation && !isPreStart && lastEvent) area.scrollTop = area.scrollHeight;
  }, [conversation, isPreStart, lastEvent]);

  const [stagesOpen, setStagesOpen] = useState(false);
  const stagesCard = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const area = scrollArea.current;
    const card = stagesCard.current;
    if (!stagesOpen || !area || !card) return;
    const reveal = () => {
      const box = area.getBoundingClientRect();
      const { top, bottom, height } = card.getBoundingClientRect();
      area.scrollTop += height > box.height ? top - box.top : bottom - box.bottom + STAGES_GAP;
    };
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(area);
    return () => observer.disconnect();
  }, [stagesOpen]);

  const filteredTimeline = conversation ? [] : timeline.filter((event) => matchesFilter(event.kind, filter));
  const lastAction = [...timeline]
    .reverse()
    .find(
      (event) =>
        event.actor !== "system" &&
        event.kind !== "agent_action" &&
        event.kind !== "stage_started" &&
        (event.kind !== "decision" || event.stage !== "intake" || event.metadata.task),
    );
  const pendingApproval = approvals.find((entry) => entry.status === "pending") ?? null;
  const leftover = pendingIssues(detail);
  const pendingApprovalEventIndex = pendingApproval
    ? timeline.findLastIndex(
        (event) => event.kind === "approval_request" && event.metadata.approvalId === pendingApproval.id,
      )
    : -1;
  const recent = useMemo(() => {
    const replies: { id: string; text: string }[] = [];
    if (isAwaitingApproval && pendingApproval?.summary.trim()) {
      replies.unshift({ id: `approval:${pendingApproval.id}`, text: pendingApproval.summary });
    }
    for (let index = timeline.length - 1; index >= 0 && replies.length < 3; index--) {
      const event = timeline[index];
      if (!event || event.actor === "user") continue;
      if (
        event.kind === "stage_completed" &&
        (timeline[index + 1]?.metadata.nothingToDo || timeline[index + 1]?.metadata.planProposal)
      )
        continue;
      const text =
        conversationText(event, pendingApproval?.id, isPreStart) ?? (isStageReceiptEvent(event) ? event.body : null);
      if (text) replies.unshift({ id: event.id, text });
    }
    return replies;
  }, [timeline, pendingApproval?.id, pendingApproval?.summary, isAwaitingApproval, isPreStart]);
  const lastReplyId = recent.at(-1)?.id;
  const [first, second, third] = recent.map((reply) => reply.text);
  const { voice, voiceReadyCount } = reader;
  useEffect(() => {
    if (voice && voiceReadyCount >= 0)
      return prefetchReading(
        job.id,
        [first, second, third].filter((text) => text !== undefined),
      );
  }, [job.id, first, second, third, voice, voiceReadyCount]);
  const coordinatorLabel = providerLabel(job.roleAssignments.plan);
  const implementerRuntime = formatRoleRuntimeSummary(
    job.roleAssignments.implement,
    job.roleModelConfigs.implement,
    providerStatus,
  );

  function stageState(stageId: JobStageId): "done" | "active" | "interrupted" | "pending" {
    if (job.status === "approved") return "done";
    if (job.status === "completed") return stageId === "gpt_plan" ? "done" : "pending";
    if (job.status === "awaiting_plan_approval") {
      return stageId === "gpt_plan" ? "active" : "pending";
    }
    if (stageId === "user_approval") {
      if (job.status === "awaiting_approval") return "active";
      return "pending";
    }
    if ((job.status === "paused_interrupted" || job.status === "failed") && job.interruptedStage === stageId) {
      return "interrupted";
    }
    if (job.status === "running" && job.currentStage === stageId) return "active";
    const completed = currentRuns.some((run) => run.stage === stageId && run.status === "completed");
    return completed ? "done" : "pending";
  }

  function clearInput() {
    dictationBase.current = "";
    setComposerText("");
    setImprovingFor(null);
    attachmentDraft.clear();
  }

  function showSendingProgress() {
    const attachments = attachmentDraft.attachments;
    const totalSize = attachments.reduce((sum, attachment) => sum + attachment.size, 0);
    if (totalSize < PROGRESS_MIN_BYTES) return;
    setSendingAttachments({
      name: attachments.length === 1 ? (attachments[0]?.name ?? "") : `${attachments.length} anexos`,
      size: totalSize,
    });
  }

  function handleConfirmStart() {
    const attachments = isMaintenanceDraft ? [] : attachmentDraft.attachments;
    if (attachments.length > 0) showSendingProgress();
    onConfirmStart({
      jobKind,
      title: isMaintenanceDraft ? maintenanceTitle.trim() || undefined : undefined,
      taskDescription: isMaintenanceDraft ? "" : composerText.trim(),
      folderPath: selectedFolder,
      executionMode: job.executionMode,
      roleAssignments: job.roleAssignments,
      roleModelConfigs: job.roleModelConfigs,
      githubRepoFullName: job.githubRepoFullName,
      githubRepoPrivate: job.githubRepoPrivate,
      ...(attachments.length > 0
        ? { attachments: attachments.map(({ name, dataBase64 }) => ({ name, dataBase64 })) }
        : {}),
      onStarted: clearInput,
    });
  }

  function acceptPastedFiles(event: React.ClipboardEvent) {
    if (event.clipboardData.files.length === 0) return;
    event.preventDefault();
    void attachmentDraft.addFiles(filesFromClipboard(event.clipboardData));
  }

  function acceptDroppedFiles(event: React.DragEvent) {
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    void attachmentDraft.addFiles(filesFromClipboard(event.dataTransfer));
  }

  const canChangeNow = job.status === "running" && !detail.work?.flow;
  const changeMode = canChangeNow && changeModeFor === job.id;

  function handleSend(event: React.FormEvent) {
    event.preventDefault();
    if (dictation.phase === "recording") {
      pendingSendAfterDictation.current = true;
      dictation.stop();
      return;
    }
    if (dictation.phase === "finishing") {
      pendingSendAfterDictation.current = true;
      return;
    }
    const trimmed = composerText.trim();
    const attachments = attachmentDraft.attachments;
    if ((!trimmed && attachments.length === 0) || busy || publishing || attachmentDraft.reading.length > 0) return;
    setFilter("conversation");
    dictationBase.current = "";
    showSendingProgress();
    onSendMessage(
      trimmed,
      clearInput,
      attachments.length > 0 ? attachments.map(({ name, dataBase64 }) => ({ name, dataBase64 })) : undefined,
      offerNewBranch && nextInNewBranch ? { newBranch: true } : changeMode ? { change: true } : undefined,
    );
    setChangeModeFor(null);
    setNextInNewBranch(false);
  }

  const workerId = job.roleAssignments[workingRole(job) ?? "implement"];
  const cannotSend =
    busy ||
    publishing ||
    dictation.phase === "preparing" ||
    dictation.phase === "finishing" ||
    attachmentDraft.reading.length > 0 ||
    (dictation.phase !== "recording" && composerText.trim().length === 0 && attachmentDraft.attachments.length === 0);

  const inputTools = (
    <>
      {dictation.available && (
        <button
          type="button"
          onClick={toggleDictation}
          disabled={busy || publishing || dictation.phase === "preparing" || dictation.phase === "finishing"}
          aria-label={dictation.phase === "recording" ? "Parar ditado" : "Ditar por voz"}
          title={
            dictation.phase === "recording"
              ? "Parar o ditado"
              : "Ditar por voz: fale e o texto aparece aqui. Roda no seu computador, sem internet."
          }
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition disabled:opacity-50 ${dictation.phase === "recording" ? "bg-red-500/20 text-red-300 hover:bg-red-500/30" : "text-zinc-300 hover:bg-white/[0.08] hover:text-white"}`}
        >
          {dictation.phase === "preparing" || dictation.phase === "finishing" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : dictation.phase === "recording" ? (
            <Square className="h-3.5 w-3.5 fill-current" />
          ) : (
            <Mic className="h-4 w-4" />
          )}
        </button>
      )}
      <input
        ref={attachmentInputRef}
        type="file"
        multiple
        accept={JOB_ATTACHMENT_ACCEPT}
        className="hidden"
        aria-label="Escolher arquivos para anexar"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void attachmentDraft.addFiles(files);
        }}
      />
      <button
        type="button"
        onClick={() => attachmentInputRef.current?.click()}
        disabled={busy || publishing}
        aria-label="Anexar arquivos"
        title="Anexar arquivos (PDF, Word, imagens…). Também dá para arrastar ou colar com Ctrl+V"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-300 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
      >
        <Paperclip className="h-4 w-4" />
      </button>
    </>
  );
  const inputAttachments = (
    <>
      <DraftAttachmentList
        attachments={attachmentDraft.attachments}
        reading={attachmentDraft.reading}
        onRemove={attachmentDraft.remove}
        preview={filePreviewApi}
      />
      {sendingAttachments && (
        <div className="px-1 pb-2">
          <ProgressChip name={sendingAttachments.name} loaded={null} size={sendingAttachments.size} label="Enviando" />
        </div>
      )}
    </>
  );
  const inputStatus = (
    <>
      {dictation.phase === "finishing" && (
        <p role="status" className="mx-auto mt-1.5 flex max-w-3xl items-center gap-2 px-1 text-xs text-sky-200">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Finalizando a transcrição do áudio…
        </p>
      )}
      {dictation.phase === "preparing" && (
        <p role="status" className="mx-auto mt-1.5 max-w-3xl px-1 text-xs text-sky-200">
          {dictation.progress === null
            ? "Preparando o ditado…"
            : `Baixando o modelo de ditado (só na primeira vez, 670 MB): ${Math.round(dictation.progress)}%`}
        </p>
      )}
      {dictation.phase === "recording" && (
        <p role="status" className="mx-auto mt-1.5 flex max-w-3xl items-center gap-1.5 px-1 text-xs text-red-200">
          <span className="h-2 w-2 animate-pulse rounded-full bg-red-400" />
          {dictationSendMode === "silence" && !isPreStart
            ? `Ouvindo… quando você parar de falar por ${DICTATION_SILENCE_SECONDS} segundos, o pedido é enviado sozinho.`
            : "Ouvindo… o texto aparece na caixa enquanto você fala. Clique no quadrado para terminar."}
        </p>
      )}
      {dictation.error && (
        <p role="alert" className="mx-auto mt-1.5 max-w-3xl px-1 text-xs text-red-300">
          {dictation.error}
        </p>
      )}
      {attachmentDraft.error && (
        <p role="alert" className="mx-auto mt-1.5 max-w-3xl px-1 text-xs text-red-300">
          {attachmentDraft.error}
        </p>
      )}
    </>
  );

  return (
    <div className="flex h-full flex-col bg-[#111214]">
      {configuringUpdates && deliverable?.privateUpdatesRepo && (
        <PrivateUpdatesDialog
          repoFullName={deliverable.privateUpdatesRepo}
          onOpenLink={openLink}
          onUseRequest={
            job.jobKind === "onboarding" || isPreStart
              ? null
              : (text) => {
                  setComposerText(composerText.trim() ? `${composerText.trimEnd()}\n\n${text}` : text);
                  setConfiguringUpdates(false);
                }
          }
          onClose={() => setConfiguringUpdates(false)}
        />
      )}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-[#131417] px-5 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#1a1c20] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#23262c]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Projetos
          </button>

          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="sr-only">{job.title}</h1>
            <span
              role="status"
              aria-label="Status do trabalho"
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusMeta.badgeClass}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
              {statusMeta.label}
            </span>
            <span
              title={`Cada rodada é um ciclo de implementar, testar e revisar. A rodada 1 implementa o plano aprovado; as seguintes corrigem o que a revisão apontou. No máximo ${job.maxRevisionRounds} rodadas.`}
              className="shrink-0 cursor-help rounded-md bg-white/[0.05] px-2 py-0.5 font-mono text-[11px] text-zinc-400"
            >
              Rodada {job.revisionRound} de {job.maxRevisionRounds}
            </span>
            {!isPreStart && (
              <GitHubRepoPicker
                value={job.githubRepoFullName}
                valuePrivate={job.githubRepoPrivate}
                githubStatus={githubStatus}
                repositories={githubRepositories}
                loadingRepos={githubBusy}
                disabled={busy}
                locked={job.status === "running" || job.githubPublishStatus === "publishing"}
                compact
                onSelect={onChangeProjectGitHubRepo}
                onRefreshRepos={onRefreshGitHubRepos}
                onOpenGitHubSettings={onOpenProviders}
                onOpenRepo={onOpenGitHubRepo}
              />
            )}
            {job.githubPublishStatus === "publishing" && (
              <span className="shrink-0 rounded-full border border-blue-400/30 bg-blue-500/15 px-2.5 py-0.5 text-[11px] font-medium text-blue-200">
                Publicando no GitHub...
              </span>
            )}
            {job.githubPublishStatus === "published" && (
              <span className="shrink-0 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200">
                Publicado no GitHub
              </span>
            )}
            {job.githubPublishStatus === "failed" && (
              <span className="shrink-0 rounded-full border border-rose-400/30 bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-medium text-rose-200">
                Falha ao publicar no GitHub
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {job.jobKind === "maintenance" && !isPreStart && (
            <>
              <button
                type="button"
                className="rounded-lg border border-white/10 px-3 py-2 text-xs"
                onClick={() => document.getElementById("job-work")?.scrollIntoView({ block: "start" })}
              >
                {detail.work?.policy ? "Projeto e Git" : "Configurar Git"}
              </button>
              <AuditMenu detail={detail} busy={busy} onRun={onWorkAction} />
            </>
          )}
          {onInstallUpdate && <UpdateHeaderControl updateState={updateState} onInstallUpdate={onInstallUpdate} />}

          <button
            type="button"
            onClick={toggleDetails}
            aria-pressed={showDetails}
            className="hidden items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#191a1e] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#23262c] md:inline-flex"
          >
            <PanelRight className="h-3.5 w-3.5 text-zinc-400" />
            {showDetails ? "Ocultar detalhes" : "Detalhes"}
          </button>

          <JobModeToggle
            mode={job.executionMode}
            locked={busy || job.status === "running"}
            onChangeMode={onChangeMode}
          />

          {job.status === "running" && onSafePause && (
            <button
              type="button"
              onClick={() => onSafePause(!detail.safePauseRequested)}
              disabled={busy}
              title={
                detail.safePauseRequested
                  ? "A pausa acontece quando a tarefa atual terminar. Clique para cancelar a pausa."
                  : "Pausa quando a tarefa atual terminar, com o progresso salvo. Depois é só retomar."
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                detail.safePauseRequested
                  ? "border-orange-400/40 bg-orange-500/15 text-orange-200 hover:bg-orange-500/25"
                  : "border-white/[0.12] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
              }`}
            >
              <PauseCircle className="h-3.5 w-3.5" />
              {detail.safePauseRequested ? "Pausa pedida · cancelar" : "Pausar com segurança"}
            </button>
          )}

          {(isInterrupted || (job.status === "cancelled" && job.jobKind === "onboarding")) && (
            <button
              type="button"
              onClick={resume}
              disabled={busy || unavailableRoles.length > 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-orange-400 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-orange-300 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {job.status === "cancelled"
                ? "Reiniciar Onboarding"
                : detail.quotaWait?.early
                  ? "Continuar mesmo assim"
                  : "Retomar de onde parou"}
            </button>
          )}

          <button
            type="button"
            onClick={() => setRenamingJob(true)}
            disabled={busy}
            aria-label="Renomear trabalho"
            title="Renomear este trabalho"
            className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#191a1e] p-2 text-zinc-400 transition hover:border-white/[0.2] hover:text-zinc-100 disabled:opacity-50"
          >
            <Pencil className="h-3.5 w-3.5" />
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

      <nav
        aria-label="Etapas do trabalho"
        className="flex items-center gap-3 border-b border-white/[0.07] bg-[#121316] px-5 py-1.5 text-[11px]"
      >
        {detail.work?.flow || job.jobKind === "onboarding" || (isPreStart && isOnboardingDraft) ? (
          <span className="flex min-w-0 items-center gap-1.5 text-zinc-300">
            {detail.work?.flow ? (
              <>
                <span className="font-medium text-violet-200">
                  {detail.work.flow.kind === "audit"
                    ? "Auditoria"
                    : detail.work.flow.kind === "knowledge"
                      ? "Atualizando a memória"
                      : "Estudo do projeto"}
                </span>
                <span className="text-zinc-500">
                  · fase {Math.max(1, detail.work.flow.phases.filter((phase) => phase.state !== "pending").length)} de{" "}
                  {detail.work.flow.phases.length}:{" "}
                  {detail.work.flow.phases.find((phase) => phase.state === "running")?.label ??
                    detail.work.flow.phases.find((phase) => phase.state === "pending")?.label ??
                    "finalizando"}
                </span>
              </>
            ) : (
              <span className="text-zinc-400">
                {isPreStart ? "Onboarding · somente leitura" : "Onboarding · estudo do projeto, somente leitura"}
              </span>
            )}
          </span>
        ) : detailed ? (
          <ol className="flex flex-wrap items-center gap-x-1 gap-y-1.5 text-[11px]">
            {PIPELINE_STAGES.map((stage, index) => {
              const botStage = isPreStart
                ? null
                : (job.currentStage ??
                  [...PIPELINE_STAGES].reverse().find((candidate) => stageState(candidate.id) !== "pending")?.id ??
                  null);
              const state = stageState(stage.id);
              const actor = actorForStage(stage.id, job.roleAssignments);
              const assignedLabel = providerLabel(actor);
              return (
                <li key={stage.id} data-state={state} className="flex items-center gap-1">
                  {index > 0 && <span className="mx-1 h-px w-4 bg-white/[0.12]" />}
                  <span
                    title={`${stage.shortLabel} · ${assignedLabel}`}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ${
                      state === "done"
                        ? "text-emerald-300"
                        : state === "active"
                          ? "bg-blue-500/15 text-blue-100"
                          : state === "interrupted"
                            ? "bg-orange-500/15 text-orange-200"
                            : "text-zinc-500"
                    }`}
                  >
                    {stage.id === botStage && actor !== "user" && (
                      <AgentAvatar agent={actor} size={22} mood={job.status === "running" ? "working" : "sleeping"} />
                    )}
                    {state === "done" ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          state === "active"
                            ? "animate-pulse bg-blue-300"
                            : state === "interrupted"
                              ? "bg-orange-300"
                              : "bg-zinc-600"
                        }`}
                      />
                    )}
                    {stage.shortLabel}
                    {state === "active" && (
                      <span className="opacity-75">
                        ·{" "}
                        {stage.id === "user_approval" || (stage.id === "gpt_plan" && isAwaitingPlanApproval)
                          ? "sua vez"
                          : `${assignedLabel} trabalhando`}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          (() => {
            const botStage = isPreStart
              ? null
              : (job.currentStage ??
                [...PIPELINE_STAGES].reverse().find((candidate) => stageState(candidate.id) !== "pending")?.id ??
                null);
            const focusIndex = Math.max(
              0,
              PIPELINE_STAGES.findIndex((stage) => stage.id === botStage),
            );
            const stage = PIPELINE_STAGES[focusIndex];
            if (!stage) return null;
            const state = stageState(stage.id);
            const actor = actorForStage(stage.id, job.roleAssignments);
            const assignedLabel = providerLabel(actor);
            const summary = PIPELINE_STAGES.map(
              (candidate) =>
                `${candidate.shortLabel} · ${providerLabel(actorForStage(candidate.id, job.roleAssignments))} — ${STAGE_STATE_LABELS[stageState(candidate.id)]}`,
            ).join("\n");
            return (
              <span title={summary} data-state={state} className="flex min-w-0 items-center gap-1.5">
                {stage.id === botStage && actor !== "user" && (
                  <AgentAvatar agent={actor} size={22} mood={job.status === "running" ? "working" : "sleeping"} />
                )}
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ${
                    state === "done"
                      ? "text-emerald-300"
                      : state === "active"
                        ? "bg-blue-500/15 text-blue-100"
                        : state === "interrupted"
                          ? "bg-orange-500/15 text-orange-200"
                          : "text-zinc-400"
                  }`}
                >
                  {state === "done" ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        state === "active"
                          ? "animate-pulse bg-blue-300"
                          : state === "interrupted"
                            ? "bg-orange-300"
                            : "bg-zinc-600"
                      }`}
                    />
                  )}
                  {stage.shortLabel}
                  {state === "active" && (
                    <span className="opacity-75">
                      ·{" "}
                      {stage.id === "user_approval" || (stage.id === "gpt_plan" && isAwaitingPlanApproval)
                        ? "sua vez"
                        : `${assignedLabel} trabalhando`}
                    </span>
                  )}
                </span>
                <span className="text-zinc-500">
                  · etapa {focusIndex + 1} de {PIPELINE_STAGES.length}
                </span>
              </span>
            );
          })()
        )}
        <span className="ml-auto flex items-center gap-2">
          {!conversation && (
            <select
              aria-label="Exibir histórico"
              value={filter}
              className="rounded-lg bg-[#191a1e] px-2 py-1 text-zinc-200"
              onChange={(event) => {
                const selected = FILTER_OPTIONS.find((option) => option.id === event.target.value);
                if (selected) setFilter(selected.id);
              }}
            >
              {FILTER_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.id === "all" ? "Histórico completo" : option.label}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setFilter(conversation ? "all" : "conversation")}
            className="rounded-md px-1.5 py-0.5 text-zinc-400 underline-offset-4 transition hover:text-zinc-100 hover:underline"
          >
            {conversation ? "Ver registro" : "Voltar à conversa"}
          </button>
        </span>
      </nav>
      {detailed && (
        <p
          className={`border-b border-white/[0.07] bg-[#121316] px-5 py-1 text-[11px] ${sandbox ? "text-amber-200" : "text-zinc-400"}`}
        >
          {sandbox
            ? "Simulação · Alterações e testes são simulados."
            : "Agentes reais podem editar arquivos antes da aprovação final."}
        </p>
      )}

      <div
        className={`grid min-h-0 flex-1 grid-cols-1 ${previewUrl ? "md:grid-cols-[minmax(380px,1fr)_minmax(420px,1.1fr)]" : showDetails ? "md:grid-cols-[1fr_360px]" : ""}`}
      >
        <div className="flex min-h-0 flex-col">
          {!stagesOpen && <JobActivity detail={detail} />}
          <div ref={scrollArea} className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
            <div className="mx-auto max-w-3xl space-y-4">
              {isPreStart && (
                <section className="rounded-2xl border border-white/[0.1] bg-[#17181c] p-5">
                  <div className="flex items-center gap-3">
                    <AgentAvatar agent={job.roleAssignments.plan} size={32} />
                    <div>
                      <h2 className="text-sm font-medium text-zinc-100">
                        {isOnboardingDraft
                          ? "Escolha o projeto e os agentes do estudo"
                          : "Confirme tarefa, pasta e agentes antes de iniciar"}
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Coordenação atual: {coordinatorLabel}. O fluxo permanece pausado até sua confirmação explícita.
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-zinc-400">Tipo:</span>
                    <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#111214] p-0.5 text-xs">
                      <button
                        type="button"
                        disabled={busy}
                        aria-pressed={jobKind === "task"}
                        onClick={() => setJobKind("task")}
                        className={`rounded-md px-3 py-1 font-medium transition ${
                          jobKind === "task" ? "bg-white/[0.12] text-white" : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        Nova tarefa
                      </button>
                      <button
                        type="button"
                        disabled={busy || dictation.phase === "recording"}
                        aria-pressed={isMaintenanceDraft}
                        onClick={() => setJobKind("maintenance")}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                          isMaintenanceDraft ? "bg-teal-500/20 text-teal-200" : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <Wrench className="h-3 w-3" />
                        Projeto de manutenção
                      </button>
                      <button
                        type="button"
                        disabled={busy || dictation.phase === "recording"}
                        aria-pressed={isOnboardingDraft}
                        onClick={() => setJobKind("onboarding")}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                          isOnboardingDraft ? "bg-violet-500/20 text-violet-200" : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <Compass className="h-3 w-3" />
                        Onboarding
                      </button>
                    </div>
                  </div>

                  {isOnboardingDraft && onWorkAction ? (
                    <JobOnboardingForm
                      detail={detail}
                      busy={busy}
                      agentConfig={agentConfigPanel}
                      onRun={onWorkAction}
                    />
                  ) : (
                    <>
                      <div className="mt-4 space-y-4">
                        {isMaintenanceDraft ? (
                          <div>
                            <label htmlFor="job-maintenance-title" className="block text-xs font-medium text-zinc-300">
                              1. Nome do projeto de manutenção
                            </label>
                            <input
                              id="job-maintenance-title"
                              type="text"
                              value={maintenanceTitle}
                              onChange={(event) => {
                                const nextValue = event.target.value;
                                setMaintenanceTitle(nextValue);
                                setMaintenanceTitleEdited(
                                  nextValue.trim().length > 0 && nextValue !== autoMaintenanceName,
                                );
                              }}
                              placeholder="Será preenchido como Manutenção [Nome do Projeto]"
                              className="mt-1.5 h-10 w-full rounded-xl border border-white/[0.09] bg-[#111214] px-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
                            />
                            <p className="mt-1.5 text-[11px] text-zinc-400">
                              Preenchido automaticamente com base na pasta escolhida (você pode alterar se quiser).
                              Nenhuma tarefa será iniciada agora.
                            </p>
                          </div>
                        ) : (
                          <div>
                            <label htmlFor="job-task-input" className="block text-xs font-medium text-zinc-300">
                              1. O que você precisa fazer neste trabalho
                            </label>
                            <section
                              aria-label="Tarefa e anexos"
                              onDragOver={(event) => event.preventDefault()}
                              onDrop={acceptDroppedFiles}
                              className="mt-1.5 rounded-xl border border-white/[0.09] bg-[#111214] p-2.5 focus-within:border-white/25"
                            >
                              {inputAttachments}
                              <div className="flex items-end gap-2">
                                <textarea
                                  id="job-task-input"
                                  ref={composerTextareaRef}
                                  rows={3}
                                  value={composerText}
                                  onChange={(event) => setComposerText(event.target.value)}
                                  onPaste={acceptPastedFiles}
                                  placeholder={`Descreva a tarefa. ${coordinatorLabel} recebe este texto e monta o plano.`}
                                  className="max-h-60 min-h-20 min-w-0 flex-1 resize-y overflow-y-auto bg-transparent px-1 text-sm leading-6 text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                                />
                                {inputTools}
                              </div>
                            </section>
                            {inputStatus}
                          </div>
                        )}

                        <div>
                          <span className="block text-xs font-medium text-zinc-300">2. Pasta local do projeto</span>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={onPickFolder}
                              disabled={busy}
                              className="inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#202228] px-3.5 py-2 text-xs font-medium text-zinc-100 transition hover:bg-[#282b33]"
                            >
                              <FolderOpen className="h-4 w-4 text-blue-300" />
                              {selectedFolder ? "Trocar pasta do sistema" : "Escolher pasta do sistema"}
                            </button>
                            <span className="min-w-0 flex-1 truncate rounded-xl border border-white/[0.07] bg-[#111214] px-3 py-2 font-mono text-xs text-zinc-300">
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
                              onSelect={onChangeGitHubRepo}
                              onRefreshRepos={onRefreshGitHubRepos}
                              onOpenGitHubSettings={onOpenProviders}
                            />
                          </div>
                        </div>

                        <div className="border-t border-white/[0.07] pt-3">{agentConfigPanel}</div>

                        {!isMaintenanceDraft && unavailableRoles.length > 0 && (
                          <div className="flex flex-col gap-3 rounded-xl border border-rose-500/35 bg-rose-950/30 p-3.5 text-xs text-rose-200">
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
                              className="self-end rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/25"
                            >
                              Resolver provedores
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="mt-4 flex flex-col gap-3 border-t border-white/[0.07] pt-4">
                        <p className="text-xs text-zinc-400">
                          {!isMaintenanceDraft && unavailableRoles.length > 0
                            ? "Troque o provedor indisponível ou conecte a conta para liberar o início."
                            : canConfirm
                              ? isMaintenanceDraft
                                ? "Pasta selecionada. Abra o espaço de manutenção para conversar quando precisar."
                                : "Tudo conferido. Confirme para iniciar o alinhamento com o Orquestrador."
                              : isMaintenanceDraft
                                ? "Escolha a pasta local para abrir o projeto de manutenção."
                                : inputPending
                                  ? "Termine o ditado ou aguarde os anexos para liberar o início."
                                  : "Informe a tarefa e escolha a pasta para liberar o botão de início."}
                        </p>
                        <button
                          type="button"
                          disabled={!canConfirm}
                          onClick={handleConfirmStart}
                          className="self-end inline-flex items-center gap-2 rounded-xl bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#111214] transition hover:bg-white disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-zinc-500"
                        >
                          <Play className="h-3.5 w-3.5" />
                          {isMaintenanceDraft ? "Abrir projeto de manutenção" : "Confirmar tarefa e pasta para iniciar"}
                        </button>
                      </div>
                    </>
                  )}
                </section>
              )}

              {!isPreStart && job.jobKind !== "task" && detail.work && onWorkAction && (
                <JobWorkPanel detail={detail} busy={busy} onRun={onWorkAction} onOpenLink={openLink} />
              )}

              {conversation ? (
                <section aria-label="Conversa" className="space-y-5">
                  {(() => {
                    const resendableIds = findResendableUserEventIds(
                      timeline,
                      pendingApproval?.id,
                      isPreStart,
                      job.status === "running",
                    );
                    const taskScopes = usageTaskScopes(detail);
                    return timeline.map((event, index) => {
                      const closedTask = taskScopes.closedBy.get(event.id);
                      const node = (() => {
                        if (
                          event.kind === "stage_completed" &&
                          (timeline[index + 1]?.metadata.nothingToDo || timeline[index + 1]?.metadata.planProposal)
                        )
                          return null;
                        const message = conversationText(event, pendingApproval?.id, isPreStart);
                        if (!message)
                          return (
                            <StageReceipt
                              key={event.id}
                              event={event}
                              usage={usageForTimelineEvent(detail, index)}
                              activeBlock={reader.key === event.id ? reader.block : null}
                              onOpenLink={openLink}
                            />
                          );
                        const mine = event.actor === "user";
                        const canResend = mine && !isPreStart && resendableIds.has(event.id);
                        if (mine) {
                          return (
                            <div key={event.id} className="flex items-start justify-end gap-3">
                              <div className="flex max-w-[85%] flex-col items-end">
                                <p className="mb-1 text-xs font-medium text-zinc-400">
                                  {event.metadata.change ? "Você · Solicitação de alteração" : "Você"}
                                </p>
                                <SentAttachmentList
                                  paths={splitJobMessageAttachments(message).attachmentPaths}
                                  preview={filePreviewApi}
                                />
                                <div className="w-full rounded-2xl bg-[#25272c] px-4 py-3">
                                  <p className="whitespace-pre-wrap break-words text-sm leading-6 text-zinc-100">
                                    {splitJobMessageAttachments(message).text}
                                  </p>
                                </div>
                                <NoteReceipt timeline={timeline} index={index} />
                                {canResend && (
                                  <button
                                    type="button"
                                    disabled={busy || publishing || (isInterrupted && unavailableRoles.length > 0)}
                                    onClick={() => {
                                      if (isInterrupted) {
                                        onResume();
                                      } else {
                                        onSendMessage(message, () => undefined);
                                      }
                                    }}
                                    aria-label="Reenviar mensagem"
                                    title={
                                      isInterrupted && unavailableRoles.length > 0
                                        ? "Troque o provedor indisponível nos detalhes antes de reenviar"
                                        : "Reenviar esta mensagem"
                                    }
                                    className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#1a1c20] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-white/[0.2] hover:bg-[#23262c] hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                    Reenviar
                                  </button>
                                )}
                              </div>
                              <AgentAvatar agent="user" size={24} />
                            </div>
                          );
                        }
                        return (
                          <div key={event.id} className="group flex items-start gap-3">
                            <AgentAvatar agent={event.actor} size={24} />
                            <div className="min-w-0 flex-1">
                              <p className="mb-1 text-xs font-medium text-zinc-400">{providerLabel(event.actor)}</p>
                              <MarkdownMessage
                                text={message}
                                activeBlock={reader.key === event.id ? reader.block : null}
                                onOpenLink={openLink}
                              />
                              {canChangeNow &&
                                event.metadata.suggestsChange === true &&
                                !timeline.some((entry) => entry.metadata.receiptFor === event.metadata.questionId) && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      onSendMessage("Solicitação de alteração", () => undefined, undefined, {
                                        forwardOf: String(event.metadata.questionId),
                                      })
                                    }
                                    className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-xl bg-teal-300 px-3 text-xs font-semibold text-zinc-950 hover:bg-teal-200 disabled:opacity-50"
                                  >
                                    <PencilLine className="h-3.5 w-3.5" />
                                    Sim, mandar para {jobProviderDisplayName(workerId)}
                                  </button>
                                )}
                              <ReplyActions
                                messageKey={event.id}
                                text={message}
                                usage={usageForTimelineEvent(detail, index)}
                                alwaysVisible={detailed || event.id === lastReplyId}
                              />
                            </div>
                          </div>
                        );
                      })();
                      if (!closedTask) return node;
                      return (
                        <Fragment key={event.id}>
                          <JobUsageSummaryCard detail={detail} scope={closedTask} />
                          {node}
                        </Fragment>
                      );
                    });
                  })()}
                  {(detail.answeringMessages ?? 0) > 0 && (
                    <p role="status" className="flex items-center gap-2 pl-9 text-xs text-zinc-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Respondendo sua mensagem. O trabalho continua.
                    </p>
                  )}
                  {isFinished && <JobUsageSummaryCard detail={detail} scope={usageTaskScopes(detail).current} />}
                </section>
              ) : (
                <div className="space-y-3">
                  {filteredTimeline.map((event, index) => (
                    <TimelineItem
                      key={event.id}
                      event={event}
                      duplicateOfNext={
                        event.body.trim().length > 0 && filteredTimeline[index + 1]?.body.trim() === event.body.trim()
                      }
                      onOpenLink={openLink}
                    />
                  ))}
                  {!filteredTimeline.length && (
                    <p className="text-sm text-zinc-400">Nenhum registro nesta categoria.</p>
                  )}
                </div>
              )}

              {isAwaitingPlanApproval && (
                <section
                  aria-label="Aprovação do plano"
                  className="flex flex-col gap-3 rounded-2xl border border-sky-400/30 bg-[#121922] p-4"
                >
                  <div>
                    <h2 className="text-sm font-medium text-sky-200">Plano pronto para sua revisão</h2>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                      Responda no campo abaixo para conversar, ajustar ou tirar dúvidas com {coordinatorLabel}. Nenhum
                      arquivo foi alterado ainda. Quando estiver de acordo, envie para{" "}
                      <strong className="font-medium text-zinc-100">{implementerRuntime}</strong>.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={onDismissPlan}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.14] bg-[#1d1f24] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-[#262930] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" />
                      Não fazer nada agora
                    </button>
                    <button
                      type="button"
                      onClick={onApprovePlan}
                      disabled={busy || unavailableRoles.length > 0}
                      className="inline-flex items-center gap-2 rounded-xl bg-sky-300 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-sky-200 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Aprovar plano e enviar para implementação
                    </button>
                  </div>
                </section>
              )}

              {detail.permission && onAnswerPermission && (
                <PermissionCard permission={detail.permission} busy={busy} onAnswer={onAnswerPermission} />
              )}

              {isInterrupted && (
                <section className="flex flex-col gap-3 rounded-2xl border border-orange-400/30 bg-[#1b1612] p-4">
                  <div className="flex items-start gap-3">
                    <PauseCircle className="mt-0.5 h-5 w-5 shrink-0 text-orange-300" />
                    <div>
                      <h2 className="text-sm font-medium text-orange-200">
                        {detail.quotaWait
                          ? detail.quotaWait.early
                            ? "Pausado antes de a franquia acabar"
                            : "Sem franquia, esperando para continuar"
                          : "Trabalho pausado"}{" "}
                        em {stageLabel(job.interruptedStage ?? job.currentStage)}
                      </h2>
                      <p className="mt-0.5 text-xs text-zinc-300">
                        {detail.quotaWait
                          ? quotaWaitText(detail.quotaWait)
                          : "Todo o histórico e os agentes escolhidos estão salvos em disco. Retome exatamente desta etapa."}
                      </p>
                      {unavailableRoles.length > 0 && (
                        <p role="status" className="mt-1.5 text-xs text-orange-200">
                          {[
                            ...new Set(
                              unavailableRoles.map((problem) => `${problem.providerLabel} ainda não está pronto.`),
                            ),
                          ].join(" ")}{" "}
                          O botão libera sozinho quando ficar.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    {detail.quotaWait && onCancelQuotaWait && (
                      <button
                        type="button"
                        onClick={onCancelQuotaWait}
                        disabled={busy}
                        className="rounded-xl border border-white/[0.14] bg-[#1d1f24] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#262930] disabled:opacity-50"
                      >
                        Não retomar sozinho
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={resume}
                      disabled={busy || unavailableRoles.length > 0}
                      className="inline-flex items-center gap-2 rounded-xl bg-orange-400 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-orange-300 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {detail.quotaWait?.early
                        ? "Continuar mesmo assim"
                        : detail.quotaWait
                          ? "Tentar agora"
                          : "Retomar trabalho"}
                    </button>
                  </div>
                </section>
              )}

              {isAwaitingApproval && pendingApproval && (
                <section
                  aria-label="Aprovação final"
                  className="rounded-2xl border border-teal-400/30 bg-[#141c1b] p-5"
                >
                  <div className="flex items-center gap-2.5 text-teal-200">
                    <CheckCircle2 className="h-5 w-5" />
                    <h2 className="text-sm font-medium">{pendingApproval.title}</h2>
                  </div>
                  {leftover.length > 0 && (
                    <div
                      role="alert"
                      className="mt-3 rounded-xl border border-amber-400/40 bg-amber-400/[0.08] p-3.5 text-amber-50"
                    >
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        As rodadas acabaram e {pendingIssuesLabel(leftover.length)}
                      </h3>
                      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed">
                        {leftover.map((issue) => (
                          <li key={issue} className="break-words">
                            {issue}
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2.5 text-xs leading-relaxed text-amber-100/90">
                        Se aprovar, a entrega segue assim. Para corrigir, clique em Solicitar ajustes e começa mais uma
                        rodada.
                      </p>
                    </div>
                  )}
                  <div className="mt-3">
                    <MarkdownMessage
                      text={pendingApproval.summary}
                      activeBlock={reader.key === `approval:${pendingApproval.id}` ? reader.block : null}
                      onOpenLink={openLink}
                    />
                    <ReplyActions
                      messageKey={`approval:${pendingApproval.id}`}
                      text={pendingApproval.summary}
                      usage={
                        pendingApprovalEventIndex >= 0 ? usageForTimelineEvent(detail, pendingApprovalEventIndex) : null
                      }
                      alwaysVisible
                    />
                  </div>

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
                        onSelect={onChangeGitHubRepo}
                        onRefreshRepos={onRefreshGitHubRepos}
                        onOpenGitHubSettings={onOpenProviders}
                      />
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={approvalNote}
                    onChange={(event) => setApprovalNote(event.target.value)}
                    placeholder="Observação opcional ou ajuste desejado"
                    className="mt-3 w-full rounded-xl border border-white/[0.1] bg-[#111214] px-3.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-teal-400 focus:outline-none"
                  />

                  {(stageNumber > 0 || improvement) && (
                    <p className="mt-3 text-xs leading-relaxed text-zinc-300">
                      {improvement
                        ? `Esta melhoria não conta como etapa. A etapa ${(roadmap?.current ?? 0) + 1} só começa quando você clicar em Continuar.`
                        : stageGoesToGitHub
                          ? "Esta etapa sobe para o GitHub assim que você aprovar. A próxima só começa quando você clicar em Continuar."
                          : "Esta etapa vai ficar só neste computador. Escolha um repositório do GitHub acima para ter uma cópia segura dela."}
                    </p>
                  )}
                  {canPublish &&
                    deliverable?.privateUpdatesRepo &&
                    !updatesNoticeClosed &&
                    !readPrivateUpdates(deliverable.privateUpdatesRepo).dismissed && (
                      <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/[0.07] p-3">
                        <p className="text-xs leading-relaxed text-amber-100">
                          O repositório {deliverable.privateUpdatesRepo} é privado. O código sobe normalmente, mas quem
                          instalar o {deliverable.name} não vai receber as versões novas sozinho.
                        </p>
                        <div className="mt-2.5 flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const repo = deliverable.privateUpdatesRepo;
                              if (repo) savePrivateUpdates(repo, { ...readPrivateUpdates(repo), dismissed: true });
                              setUpdatesNoticeClosed(true);
                            }}
                            className="rounded-xl border border-white/[0.12] bg-[#1d1f24] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#262930]"
                          >
                            Continuar sem isso
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfiguringUpdates(true)}
                            className="rounded-xl bg-amber-300 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-200"
                          >
                            Ver o passo a passo
                          </button>
                        </div>
                      </div>
                    )}
                  {canPublish && deliverable?.publishesUpdates && (
                    <p className="mt-2 text-xs leading-relaxed text-zinc-300">
                      Ao subir, a versão nova do {deliverable.name} também é publicada em {job.githubRepoFullName}. Quem
                      já tem o aplicativo recebe a atualização ao abrir.
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        onDecideApproval({ approved: false, note: approvalNote.trim() || undefined });
                        setApprovalNote("");
                      }}
                      className="rounded-xl border border-white/[0.12] bg-[#1d1f24] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-[#262930] disabled:opacity-50"
                    >
                      Solicitar ajustes
                    </button>
                    {!stageGoesToGitHub && (
                      <button
                        type="button"
                        disabled={busy}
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
                        {canPublish ? "Aprovar apenas localmente" : "Aprovar resultado"}
                      </button>
                    )}
                    {canPublish && (
                      <button
                        type="button"
                        disabled={busy}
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

              {!isPreStart && onWorkAction && (
                <div ref={stagesCard}>
                  <RoadmapCard
                    detail={detail}
                    busy={busy}
                    onRun={onWorkAction}
                    onOpenJob={onOpenMaintenanceJob}
                    open={stagesOpen}
                    onOpenChange={setStagesOpen}
                  />
                </div>
              )}
            </div>
          </div>

          <div className={isTaskIntake ? "hidden" : "shrink-0 px-5 pb-4 pt-2"}>
            {isLockedApprovedCreation && (
              <section
                aria-label="Trabalho de criação encerrado"
                className="mx-auto max-w-3xl space-y-3.5 rounded-2xl border border-emerald-400/30 bg-gradient-to-br from-emerald-500/[0.09] via-[#141a18] to-[#141a18] p-4 sm:p-5"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-500/15 text-emerald-300">
                    <CheckCircle2 className="h-[18px] w-[18px]" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold tracking-tight text-emerald-200">
                        {job.projectStage
                          ? `Resultado aprovado. Falta a etapa ${job.projectStage.number} de ${job.projectStage.total}`
                          : "Trabalho de criação concluído e aprovado"}
                      </p>
                      {!job.projectStage && (
                        <span className="rounded-full border border-emerald-400/25 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-200">
                          Chat encerrado
                        </span>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-300">
                      {job.projectStage ? (
                        canImprove ? (
                          "Para seguir, use o botão Continuar acima. Para mudar algo antes, use Solicitar alterações abaixo."
                        ) : (
                          "Para seguir o projeto, use o botão Continuar acima. A próxima etapa continua aqui, nesta mesma conversa."
                        )
                      ) : (
                        <>
                          O histórico original desta criação foi preservado. Para solicitar ajustes ou novas
                          funcionalidades, continue pelo trabalho de manutenção já vinculado à mesma pasta
                          {job.githubRepoFullName ? (
                            <>
                              {" "}
                              e ao repositório{" "}
                              <span className="font-mono text-[11px] text-zinc-100">{job.githubRepoFullName}</span>
                            </>
                          ) : null}
                          .
                        </>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.08] pt-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {quickDeliverableAction && (
                      <button
                        type="button"
                        disabled={busy || launchingDeliverable !== null}
                        onClick={() => void handleLaunchDeliverable(quickDeliverableAction.action)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-sky-300 disabled:opacity-50"
                      >
                        {launchingDeliverable === quickDeliverableAction.action ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        {quickDeliverableAction.label}
                      </button>
                    )}
                    {!job.projectStage && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onOpenMaintenanceJob?.(existingMaintenanceJob?.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-300 disabled:opacity-50"
                      >
                        <Wrench className="h-3.5 w-3.5" />
                        {existingMaintenanceJob
                          ? `Abrir ${existingMaintenanceJob.title}`
                          : "Abrir trabalho de manutenção"}
                      </button>
                    )}
                  </div>
                  <span className="text-[11px] text-zinc-400">
                    {job.githubRepoFullName ? "Pasta e GitHub já configurados" : "Pasta já configurada"}
                  </span>
                </div>
              </section>
            )}
            {canImprove && !improving && (
              <div className="mx-auto mt-2.5 flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.12] bg-[#17181c] py-2.5 pl-4 pr-2.5">
                <p className="text-sm text-zinc-400">
                  Quer melhorar algo antes da etapa {(roadmap?.current ?? 0) + 1}?
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setImprovingFor(job.id)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-teal-300/40 px-3.5 text-xs font-semibold text-teal-200 transition hover:bg-teal-300/10 disabled:opacity-50"
                >
                  <PencilLine className="h-3.5 w-3.5" />
                  Solicitar alterações
                </button>
              </div>
            )}
            {!isTaskIntake && (!isLockedApprovedCreation || improving) && (
              <>
                {improving && <div className="h-2.5" />}
                {!isPreStart && (detailed || job.status === "running") && (
                  <AgentCrewStatus
                    jobId={job.id}
                    assignments={job.roleAssignments}
                    activeActor={job.status === "running" ? actorForStage(job.currentStage, job.roleAssignments) : null}
                    activeStage={job.status === "running" ? job.currentStage : null}
                    activeStageLabel={
                      detail.work?.flow?.phases.find((phase) => phase.state === "running")?.label ??
                      stageLabel(job.currentStage)
                    }
                    flow={detail.work?.flow ?? null}
                    revisionRound={job.revisionRound}
                    stageStartedAt={
                      job.status === "running"
                        ? (stageRuns.findLast((run) => run.status === "running")?.startedAt ?? null)
                        : null
                    }
                    waitingFor={isAwaitingApproval || isAwaitingPlanApproval ? "approval" : "request"}
                    progress={job.status === "running" ? requestProgress(detail) : null}
                    liveActivity={job.status === "running" ? (detail.liveActivity ?? null) : null}
                  />
                )}
                {(detailed || !isFinished) && (
                  <div className="mx-auto mb-2 flex max-w-3xl flex-wrap items-center justify-between gap-2 px-1 text-xs text-zinc-400">
                    <span className="font-medium text-zinc-200" aria-live="polite">
                      {publishing
                        ? "Publicando no GitHub…"
                        : isAwaitingApproval
                          ? "Sua vez de aprovar ou solicitar ajustes"
                          : isAwaitingPlanApproval
                            ? `Alinhe o plano com ${coordinatorLabel} ou aprove acima`
                            : isInterrupted
                              ? detail.quotaWait
                                ? `${detail.quotaWait.early ? "Pausado para não perder nada" : "Sem franquia"} · Volta sozinho quando ela renovar`
                                : "Trabalho pausado · Use Retomar trabalho"
                              : isFinished
                                ? "Continuar a conversa"
                                : isPreStart
                                  ? "Onboarding"
                                  : "Trabalho em andamento"}
                    </span>
                    {lastAction && !isPreStart && job.status !== "running" && (
                      <span className="max-w-full truncate" title={lastAction.title}>
                        {providerLabel(lastAction.actor)} ·{" "}
                        {lastAction.kind === "approval_response"
                          ? lastAction.metadata.approved === false
                            ? "Ajustes solicitados"
                            : "Resultado aprovado"
                          : lastAction.title}
                      </span>
                    )}
                  </div>
                )}
                {offerNewBranch && (
                  <label className="mx-auto mb-1.5 flex max-w-3xl items-center gap-2 text-[11px] text-zinc-400">
                    <input
                      type="checkbox"
                      checked={nextInNewBranch}
                      onChange={(event) => setNextInNewBranch(event.target.checked)}
                    />
                    Próxima mensagem é uma tarefa nova, em uma branch nova (sem marcar, continua na branch{" "}
                    {detail.work?.branch?.branch})
                  </label>
                )}
                {job.jobKind === "onboarding" || isOnboardingDraft ? (
                  <p className="mx-auto max-w-3xl rounded-xl border border-white/[0.08] bg-[#17181c] px-4 py-3 text-xs text-zinc-400">
                    {isPreStart
                      ? "O Onboarding não usa o chat: ele só estuda o projeto. Depois, as tarefas são pedidas no projeto de manutenção."
                      : "O Onboarding só estuda o projeto. Para pedir tarefas, abra o projeto de manutenção pelo botão do relatório."}
                  </p>
                ) : (
                  <form
                    ref={composerForm}
                    onSubmit={handleSend}
                    onDragOver={(event) => {
                      event.preventDefault();
                    }}
                    onDrop={acceptDroppedFiles}
                    className={`mx-auto flex max-w-3xl flex-col rounded-2xl border bg-[#1c1e22] p-3 shadow-sm ${changeMode ? "border-teal-300" : "border-white/20 focus-within:border-teal-400/70"}`}
                  >
                    {inputAttachments}
                    {improving && (
                      <button
                        type="button"
                        onClick={() => setImprovingFor(null)}
                        aria-label="Fechar o pedido de alterações"
                        className="mb-2 inline-flex h-8 items-center gap-1.5 self-start rounded-lg border border-teal-300 bg-teal-300 px-2.5 text-xs font-medium text-zinc-950 transition hover:bg-teal-200"
                      >
                        <PencilLine className="h-3.5 w-3.5" />
                        Solicitar alterações
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {canChangeNow && (
                      <button
                        type="button"
                        aria-pressed={changeMode}
                        onClick={() => {
                          setChangeModeFor(changeMode ? null : job.id);
                          composerTextareaRef.current?.focus();
                        }}
                        title={`O que você escrever vai direto para ${jobProviderDisplayName(workerId)}, sem pausar`}
                        className={`mb-2 inline-flex h-8 items-center gap-1.5 self-start rounded-lg border px-2.5 text-xs font-medium transition ${changeMode ? "border-teal-300 bg-teal-300 text-zinc-950 hover:bg-teal-200" : "border-white/[0.12] text-zinc-200 hover:bg-white/[0.06]"}`}
                      >
                        <PencilLine className="h-3.5 w-3.5" />
                        Solicitar alteração
                        {changeMode && <X className="h-3.5 w-3.5" aria-label="Voltar ao chat" />}
                      </button>
                    )}
                    <div className="flex items-end gap-2">
                      <textarea
                        ref={composerTextareaRef}
                        rows={2}
                        aria-label="Mensagem"
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                            event.preventDefault();
                            event.currentTarget.form?.requestSubmit();
                          }
                        }}
                        disabled={publishing}
                        value={composerText}
                        onChange={(event) => setComposerText(event.target.value)}
                        onPaste={acceptPastedFiles}
                        placeholder={
                          isAwaitingPlanApproval
                            ? `Responder a ${coordinatorLabel} para ajustar o plano ou tirar dúvidas...`
                            : isFinished
                              ? job.jobKind === "maintenance"
                                ? "Converse com o Orquestrador, tire uma dúvida ou peça uma alteração..."
                                : job.projectStage
                                  ? `O que você quer melhorar antes da etapa ${job.projectStage.number}? Escreva aqui...`
                                  : "Pedir mais alguma coisa neste trabalho..."
                              : job.status === "running"
                                ? changeMode
                                  ? `Descreva a alteração para ${jobProviderDisplayName(workerId)}...`
                                  : "Pergunte algo, sem parar o trabalho..."
                                : "Registrar uma observação no histórico..."
                        }
                        className="max-h-60 min-h-12 min-w-0 flex-1 resize-y overflow-y-auto bg-transparent px-1 text-sm leading-6 text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
                      />
                      {inputTools}
                      <button
                        type="submit"
                        disabled={cannotSend}
                        aria-label="Enviar mensagem"
                        className="flex h-9 shrink-0 items-center gap-1 rounded-xl bg-teal-300 px-3 text-xs font-semibold text-zinc-950 hover:bg-teal-200 disabled:bg-white/10 disabled:text-zinc-400"
                      >
                        {dictation.phase === "finishing"
                          ? "Transcrevendo…"
                          : isAwaitingPlanApproval
                            ? "Responder"
                            : isFinished
                              ? "Enviar pedido"
                              : job.status === "running"
                                ? changeMode
                                  ? "Enviar alteração"
                                  : "Enviar"
                                : "Registrar nota"}
                        {dictation.phase === "finishing" ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ArrowUp className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </form>
                )}
                {inputStatus}
                {(detailed || !(isFinished && !sandbox)) && (
                  <p className="mx-auto mt-1.5 max-w-3xl px-1 text-xs text-zinc-400">
                    {publishing
                      ? "Aguarde o fim da publicação para continuar."
                      : isAwaitingPlanApproval
                        ? `Enviar continua a conversa com o Orquestrador sem mexer nos arquivos.${detailed ? " Use Shift + Enter para quebrar a linha." : ""}`
                        : isFinished
                          ? sandbox
                            ? "Enviar inicia outra simulação. Para trabalhar nos arquivos, selecione Agentes reais."
                            : "Enviar inicia um novo pedido nesta conversa. Use Shift + Enter para quebrar a linha."
                          : isPreStart
                            ? "Preencha o formulário acima e clique em Iniciar Onboarding."
                            : isAwaitingApproval
                              ? "Para mudar o resultado, descreva o ajuste acima e clique em Solicitar ajustes."
                              : job.status === "running"
                                ? changeMode
                                  ? `Vai direto para ${jobProviderDisplayName(workerId)}, que está trabalhando, sem pausar.`
                                  : "Outro agente responde aqui e o trabalho continua. A resposta usa um pouco da franquia dele."
                                : "Os agentes recebem esta nota quando você retomar o trabalho."}
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        {previewUrl ? (
          <PreviewPanel url={previewUrl} onOpenExternally={openPreviewExternally} onClose={() => setPreviewUrl(null)} />
        ) : null}
        {showDetails && !previewUrl && (
          <aside
            aria-label="Detalhes do trabalho"
            className="hidden min-h-0 flex-col gap-3.5 overflow-y-auto border-l border-white/[0.07] bg-[#131417] p-4 md:flex"
          >
            <section className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
              <button
                type="button"
                onClick={toggleDetailsTitle}
                aria-expanded={showDetailsTitle}
                aria-controls="details-title-panel"
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <span className="truncate text-xs font-medium text-zinc-300">
                  Nome do trabalho
                  {!showDetailsTitle && <span className="ml-2 font-normal text-zinc-500">{job.title}</span>}
                </span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 ${
                    showDetailsTitle ? "rotate-180" : ""
                  }`}
                />
              </button>
              {showDetailsTitle && (
                <form
                  id="details-title-panel"
                  className="mt-2.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const next = titleDraft.trim();
                    if (!next || next === job.title || busy) return;
                    onRenameJob(next);
                  }}
                >
                  <label htmlFor="details-job-title" className="sr-only">
                    Nome do trabalho
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="details-job-title"
                      type="text"
                      maxLength={120}
                      value={titleDraft}
                      onChange={(event) => setTitleDraft(event.target.value)}
                      disabled={busy}
                      placeholder="Nome do trabalho"
                      className="h-8 min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#111214] px-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none disabled:opacity-60"
                    />
                    <button
                      type="submit"
                      disabled={busy || titleDraft.trim().length === 0 || titleDraft.trim() === job.title}
                      className="shrink-0 rounded-lg border border-white/[0.12] bg-[#202228] px-2.5 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-[#2a2d35] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Salvar
                    </button>
                  </div>
                </form>
              )}
            </section>

            <JobDeliverableCard
              status={deliverable}
              loading={deliverableLoading}
              launchingAction={launchingDeliverable}
              feedback={deliverableFeedback}
              open={showDetailsDeliverable}
              onToggle={toggleDetailsDeliverable}
              onRefresh={() => void refreshDeliverable()}
              onLaunch={(action) => void handleLaunchDeliverable(action)}
              onConfigureUpdates={() => setConfiguringUpdates(true)}
            />

            <section className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
              {isPreStart ? (
                <>
                  <h3 className="text-xs font-medium text-zinc-300">Agentes deste trabalho</h3>
                  <dl className="mt-2.5 space-y-1.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <dt className="text-zinc-500">Planejamento</dt>
                      <dd className="text-right font-medium text-zinc-200">
                        {formatRoleRuntimeSummary(job.roleAssignments.plan, job.roleModelConfigs.plan, providerStatus)}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <dt className="text-zinc-500">Implementação</dt>
                      <dd className="text-right font-medium text-zinc-200">
                        {formatRoleRuntimeSummary(
                          job.roleAssignments.implement,
                          job.roleModelConfigs.implement,
                          providerStatus,
                        )}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <dt className="text-zinc-500">Revisão</dt>
                      <dd className="text-right font-medium text-zinc-200">
                        {formatRoleRuntimeSummary(
                          job.roleAssignments.review,
                          job.roleModelConfigs.review,
                          providerStatus,
                        )}
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <dt className="text-zinc-500">Avaliação</dt>
                      <dd className="text-right font-medium text-zinc-200">
                        {formatRoleRuntimeSummary(
                          job.roleAssignments.evaluate,
                          job.roleModelConfigs.evaluate,
                          providerStatus,
                        )}
                      </dd>
                    </div>
                  </dl>
                  <p className="mt-2 text-[11px] text-zinc-500">
                    Ajuste provedor, modelo e esforço no painel à esquerda antes de iniciar.
                  </p>
                </>
              ) : (
                <div>
                  <button
                    type="button"
                    onClick={toggleDetailsAgents}
                    aria-expanded={showDetailsAgents}
                    aria-controls="details-agents-panel"
                    className="flex w-full items-start justify-between gap-2 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-zinc-200">Agentes, modelo e esforço</span>
                        {(detail.project?.roleAssignments || detail.project?.roleModelConfigs) && (
                          <span className="rounded-full border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                            Padrão do projeto
                          </span>
                        )}
                        {!showDetailsAgents && unavailableRoles.length > 0 && (
                          <span className="rounded-full border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-200">
                            {unavailableRoles.length} indisponível
                          </span>
                        )}
                      </div>
                      {!showDetailsAgents && (
                        <div className="mt-2 flex items-center gap-2">
                          <div className="flex -space-x-1">
                            {[
                              ...new Set([
                                job.roleAssignments.plan,
                                job.roleAssignments.implement,
                                job.roleAssignments.review,
                                job.roleAssignments.evaluate,
                              ]),
                            ].map((agentId) => (
                              <AgentAvatar key={agentId} agent={agentId} size={18} />
                            ))}
                          </div>
                          <span className="truncate text-[11px] text-zinc-400">
                            {[
                              ...new Set([
                                providerLabel(job.roleAssignments.plan),
                                providerLabel(job.roleAssignments.implement),
                                providerLabel(job.roleAssignments.review),
                                providerLabel(job.roleAssignments.evaluate),
                              ]),
                            ].join(" · ")}
                          </span>
                        </div>
                      )}
                    </div>
                    <ChevronDown
                      className={`mt-0.5 h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 ${
                        showDetailsAgents ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {showDetailsAgents && (
                    <div id="details-agents-panel" className="mt-3 border-t border-white/[0.07] pt-3">
                      <AgentRoleConfig
                        hideTitle
                        title="Agentes, modelo e esforço"
                        subtitle={
                          job.status === "running"
                            ? "O esforço de quem está trabalhando fica travado. O dos outros pode mudar agora."
                            : "Troque agentes, modelo e esforço enquanto nenhuma etapa estiver rodando."
                        }
                        assignments={job.roleAssignments}
                        modelConfigs={job.roleModelConfigs}
                        providers={providerStatus}
                        disabled={busy || job.status === "running"}
                        effortLocked={(role) => busy || workingRole(job) === role}
                        compact
                        layout="stack"
                        idPrefix="details-role-select"
                        hasProjectDefault={Boolean(detail.project?.roleAssignments || detail.project?.roleModelConfigs)}
                        onChange={onChangeRoles}
                        onChangeModelConfigs={onChangeRoleModelConfigs}
                        onSaveAsProjectDefault={job.projectId ? onSaveProjectAgentConfig : undefined}
                        onResetProjectDefault={job.projectId ? onResetProjectAgentConfig : undefined}
                      />
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
              <button
                type="button"
                onClick={toggleDetailsFiles}
                aria-expanded={showDetailsFiles}
                aria-controls="details-files-panel"
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                  <FileCode2 className="h-3.5 w-3.5 text-violet-300" />
                  Arquivos alterados ({changedFiles.length})
                </span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 ${
                    showDetailsFiles ? "rotate-180" : ""
                  }`}
                />
              </button>
              {showDetailsFiles && (
                <div id="details-files-panel">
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
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
              <button
                type="button"
                onClick={toggleDetailsTests}
                aria-expanded={showDetailsTests}
                aria-controls="details-tests-panel"
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                  <Terminal className="h-3.5 w-3.5 text-emerald-300" />
                  Testes ({testResults.length})
                </span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 ${
                    showDetailsTests ? "rotate-180" : ""
                  }`}
                />
              </button>
              {showDetailsTests && (
                <div id="details-tests-panel">
                  {testResults.length === 0 ? (
                    <p className="mt-2 text-xs text-zinc-500">
                      Os resultados aparecerão após a etapa de implementação.
                    </p>
                  ) : (
                    <ul className="mt-2.5 space-y-2">
                      {testResults.map((result) => (
                        <li
                          key={result.id}
                          className="rounded-xl border border-white/[0.06] bg-[#111214] p-2.5 text-xs"
                        >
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
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-white/[0.07] bg-[#17181c] p-3.5">
              <button
                type="button"
                onClick={toggleDetailsReviews}
                aria-expanded={showDetailsReviews}
                aria-controls="details-reviews-panel"
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <span className="flex items-center gap-2 text-xs font-medium text-zinc-300">
                  <ShieldCheck className="h-3.5 w-3.5 text-teal-300" />
                  Revisões ({reviews.length})
                </span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-150 ${
                    showDetailsReviews ? "rotate-180" : ""
                  }`}
                />
              </button>
              {showDetailsReviews && (
                <div id="details-reviews-panel">
                  {reviews.length === 0 ? (
                    <p className="mt-2 text-xs text-zinc-500">A revisão de regressões aparecerá aqui.</p>
                  ) : (
                    <ul className="mt-2.5 space-y-2">
                      {reviews.map((review) => (
                        <li
                          key={review.id}
                          className="rounded-xl border border-white/[0.06] bg-[#111214] p-2.5 text-xs"
                        >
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
                          <div className="mt-1 break-words text-[11px] text-zinc-400">
                            <FormattedText text={review.summary} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          </aside>
        )}
      </div>

      <RenameJobDialog
        job={renamingJob ? job : null}
        busy={busy}
        onCancel={() => setRenamingJob(false)}
        onConfirm={(_jobId, title) => {
          setRenamingJob(false);
          onRenameJob(title);
        }}
      />

      <ForceResumeDialog
        open={confirmingForce && detail.quotaWait?.early === true}
        busy={busy}
        onCancel={() => setConfirmingForce(false)}
        onConfirm={() => {
          setConfirmingForce(false);
          onResume();
        }}
      />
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

function isFailureTimelineEvent(event: JobDetail["timeline"][number]): boolean {
  if (event.kind === "stage_interrupted") return true;
  if (event.kind !== "system_notice") return false;
  return Boolean(event.metadata.error || event.metadata.failedStage || event.metadata.quotaExhausted);
}

function findResendableUserEventIds(
  timeline: JobDetail["timeline"],
  pendingId: string | undefined,
  preStart: boolean,
  isRunning: boolean,
): Set<string> {
  const result = new Set<string>();
  if (isRunning) return result;
  const visible: Array<JobDetail["timeline"][number]> = [];
  for (let index = 0; index < timeline.length; index += 1) {
    const event = timeline[index];
    if (!event) continue;
    if (
      event.kind === "stage_completed" &&
      (timeline[index + 1]?.metadata.nothingToDo || timeline[index + 1]?.metadata.planProposal)
    ) {
      continue;
    }
    const text = conversationText(event, pendingId, preStart);
    if (text) visible.push(event);
  }
  for (let index = 0; index < visible.length; index += 1) {
    const event = visible[index];
    if (!event) continue;
    const isUserPrompt =
      event.actor === "user" &&
      (event.kind === "user_message" || (event.kind === "decision" && event.stage === "intake"));
    if (!isUserPrompt) continue;
    const trailing = visible.slice(index + 1);
    if (trailing.length > 0 && trailing.every((later) => isFailureTimelineEvent(later))) {
      result.add(event.id);
    }
  }
  return result;
}

function matchesFilter(kind: JobTimelineEventKind, filter: TimelineFilter): boolean {
  if (filter === "all") return true;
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

function folderBaseName(folderPath: string): string | null {
  const trimmed = folderPath.trim().replace(/[\\/]+$/u, "");
  if (!trimmed) return null;
  const parts = trimmed.split(/[\\/]/u).filter(Boolean);
  return parts.at(-1) ?? null;
}

const STAGE_STATE_LABELS: Record<"done" | "active" | "interrupted" | "pending", string> = {
  done: "concluída",
  active: "em andamento",
  interrupted: "pausada",
  pending: "a fazer",
};

const STAGES_GAP = 8;

const progressPeaks = new Map<string, number>();

function keepPeak(key: string, value: number): number {
  const peak = Math.max(progressPeaks.get(key) ?? 0, value);
  progressPeaks.set(key, peak);
  return peak;
}

function AgentCrewStatus({
  jobId,
  assignments,
  activeActor,
  activeStage,
  activeStageLabel,
  stageStartedAt,
  waitingFor,
  progress,
  liveActivity,
  flow = null,
  revisionRound,
}: {
  revisionRound: number;
  flow?: NonNullable<JobDetail["work"]>["flow"];
  jobId: string;
  assignments: JobDetail["job"]["roleAssignments"];
  activeActor: ReturnType<typeof actorForStage> | null;
  activeStage: JobStageId | null;
  activeStageLabel: string;
  stageStartedAt: string | null;
  waitingFor: "approval" | "request";
  progress: RequestProgress | null;
  liveActivity: JobDetail["liveActivity"];
}) {
  const [expandedUpdates, setExpandedUpdates] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const crew = [...new Set([assignments.plan, assignments.implement, assignments.review, assignments.evaluate])];
  const working = activeActor !== null && activeActor !== "user";
  const previousUpdates =
    liveActivity && liveActivity.updates.length > 1 ? liveActivity.updates.slice(0, -1).reverse() : [];

  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 2_000);
    return () => window.clearInterval(timer);
  }, [working]);

  let stageEstimate: { percent: number; hint: string } | null = null;
  let jobEstimate: { label: string; percent: number; note: string } | null = null;
  const tasks = liveActivity?.tasks ?? null;
  const doneTasks = tasks?.filter((task) => task.status === "completed").length ?? 0;
  if (working) {
    const raw = estimateStageProgress(activeStage, stageStartedAt, liveActivity, progress?.tokens ?? 0, nowMs);
    const fromTasks = tasks && tasks.length > 0 ? Math.round((doneTasks / tasks.length) * 100) : null;
    const stagePercent = Math.min(
      99,
      fromTasks ?? keepPeak(`${jobId}:${activeStage ?? ""}:${stageStartedAt ?? ""}`, raw.percent),
    );
    stageEstimate = {
      percent: stagePercent,
      hint: fromTasks !== null ? `${doneTasks} de ${tasks?.length ?? 0} tarefas concluídas nesta etapa` : raw.hint,
    };
    const { round, percent, step, steps } = roundProgress(activeStage, revisionRound, stagePercent);
    jobEstimate = {
      label: `Trabalho inteiro da rodada ${round}`,
      percent,
      note: `${round > 1 ? `Rodada ${round - 1} concluída · ` : ""}Passo ${step} de ${steps}`,
    };
    if (flow && flow.phases.length > 0) {
      const done = flow.phases.filter((phase) => phase.state === "done").length;
      jobEstimate = {
        label: "Trabalho inteiro",
        percent: Math.min(99, Math.round(((done + stagePercent / 100) / flow.phases.length) * 100)),
        note: `Fase ${Math.min(flow.phases.length, done + 1)} de ${flow.phases.length}`,
      };
    }
  }

  return (
    <div
      role="status"
      aria-label="Estado dos agentes"
      className={`mx-auto mb-2 max-w-3xl rounded-xl border px-3 py-2 text-xs ${working ? "border-blue-400/30 bg-blue-500/[0.06]" : "border-white/[0.07] bg-[#16171b]"}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-end gap-1.5">
          {crew.map((agent) => (
            <AgentAvatar
              key={agent}
              agent={agent}
              size={working && agent === activeActor ? 30 : 22}
              mood={working && agent === activeActor ? "working" : "sleeping"}
            />
          ))}
        </div>
        <span className={working ? "text-zinc-100" : "text-zinc-400"}>
          {working
            ? crew.length > 1
              ? `${providerLabel(activeActor)} está trabalhando em ${activeStageLabel.toLowerCase()}, os outros estão em repouso`
              : `${providerLabel(activeActor)} está trabalhando em ${activeStageLabel.toLowerCase()}`
            : waitingFor === "approval"
              ? "Agentes em repouso · aguardando sua decisão"
              : "Agentes em repouso · aguardando seu próximo pedido"}
        </span>
        {working && progress && <RequestProgressNote progress={progress} />}
      </div>
      {working && liveActivity?.current && (
        <AgentNowStrip action={liveActivity.current} tally={liveActivity.tally ?? null} />
      )}
      {working && <TestWindowStrip />}
      {working && stageEstimate && jobEstimate && (
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ProgressMeter
            label={jobEstimate.label}
            percent={jobEstimate.percent}
            note={jobEstimate.note}
            barClass="bg-teal-400"
            valueClass="text-teal-200"
          />
          <ProgressMeter
            label={`${flow ? "Esta fase" : "Esta etapa"} (${activeStageLabel.toLowerCase()})`}
            percent={stageEstimate.percent}
            note={stageEstimate.hint}
            barClass="bg-sky-400"
            valueClass="text-sky-200"
          />
        </div>
      )}
      {working && activeActor && liveActivity?.tasks && liveActivity.tasks.length > 0 && (
        <AgentTaskList
          agentLabel={providerLabel(activeActor)}
          tasks={liveActivity.tasks}
          actionKind={liveActivity.current?.kind ?? null}
        />
      )}
      {working && liveActivity?.summary && (
        <div className="mt-2 border-t border-blue-400/15 pt-2">
          <div className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <LiveActivityAge updatedAt={liveActivity.updatedAt} />
          </div>
          <div className="mt-1 break-words text-[11px] leading-relaxed text-blue-100/90">
            <FormattedText text={liveActivity.summary} />
          </div>
          {previousUpdates.length > 0 && (
            <div className="mt-1.5">
              <button
                type="button"
                onClick={() => setExpandedUpdates((current) => !current)}
                className="text-[11px] text-blue-300/80 transition hover:text-blue-200"
              >
                {expandedUpdates
                  ? "Ocultar atualizações anteriores"
                  : `Ver ${previousUpdates.length} ${previousUpdates.length === 1 ? "atualização anterior" : "atualizações anteriores"}`}
              </button>
              {expandedUpdates && (
                <ul className="mt-1.5 space-y-1 border-l border-blue-400/20 pl-2.5 text-[11px] text-zinc-300/85">
                  {previousUpdates.map((item) => (
                    <li key={item} className="break-words leading-snug">
                      <FormattedText text={item} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function FormattedText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const shown = visibleMarkdown(text).trim();
  const { head, rest } = splitAtSentence(plainMarkdownPreview(text), 280);
  const whole = open || (!rest && shown.includes("\n"));
  return (
    <>
      {whole ? (
        <div className="[&>div]:text-xs [&>div]:leading-relaxed">
          <MarkdownMessage text={shown} />
        </div>
      ) : (
        head
      )}{" "}
      {rest && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`whitespace-nowrap font-sans font-medium text-blue-300 transition hover:text-blue-200 ${open ? "mt-2 block" : ""}`}
        >
          {open ? "Ver menos" : "Ver mais"}
        </button>
      )}
    </>
  );
}

function WholeText({ text, limit = 280 }: { text: string; limit?: number }) {
  const [open, setOpen] = useState(false);
  const { head, rest } = splitAtSentence(text, limit);
  if (!rest) return text;
  return (
    <>
      {open ? text : head}{" "}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="whitespace-nowrap font-sans font-medium text-blue-300 transition hover:text-blue-200"
      >
        {open ? "Ver menos" : "Ver mais"}
      </button>
    </>
  );
}

function ProgressMeter({
  label,
  percent,
  note,
  barClass,
  valueClass,
}: {
  label: string;
  percent: number;
  note: string;
  barClass: string;
  valueClass: string;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2 text-[11px] text-blue-100/85">
        <span className="truncate">{label}</span>
        <span className={`font-mono font-semibold tabular-nums ${valueClass}`}>{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/[0.08]"
      >
        <div
          style={{ width: `${percent}%` }}
          className={`h-full rounded-full transition-all duration-700 ${barClass}`}
        />
      </div>
      <p className="mt-0.5 text-[10px] text-zinc-500">{note}</p>
    </div>
  );
}

const TASK_STATUS_MARK: Record<JobLiveTask["status"], { mark: string; className: string; label: string }> = {
  completed: { mark: "✓", className: "text-emerald-300", label: "concluída" },
  inProgress: { mark: "●", className: "text-sky-300", label: "em andamento" },
  pending: { mark: "○", className: "text-zinc-500", label: "a fazer" },
};

const ACTION_META: Record<JobLiveActionKind, { label: string; tag: string; dot: string }> = {
  reading: { label: "lendo o código", tag: "lendo", dot: "bg-violet-400" },
  editing: { label: "editando", tag: "editando", dot: "bg-amber-400" },
  testing: { label: "rodando testes", tag: "testando", dot: "bg-sky-400" },
  running: { label: "rodando um comando", tag: "rodando comando", dot: "bg-sky-300" },
  searching: { label: "pesquisando", tag: "pesquisando", dot: "bg-teal-300" },
  thinking: { label: "pensando", tag: "pensando", dot: "bg-zinc-400" },
};

function AgentNowStrip({ action, tally }: { action: JobLiveAction; tally: JobLiveTally | null }) {
  const meta = ACTION_META[action.kind];
  const files = tally?.changedFiles;
  const edits = tally?.edits ?? 0;
  const edited =
    files !== undefined
      ? `${files} ${files === 1 ? "arquivo alterado" : "arquivos alterados"} nesta etapa`
      : edits > 0
        ? `${edits} ${edits === 1 ? "edição" : "edições"}`
        : null;
  const testsOk = tally ? Math.max(0, tally.testRuns - tally.testFailures) : 0;
  return (
    <div className="mt-2">
      <div className="flex items-center gap-2 rounded-lg border border-sky-400/25 bg-sky-500/[0.08] px-2.5 py-1.5 text-[11px]">
        <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} />
        <span className="shrink-0 font-medium text-sky-100">Agora: {meta.label}</span>
        {action.detail && (
          <code className="min-w-0 break-words rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10.5px] text-sky-200">
            <WholeText text={action.detail} limit={90} />
          </code>
        )}
        <span className="ml-auto shrink-0">
          <LiveActivityAge updatedAt={action.at} />
        </span>
      </div>
      {tally && (
        <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10.5px]">
          {edited && <span className="rounded-full bg-amber-400/[0.12] px-2 py-0.5 text-amber-200">{edited}</span>}
          {tally.reads > 0 && (
            <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-zinc-300">
              {tally.reads} {tally.reads === 1 ? "consulta ao código" : "consultas ao código"}
            </span>
          )}
          {tally.commands > 0 && (
            <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-zinc-300">
              {tally.commands} {tally.commands === 1 ? "comando" : "comandos"}
            </span>
          )}
          {tally.testRuns > 0 && (
            <span className="rounded-full bg-emerald-500/[0.12] px-2 py-0.5 text-emerald-300">
              testes: {testsOk} {testsOk === 1 ? "passou" : "passaram"}
            </span>
          )}
          {tally.testFailures > 0 && (
            <span className="rounded-full bg-rose-500/[0.12] px-2 py-0.5 text-rose-300">
              {tally.testFailures} {tally.testFailures === 1 ? "falhou" : "falharam"}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function AgentTaskList({
  agentLabel,
  tasks,
  actionKind,
}: {
  agentLabel: string;
  tasks: readonly JobLiveTask[];
  actionKind: JobLiveActionKind | null;
}) {
  const [expanded, setExpanded] = useState(false);
  const activeIndex = tasks.findIndex((task) => task.status === "inProgress");
  const currentIndex = activeIndex >= 0 ? activeIndex : tasks.findIndex((task) => task.status !== "completed");
  const done = tasks.filter((task) => task.status === "completed").length;
  const current = currentIndex >= 0 ? tasks[currentIndex] : null;
  const numbered = tasks.map((task, position) => ({
    task,
    number: position + 1,
    key: `${position + 1}. ${task.text}`,
  }));
  return (
    <div className="mt-2">
      <p className="text-[11px] leading-snug text-blue-100/90">
        <span className="text-blue-200/70">
          Lista de tarefas de {agentLabel} nesta etapa · {done} de {tasks.length} concluídas
        </span>
        {current && (
          <>
            <br />
            <span className="font-medium">
              Agora: tarefa {currentIndex + 1} de {tasks.length} · {plainMarkdownPreview(current.text)}
            </span>
            {actionKind && (
              <span className="ml-1.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-200">
                {ACTION_META[actionKind].tag}
              </span>
            )}
          </>
        )}
      </p>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="mt-1 text-[11px] text-blue-300/80 transition hover:text-blue-200"
      >
        {expanded ? "Ocultar lista de tarefas" : `Ver as ${tasks.length} tarefas`}
      </button>
      {expanded && (
        <ol className="mt-1.5 space-y-1 border-l border-blue-400/20 pl-2.5 text-[11px]">
          {numbered.map(({ task, number, key }) => {
            const status = TASK_STATUS_MARK[task.status];
            return (
              <li
                key={key}
                className={`flex gap-1.5 leading-snug ${task.status === "inProgress" ? "text-zinc-100" : "text-zinc-400"}`}
              >
                <span aria-hidden="true" className={`w-3 shrink-0 text-center ${status.className}`}>
                  {status.mark}
                </span>
                <span className="sr-only">{status.label}: </span>
                <span className="tabular-nums text-zinc-500">{number}.</span>
                <span className={task.status === "completed" ? "line-through decoration-zinc-600" : ""}>
                  {plainMarkdownPreview(task.text)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function LiveActivityAge({ updatedAt }: { updatedAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  const parsed = Date.parse(updatedAt);
  if (!Number.isFinite(parsed)) return null;
  const seconds = Math.max(0, Math.floor((now - parsed) / 1_000));
  const label = seconds < 10 ? "ativo agora" : seconds < 60 ? `há ${seconds}s` : `há ${Math.floor(seconds / 60)}min`;
  return <span className="shrink-0 text-[10px] tabular-nums text-blue-200/70">{label}</span>;
}

function quotaWaitText(wait: JobQuotaWait): string {
  if (!wait.resetKnown)
    return "O progresso está salvo. O provedor não informou quando a franquia renova: o TunaBot confere de tempos em tempos e continua sozinho. Ele precisa estar aberto.";
  const when = new Date(wait.retryAt);
  const time = when.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const day =
    when.toDateString() === new Date().toDateString()
      ? ""
      : `de ${when.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} `;
  return `O progresso está salvo. O TunaBot continua sozinho ${day}às ${time}, quando a franquia renovar. Ele precisa estar aberto.`;
}

interface RequestProgress {
  startedAt: string;
  tokens: number;
}

function requestProgress(detail: JobDetail): RequestProgress | null {
  const lastRequest = detail.timeline.findLast(
    (event) => event.actor === "user" && event.kind !== "system_notice" && !event.metadata.note,
  );
  const startedAt = lastRequest?.createdAt ?? detail.stageRuns[0]?.startedAt;
  if (!startedAt) return null;
  const running = new Set(detail.stageRuns.filter((run) => run.status === "running").map((run) => run.id));
  const since = new Set(detail.stageRuns.filter((run) => run.startedAt >= startedAt).map((run) => run.id));
  const saved = (detail.stageUsage ?? [])
    .filter((usage) => since.has(usage.stageRunId) && !running.has(usage.stageRunId))
    .reduce((sum, usage) => sum + usage.newTokens + usage.outputTokens, 0);
  const live = detail.liveUsage ? detail.liveUsage.newTokens + detail.liveUsage.outputTokens : 0;
  return { startedAt, tokens: saved + live };
}

function RequestProgressNote({ progress }: { progress: RequestProgress }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(progress.startedAt)) / 1_000));
  const minutes = Math.floor(seconds / 60);
  const elapsed =
    minutes >= 60
      ? `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}min`
      : `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <span
      className="ml-auto flex shrink-0 items-center gap-2 tabular-nums text-zinc-300"
      title={
        progress.tokens > 0
          ? "Tempo desde o seu pedido e tokens gastos até agora (entrada nova + resposta)"
          : "Tempo desde o seu pedido. Alguns provedores, como o Antigravity, só enviam a contagem exata de tokens ao atualizar o contexto ou ao concluir a etapa."
      }
    >
      <Clock className="h-3.5 w-3.5 text-blue-300" />
      {elapsed}
      <span className="text-zinc-600">·</span>
      {progress.tokens > 0 ? formatTokens(progress.tokens) : "contando tokens…"}
    </span>
  );
}

const LOCAL_URL =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[a-z0-9-]+\.localhost)(?::\d{2,5})?(?:\/[^\s)\]>"'`]*)?/iu;

function firstLocalUrl(text: string): string | null {
  const match = LOCAL_URL.exec(text);
  return match ? match[0].replace(/[.,;:!?]+$/u, "") : null;
}
