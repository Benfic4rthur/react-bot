import type {
  ConfirmJobStartInput,
  CreateJobInput,
  DecideJobApprovalInput,
  JobDetail,
  JobProjectSummary,
  JobProviderAvailability,
  JobPushEvent,
  JobRoleAssignments,
  JobSummary,
  JobWorkspaceOverview,
  ListJobsInput,
  PickJobFolderInput,
  PickJobFolderResult,
  ReactBotUpdateState,
  SendJobMessageInput,
  SetJobExecutionModeInput,
  SetJobFolderInput,
  SetJobGitHubRepoInput,
  SetJobRoleAssignmentsInput,
  SetProjectGitHubRepoInput,
} from "@openbot/contracts/ipc-jobs";
import type { OpenBotGitHubWindow } from "./github-api";
import type { OpenBotProvidersWindow } from "./providers-api";

export interface JobsApi {
  getWorkspace(): Promise<JobWorkspaceOverview>;
  listJobs(input?: ListJobsInput): Promise<JobSummary[]>;
  getJob(jobId: string): Promise<JobDetail>;
  createJob(input?: CreateJobInput): Promise<JobDetail>;
  sendMessage(input: SendJobMessageInput): Promise<JobDetail>;
  pickProjectFolder(input: PickJobFolderInput): Promise<PickJobFolderResult>;
  setJobFolder(input: SetJobFolderInput): Promise<JobDetail>;
  confirmJobStart(input: ConfirmJobStartInput): Promise<JobDetail>;
  resumeJob(jobId: string): Promise<JobDetail>;
  decideApproval(input: DecideJobApprovalInput): Promise<JobDetail>;
  setExecutionMode(input: SetJobExecutionModeInput): Promise<JobDetail>;
  getDefaultRoleAssignments(): Promise<JobRoleAssignments>;
  setDefaultRoleAssignments(assignments: JobRoleAssignments): Promise<JobRoleAssignments>;
  setJobRoleAssignments(input: SetJobRoleAssignmentsInput): Promise<JobDetail>;
  setProjectGitHubRepo(input: SetProjectGitHubRepoInput): Promise<JobProjectSummary>;
  setJobGitHubRepo(input: SetJobGitHubRepoInput): Promise<JobDetail>;
  getProviderAvailability(): Promise<JobProviderAvailability[]>;
  deleteJob(jobId: string): Promise<void>;
  getUpdateState?(): Promise<ReactBotUpdateState>;
  checkForUpdates?(): Promise<ReactBotUpdateState>;
  downloadAndInstallUpdate?(): Promise<ReactBotUpdateState>;
  downloadUpdateInBackground?(): Promise<ReactBotUpdateState>;
  onEvent(listener: (event: JobPushEvent) => void): () => void;
  onUpdateEvent?(listener: (state: ReactBotUpdateState) => void): () => void;
}

declare global {
  interface Window {
    openbot?: { jobs?: JobsApi } & NonNullable<OpenBotProvidersWindow["openbot"]> &
      NonNullable<OpenBotGitHubWindow["openbot"]>;
  }
}

export function resolveDesktopJobsApi(): JobsApi | null {
  return window.openbot?.jobs ?? null;
}
