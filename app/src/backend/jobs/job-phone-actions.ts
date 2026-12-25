import { improvesBetweenStages } from "@openbot/contracts/ipc-job-work";
import {
  cloneRoleModelConfigs,
  DEFAULT_JOB_REASONING_EFFORT,
  JOB_WORKFLOW_ROLES,
  type JobDetail,
  type JobWorkflowRole,
  jobProviderDisplayName,
  pickLatestProviderModel,
  workingRole,
} from "@openbot/contracts/ipc-jobs";
import { effortLabel, effortOptions } from "@openbot/contracts/job-view";
import {
  PHONE_FORCE_RESUME,
  type PhoneApproval,
  type PhoneJobControls,
  type PhoneRoleEffort,
  type PhoneWorkAction,
  type PhoneWriteMode,
} from "@openbot/contracts/phone-link";
import { findAppRelease } from "./job-app-release";
import type { JobService } from "./job-service";
import { suggestedChange } from "./job-side-answer";

const PHONE_DETAIL_LIMIT = 600;

const CHANGED = "Isto mudou depois que você abriu. Confira de novo antes de confirmar.";

function resumeLabel({ quotaWait }: JobDetail): string {
  if (quotaWait?.early) return PHONE_FORCE_RESUME;
  return quotaWait ? "Tentar agora" : "Retomar trabalho";
}

export function phoneControls(detail: JobDetail): PhoneJobControls {
  const { job, work } = detail;
  const roadmap = work?.roadmap ?? null;
  const finished = job.status === "approved" || job.status === "completed";
  const publishing = job.githubPublishStatus === "publishing";
  const stopped = job.status === "paused_interrupted" || job.status === "failed";
  const canContinue =
    finished &&
    !publishing &&
    !work?.flow &&
    job.jobKind !== "onboarding" &&
    roadmap?.current != null &&
    roadmap.activeJobId === null &&
    !(job.githubPublishStatus === "failed" && improvesBetweenStages(job, roadmap)) &&
    (job.jobKind !== "task" || roadmap.lastJobId === job.id);
  const canChange = job.status === "running" && !work?.flow && job.jobKind !== "onboarding";
  const suggested = canChange ? suggestedChange(detail.timeline) : null;
  const { permission } = detail;
  return {
    permission: permission
      ? { id: permission.id, title: permission.title, detail: permission.detail?.slice(0, PHONE_DETAIL_LIMIT) ?? null }
      : null,
    approval: approval(detail),
    write: writeMode(detail),
    change: canChange,
    forward: suggested && { id: suggested.id, label: "Mandar alteração" },
    pause: job.status === "running" ? (detail.safePauseRequested ? "asked" : "ready") : null,
    resume: stopped ? resumeLabel(detail) : null,
    nextStage: canContinue ? `Continuar para a etapa ${(roadmap.current ?? 0) + 1}` : null,
    sendAgain: job.status === "approved" && job.githubPublishStatus === "failed",
  };
}

const ROLE_NAMES: Readonly<Record<JobWorkflowRole, string>> = {
  plan: "Coordenação",
  implement: "Implementação",
  review: "Revisão",
  evaluate: "Avaliação",
};

function roleEffort({ job, providerStatus }: JobDetail, role: JobWorkflowRole) {
  const providerId = job.roleAssignments[role];
  const { model, reasoningEffort } = job.roleModelConfigs[role];
  const models = providerStatus.find((entry) => entry.providerId === providerId)?.models ?? [];
  const chosen = model ? models.find((entry) => entry.id === model) : pickLatestProviderModel(providerId, models);
  const effort = reasoningEffort ?? DEFAULT_JOB_REASONING_EFFORT;
  return { effort, options: effortOptions(chosen?.supportedReasoningEfforts, effort) };
}

export function phoneEfforts(detail: JobDetail): PhoneRoleEffort[] {
  const { job } = detail;
  const working = workingRole(job);
  return JOB_WORKFLOW_ROLES.map((role) => {
    const { effort, options } = roleEffort(detail, role);
    return {
      role,
      label: ROLE_NAMES[role],
      agent: jobProviderDisplayName(job.roleAssignments[role]),
      effort,
      options: options.map((id) => ({ id, label: effortLabel(id) })),
      working: role === working,
    };
  });
}

function writeMode({ job, work }: JobDetail): PhoneWriteMode | null {
  if (job.jobKind === "onboarding" || job.githubPublishStatus === "publishing") return null;
  if (job.status === "awaiting_plan_approval") return "plan";
  if (job.status === "awaiting_approval") return "adjust";
  if (job.status === "running") return "question";
  if (job.status === "paused_interrupted" || job.status === "failed") return "note";
  if (job.status === "completed" || (job.status === "approved" && job.jobKind !== "task")) return "request";
  if (job.status === "approved" && job.githubPublishStatus !== "failed" && improvesBetweenStages(job, work?.roadmap))
    return "request";
  return null;
}

function approval(detail: JobDetail): PhoneApproval | null {
  const { job, work } = detail;
  if (job.status === "awaiting_plan_approval") {
    const plan = detail.timeline.findLast((event) => event.metadata.planProposal === true);
    if (!plan) return null;
    return {
      kind: "plan",
      id: plan.id,
      choices: [
        {
          label: "Aprovar plano e começar",
          warning: "Os agentes começam a trabalhar nos arquivos do projeto.",
          publish: false,
        },
      ],
    };
  }
  const pending = detail.approvals.find((entry) => entry.status === "pending");
  if (job.status !== "awaiting_approval" || !pending) return null;
  const policy = work?.policy;
  const roadmap = work?.roadmap;
  const canPublish = Boolean(
    job.githubRepoFullName && (job.jobKind !== "maintenance" || policy) && policy?.strategy !== "local_only",
  );
  const stage = roadmap?.activeJobId === job.id && roadmap.current !== null ? roadmap.current + 1 : 0;
  const usesBranch = policy?.strategy === "branch_push" || policy?.strategy === "branch_pr";
  const callsNext = stage > 0 && stage < (roadmap?.stages.length ?? 0) && !usesBranch;
  const publishesVersion =
    canPublish &&
    !usesBranch &&
    job.githubRepoPrivate !== true &&
    Boolean(job.projectPath && job.githubRepoFullName && findAppRelease(job.projectPath, job.githubRepoFullName));
  const choices: PhoneApproval["choices"] = [];
  if (canPublish)
    choices.push({
      label: "Aprovar e subir no GitHub",
      warning: `O resultado será enviado para ${job.githubRepoFullName}.${publishesVersion ? " A versão nova do aplicativo também é publicada." : ""}${callsNext ? ` A etapa ${stage + 1} só começa quando você mandar.` : ""}`,
      publish: true,
    });
  if (!canPublish || (stage === 0 && !improvesBetweenStages(job, roadmap)))
    choices.push({
      label: canPublish ? "Aprovar só no computador" : "Aprovar resultado",
      warning: "O resultado fica no computador e não vai para o GitHub.",
      publish: false,
    });
  return { kind: "delivery", id: pending.id, choices };
}

export async function runPhoneAction(jobs: JobService, action: PhoneWorkAction): Promise<void> {
  if (action.type === "project") {
    const { projectId, move } = action;
    if (move === "delete") jobs.deleteProject(projectId);
    else jobs.setArchived({ kind: "project", ids: [projectId], archived: move === "archive" });
    if (move === "restore")
      jobs.setArchived({ kind: "job", ids: jobs.listJobs({ projectId }).map((job) => job.id), archived: false });
    return;
  }
  if (action.type === "start") {
    const { id } = jobs.createJob({ projectId: action.projectId }).job;
    try {
      await jobs.confirmJobStart({ jobId: id, taskDescription: action.text });
    } catch (error) {
      jobs.deleteJob(id);
      throw error;
    }
    return;
  }
  const { jobId } = action;
  const detail = jobs.getJob(jobId);
  const { job } = detail;
  const controls = phoneControls(detail);
  switch (action.type) {
    case "approve": {
      const { approval: open } = controls;
      if (open?.id !== action.seen || !open.choices.some((choice) => choice.publish === action.publish))
        throw new Error(CHANGED);
      if (open.kind === "plan") jobs.approveJobPlan({ jobId });
      else
        jobs.decideApproval({
          jobId,
          approved: true,
          publishToGitHub: action.publish,
          ...(action.publish
            ? { githubRepoFullName: job.githubRepoFullName, githubRepoPrivate: job.githubRepoPrivate }
            : {}),
        });
      return;
    }
    case "write":
      if (
        (action.mode === "change" ? !controls.change : controls.write !== action.mode) ||
        (controls.approval?.id ?? null) !== action.seen
      )
        throw new Error(CHANGED);
      if (action.mode === "adjust") jobs.decideApproval({ jobId, approved: false, note: action.text });
      else jobs.sendMessage({ jobId, text: action.text, change: action.mode === "change" });
      return;
    case "forward":
      if (controls.forward?.id !== action.seen) throw new Error(CHANGED);
      jobs.sendMessage({ jobId, text: "", forwardOf: action.seen });
      return;
    case "permission":
      if (controls.permission?.id !== action.seen) throw new Error(CHANGED);
      await jobs.answerPermission({ jobId, permissionId: action.seen, allow: action.allow });
      return;
    case "effort": {
      const role = JOB_WORKFLOW_ROLES.find((entry) => entry === action.role);
      const effort = role && roleEffort(detail, role).options.find((entry) => entry === action.effort);
      if (!role || !effort) throw new Error(CHANGED);
      const roleModelConfigs = cloneRoleModelConfigs(job.roleModelConfigs);
      roleModelConfigs[role] = { ...roleModelConfigs[role], reasoningEffort: effort };
      jobs.setJobRoleModelConfigs({ jobId, roleModelConfigs });
      return;
    }
    case "pause":
      jobs.requestSafePause(jobId);
      return;
    case "keep-going":
      jobs.cancelSafePause(jobId);
      return;
    case "resume":
      await jobs.resumeAnalysisOrJob(jobId);
      return;
    case "next-stage":
      if (!controls.nextStage) throw new Error(CHANGED);
      await jobs.continueRoadmap(jobId);
      return;
    case "send-again":
      jobs.retryTaskPublish(jobId);
      return;
    case "rename":
      jobs.renameJob({ jobId, title: action.title });
      return;
    case "delete-job":
      if (job.status === "running") throw new Error("Pause o trabalho antes de apagar.");
      if (job.githubPublishStatus === "publishing") throw new Error("Espere o envio ao GitHub terminar.");
      jobs.deleteJob(jobId);
      return;
    case "archive-job":
    case "restore-job":
      jobs.setArchived({ kind: "job", ids: [jobId], archived: action.type === "archive-job" });
      return;
    default:
      if (!job.projectId) throw new Error("Este trabalho não tem um projeto.");
      jobs.setArchived({ kind: "project", ids: [job.projectId], archived: action.type === "archive-project" });
      if (action.type === "restore-project") jobs.setArchived({ kind: "job", ids: [jobId], archived: false });
  }
}
