import { execFile } from "node:child_process";
import { hostname } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { PHONE_LINK_MAX_MESSAGE, PHONE_REPLACED_CODE } from "@openbot/contracts/phone-link";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { app, Notification, powerMonitor, powerSaveBlocker, shell } from "electron";
import QRCode from "qrcode";
import WebSocket from "ws";
import { readArchive } from "../../backend/jobs/job-archive";
import { runPhoneAction } from "../../backend/jobs/job-phone-actions";
import { JobPhoneNotices, JobPhoneView } from "../../backend/jobs/job-phone-view";
import type { JobService } from "../../backend/jobs/job-service";
import { safeStorageCipher } from "../account-service-access";
import { showRetainedNotification } from "../desktop-notifications";
import { sessionFetch } from "../session-fetch";
import { AgentQuotas } from "./agent-quotas";
import { readCloudflareUsage } from "./cloudflare-quota";
import { findCoreTemp, installCoreTemp, readCoreTemp } from "./core-temp";
import { RemoteControl } from "./remote-control-service";
import { createRemoteControlStore } from "./remote-control-store";
import { preparePush, sendPush } from "./web-push";

const PANEL_URL = "https://tunabot-painel.allm4.workers.dev";

const STOP_LIMIT_MS = 10_000;
const TURN_OFF = ["/s", "/f", "/t", "3"];

const QUOTA_REFRESH_MS = 60_000;

const logger = createOpenBotLogger("remote-control");

export function createRemoteControl(jobs: JobService): RemoteControl {
  const panelUrl = readPanelUrl(process.env.TUNABOT_PANEL_URL);
  const quotas = new AgentQuotas(
    (providerId, model) => jobs.readQuotaLeft(providerId, model),
    () => remote.jobsChanged(),
  );
  const source = {
    listJobs: () => jobs.listJobs(),
    listProjects: () => jobs.listProjects(),
    getJob: (jobId: string) => jobs.getJob(jobId),
    summary: (jobId: string) => jobs.db.getJobSummary(jobId),
    archive: () => readArchive(jobs.db.db),
    permission: (jobId: string) => jobs.permission(jobId),
    quota: (providerId: AgentProviderId, model: string | null) => quotas.latest(providerId, model),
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
    heat: {
      read: readCoreTemp,
      find: findCoreTemp,
      install: installCoreTemp,
      open: async (path) => {
        const problem = await shell.openPath(path);
        if (problem) logger.warn("Unable to open Core Temp:", problem);
      },
    },
    power: {
      announce: (seconds, reason) =>
        showRetainedNotification(
          new Notification({
            title: "O computador vai desligar",
            body: `${reason === "heat" ? "O processador está quente demais e o computador desliga" : "O celular pediu para desligar"} em ${seconds} segundos. Para impedir, ${reason === "heat" ? "espere esfriar, " : ""}cancele no celular ou feche o TunaBot.`,
          }),
        ),
      stopJobs: async () => {
        if (jobs.stopAllNow() > 0) await Promise.race([jobs.waitForIdle(), delay(STOP_LIMIT_MS)]);
      },
      turnOff,
    },
    preparePush: (saved, phone, text) => (phone.push ? preparePush(saved.pushKeys, panelUrl, phone.push, text) : null),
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
  const quotaTimer = setInterval(() => remote.jobsChanged(), QUOTA_REFRESH_MS);
  const reconnect = () => remote.reconnect();
  powerMonitor.on("resume", reconnect);
  app.once("will-quit", () => {
    powerMonitor.off("resume", reconnect);
    stopJobs();
    clearInterval(quotaTimer);
    remote.dispose();
  });
  try {
    remote.start();
  } catch (error) {
    logger.warn("Unable to start Remote Control:", toLogValue(error));
  }
  return remote;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function turnOff(): Promise<void> {
  if (process.platform !== "win32") throw new Error("Desligar pelo celular só funciona no Windows.");
  if (!app.isPackaged) {
    logger.warn("The computer stays on because this is a development build.");
    return;
  }
  const file = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "shutdown.exe");
  await promisify(execFile)(file, TURN_OFF, { windowsHide: true });
}

function readPanelUrl(override: string | undefined): string {
  if (!override || app.isPackaged) return PANEL_URL;
  const { hostname: host } = new URL(override);
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("TUNABOT_PANEL_URL must be a local address.");
  return override;
}
