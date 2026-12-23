self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const UNREAD_CACHE = "tunabot-avisos";
const UNREAD_KEY = "/avisos-nao-vistos";
let counting = Promise.resolve();

async function countUnread() {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (windows.some((client) => client.visibilityState === "visible")) return;
  const cache = await caches.open(UNREAD_CACHE);
  const saved = Number(await (await cache.match(UNREAD_KEY))?.text());
  const unread = (Number.isInteger(saved) && saved > 0 ? saved : 0) + 1;
  await cache.put(UNREAD_KEY, new Response(String(unread)));
  await self.navigator.setAppBadge?.(unread);
}

self.addEventListener("push", (event) => {
  let notice = {};
  try {
    notice = event.data?.json() ?? {};
  } catch {
    notice = {};
  }
  const jobId = typeof notice.jobId === "string" ? notice.jobId : "";
  counting = counting.then(countUnread).catch(() => undefined);
  event.waitUntil(counting);
  event.waitUntil(
    self.registration.showNotification(typeof notice.title === "string" ? notice.title : "TunaBot", {
      body: typeof notice.body === "string" ? notice.body : "Há uma novidade nos seus trabalhos.",
      icon: "/icon-192.png",
      tag: jobId || "tunabot",
      renotify: true,
      data: { jobId },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const jobId = event.notification.data?.jobId ?? "";
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (!open) return self.clients.openWindow(jobId ? `/#job=${encodeURIComponent(jobId)}` : "/");
      open.postMessage({ jobId });
      return open.focus();
    })(),
  );
});
