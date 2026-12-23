import type { AppTranslate } from "@openbot/i18n";
import { Menu, type MenuItemConstructorOptions, type NativeImage, nativeImage, Tray } from "electron";
import { type ComputerUseTraySession, computerUseTrayItems, computerUseTrayLabels } from "./computer-use-tray-menu";
import { appDisplayName, isTunaBotApp } from "./tunabot-identity";

import { drawBadge, type TrayAlert } from "./tunabot-tray";

export interface BackgroundTray {
  setAlerts: (alerts: readonly TrayAlert[]) => void;
  getBounds: () => Electron.Rectangle | undefined;
  sync: (keepRunningInBackground: boolean) => void;
  relabel: () => void;
  setIcon: (icon: NativeImage) => void;
  setRemoteControl: (memberNames: readonly string[]) => void;
  setComputerUse: (sessions: readonly ComputerUseTraySession[]) => void;
  setHiddenWhileWorking: (hidden: boolean) => void;
  destroy: () => void;
}

interface MacMenuBar {
  icon: NativeImage | null;
  version: string;
  canAskScreen: () => boolean;
  screenShortcut: () => string | null;
  toggle: () => void;
  settings: () => void;
  checkForUpdates: () => void;
}

function macMenuItems(
  bar: MacMenuBar,
  translate: AppTranslate,
  askScreen: (() => void) | null,
  quit: () => void,
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  if (askScreen) {
    const accelerator = bar.screenShortcut();
    items.push({
      id: "ask-screen",
      label: translate("agent.screenAsk.title"),
      icon: nativeImage.createMenuSymbol("viewfinder"),
      ...(accelerator ? { accelerator } : {}),
      click: askScreen,
    });
  }
  items.push(
    { label: translate("menu.trayToggle"), icon: nativeImage.createMenuSymbol("macwindow"), click: bar.toggle },
    { label: `${translate("menu.trayTooltip")} ${bar.version}`, enabled: false },
    { type: "separator" },
    {
      label: translate("menu.preferences"),
      accelerator: "Command+,",
      icon: nativeImage.createMenuSymbol("gearshape"),
      click: bar.settings,
    },
    { type: "separator" },
    {
      label: translate("menu.checkForUpdates"),
      icon: nativeImage.createMenuSymbol("arrow.triangle.2.circlepath"),
      click: bar.checkForUpdates,
    },
    { type: "separator" },
    { label: translate("menu.trayQuit"), icon: nativeImage.createMenuSymbol("xmark.rectangle"), click: quit },
  );
  return items;
}

const STATUS_FRESH_MS = 1_500;

export function createBackgroundTray(options: {
  icon: NativeImage;
  menuBar: MacMenuBar | null;
  translate: AppTranslate;
  open: () => void;
  openJob?: (id: string) => void;
  openPanel?: () => void;
  status?: () => string | null;
  askScreen: (() => void) | null;
  quit: () => void;
  stopRemoteControl: () => void;
  stopComputerUse: (agentId: string) => void;
}): BackgroundTray {
  let tray: Tray | null = null;
  let icon = options.icon;
  let alerts: readonly TrayAlert[] = [];
  function onClick() {
    if (!alerts.length || !options.openJob) return options.open();
    if (alerts.length === 1 && alerts[0]) return options.openJob(alerts[0].id);
    const menu = Menu.buildFromTemplate([
      { label: alerts.length + " conversas com avisos", enabled: false },
      { type: "separator" },
      ...alerts.map(({ project, title, message, id }) => ({
        label: [project.slice(0, 24), title.slice(0, 42), message]
          .join(" · ")
          .replaceAll("&", "&&")
          .replace(/\s+/g, " "),
        click: () => options.openJob?.(id),
      })),
    ]);
    tray?.popUpContextMenu(menu);
  }
  let keepRunningInBackground = false;
  let remoteControl: readonly string[] = [];
  let computerUse: readonly ComputerUseTraySession[] = [];
  let hiddenWhileWorking = false;

  let status: string | null = null;
  let statusAt = 0;
  function refreshStatus() {
    if (!options.status || Date.now() - statusAt < STATUS_FRESH_MS) return;
    statusAt = Date.now();
    const next = options.status();
    if (next === status) return;
    status = next;
    tray?.setToolTip(tooltip());
  }

  function tooltip(): string {
    if (!isTunaBotApp())
      return options.translate(remoteControl.length > 0 ? "remoteDesktop.host.trayTooltip" : "menu.trayTooltip");
    const [alert] = alerts;
    if (status) return status;
    if (!alert) return appDisplayName();
    return `${appDisplayName()} · ${
      alerts.length === 1 ? `${alert.project.slice(0, 45)} · ${alert.message}` : `${alerts.length} conversas com avisos`
    }`;
  }

  function relabel(): void {
    if (!tray) return;
    const tunaBot = isTunaBotApp();
    const controlled = remoteControl.length > 0;
    tray.setToolTip(tooltip());
    if (usesPanel()) {
      tray.setContextMenu(null);
      return;
    }
    const remoteItems: MenuItemConstructorOptions[] = controlled
      ? [
          ...remoteControl.map(
            (name): MenuItemConstructorOptions => ({
              label: options.translate("remoteDesktop.host.trayControlledBy", { name }),
              enabled: false,
            }),
          ),
          { label: options.translate("remoteDesktop.host.stopAll"), click: options.stopRemoteControl },
          { type: "separator" },
        ]
      : [];
    const { menuBar, askScreen, translate, open, quit } = options;
    const items: MenuItemConstructorOptions[] = [
      ...remoteItems,
      ...computerUseTrayItems(computerUse, computerUseTrayLabels(translate), options.stopComputerUse),
    ];
    if (menuBar) {
      items.push(...macMenuItems(menuBar, translate, askScreen, quit));
    } else if (tunaBot) {
      items.push(
        { label: "Abrir TunaBot", click: open },
        { type: "separator" },
        { label: "Sair do TunaBot", click: quit },
      );
    } else {
      items.push({ label: translate("menu.trayOpen"), click: open });
      if (askScreen) items.push({ label: translate("agent.screenAsk.title"), click: askScreen });
      items.push({ type: "separator" }, { label: translate("menu.trayQuit"), click: quit });
    }
    const menu = Menu.buildFromTemplate(items);
    const ask = menu.getMenuItemById("ask-screen");
    if (menuBar && ask) {
      menu.on("menu-will-show", () => {
        ask.enabled = menuBar.canAskScreen();
      });
    }
    tray.setContextMenu(menu);
  }

  function usesPanel(): boolean {
    return !!options.openPanel && remoteControl.length === 0 && computerUse.length === 0;
  }

  function destroy(): void {
    tray?.destroy();
    tray = null;
  }

  function update(): void {
    if (!keepRunningInBackground && !hiddenWhileWorking && remoteControl.length === 0 && computerUse.length === 0) {
      destroy();
      return;
    }
    if (!tray) {
      tray = new Tray(options.menuBar?.icon ?? trayIcon(icon, alerts.length));
      if (!options.menuBar) tray.on("click", onClick);
      if (options.openPanel)
        tray.on("right-click", () => {
          if (usesPanel()) options.openPanel?.();
        });
      if (options.status) tray.on("mouse-move", refreshStatus);
    }
    relabel();
  }

  return {
    setAlerts: (next) => {
      alerts = next;
      if (tray && !options.menuBar) {
        tray.setImage(trayIcon(icon, alerts.length));
        relabel();
      }
    },
    getBounds: () => tray?.getBounds(),
    sync: (next) => {
      keepRunningInBackground = next;
      update();
    },
    relabel,
    setIcon: (next) => {
      icon = next;
      if (!options.menuBar?.icon) tray?.setImage(trayIcon(icon, alerts.length));
    },
    setRemoteControl: (memberNames) => {
      remoteControl = [...memberNames];
      update();
    },
    setComputerUse: (sessions) => {
      computerUse = [...sessions];
      update();
    },
    setHiddenWhileWorking: (hidden) => {
      if (hidden === hiddenWhileWorking) return;
      hiddenWhileWorking = hidden;
      update();
    },
    destroy,
  };
}

function trayIcon(source: NativeImage, count: number): NativeImage {
  const size = process.platform === "win32" ? 16 : 32;
  function render(scale: number) {
    const width = size * scale;
    const resized = source.resize({ width, height: width, quality: "best" });
    if (!count || resized.isEmpty() || process.platform !== "win32") return resized;
    const pixels = resized.toBitmap({ scaleFactor: 1 });
    if (pixels.length !== width * width * 4) return resized;
    drawBadge(pixels, scale, count);
    return nativeImage.createFromBitmap(pixels, { width, height: width });
  }
  const icon = render(1);
  icon.addRepresentation({
    scaleFactor: 2,
    buffer: render(2).toPNG(),
  });
  return icon;
}
