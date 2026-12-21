import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

declare const __TUNABOT_APP__: boolean | undefined;

const LEGACY_PRODUCT_NAME = "ReactBot";

export function isTunaBotApp(): boolean {
  return (
    (typeof __TUNABOT_APP__ !== "undefined" && __TUNABOT_APP__ === true) ||
    process.env.TUNABOT_UI === "1" ||
    process.env.REACTBOT_UI === "1"
  );
}

export function appDisplayName(): string {
  return isTunaBotApp() ? "TunaBot" : "OpenBot";
}

export function tunaBotDataFolder(parent: string, exists: (path: string) => boolean = existsSync): string {
  const current = join(parent, "TunaBot");
  const legacy = join(parent, LEGACY_PRODUCT_NAME);
  return !exists(current) && exists(legacy) ? legacy : current;
}

export function homeWorkspaceFolderName(): string {
  return isTunaBotApp() ? basename(tunaBotDataFolder(homedir())) : "OpenBot";
}

export function windowsAppUserModelId(isPackaged: boolean): string {
  if (isTunaBotApp()) {
    return isPackaged ? "local.arthur.tunabot" : "local.arthur.tunabot.dev";
  }
  return isPackaged ? "app.openbot.desktop" : "app.openbot.desktop.dev";
}

export function appProtocolScheme(): string {
  return isTunaBotApp() ? "tunabot" : "openbot";
}
