import type { JobSummary } from "@openbot/contracts/ipc-jobs";
import { BrowserWindow, screen } from "electron";
import { popupBounds, type TrayAlert, TrayQueue } from "./tunabot-tray";

function escapeText(value: string) {
  return value.slice(0, 180).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

const MOOD_STYLE: Record<string, string> = {
  disappointed:
    "img{filter:saturate(.55) brightness(.9);animation:rise .46s ease-out both,droop 3.2s .46s infinite ease-in-out}#face:after{content:'😞';position:absolute;right:8px;bottom:14px;font-size:26px}@keyframes droop{50%{transform:translateY(3px) rotate(-7deg)}}",
  celebrate:
    "#face:before{content:'🎉';position:absolute;right:64px;bottom:70px;font-size:24px;animation:pop 1s .5s 2 both}#face:after{content:'🎈';position:absolute;right:2px;bottom:84px;font-size:24px;animation:pop 1.2s .3s 2 both}@keyframes pop{from{transform:translateY(20px) scale(.3);opacity:0}60%{opacity:1}to{transform:translateY(-14px) scale(1)}}",
  happy: "#face:after{content:'😊';position:absolute;right:8px;bottom:14px;font-size:24px}",
};

function markup(item: { project: string; title: string; message: string; mood?: string }, icon: string) {
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<style>
body{margin:0;font:14px "Segoe UI",sans-serif;overflow:hidden;user-select:none}
a{color:#f3f6fc;text-decoration:none}
#open{display:flex;align-items:center;gap:14px;padding:12px 7px}
article{position:relative;background:#141927;border:1px solid #3b4a68;border-radius:18px;padding:13px 16px;width:250px;box-shadow:0 4px 10px #0004;animation:appear .24s .24s backwards;transform-origin:right center}
article:after{content:"";position:absolute;right:-7px;top:55%;width:12px;height:12px;transform:rotate(45deg);background:#141927;border:solid #3b4a68;border-width:1px 1px 0 0}
#open:hover article{background:#1b2438}
b,span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
b{color:#68e3eb;padding-right:21px}
span{color:#bbc6d9;font-size:13px;margin:3px 0 6px}
strong{font-size:13px}
small{display:block;color:#77cfff;margin-top:6px}
img{width:74px;border-radius:50%;align-self:end;animation:rise .46s ease-out both,float 2.6s .46s infinite ease-in-out}
#close{position:absolute;right:107px;top:18px;color:#bfcadc;font-size:20px;width:25px;text-align:center;border-radius:50%;animation:appear .24s .24s backwards}
#close:hover{background:#ffffff24}
@keyframes rise{from{transform:translateY(100px) scale(.4)}70%{transform:translateY(-6px)}to{transform:translateY(0)}}
@keyframes float{50%{transform:translateY(-5px) rotate(4deg)}}
@keyframes appear{from{opacity:0;transform:scale(.85)}}
#face{position:relative;align-self:end}
${MOOD_STYLE[item.mood ?? ""] ?? ""}
@media(prefers-reduced-motion:reduce){*{animation:none!important}}
</style>
<a id="open" href="https://tunabot.invalid/open" target="_blank"><article><b>${escapeText(item.project)}</b><span>${escapeText(item.title)}</span><strong>${escapeText(item.message)}</strong><small>Abrir conversa →</small></article><div id="face"><img alt="TunaBot" src="${icon}"></div></a>
<a id="close" aria-label="Fechar" href="https://tunabot.invalid/close" target="_blank">×</a></html>`;
}

export function createTrayPopup(options: {
  file: string;
  lookup: (id: string) => JobSummary | null;
  changed: () => void;
  main: () => BrowserWindow | null | undefined;
  bounds: () => Electron.Rectangle | undefined;
  icon: () => string;
  open: (id: string) => void;
  onError: (error: unknown) => void;
}) {
  const queue = new TrayQueue(options);
  let current: { id: string; win: BrowserWindow } | undefined;
  let disposed = false;
  function hidden() {
    const main = options.main();
    return !disposed && !!main && !main.isDestroyed() && (main.isMinimized() || !main.isVisible());
  }
  function clear() {
    queue.pending.clear();
    closePopup();
  }
  function closePopup() {
    const old = current;
    current = undefined;
    if (old && !old.win.isDestroyed()) old.win.destroy();
  }
  function next() {
    if (!hidden()) return clear();
    if (current && queue.pending.has(current.id)) return;
    closePopup();
    const first = queue.pending.entries().next().value;
    if (!first) return;
    const [id, item] = first;
    try {
      const icon = options.bounds();
      const display = icon?.width && icon.height ? screen.getDisplayMatching(icon) : screen.getPrimaryDisplay();
      const win = new BrowserWindow({
        ...popupBounds(display.workArea, icon),
        frame: false,
        transparent: true,
        show: false,
        focusable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        hasShadow: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      current = { id, win };
      const main = options.main();
      main?.on("show", clear);
      main?.on("restore", clear);
      win.once("closed", () => {
        main?.off("show", clear);
        main?.off("restore", clear);
        if (current?.win === win) finish();
      });
      function finish(open = false) {
        if (current?.win !== win) return;
        queue.pending.delete(id);
        if (open) {
          clear();
          options.open(item.jobId ?? id);
        } else next();
      }
      win.webContents.setWindowOpenHandler(({ url }) => {
        setImmediate(() => finish(url === "https://tunabot.invalid/open"));
        return { action: "deny" };
      });
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      void win
        .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(markup(item, options.icon()))}`)
        .then(() => {
          if (current?.win !== win) return;
          if (!hidden()) return clear();
          win.showInactive();
        })
        .catch((error) => {
          if (current?.win === win) {
            options.onError(error);
            finish();
          }
        });
    } catch (error) {
      options.onError(error);
      clear();
    }
  }
  return {
    alerts: () => Array.from(queue.unread.values()),
    viewed(id: string) {
      queue.viewed(id);
      next();
    },
    notify(alert: TrayAlert) {
      queue.pending.set(alert.id, alert);
      queue.unread.set(alert.id, alert);
      options.changed();
      next();
    },
    update(id: string, job: JobSummary | null) {
      queue.update(id, job, hidden());
      next();
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}
