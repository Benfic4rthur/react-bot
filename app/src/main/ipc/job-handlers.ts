import {
  parseApproveJobPlanInput,
  parseConfirmJobStartInput,
  parseCreateJobInput,
  parseDecideJobApprovalInput,
  parseGitHubRepoFullName,
  parseJobId,
  parseJobRoleAssignments,
  parseJobRoleModelConfigs,
  parseListJobsInput,
  parsePickJobFolderInput,
  parseRenameJobInput,
  parseSendJobMessageInput,
  parseSetJobExecutionModeInput,
  parseSetJobFolderInput,
  parseSetJobGitHubRepoInput,
  parseSetJobRoleAssignmentsInput,
  parseSetJobRoleModelConfigsInput,
  parseSetProjectAgentConfigInput,
  parseSetProjectGitHubRepoInput,
} from "@openbot/contracts/ipc";
import type { TunaBotUpdateState } from "@openbot/contracts/ipc-jobs";
import {
  parseJobFileSource,
  parseLaunchJobDeliverableInput,
  parseOpenJobLinkInput,
  parseReaderVoice,
  parseSynthesizeReaderInput,
} from "@openbot/contracts/ipc-jobs";
import { type BrowserWindow, shell } from "electron";
import type { JobService } from "../../backend/jobs/job-service";
import { pickFolder } from "../folder-dialog";
import { inspectJobDeliverable, launchJobDeliverable } from "../job-deliverables";
import { openJobFileExternally, previewJobFile, releaseJobFilePreview } from "../job-file-preview";
import { openJobLink, readJobImage } from "../job-link-opener";
import type { ReaderSpeechService } from "../reader-speech-service";
import type { TunaBotUpdater } from "../tunabot-updater";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export interface JobIpcDependencies {
  jobs: JobService;
  markJobViewed?: (id: string) => void;
  updater?: TunaBotUpdater;
  readerSpeech?: ReaderSpeechService;
  getMainWindow: () => BrowserWindow | null;
}

export function jobIpcHandlers({
  jobs,
  markJobViewed,
  updater,
  readerSpeech,
  getMainWindow,
}: JobIpcDependencies): Pick<IpcGroupHandlers, "jobs"> {
  const jobFolder = (jobId: string): string | null => {
    const { job } = jobs.getJob(jobId);
    return job.projectPath ?? job.draftFolderPath;
  };
  return {
    jobs: {
      getWorkspace: handler(() => jobs.getWorkspace()),
      listJobs: payloadHandler(parseListJobsInput, (input) => jobs.listJobs(input)),
      markJobViewed: payloadHandler(parseJobId, (id) => markJobViewed?.(id)),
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
      resumeJob: payloadHandler(parseJobId, (jobId) => jobs.resumeJob(jobId)),
      requestSafePause: payloadHandler(parseJobId, (jobId) => jobs.requestSafePause(jobId)),
      cancelSafePause: payloadHandler(parseJobId, (jobId) => jobs.cancelSafePause(jobId)),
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
      inspectDeliverable: payloadHandler(parseJobId, (jobId) => inspectJobDeliverable(jobs.getJob(jobId))),
      launchDeliverable: payloadHandler(parseLaunchJobDeliverableInput, (input) =>
        launchJobDeliverable(jobs.getJob(input.jobId), input.action, {
          openExternal: (url) => shell.openExternal(url),
          openPath: (targetPath) => shell.openPath(targetPath),
        }),
      ),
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
