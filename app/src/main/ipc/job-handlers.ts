import {
  parseAnswerJobPermissionInput,
  parseApproveJobPlanInput,
  parseConfirmJobStartInput,
  parseCreateJobInput,
  parseDecideJobApprovalInput,
  parseFixAuditFindingsInput,
  parseGitHubRepoFullName,
  parseJobId,
  parseJobRoleAssignments,
  parseJobRoleModelConfigs,
  parseListJobsInput,
  parseOnboardingSource,
  parsePickJobFolderInput,
  parseRenameJobInput,
  parseSendJobMessageInput,
  parseSetArchivedInput,
  parseSetJobExecutionModeInput,
  parseSetJobFolderInput,
  parseSetJobGitHubRepoInput,
  parseSetJobRoleAssignmentsInput,
  parseSetJobRoleModelConfigsInput,
  parseSetProjectAgentConfigInput,
  parseSetProjectGitHubRepoInput,
  parseSetProjectGitPolicyInput,
  parseStartJobAuditInput,
  parseStartOnboardingInput,
} from "@openbot/contracts/ipc";
import { parseResolvePullInput } from "@openbot/contracts/ipc-job-work";
import type { TunaBotUpdateState } from "@openbot/contracts/ipc-jobs";
import {
  parseJobFileSource,
  parseLaunchJobDeliverableInput,
  parseOpenJobLinkInput,
  parseReaderVoice,
  parseSynthesizeReaderInput,
  parseTestWindowAction,
  parseUpdateFeedCheckInput,
} from "@openbot/contracts/ipc-jobs";
import { readRemoteHeat } from "@openbot/contracts/phone-link";
import { parseTrayPanelAction } from "@openbot/contracts/tray-panel";
import { type BrowserWindow, shell } from "electron";
import type { JobService } from "../../backend/jobs/job-service";
import { pickFolder } from "../folder-dialog";
import { inspectJobDeliverable, launchJobDeliverable } from "../job-deliverables";
import { openJobFileExternally, previewJobFile, releaseJobFilePreview } from "../job-file-preview";
import { openJobLink, readJobImage } from "../job-link-opener";
import type { ReaderSpeechService } from "../reader-speech-service";
import type { RemoteControl } from "../remote-control/remote-control-service";
import type { TestWindows } from "../test-windows";
import type { TrayPanel } from "../tunabot-tray-panel";
import type { TunaBotUpdater } from "../tunabot-updater";
import { checkUpdateFeed } from "../update-feed-check";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export interface JobIpcDependencies {
  jobs: JobService;
  markJobViewed?: (id: string) => void;
  trayPanel?: () => TrayPanel | null;
  updater?: TunaBotUpdater;
  readerSpeech?: ReaderSpeechService;
  remoteControl: RemoteControl;
  testWindows?: TestWindows;
  getMainWindow: () => BrowserWindow | null;
}

export function jobIpcHandlers({
  jobs,
  markJobViewed,
  trayPanel,
  updater,
  readerSpeech,
  remoteControl,
  testWindows,
  getMainWindow,
}: JobIpcDependencies): Pick<IpcGroupHandlers, "jobs"> {
  const jobFolder = (jobId: string): string | null => {
    const { job } = jobs.getJob(jobId);
    return job.projectPath ?? job.draftFolderPath;
  };
  return {
    jobs: {
      getWorkspace: handler(() => jobs.getWorkspace()),
      getRemoteControl: handler(() => {
        remoteControl.refreshQuota();
        return remoteControl.state();
      }),
      getTrayPanel: handler(() => trayPanel?.()?.state() ?? { jobs: [], last: null }),
      trayPanelAction: payloadHandler(parseTrayPanelAction, (action) => trayPanel?.()?.act(action)),
      startPhonePairing: handler(() => remoteControl.startPairing()),
      cancelPhonePairing: handler(() => remoteControl.cancelPairing()),
      removePhone: payloadHandler(parseJobId, (id) => remoteControl.removePhone(id)),
      setRemoteKeepAwake: payloadHandler(
        (value) => {
          if (typeof value !== "boolean") throw new Error("Expected a boolean.");
          return value;
        },
        (enabled) => remoteControl.setKeepAwake(enabled),
      ),
      setRemoteCommands: payloadHandler(
        (value) => {
          if (typeof value !== "boolean") throw new Error("Expected a boolean.");
          return value;
        },
        (enabled) => remoteControl.setCommands(enabled),
      ),
      setRemoteHeat: payloadHandler(readRemoteHeat, (input) => remoteControl.setHeat(input)),
      openHeatProgram: handler(() => remoteControl.openHeatProgram()),
      installHeatProgram: handler(() => remoteControl.installHeatProgram()),
      setRemoteQuotaKey: payloadHandler(
        (value) => {
          if (typeof value !== "string" || value.length > 300) throw new Error("Expected a short text.");
          return value;
        },
        (key) => remoteControl.setQuotaKey(key),
      ),
      setArchived: payloadHandler(parseSetArchivedInput, (input) => jobs.setArchived(input)),
      listJobs: payloadHandler(parseListJobsInput, (input) => jobs.listJobs(input)),
      markJobViewed: payloadHandler(parseJobId, (id) => {
        markJobViewed?.(id);
        void jobs.syncPullRequests(id).catch(() => undefined);
      }),
      getJob: payloadHandler(parseJobId, (jobId) => jobs.getJob(jobId)),
      createJob: payloadHandler(parseCreateJobInput, (input) => jobs.createJob(input)),
      sendMessage: payloadHandler(parseSendJobMessageInput, (input) => jobs.sendMessage(input)),
      pickProjectFolder: payloadHandler(parsePickJobFolderInput, async ({ jobId }) => {
        const current = jobs.getJob(jobId);
        const picked = await pickFolder(getMainWindow(), {
          title: "Escolher pasta local do projeto",
          properties: ["openDirectory", "createDirectory"],
          ...(current.job.draftFolderPath ? { defaultPath: current.job.draftFolderPath } : {}),
        });
        if (!picked) {
          return {
            outcome: "cancelled" as const,
            folderPath: null,
            detail: jobs.getJob(jobId),
          };
        }
        const detail = await jobs.setJobFolder({ jobId, folderPath: picked });
        return {
          outcome: "selected" as const,
          folderPath: detail.job.draftFolderPath,
          detail,
        };
      }),
      setJobFolder: payloadHandler(parseSetJobFolderInput, (input) => jobs.setJobFolder(input)),
      confirmJobStart: payloadHandler(parseConfirmJobStartInput, (input) => jobs.confirmJobStart(input)),
      approveJobPlan: payloadHandler(parseApproveJobPlanInput, (input) => jobs.approveJobPlan(input)),
      dismissJobPlan: payloadHandler(parseJobId, (jobId) => jobs.dismissJobPlan(jobId)),
      resumeJob: payloadHandler(parseJobId, (jobId) => jobs.resumeAnalysisOrJob(jobId)),
      requestSafePause: payloadHandler(parseJobId, (jobId) => jobs.requestSafePause(jobId)),
      cancelSafePause: payloadHandler(parseJobId, (jobId) => jobs.cancelSafePause(jobId)),
      answerPermission: payloadHandler(parseAnswerJobPermissionInput, (input) => jobs.answerPermission(input)),
      cancelQuotaWait: payloadHandler(parseJobId, (jobId) => jobs.cancelQuotaWait(jobId)),
      pickOnboardingFolder: payloadHandler(
        (value) => {
          if (value !== "source" && value !== "destination") throw new Error("Expected source or destination.");
          return value;
        },
        async (purpose) =>
          (await pickFolder(getMainWindow(), {
            title: purpose === "source" ? "Escolher a pasta do projeto existente" : "Escolher onde clonar o projeto",
            properties: purpose === "source" ? ["openDirectory"] : ["openDirectory", "createDirectory"],
          })) ?? null,
      ),
      inspectOnboardingSource: payloadHandler(parseOnboardingSource, (source) => jobs.inspectOnboardingSource(source)),
      listGitHubRepos: handler(() => jobs.listGitHubRepos()),
      startOnboarding: payloadHandler(parseStartOnboardingInput, (input) => jobs.startOnboarding(input)),
      openMaintenanceFromOnboarding: payloadHandler(parseJobId, (jobId) => jobs.openMaintenanceFromOnboarding(jobId)),
      continueRoadmap: payloadHandler(parseJobId, (jobId) => jobs.continueRoadmap(jobId)),
      stopRoadmap: payloadHandler(parseJobId, (jobId) => jobs.stopRoadmap(jobId)),
      setProjectGitPolicy: payloadHandler(parseSetProjectGitPolicyInput, (input) => jobs.setProjectGitPolicy(input)),
      auditEligibility: payloadHandler(parseJobId, (id) => jobs.auditEligibility(id)),
      startAudit: payloadHandler(parseStartJobAuditInput, (input) => jobs.startAudit(input)),
      cancelAudit: payloadHandler(parseJobId, (jobId) => jobs.cancelAudit(jobId)),
      fixAuditFindings: payloadHandler(parseFixAuditFindingsInput, (input) => jobs.fixAuditFindings(input)),
      resolvePullRequestFeedback: payloadHandler(parseResolvePullInput, (input) =>
        jobs.resolvePullRequestFeedback(input),
      ),
      syncPullRequests: payloadHandler(
        (value) => (value === undefined ? undefined : parseJobId(value)),
        (jobId) => jobs.syncPullRequests(jobId, true),
      ),
      refreshProjectKnowledge: payloadHandler(parseJobId, (jobId) => jobs.refreshProjectKnowledge(jobId)),
      retryTaskPublish: payloadHandler(parseJobId, (jobId) => jobs.retryTaskPublish(jobId)),
      decideApproval: payloadHandler(parseDecideJobApprovalInput, (input) => jobs.decideApproval(input)),
      setExecutionMode: payloadHandler(parseSetJobExecutionModeInput, (input) => jobs.setExecutionMode(input)),
      getDefaultRoleAssignments: handler(() => jobs.getDefaultRoleAssignments()),
      setDefaultRoleAssignments: payloadHandler(parseJobRoleAssignments, (assignments) =>
        jobs.setDefaultRoleAssignments(assignments),
      ),
      setJobRoleAssignments: payloadHandler(parseSetJobRoleAssignmentsInput, (input) =>
        jobs.setJobRoleAssignments(input),
      ),
      getDefaultRoleModelConfigs: handler(() => jobs.getDefaultRoleModelConfigs()),
      setDefaultRoleModelConfigs: payloadHandler(parseJobRoleModelConfigs, (configs) =>
        jobs.setDefaultRoleModelConfigs(configs),
      ),
      setJobRoleModelConfigs: payloadHandler(parseSetJobRoleModelConfigsInput, (input) =>
        jobs.setJobRoleModelConfigs(input),
      ),
      getAutoEscalateReviewEffort: handler(() => jobs.getAutoEscalateReviewEffort()),
      setAutoEscalateReviewEffort: payloadHandler(
        (value) => {
          if (typeof value !== "boolean") throw new Error("Expected boolean autoEscalateReviewEffort.");
          return value;
        },
        (enabled) => jobs.setAutoEscalateReviewEffort(enabled),
      ),
      setProjectAgentConfig: payloadHandler(parseSetProjectAgentConfigInput, (input) =>
        jobs.setProjectAgentConfig(input),
      ),
      setProjectGitHubRepo: payloadHandler(parseSetProjectGitHubRepoInput, (input) => jobs.setProjectGitHubRepo(input)),
      setJobGitHubRepo: payloadHandler(parseSetJobGitHubRepoInput, (input) => jobs.setJobGitHubRepo(input)),
      getProviderAvailability: handler(() => jobs.getProviderAvailability()),
      renameJob: payloadHandler(parseRenameJobInput, (input) => jobs.renameJob(input)),
      deleteJob: payloadHandler(parseJobId, (jobId) => jobs.deleteJob(jobId)),
      deleteProject: payloadHandler(parseJobId, (projectId) => jobs.deleteProject(projectId)),
      inspectDeliverable: payloadHandler(parseJobId, (jobId) => inspectJobDeliverable(jobs.getJob(jobId))),
      launchDeliverable: payloadHandler(parseLaunchJobDeliverableInput, (input) =>
        launchJobDeliverable(jobs.getJob(input.jobId), input.action, {
          openExternal: (url) => shell.openExternal(url),
          openPath: (targetPath) => shell.openPath(targetPath),
        }),
      ),
      getTestWindow: handler(() => testWindows?.state() ?? null),
      controlTestWindow: payloadHandler(parseTestWindowAction, (action) => testWindows?.control(action) ?? null),
      checkUpdateFeed: payloadHandler(parseUpdateFeedCheckInput, (input) => checkUpdateFeed(input)),
      openGitHubRepo: payloadHandler(parseGitHubRepoFullName, (fullName) =>
        shell.openExternal(`https://github.com/${fullName}`),
      ),
      openJobLink: payloadHandler(parseOpenJobLinkInput, (input) =>
        openJobLink(input, {
          folderOf: jobFolder,
          openExternal: (url) => shell.openExternal(url),
          openPath: (path) => shell.openPath(path),
          showItemInFolder: (path) => shell.showItemInFolder(path),
        }),
      ),
      getUpdateState: handler(() =>
        updater
          ? updater.getState()
          : {
              phase: "idle" as const,
              currentVersion: "0.0.0",
              latestVersion: null,
              releaseTitle: null,
              releaseNotes: null,
              releaseUrl: null,
              downloadPercent: null,
              assetKind: null,
              checkedAt: null,
              error: null,
            },
      ),
      checkForUpdates: handler(async () =>
        updater
          ? updater.checkForUpdates()
          : {
              phase: "idle" as const,
              currentVersion: "0.0.0",
              latestVersion: null,
              releaseTitle: null,
              releaseNotes: null,
              releaseUrl: null,
              downloadPercent: null,
              assetKind: null,
              checkedAt: null,
              error: null,
            },
      ),
      downloadAndInstallUpdate: handler(async () =>
        updater
          ? updater.downloadAndInstallUpdate()
          : {
              phase: "error" as const,
              currentVersion: "0.0.0",
              latestVersion: null,
              releaseTitle: null,
              releaseNotes: null,
              releaseUrl: null,
              downloadPercent: null,
              assetKind: null,
              checkedAt: null,
              error: "Atualizador indisponível.",
            },
      ),
      downloadUpdateInBackground: handler(async () => {
        if (!updater) return unavailableUpdateState();
        void updater.downloadInBackground().catch(() => undefined);
        return updater.getState();
      }),
      readJobImage: payloadHandler(parseOpenJobLinkInput, (input) => readJobImage(input, jobFolder)),
      previewJobFile: payloadHandler(parseJobFileSource, (source) =>
        previewJobFile(source, {
          folderOf: jobFolder,
          attachmentFolderOf: (id) => jobs.attachmentFolderFor(id),
          openPath: shell.openPath,
        }),
      ),
      openJobFileExternally: payloadHandler(parseJobFileSource, (source) =>
        openJobFileExternally(source, {
          folderOf: jobFolder,
          attachmentFolderOf: (id) => jobs.attachmentFolderFor(id),
          openPath: shell.openPath,
        }),
      ),
      releaseJobFilePreview: payloadHandler(parseFilePreviewUrl, (url) => releaseJobFilePreview(url)),
      getSpeechState: payloadHandler(parseReaderVoice, (voice) => requireReader(readerSpeech).getState(voice)),
      prepareSpeech: payloadHandler(parseReaderVoice, (voice) => requireReader(readerSpeech).prepare(voice)),
      synthesizeSpeech: payloadHandler(parseSynthesizeReaderInput, (input) =>
        requireReader(readerSpeech).synthesize(input),
      ),
    },
  };
}

function unavailableUpdateState(): TunaBotUpdateState {
  return {
    phase: "error",
    currentVersion: "0.0.0",
    latestVersion: null,
    releaseTitle: null,
    releaseNotes: null,
    releaseUrl: null,
    downloadPercent: null,
    assetKind: null,
    checkedAt: null,
    error: "Atualizador indisponível.",
  };
}

function requireReader(reader: ReaderSpeechService | undefined): ReaderSpeechService {
  if (!reader) throw new Error("A leitura em voz não está disponível.");
  return reader;
}

function parseFilePreviewUrl(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("openbot-visual://preview/") || value.length > 200) {
    throw new Error("Invalid preview address.");
  }
  return value;
}
