declare const __REACTBOT_APP__: boolean | undefined;

export function isReactBotApp(): boolean {
  return (typeof __REACTBOT_APP__ !== "undefined" && __REACTBOT_APP__ === true) || process.env.REACTBOT_UI === "1";
}

export function appDisplayName(): string {
  return isReactBotApp() ? "ReactBot" : "OpenBot";
}

export function homeWorkspaceFolderName(): string {
  return isReactBotApp() ? "ReactBot" : "OpenBot";
}

export function windowsAppUserModelId(isPackaged: boolean): string {
  if (isReactBotApp()) {
    return isPackaged ? "local.arthur.reactbot" : "local.arthur.reactbot.dev";
  }
  return isPackaged ? "app.openbot.desktop" : "app.openbot.desktop.dev";
}

export function appProtocolScheme(): string {
  return isReactBotApp() ? "reactbot" : "openbot";
}
