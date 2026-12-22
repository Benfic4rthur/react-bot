import { randomUUID } from "node:crypto";
import { lstatSync, renameSync, unlinkSync } from "node:fs";
import { rm } from "node:fs/promises";

export async function removeFolder(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch(() => {});
}

export function clearPath(path: string): void {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return;
  if (!entry.isDirectory()) {
    unlinkSync(path);
    return;
  }
  const discarded = `${path}.${randomUUID()}`;
  renameSync(path, discarded);
  void removeFolder(discarded);
}
