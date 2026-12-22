import { hostname } from "node:os";
import { join } from "node:path";
import { PHONE_LINK_MAX_MESSAGE, PHONE_REPLACED_CODE } from "@openbot/contracts/phone-link";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { app, Notification, powerMonitor, powerSaveBlocker } from "electron";
import QRCode from "qrcode";
import WebSocket from "ws";
import { readArchive } from "../../backend/jobs/job-archive";
import { runPhoneAction } from "../../backend/jobs/job-phone-actions";
import { JobPhoneNotices, JobPhoneView } from "../../backend/jobs/job-phone-view";
import type { JobService } from "../../backend/jobs/job-service";
import { safeStorageCipher } from "../account-service-access";
import { showRetainedNotification } from "../desktop-notifications";
import { sessionFetch } from "../session-fetch";
import { readCloudflareUsage } from "./cloudflare-quota";
import { RemoteControl } from "./remote-control-service";
import { createRemoteControlStore } from "./remote-control-store";
import { sendPush } from "./web-push";

const PANEL_URL = "https://tunabot-painel.allm4.workers.dev";

const logger = createOpenBotLogger("remote-control");

export function createRemoteControl(jobs: JobService): RemoteControl {
  const panelUrl = readPanelUrl(process.env.TUNABOT_PANEL_URL);
  const source = {
    listJobs: () => jobs.listJobs(),
    listProjects: () => jobs.listProjects(),
    getJob: (jobId: string) => jobs.getJob(jobId),
    summary: (jobId: string) => jobs.db.getJobSummary(jobId),
    archive: () => readArchive(jobs.db.db),
  };
  let blocker: number | null = null;
  const remote = new RemoteControl({
    panelUrl,
    computerName: hostname(),
    store: createRemoteControlStore(join(app.getPath("userData"), "tunabot-remote-control.bin"), () =>
      safeStorageCipher("error.app.secretStorageUnavailable"),
    ),
    jobs: new JobPhoneView(source),
    act: (action) => runPhoneAction(jobs, action),
    readUsage: (key) => readCloudflareUsage(sessionFetch, key, Date.now()),
    connect: (url, protocols, events) => {
      const socket = new WebSocket(url, protocols, { maxPayload: PHONE_LINK_MAX_MESSAGE, handshakeTimeout: 20_000 });
      socket.on("open", events.opened);
      socket.on("message", (data, binary) => {
        if (!binary) events.message(data.toString());
      });
      socket.on("close", (code) => {
        if (code === PHONE_REPLACED_CODE) logger.warn("Another TunaBot took over the Remote Control connection.");
        events.closed();
      });
      socket.on("error", (error) => logger.warn("Remote Control connection failed:", toLogValue(error)));
      return {
        send: (text) => {
          if (socket.readyState === WebSocket.OPEN) socket.send(text);
        },
        close: () => socket.close(),
      };
    },
    push: (saved, phone, text) =>
      phone.push
        ? sendPush({
            fetch: sessionFetch,
            keys: saved.pushKeys,
            subject: panelUrl,
            subscription: phone.push,
            text,
          })
        : Promise.resolve("failed"),
    drawCode: (link) =>
      QRCode.toDataURL(link, {
        errorCorrectionLevel: "L",
        margin: 2,
        width: 480,
        color: { dark: "#0e0f11", light: "#ffffff" },
      }),
    phoneAdded: (name) =>
      showRetainedNotification(
        new Notification({
          title: "Celular novo conectado",
          body: `${name} agora acompanha e comanda o TunaBot. Se não foi você, desconecte em Configurações, Remote Control.`,
        }),
      ),
    keepAwake: (on) => {
      if (on) blocker ??= powerSaveBlocker.start("prevent-app-suspension");
      else if (blocker !== null) {
        powerSaveBlocker.stop(blocker);
        blocker = null;
      }
    },
    warn: (message, error) => logger.warn(message, toLogValue(error)),
  });
  const notices = new JobPhoneNotices(source);
  const stopJobs = jobs.subscribe((event) => {
    remote.jobsChanged();
    if (!event.jobId) return;
    const notice = notices.changed(event.jobId);
    if (notice) remote.notify(notice);
  });
  const reconnect = () => remote.reconnect();
  powerMonitor.on("resume", reconnect);
  app.once("will-quit", () => {
    powerMonitor.off("resume", reconnect);
    stopJobs();
    remote.dispose();
  });
  try {
    remote.start();
  } catch (error) {
    logger.warn("Unable to start Remote Control:", toLogValue(error));
  }
  return remote;
}

function readPanelUrl(override: string | undefined): string {
  if (!override || app.isPackaged) return PANEL_URL;
  const { hostname: host } = new URL(override);
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("TUNABOT_PANEL_URL must be a local address.");
  return override;
}
