import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { shell } from "electron";

const logger = createOpenBotLogger("tunabot-legacy-shortcuts");
const LEGACY_EXECUTABLE = "reactbot.exe";

interface LegacyShortcutOptions {
  appDataPath: string;
  desktopPath: string;
  executablePath: string;
  appId: string;
  shortcutName: string;
}

function sameFolder(left: string, right: string): boolean {
  return resolve(left).toLowerCase() === resolve(right).toLowerCase();
}

function pointsToLegacyExecutable(path: string, installFolder: string): boolean {
  try {
    const target = shell.readShortcutLink(path).target;
    return basename(target).toLowerCase() === LEGACY_EXECUTABLE && sameFolder(dirname(target), installFolder);
  } catch {
    return false;
  }
}

function legacyShortcutsIn(folder: string, installFolder: string): string[] {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.toLowerCase().endsWith(".lnk") && name.toLowerCase().includes("reactbot"))
    .map((name) => join(folder, name))
    .filter((path) => pointsToLegacyExecutable(path, installFolder));
}

function retarget(path: string, options: LegacyShortcutOptions): boolean {
  return shell.writeShortcutLink(path, "update", {
    target: options.executablePath,
    cwd: dirname(options.executablePath),
    icon: options.executablePath,
    iconIndex: 0,
    appUserModelId: options.appId,
  });
}

export function adoptLegacyShortcuts(options: LegacyShortcutOptions): string[] {
  const installFolder = dirname(options.executablePath);
  if (!existsSync(options.executablePath)) return [];
  const changed: string[] = [];
  const pinnedFolder = join(
    options.appDataPath,
    "Microsoft",
    "Internet Explorer",
    "Quick Launch",
    "User Pinned",
    "TaskBar",
  );
  const renamedFolders = [
    join(options.appDataPath, "Microsoft", "Windows", "Start Menu", "Programs"),
    options.desktopPath,
  ];
  try {
    for (const path of legacyShortcutsIn(pinnedFolder, installFolder)) {
      if (retarget(path, options)) changed.push(path);
    }
    for (const folder of renamedFolders) {
      for (const path of legacyShortcutsIn(folder, installFolder)) {
        const renamed = join(folder, `${options.shortcutName}.lnk`);
        if (existsSync(renamed)) {
          rmSync(path, { force: true });
          changed.push(path);
          continue;
        }
        renameSync(path, renamed);
        if (retarget(renamed, options)) changed.push(renamed);
      }
    }
  } catch (error) {
    logger.warn("Unable to update the old ReactBot shortcuts.", toLogValue(error));
  }
  if (changed.length > 0) logger.info(`Updated old ReactBot shortcuts: ${changed.join(", ")}`);
  return changed;
}
