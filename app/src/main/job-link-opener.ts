import { readFileSync, statSync } from "node:fs";
import { extname, isAbsolute, relative, resolve } from "node:path";
import {
  JOB_ATTACHMENT_EXTENSIONS,
  type JobImagePreview,
  type OpenJobLinkInput,
  type OpenJobLinkResult,
} from "@openbot/contracts/ipc-jobs";

export interface JobLinkOpenerDependencies {
  folderOf(jobId: string): string | null;
  openExternal(url: string): Promise<void>;
  openPath(path: string): Promise<string>;
  showItemInFolder(path: string): void;
}

const WEB_LINK = /^https?:\/\//iu;
const FILE_URL = /^file:\/\/\/?/iu;
const LINE_SUFFIX = /(?:#L?\d+(?:-L?\d+)?|:\d+(?::\d+)?)$/iu;

export function linkPath(target: string): string {
  let path = target.replace(/^<|>$/gu, "").trim();
  if (FILE_URL.test(path)) {
    path = path.replace(FILE_URL, "");
    try {
      path = decodeURIComponent(path);
    } catch {}
  }
  return path.replace(LINE_SUFFIX, "");
}

export function isInside(folder: string, path: string): boolean {
  const from = process.platform === "win32" ? folder.toLowerCase() : folder;
  const to = process.platform === "win32" ? path.toLowerCase() : path;
  const between = relative(from, to);
  return between === "" || (!between.startsWith("..") && !isAbsolute(between));
}

export function kindOf(path: string): "file" | "folder" | null {
  try {
    const stats = statSync(path);
    if (stats.isDirectory()) return "folder";
    return stats.isFile() ? "file" : null;
  } catch {
    return null;
  }
}

export async function openJobLink(
  input: OpenJobLinkInput,
  dependencies: JobLinkOpenerDependencies,
): Promise<OpenJobLinkResult> {
  if (WEB_LINK.test(input.target)) {
    const url = new URL(input.target);
    await dependencies.openExternal(url.toString());
    return "opened";
  }
  const folder = dependencies.folderOf(input.jobId);
  if (!folder) return "blocked";
  const root = resolve(folder);
  const raw = linkPath(input.target);
  if (!raw || /^[a-z][a-z0-9+.-]*:(?![\\/])/iu.test(raw)) return "blocked";
  const path = isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  if (!isInside(root, path)) return "blocked";
  const kind = kindOf(path);
  if (!kind) return "missing";
  const extension = extname(path).slice(1).toLowerCase();
  const openable = JOB_ATTACHMENT_EXTENSIONS.includes(extension);
  if (kind === "folder" || openable) {
    const failure = await dependencies.openPath(path);
    if (!failure) return "opened";
  }
  dependencies.showItemInFolder(path);
  return "revealed";
}

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
};

const IMAGE_PREVIEW_LIMIT = 60 * 1024 * 1024;

export function readJobImage(input: OpenJobLinkInput, folderOf: (jobId: string) => string | null): JobImagePreview {
  const folder = folderOf(input.jobId);
  if (!folder) return { dataUrl: null };
  const root = resolve(folder);
  const raw = linkPath(input.target);
  const path = isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  const type = IMAGE_TYPES[extname(path).slice(1).toLowerCase()];
  if (!type || !isInside(root, path) || kindOf(path) !== "file") return { dataUrl: null };
  if (statSync(path).size > IMAGE_PREVIEW_LIMIT) return { dataUrl: null };
  return { dataUrl: `data:${type};base64,${readFileSync(path).toString("base64")}` };
}
