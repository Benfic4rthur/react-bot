self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let notice = {};
  try {
    notice = event.data?.json() ?? {};
  } catch {
    notice = {};
  }
  const jobId = typeof notice.jobId === "string" ? notice.jobId : "";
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
