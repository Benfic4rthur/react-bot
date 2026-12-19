import type { JobChangedFile, JobReviewReport, JobTestResult, JobTimelineEvent } from "@openbot/contracts/ipc-jobs";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  PauseCircle,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import { actorMeta, formatShortTime, stageLabel } from "../lib/stage-meta";
import { AgentAvatar } from "./AgentAvatar";
import { type LinkOpener, MarkdownMessage } from "./MarkdownMessage";

interface TimelineItemProps {
  event: JobTimelineEvent;
  duplicateOfNext?: boolean;
  onOpenLink?: LinkOpener;
}

function isChangedFileList(value: unknown): value is JobChangedFile[] {
  return Array.isArray(value);
}

function isTestResult(value: unknown): value is JobTestResult {
  return Boolean(value) && typeof value === "object";
}

function isReviewReport(value: unknown): value is JobReviewReport {
  return Boolean(value) && typeof value === "object";
}

export function TimelineItem({ event, duplicateOfNext = false, onOpenLink }: TimelineItemProps) {
  const [expanded, setExpanded] = useState(false);
  const actor = actorMeta(event.actor);
  const files = isChangedFileList(event.metadata.files) ? event.metadata.files : null;
  const testResult = isTestResult(event.metadata.testResult) ? event.metadata.testResult : null;
  const review = isReviewReport(event.metadata.review) ? event.metadata.review : null;

  if (event.kind === "user_message") {
    return (
      <article className="flex justify-end">
        <div className="max-w-[78%] rounded-2xl border border-white/[0.1] bg-[#22242a] px-4 py-3">
          <div className="mb-1 flex items-center justify-between gap-4 text-[11px] text-zinc-400">
            <span className="font-medium text-zinc-200">Você</span>
            <span>{formatShortTime(event.createdAt)}</span>
          </div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-100">{event.body}</p>
        </div>
      </article>
    );
  }

  if (event.kind === "agent_action") {
    return (
      <article className="flex items-start gap-3 rounded-xl border border-white/[0.06] bg-[#151619] px-3.5 py-2.5 text-xs">
        <AgentAvatar agent={event.actor} size={22} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Wrench className="h-3.5 w-3.5 text-zinc-500" />
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${actor.pillClass}`}>
              {actor.label}
            </span>
            <span className="font-medium text-zinc-200">{event.title}</span>
            <span className="ml-auto text-[11px] text-zinc-500">{formatShortTime(event.createdAt)}</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap text-zinc-400">{event.body}</p>
        </div>
      </article>
    );
  }

  if (event.kind === "files_changed" && files) {
    return (
      <article aria-label="Arquivos alterados" className="rounded-2xl border border-white/[0.08] bg-[#16171b] p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <AgentAvatar agent={event.actor} size={24} />
          <FileCode2 className="h-4 w-4 text-violet-300" />
          <h4 className="text-sm font-medium text-zinc-100">{event.title}</h4>
          <span className="ml-auto text-[11px] text-zinc-500">{formatShortTime(event.createdAt)}</span>
        </div>
        <div className="mt-3 space-y-2">
          {files.map((file) => (
            <div key={file.id} className="rounded-xl border border-white/[0.06] bg-[#111214] p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className={
                    file.changeType === "added"
                      ? "rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[11px] text-emerald-300"
                      : file.changeType === "deleted"
                        ? "rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[11px] text-rose-300"
                        : "rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-[11px] text-blue-300"
                  }
                >
                  {file.changeType.toUpperCase()}
                </span>
                <code className="font-mono text-zinc-100">{file.filePath}</code>
              </div>
              <p className="mt-1 text-xs text-zinc-400">{file.summary}</p>
              {file.diffPreview && (
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => setExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
                  >
                    {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    {expanded ? "Ocultar prévia do diff" : "Ver prévia do diff"}
                  </button>
                  {expanded && (
                    <pre className="mt-1.5 overflow-x-auto rounded-lg bg-black/50 p-2.5 font-mono text-[11px] text-zinc-300">
                      {file.diffPreview}
                    </pre>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </article>
    );
  }

  if (event.kind === "test_result" && testResult) {
    const passed = testResult.status === "passed";
    return (
      <article
        aria-label="Resultado dos testes"
        className={`rounded-2xl border p-4 ${passed ? "border-emerald-500/20 bg-[#141917]" : "border-rose-500/25 bg-[#1b1416]"}`}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <AgentAvatar agent={event.actor} size={24} />
          <Terminal className={`h-4 w-4 ${passed ? "text-emerald-300" : "text-rose-300"}`} />
          <h4 className="text-sm font-medium text-zinc-100">{event.title}</h4>
          <span className="ml-auto font-mono text-[11px] text-zinc-400">
            {testResult.passedCount} ok · {testResult.failedCount} falhas · {testResult.durationMs}ms
          </span>
        </div>
        <pre className="mt-2.5 overflow-x-auto rounded-xl border border-white/[0.06] bg-[#0e0f11] p-3 font-mono text-xs text-zinc-200">
          {testResult.output}
        </pre>
      </article>
    );
  }

  if (event.kind === "review_report" && review) {
    const clean = review.verdict === "approved";
    return (
      <article
        aria-label="Relatório da revisão"
        className={`rounded-2xl border p-4 ${clean ? "border-teal-500/25 bg-[#131a1a]" : "border-amber-500/30 bg-[#1b1812]"}`}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <AgentAvatar agent={event.actor} size={24} />
          <ShieldCheck className={`h-4 w-4 ${clean ? "text-teal-300" : "text-amber-300"}`} />
          <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${actor.pillClass}`}>
            {actor.label}
          </span>
          <h4 className="text-sm font-medium text-zinc-100">{event.title}</h4>
          <span className="ml-auto text-[11px] text-zinc-500">{formatShortTime(event.createdAt)}</span>
        </div>
        <div className="mt-2.5">
          <MarkdownMessage text={review.summary} onOpenLink={onOpenLink} />
        </div>
        {review.findings.length > 0 && (
          <div className="mt-3 space-y-2">
            {review.findings.map((finding) => (
              <div key={finding.id} className="rounded-xl border border-amber-400/25 bg-black/30 p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded bg-rose-500/20 px-1.5 py-0.5 font-medium uppercase text-rose-200">
                    {finding.severity}
                  </span>
                  <span className="font-medium text-zinc-100">{finding.title}</span>
                  {finding.filePath && <code className="font-mono text-zinc-400">{finding.filePath}</code>}
                </div>
                <div className="mt-1">
                  <MarkdownMessage text={finding.description} onOpenLink={onOpenLink} />
                </div>
              </div>
            ))}
          </div>
        )}
        {review.regressionsChecked.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {review.regressionsChecked.map((item) => (
              <span
                key={item}
                className="rounded-md border border-white/[0.07] bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-300"
              >
                ✓ {item}
              </span>
            ))}
          </div>
        )}
      </article>
    );
  }

  const cardSurface =
    event.kind === "approval_request"
      ? "border-teal-500/30 bg-[#141c1b]"
      : event.kind === "approval_response"
        ? "border-emerald-500/25 bg-[#141b17]"
        : event.kind === "stage_interrupted"
          ? "border-orange-500/30 bg-[#1c1612]"
          : "border-white/[0.07] bg-[#16171b]";

  return (
    <article
      aria-label={event.kind === "approval_request" ? "Pedido de aprovação" : undefined}
      className={`rounded-2xl border p-4 ${cardSurface}`}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <AgentAvatar agent={event.actor} size={24} />
        <span className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${actor.pillClass}`}>
          {actor.label}
        </span>
        {event.kind === "decision" && <GitBranch className="h-3.5 w-3.5 text-zinc-400" />}
        {event.kind === "stage_interrupted" && <PauseCircle className="h-3.5 w-3.5 text-orange-300" />}
        {event.kind === "approval_response" && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />}
        <span className="rounded bg-white/[0.05] px-2 py-0.5 text-[11px] text-zinc-400">{stageLabel(event.stage)}</span>
        <h4 className="text-sm font-medium text-zinc-100">{event.title}</h4>
        <span className="ml-auto text-[11px] text-zinc-500">{formatShortTime(event.createdAt)}</span>
      </div>
      {duplicateOfNext ? (
        <>
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            aria-expanded={expanded}
            className="mt-2 inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
          >
            {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            {expanded ? "Esconder texto" : "Mesmo texto da resposta abaixo · mostrar"}
          </button>
          {expanded && (
            <div className="mt-2">
              <MarkdownMessage text={event.body} onOpenLink={onOpenLink} />
            </div>
          )}
        </>
      ) : (
        <div className="mt-2.5">
          <MarkdownMessage text={event.body} onOpenLink={onOpenLink} />
        </div>
      )}
    </article>
  );
}
