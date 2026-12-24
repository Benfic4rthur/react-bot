import type {
  FixAuditFindingsInput,
  ListGitHubReposResult,
  OnboardingSource,
  OnboardingSourceInfo,
  SetProjectGitPolicyInput,
  StartJobAuditInput,
  StartOnboardingInput,
} from "@openbot/contracts/ipc-job-work";
import type {
  AnswerJobPermissionInput,
  ApproveJobPlanInput,
  ConfirmJobStartInput,
  CreateJobInput,
  DecideJobApprovalInput,
  JobArchive,
  JobDeliverableStatus,
  JobDetail,
  JobFilePreview,
  JobFileSource,
  JobImagePreview,
  JobProjectSummary,
  JobProviderAvailability,
  JobPushEvent,
  JobRoleAssignments,
  JobRoleModelConfigs,
  JobSummary,
  JobWorkspaceOverview,
  LaunchJobDeliverableInput,
  LaunchJobDeliverableResult,
  ListJobsInput,
  OpenJobLinkInput,
  OpenJobLinkResult,
  PickJobFolderInput,
  PickJobFolderResult,
  ReaderSpeechState,
  ReaderVoice,
  RenameJobInput,
  SendJobMessageInput,
  SetArchivedInput,
  SetJobExecutionModeInput,
  SetJobFolderInput,
  SetJobGitHubRepoInput,
  SetJobRoleAssignmentsInput,
  SetJobRoleModelConfigsInput,
  SetProjectAgentConfigInput,
  SetProjectGitHubRepoInput,
  SynthesizedReaderSpeech,
  SynthesizeReaderInput,
  TestWindowAction,
  TestWindowState,
  TunaBotUpdateState,
  UpdateFeedCheck,
  UpdateFeedCheckInput,
} from "@openbot/contracts/ipc-jobs";
import type { RemoteControlState, RemoteHeatInput } from "@openbot/contracts/phone-link";
import type { TrayPanelAction, TrayPanelState } from "@openbot/contracts/tray-panel";
import type { OpenBotVoiceWindow } from "./dictation";
import type { OpenBotGitHubWindow } from "./github-api";
import type { OpenBotProvidersWindow } from "./providers-api";

export interface JobsApi {
  getWorkspace(): Promise<JobWorkspaceOverview>;
  listJobs(input?: ListJobsInput): Promise<JobSummary[]>;
  markJobViewed?(jobId: string): Promise<void>;
  getJob(jobId: string): Promise<JobDetail>;
  createJob(input?: CreateJobInput): Promise<JobDetail>;
  sendMessage(input: SendJobMessageInput): Promise<JobDetail>;
  pickProjectFolder(input: PickJobFolderInput): Promise<PickJobFolderResult>;
  setJobFolder(input: SetJobFolderInput): Promise<JobDetail>;
  confirmJobStart(input: ConfirmJobStartInput): Promise<JobDetail>;
  approveJobPlan(input: ApproveJobPlanInput): Promise<JobDetail>;
  dismissJobPlan(jobId: string): Promise<JobDetail>;
  resumeJob(jobId: string): Promise<JobDetail>;
  requestSafePause(jobId: string): Promise<JobDetail>;
  cancelSafePause(jobId: string): Promise<JobDetail>;
  answerPermission(input: AnswerJobPermissionInput): Promise<JobDetail>;
  cancelQuotaWait(jobId: string): Promise<JobDetail>;
  decideApproval(input: DecideJobApprovalInput): Promise<JobDetail>;
  setExecutionMode(input: SetJobExecutionModeInput): Promise<JobDetail>;
  getDefaultRoleAssignments(): Promise<JobRoleAssignments>;
  setDefaultRoleAssignments(assignments: JobRoleAssignments): Promise<JobRoleAssignments>;
  setJobRoleAssignments(input: SetJobRoleAssignmentsInput): Promise<JobDetail>;
  getDefaultRoleModelConfigs(): Promise<JobRoleModelConfigs>;
  setDefaultRoleModelConfigs(configs: JobRoleModelConfigs): Promise<JobRoleModelConfigs>;
  setJobRoleModelConfigs(input: SetJobRoleModelConfigsInput): Promise<JobDetail>;
  getAutoEscalateReviewEffort?(): Promise<boolean>;
  setAutoEscalateReviewEffort?(enabled: boolean): Promise<boolean>;
  setProjectAgentConfig(input: SetProjectAgentConfigInput): Promise<JobProjectSummary>;
  setProjectGitHubRepo(input: SetProjectGitHubRepoInput): Promise<JobProjectSummary>;
  setJobGitHubRepo(input: SetJobGitHubRepoInput): Promise<JobDetail>;
  getProviderAvailability(): Promise<JobProviderAvailability[]>;
  renameJob(input: RenameJobInput): Promise<JobDetail>;
  deleteJob(jobId: string): Promise<void>;
  deleteProject(projectId: string): Promise<void>;
  inspectDeliverable?(jobId: string): Promise<JobDeliverableStatus>;
  launchDeliverable?(input: LaunchJobDeliverableInput): Promise<LaunchJobDeliverableResult>;
  getTestWindow?(): Promise<TestWindowState | null>;
  controlTestWindow?(action: TestWindowAction): Promise<TestWindowState | null>;
  checkUpdateFeed?(input: UpdateFeedCheckInput): Promise<UpdateFeedCheck>;
  openGitHubRepo?(fullName: string): Promise<void>;
  openJobLink?(input: OpenJobLinkInput): Promise<OpenJobLinkResult>;
  readJobImage?(input: OpenJobLinkInput): Promise<JobImagePreview>;
  previewJobFile?(source: JobFileSource): Promise<JobFilePreview>;
  pickOnboardingFolder?(purpose: "source" | "destination"): Promise<string | null>;
  inspectOnboardingSource?(source: OnboardingSource): Promise<OnboardingSourceInfo>;
  listGitHubRepos?(): Promise<ListGitHubReposResult>;
  startOnboarding?(input: StartOnboardingInput): Promise<JobDetail>;
  openMaintenanceFromOnboarding?(jobId: string): Promise<JobDetail>;
  continueRoadmap?(jobId: string): Promise<JobDetail>;
  stopRoadmap?(jobId: string): Promise<JobDetail>;
  setProjectGitPolicy?(input: SetProjectGitPolicyInput): Promise<JobDetail>;
  auditEligibility?(jobId: string): Promise<import("@openbot/contracts/ipc-job-work").AuditEligibility>;
  startAudit?(input: StartJobAuditInput): Promise<JobDetail>;
  cancelAudit?(jobId: string): Promise<JobDetail>;
  fixAuditFindings?(input: FixAuditFindingsInput): Promise<JobDetail>;
  resolvePullRequestFeedback?(input: import("@openbot/contracts/ipc-job-work").ResolvePullInput): Promise<JobDetail>;
  syncPullRequests?(jobId?: string): Promise<JobDetail | null>;
  refreshProjectKnowledge?(jobId: string): Promise<JobDetail>;
  retryTaskPublish?(jobId: string): Promise<JobDetail>;
  openJobFileExternally?(source: JobFileSource): Promise<OpenJobLinkResult>;
  releaseJobFilePreview?(pageUrl: string): Promise<void>;
  getUpdateState?(): Promise<TunaBotUpdateState>;
  checkForUpdates?(): Promise<TunaBotUpdateState>;
  downloadAndInstallUpdate?(): Promise<TunaBotUpdateState>;
  downloadUpdateInBackground?(): Promise<TunaBotUpdateState>;
  getSpeechState?(voice: ReaderVoice): Promise<ReaderSpeechState>;
  prepareSpeech?(voice: ReaderVoice): Promise<ReaderSpeechState>;
  synthesizeSpeech?(input: SynthesizeReaderInput): Promise<SynthesizedReaderSpeech>;
  getRemoteControl?(): Promise<RemoteControlState>;
  startPhonePairing?(): Promise<RemoteControlState>;
  cancelPhonePairing?(): Promise<RemoteControlState>;
  removePhone?(id: string): Promise<RemoteControlState>;
  setRemoteKeepAwake?(enabled: boolean): Promise<RemoteControlState>;
  setRemoteCommands?(enabled: boolean): Promise<RemoteControlState>;
  setRemoteHeat?(input: RemoteHeatInput): Promise<RemoteControlState>;
  openHeatProgram?(): Promise<RemoteControlState>;
  installHeatProgram?(): Promise<RemoteControlState>;
  setRemoteQuotaKey?(key: string): Promise<RemoteControlState>;
  setArchived?(input: SetArchivedInput): Promise<JobArchive>;
  getTrayPanel?(): Promise<TrayPanelState>;
  trayPanelAction?(action: TrayPanelAction): Promise<void>;
  onRemoteControlEvent?(listener: (state: RemoteControlState) => void): () => void;
  onEvent(listener: (event: JobPushEvent) => void): () => void;
  onUpdateEvent?(listener: (state: TunaBotUpdateState) => void): () => void;
}

declare global {
  interface Window {
    openbot?: { jobs?: JobsApi } & NonNullable<OpenBotProvidersWindow["openbot"]> &
      NonNullable<OpenBotGitHubWindow["openbot"]> &
      NonNullable<OpenBotVoiceWindow["openbot"]>;
  }
}

export function resolveDesktopJobsApi(): JobsApi | null {
  return window.openbot?.jobs ?? null;
}
