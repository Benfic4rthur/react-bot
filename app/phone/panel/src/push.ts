import { fromBase64Url, type PhonePushSubscription, readPushSubscription } from "@openbot/contracts/phone-link";

export type PushSupport = "ready" | "blocked" | "needs-install" | "unsupported";

export function isStandalone(): boolean {
  return (
    matchMedia("(display-mode: standalone)").matches || ("standalone" in navigator && navigator.standalone === true)
  );
}

export function isApplePhone(): boolean {
  return (
    /iPhone|iPad|iPod/u.test(navigator.userAgent) ||
    (/Macintosh/u.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

export function pushSupport(): PushSupport {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
    return isApplePhone() && !isStandalone() ? "needs-install" : "unsupported";
  return Notification.permission === "denied" ? "blocked" : "ready";
}

export async function registerWorker(): Promise<void> {
  if ("serviceWorker" in navigator) await navigator.serviceWorker.register("/sw.js");
}

export async function clearUnread(): Promise<void> {
  if (document.visibilityState !== "visible") return;
  if ("caches" in window) await caches.delete("tunabot-avisos");
  if ("clearAppBadge" in navigator) await navigator.clearAppBadge();
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  for (const notice of (await registration?.getNotifications?.()) ?? []) notice.close();
}

export async function turnPushOn(pushKey: string): Promise<PhonePushSubscription> {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Os avisos não foram permitidos.");
  const registration = await navigator.serviceWorker.ready;
  const key = fromBase64Url(pushKey);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = subscription.toJSON();
  const saved = readPushSubscription({ endpoint, p256dh: keys?.p256dh, auth: keys?.auth });
  if (!saved) throw new Error("Este navegador usa um serviço de avisos que o TunaBot não conhece.");
  return saved;
}

export async function turnPushOff(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager?.getSubscription();
  await subscription?.unsubscribe();
}

function sameKey(saved: ArrayBuffer | null, key: Uint8Array): boolean {
  if (!saved || saved.byteLength !== key.length) return false;
  const bytes = new Uint8Array(saved);
  return key.every((byte, index) => byte === bytes[index]);
}
