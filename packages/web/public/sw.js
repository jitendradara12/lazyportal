// Service worker for offline shell support and caching.
const CACHE_NAME = "juet-portal-v1";
const NAVIGATION_PATIENCE_MS = 3000;
// Vite changes these URLs whenever their contents change. Unversioned public
// files (icons, manifest, etc.) must still revalidate in the background.
const HASHED_ASSET = /^\/assets\/.+-[A-Za-z0-9_-]{8,}\.[^/]+$/;

function storeResponse(request, response) {
  if (!response || !response.ok || response.status !== 200 || response.redirected) return;
  if (response.type && response.type !== "basic" && response.type !== "default") return;
  const reqUrl = typeof request === "string" ? request : request?.url || "";
  if (/\.(?:js|css)(?:[?#]|$)/i.test(reqUrl)) {
    const contentType = (response.headers?.get?.("content-type") || "").toLowerCase();
    if (contentType.includes("text/html")) return;
  }
  const copy = response.clone();
  return caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
}

self.addEventListener("install", (event) => {
  event.waitUntil(fetch("/").then((res) => storeResponse("/", res)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Never intercept API proxy traffic, external redirects (/download), or non-GET requests
  if (url.pathname.startsWith("/api") || url.pathname === "/download" || event.request.method !== "GET") {
    return;
  }

  // Navigation requests: Network-first, fallback to cached shell. On a connection that is
  // up but too slow (or stalled), the cached shell opens the app after NAVIGATION_PATIENCE_MS
  // instead of leaving a blank page until the browser gives up; the fetch still refreshes the cache.
  if (event.request.mode === "navigate") {
    const network = fetch(event.request);
    // Cache writes must survive response delivery, but storage failures must
    // never turn a successful network response into a failed page load.
    event.waitUntil(network.then((response) => storeResponse(event.request, response)).catch(() => {}));
    const cachedShell = async () => {
      const cached = await caches.match(event.request);
      if (cached) return cached;
      const fallback = await caches.match("/");
      return fallback || await caches.match("/index.html");
    };
    event.respondWith(new Promise((resolve) => {
      let settled = false;
      const finish = (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(response);
      };
      const timer = event.request.cache === "reload"
        ? undefined
        : setTimeout(async () => {
            const shell = await cachedShell().catch(() => undefined);
            if (shell) finish(shell);
          }, NAVIGATION_PATIENCE_MS);
      network.then(
        async (response) => {
          if (response && response.ok && !response.redirected) {
            finish(response);
            return;
          }
          const shell = await cachedShell().catch(() => undefined);
          finish(shell || response);
        },
        async () => finish(await cachedShell().catch(() => undefined) || Response.error()),
      );
    }));
    return;
  }

  // Hashed build assets: cache-first. Other static files: stale-while-revalidate.
  if (
    url.origin === location.origin &&
    (url.pathname.startsWith("/assets/") ||
     url.pathname.endsWith(".js") ||
     url.pathname.endsWith(".css") ||
     url.pathname.endsWith(".png") ||
     url.pathname.endsWith(".svg") ||
     url.pathname.endsWith(".webmanifest"))
  ) {
    const cached = caches.match(event.request).catch(() => undefined);
    const network = cached.then((hit) => {
      if (hit && HASHED_ASSET.test(url.pathname)) return undefined;
      return fetch(event.request).catch(() => undefined);
    });
    event.waitUntil(network.then((response) => storeResponse(event.request, response)).catch(() => {}));
    event.respondWith(cached.then((hit) => hit || network.then((response) => response || Response.error())));
  }
});
