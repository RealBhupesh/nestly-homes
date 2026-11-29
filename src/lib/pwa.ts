// Browser-only PWA helpers: service worker registration + Web Push subscribe.
// Safe to import from components (every function checks for `window`).

import { deletePushSubscription, savePushSubscription } from "@/lib/notifications.functions";

const SW_URL = "/sw.js";

function supportsSW(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator;
}

/**
 * Register /sw.js. Production builds only (a service worker in dev would cache
 * Vite modules and fight HMR). Call once after mount; never throws.
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  try {
    if (!supportsSW() || !import.meta.env.PROD) return null;
    // Lovable's editor preview runs the app inside an iframe; skip it there.
    if (window.self !== window.top) return null;
    return await navigator.serviceWorker.register(SW_URL, { scope: "/" });
  } catch (err) {
    console.warn("[pwa] service worker registration failed:", (err as Error).message);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Web Push                                                           */
/* ------------------------------------------------------------------ */

export type PushState =
  | "unsupported" // browser has no Push API (or iOS Safari outside an installed app)
  | "not-configured" // no VAPID public key
  | "denied" // user blocked notifications
  | "off"
  | "on";

export function isPushSupported(): boolean {
  return (
    supportsSW() &&
    typeof window !== "undefined" &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function vapidPublicKeyFromEnv(): string | null {
  const k = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  return k && k.trim() ? k.trim() : null;
}

export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!supportsSW()) return null;
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  // In dev (no auto-registration) register on demand so push can be tested.
  try {
    return await navigator.serviceWorker.register(SW_URL, { scope: "/" });
  } catch {
    return null;
  }
}

export async function getPushState(publicKey?: string | null): Promise<PushState> {
  if (!isPushSupported()) return "unsupported";
  if (!(publicKey ?? vapidPublicKeyFromEnv())) return "not-configured";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration("/");
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

/**
 * Ask permission, subscribe this browser and store the subscription on the
 * server. `publicKey` defaults to VITE_VAPID_PUBLIC_KEY (the server also
 * returns it from getMyPrefs). Throws a user-readable Error on failure.
 */
export async function enablePush(publicKey?: string | null): Promise<void> {
  if (!isPushSupported()) {
    throw new Error(
      "This browser doesn't support push notifications. On iPhone, add Nestly to your Home Screen first.",
    );
  }
  const key = publicKey ?? vapidPublicKeyFromEnv();
  if (!key) throw new Error("Push notifications aren't set up on Nestly yet.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Notifications are blocked. Allow them in your browser's site settings."
        : "Notification permission wasn't granted.",
    );
  }
  const reg = await getRegistration();
  if (!reg) throw new Error("Couldn't start the background service for notifications.");
  await navigator.serviceWorker.ready;

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key),
    });
  }
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error("The browser returned an incomplete push subscription.");
  }
  const res = await savePushSubscription({
    data: {
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      userAgent: navigator.userAgent.slice(0, 400),
    },
  });
  if ("unavailable" in res) {
    throw new Error("This feature is being switched on — check back soon.");
  }
}

/** Unsubscribe this browser and forget it on the server. Never throws. */
export async function disablePush(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    await deletePushSubscription({ data: { endpoint } }).catch(() => {});
  } catch (err) {
    console.warn("[pwa] disable push failed:", (err as Error).message);
  }
}

/* ------------------------------------------------------------------ */
/* Install                                                            */
/* ------------------------------------------------------------------ */

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    // iPadOS 13+ reports as Mac; touch points give it away.
    (ua.includes("Macintosh") && navigator.maxTouchPoints > 1)
  );
}
