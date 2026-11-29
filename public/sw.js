/* Nestly service worker.
 *
 * - Static build assets (/assets/*, hashed) and icons: cache-first.
 * - Page navigations: network-first; public pages are cached as a fallback,
 *   otherwise /offline.html is shown when the network is down.
 * - Never touches /api/*, server functions (/_serverFn/*), auth/dashboard/admin
 *   pages' cached copies, or any cross-origin request (Supabase, analytics…),
 *   except Google Fonts files.
 * - Web Push: shows notifications and focuses/opens the target URL on click.
 *
 * Bump VERSION to drop old caches.
 */
const VERSION = "v1";
const STATIC_CACHE = `nestly-static-${VERSION}`;
const PAGES_CACHE = `nestly-pages-${VERSION}`;
const OFFLINE_URL = "/offline.html";
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png", "/favicon.ico", "/manifest.webmanifest"];
const MAX_PAGES = 25;

// Pages that may contain personal data: never stored.
const PRIVATE_PAGES = /^\/(dashboard|admin|auth|reset-password)(\/|$)/;
// Never handled by the service worker at all.
const BYPASS = /^\/(api|_serverFn|_server|__)(\/|$)/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, PAGES_CACHE]);
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith("nestly-") && !keep.has(n)).map((n) => caches.delete(n)),
      );
      if (self.registration.navigationPreload) {
        await self.registration.navigationPreload.enable().catch(() => {});
      }
      await self.clients.claim();
    })(),
  );
});

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && (res.type === "basic" || res.type === "cors")) {
    cache.put(request, res.clone()).catch(() => {});
  }
  return res;
}

async function trimPages() {
  const cache = await caches.open(PAGES_CACHE);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_PAGES; i++) await cache.delete(keys[i]);
}

async function networkFirstPage(event, url) {
  const isPrivate = PRIVATE_PAGES.test(url.pathname);
  try {
    const preload = await event.preloadResponse;
    const res = preload || (await fetch(event.request));
    if (!isPrivate && res.ok && res.type === "basic") {
      const copy = res.clone();
      event.waitUntil(
        caches
          .open(PAGES_CACHE)
          .then((c) => c.put(url.pathname + url.search, copy))
          .then(trimPages)
          .catch(() => {}),
      );
    }
    return res;
  } catch {
    if (!isPrivate) {
      const cached = await caches.match(url.pathname + url.search, { cacheName: PAGES_CACHE });
      if (cached) return cached;
    }
    const offline = await caches.match(OFFLINE_URL, { cacheName: STATIC_CACHE });
    return (
      offline ||
      new Response("You're offline.", { status: 503, headers: { "Content-Type": "text/plain" } })
    );
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    if (url.hostname === "fonts.gstatic.com") event.respondWith(cacheFirst(request));
    return; // Supabase, maps, analytics… go straight to the network.
  }
  if (BYPASS.test(url.pathname)) return;
  if (request.headers.get("range")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(event, url));
    return;
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request));
  }
});

/* ---------------------------- Web Push ---------------------------------- */

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Nestly", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Nestly";
  const url =
    typeof data.url === "string" && data.url.startsWith("/")
      ? data.url
      : "/dashboard/notifications";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/maskable-192.png",
      tag: data.tag || "nestly",
      renotify: true,
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(
    (event.notification.data && event.notification.data.url) || "/dashboard/notifications",
    self.location.origin,
  );
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of all) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          await client.focus();
          if ("navigate" in client) {
            try {
              await client.navigate(target.href);
            } catch {
              // cross-scope or detached client: fall through to openWindow
              await self.clients.openWindow(target.href);
            }
          }
          return;
        }
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", () => {
  // The page re-subscribes (enablePush) on next visit to the notifications page;
  // the dead endpoint is removed server-side on its first 404/410.
});
