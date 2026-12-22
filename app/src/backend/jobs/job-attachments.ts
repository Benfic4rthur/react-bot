import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { JOB_ATTACHMENTS_HEADER, type JobMessageAttachment } from "@openbot/contracts/ipc-jobs";
import { clearPath } from "../safe-removal";

const ATTACHMENTS_FOLDER = [".tunabot", "anexos"] as const;

export function saveJobAttachments(
  projectFolder: string,
  attachments: readonly JobMessageAttachment[],
  now: Date,
): string[] {
  excludeFromGit(projectFolder);
  return saveAttachmentsIn(join(projectFolder, ...ATTACHMENTS_FOLDER), attachments, now);
}

export function saveAttachmentsIn(folder: string, attachments: readonly JobMessageAttachment[], now: Date): string[] {
  mkdirSync(folder, { recursive: true });
  const stamp = now.toISOString().replace(/[-:]/gu, "").replace("T", "-").slice(0, 15);
  return attachments.map((attachment) => {
    const path = uniquePath(folder, `${stamp}-${attachment.name}`);
    writeFileSync(path, Buffer.from(attachment.dataBase64, "base64"), { flag: "wx" });
    return path;
  });
}

export function withAttachmentList(text: string, paths: readonly string[]): string {
  if (paths.length === 0) return text;
  const list = [JOB_ATTACHMENTS_HEADER, ...paths.map((path) => `- ${path}`)].join("\n");
  return text ? `${text}\n\n${list}` : list;
}

function uniquePath(folder: string, fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  const extension = dot > 0 ? fileName.slice(dot) : "";
  let candidate = join(folder, fileName);
  let copy = 2;
  while (existsSync(candidate)) {
    candidate = join(folder, `${base} (${copy})${extension}`);
    copy += 1;
  }
  return candidate;
}

function excludeFromGit(projectFolder: string): void {
  const gitFolder = join(projectFolder, ".git");
  if (!existsSync(gitFolder) || !statSync(gitFolder).isDirectory()) return;
  const infoFolder = join(gitFolder, "info");
  const excludeFile = join(infoFolder, "exclude");
  const current = existsSync(excludeFile) ? readFileSync(excludeFile, "utf8") : "";
  if (current.split(/\r?\n/u).some((line) => line.trim() === ".tunabot/")) return;
  mkdirSync(infoFolder, { recursive: true });
  const separator = current.length > 0 && !current.endsWith("\n") ? "\n" : "";
  writeFileSync(excludeFile, `${current}${separator}.tunabot/\n`);
}

export function deleteJobAttachments(projectFolder: string, paths: readonly string[]): void {
  const folder = resolve(projectFolder, ...ATTACHMENTS_FOLDER);
  for (const path of paths) {
    const target = resolve(path);
    if (dirname(target) !== folder) continue;
    rmSync(target, { force: true });
  }
}

export function deleteAttachmentFolder(root: string, folder: string): void {
  const target = resolve(folder);
  if (dirname(target) !== resolve(root)) return;
  clearPath(target);
}
