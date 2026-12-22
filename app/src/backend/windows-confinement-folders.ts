import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isPathInside } from "./path-containment";

export const SNAPSHOT_FOLDER_NAME = "analise";

export interface WindowsConfinementFolders {
  readonly base: string;
  readonly tasks?: string;
  readonly vaults?: readonly string[];
  readonly certificates?: string;
}

let folders: WindowsConfinementFolders = { base: join(tmpdir(), "tunabot-isolado") };

export function configureWindowsConfinement(next: WindowsConfinementFolders): void {
  folders = next;
}

export function confinedTaskFolders(): string | undefined {
  return folders.tasks;
}

export function confinementVaults(): readonly string[] {
  return folders.vaults ?? [];
}

export function confinementCertificates(): string[] {
  return folders.certificates && existsSync(folders.certificates) ? [folders.certificates] : [];
}

export function confinementFolder(...names: readonly string[]): string {
  const folder = join(folders.base, ...names);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

export function lowIntegrityContainers(): string[] {
  return ["estado", "temp", "casa"].map((name) => confinementFolder("aberto", name));
}

export function isAnalysisCopy(folder: string): boolean {
  return folders.tasks !== undefined && isPathInside(join(folders.tasks, SNAPSHOT_FOLDER_NAME), folder);
}

export function toolHomeOwner(taskFolder: string): string {
  const { tasks } = folders;
  if (!tasks || !isPathInside(tasks, taskFolder) || isAnalysisCopy(taskFolder)) return taskFolder;
  const project = dirname(taskFolder);
  return isPathInside(project, tasks) ? taskFolder : project;
}
