import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import {
  JOB_ATTACHMENT_EXTENSIONS,
  JOB_ATTACHMENT_LIMITS,
  type JobFilePreview,
  type JobFileSource,
  type OpenJobLinkResult,
} from "@openbot/contracts/ipc-jobs";
import { filePreviewPages } from "./file-preview-pages";
import { isInside, kindOf, linkPath } from "./job-link-opener";

const IMAGE_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["bmp", "image/bmp"],
  ["svg", "image/svg+xml"],
]);

const TEXT_EXTENSIONS = new Set(["txt", "md", "csv", "tsv", "json", "xml", "yaml", "yml", "html", "log"]);
const TEXT_PREVIEW_CHARS = 1_000_000;

interface LoadedFile {
  name: string;
  bytes: Buffer;
}

type FileLoad = LoadedFile | { failed: "missing" | "blocked"; name: string };

export interface JobFilePreviewDeps {
  folderOf: (jobId: string) => string | null;
  attachmentFolderOf: (jobId: string) => string;
  openPath: (path: string) => Promise<string>;
}

export function previewJobFile(source: JobFileSource, deps: JobFilePreviewDeps): JobFilePreview {
  const loaded = loadFile(source, deps);
  if ("failed" in loaded) return emptyPreview(loaded.name, loaded.failed);
  const { name, bytes } = loaded;
  const extension = extname(name).slice(1).toLowerCase();
  const imageType = IMAGE_TYPES.get(extension);
  if (imageType) {
    return { ...emptyPreview(name, "image"), dataUrl: `data:${imageType};base64,${bytes.toString("base64")}` };
  }
  if (extension === "pdf") {
    const pageUrl = filePreviewPages.add("application/pdf", bytes, filePreviewPages.generation, undefined, name);
    return pageUrl ? { ...emptyPreview(name, "pdf"), pageUrl } : emptyPreview(name, "external");
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    const text = bytes.toString("utf8");
    return {
      ...emptyPreview(name, "text"),
      text: text.slice(0, TEXT_PREVIEW_CHARS),
      truncated: text.length > TEXT_PREVIEW_CHARS,
    };
  }
  return emptyPreview(name, "external");
}

export async function openJobFileExternally(
  source: JobFileSource,
  deps: JobFilePreviewDeps,
): Promise<OpenJobLinkResult> {
  if (source.target) {
    const path = projectPath(source.jobId, source.target, deps);
    if (!path) return "blocked";
    if (kindOf(path) !== "file") return "missing";
    return (await deps.openPath(path)) ? "blocked" : "opened";
  }
  const loaded = loadFile(source, deps);
  if ("failed" in loaded) return loaded.failed;
  const folder = join(tmpdir(), "reactbot-anexos", randomUUID());
  mkdirSync(folder, { recursive: true });
  const path = join(folder, loaded.name);
  writeFileSync(path, loaded.bytes);
  return (await deps.openPath(path)) ? "blocked" : "opened";
}

export function releaseJobFilePreview(pageUrl: string): void {
  filePreviewPages.release(pageUrl);
}

function loadFile(source: JobFileSource, deps: JobFilePreviewDeps): FileLoad {
  if (source.target) {
    const path = projectPath(source.jobId, source.target, deps);
    const name = basename(source.target);
    if (!path) return { failed: "blocked", name };
    if (kindOf(path) !== "file") return { failed: "missing", name };
    if (statSync(path).size > JOB_ATTACHMENT_LIMITS.bytesPerFile) return { failed: "blocked", name };
    return { name: basename(path), bytes: readFileSync(path) };
  }
  const name = safeName(source.name ?? "");
  if (!name) return { failed: "blocked", name: source.name ?? "" };
  const bytes = Buffer.from(source.dataBase64 ?? "", "base64");
  if (bytes.byteLength > JOB_ATTACHMENT_LIMITS.bytesPerFile) return { failed: "blocked", name };
  return { name, bytes };
}

function projectPath(jobId: string, target: string, deps: JobFilePreviewDeps): string | null {
  const raw = linkPath(target);
  const attachments = resolve(deps.attachmentFolderOf(jobId));
  if (isAbsolute(raw) && isInside(attachments, resolve(raw))) return resolve(raw);
  const folder = deps.folderOf(jobId);
  if (!folder) return null;
  const root = resolve(folder);
  const path = isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  return isInside(root, path) ? path : null;
}

function safeName(name: string): string | null {
  const cleaned = basename(name.trim()).replace(/[\\/:*?"<>|]/gu, "_");
  const extension = extname(cleaned).slice(1).toLowerCase();
  if (!cleaned || cleaned.startsWith(".") || !JOB_ATTACHMENT_EXTENSIONS.includes(extension)) return null;
  return cleaned;
}

function emptyPreview(name: string, kind: JobFilePreview["kind"]): JobFilePreview {
  return { name, kind, dataUrl: null, pageUrl: null, text: null, truncated: false };
}
