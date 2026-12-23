import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { IPC_ENDPOINTS } from "@openbot/contracts/ipc";
import type { TrayPanelAction, TrayPanelState } from "@openbot/contracts/tray-panel";
import { BrowserWindow, screen } from "electron";
import { readArchive } from "../backend/jobs/job-archive";
import type { JobService } from "../backend/jobs/job-service";
import { JobTrayView } from "../backend/jobs/job-tray-view";
import { AgentQuotas } from "./remote-control/agent-quotas";
import { sendToRenderer } from "./renderer-ipc";
import { isTrustedRendererUrl } from "./trusted-renderer";
import { panelBounds } from "./tunabot-tray";

export interface TrayPanel {
  show: () => void;
  state: () => TrayPanelState;
  tooltip: () => string | null;
  act: (action: TrayPanelAction) => void;
  close: () => void;
}

export function createTrayPanel(options: {
  jobs: JobService;
  preloadPath: string;
  bounds: () => Electron.Rectangle | undefined;
  open: (jobId?: string) => void;
  quit: () => void;
  onError: (error: unknown) => void;
}): TrayPanel {
  const { jobs } = options;
  let panel: BrowserWindow | null = null;
  const quotas = new AgentQuotas(
    (providerId, model) => jobs.readQuotaLeft(providerId, model),
    () => sendToRenderer(panel, IPC_ENDPOINTS.jobs.event, { type: "workspace-updated" }),
  );
  const view = new JobTrayView({
    listJobs: () => jobs.listJobs(),
    listProjects: () => jobs.listProjects(),
    getJob: (jobId) => jobs.getJob(jobId),
    summary: (jobId) => jobs.db.getJobSummary(jobId),
    archive: () => readArchive(jobs.db.db),
    quota: (providerId: AgentProviderId, model) => quotas.latest(providerId, model),
  });

  function place(window: BrowserWindow, height: number) {
    const icon = options.bounds();
    const display = icon?.width && icon.height ? screen.getDisplayMatching(icon) : screen.getPrimaryDisplay();
    window.setBounds(panelBounds(display.workArea, height, icon));
  }

  function close() {
    const old = panel;
    panel = null;
    if (old && !old.isDestroyed()) old.destroy();
  }

  function show() {
    close();
    const window = new BrowserWindow({
      ...panelBounds(screen.getPrimaryDisplay().workArea, 1),
      frame: false,
      transparent: true,
      show: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      hasShadow: false,
      title: "TunaBot",
      webPreferences: {
        preload: options.preloadPath,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    panel = window;
    window.on("blur", () => {
      if (panel === window) close();
    });
    window.on("closed", () => {
      if (panel === window) panel = null;
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, url) => {
      if (!isTrustedRendererUrl(url)) event.preventDefault();
    });
    const developmentUrl = process.env.ELECTRON_RENDERER_URL;
    const url = developmentUrl ? new URL("tray.html", `${developmentUrl}/`) : new URL("openbot-app://app/tray.html");
    void window.loadURL(url.toString()).catch((error) => {
      if (panel !== window) return;
      options.onError(error);
      close();
    });
  }

  function act(action: TrayPanelAction) {
    if (action.type === "resize") {
      if (!panel || panel.isDestroyed()) return;
      place(panel, action.height);
      if (!panel.isVisible()) {
        panel.show();
        panel.focus();
      }
      return;
    }
    close();
    if (action.type === "open") options.open(action.jobId);
    if (action.type === "quit") options.quit();
  }

  return { show, state: () => view.state(), tooltip: () => view.tooltip(), act, close };
}
