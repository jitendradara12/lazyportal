// Service worker for offline shell support and caching.
// Vite prepends the hashed JS/CSS manifest to the production worker.
const shell = self.shell;
const CACHE_NAME = "juet-portal-" + shell.version;
const NAVIGATION_PATIENCE_MS = 200;
const match = request => caches.match(request, { cacheName: CACHE_NAME });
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

// Do not activate a deployment that would leave a blank offline page.
// The old worker keeps serving its own complete cache if installation fails.
async function installShell() {
  const response = await fetch("/", { cache: "no-cache" });
  if (response.status !== 200 || response.redirected || !response.headers.get("content-type")?.includes("text/html")) {
    throw new Error("Invalid offline shell");
  }
  const html = await response.clone().text();
  if (!shell.required.every(path => html.includes(path))) throw new Error("Deployment changed during install");
  const files = self.navigator?.connection?.saveData ? shell.required : [...shell.required, ...shell.optional];
  const assets = await Promise.all(files.map(async path => {
    const asset = await fetch(path);
    const mime = asset.headers.get("content-type") ?? "";
    if (asset.status !== 200 || asset.redirected ||
        !(path.endsWith(".css") ? /text\/css/i : /javascript|ecmascript/i).test(mime)) {
      throw new Error("Invalid offline asset: " + path);
    }
    return [path, asset];
  }));
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(assets.map(([path, asset]) => cache.put(path, asset)));
  await cache.put("/", response);
}

self.addEventListener("install", (event) => {
  event.waitUntil(installShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // A tab may still need lazy chunks from the preceding deployment.
    const old = (await caches.keys()).filter(k => k.startsWith("juet-portal-") && k !== CACHE_NAME);
    const complete = await Promise.all(old.map(cacheName => caches.match("/", { cacheName })));
    const previous = old.filter((_, i) => complete[i]).at(-1);
    await Promise.all(old.filter(k => k !== previous).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Never intercept API proxy traffic, external redirects (/download), or non-GET requests
  if (url.origin !== location.origin || url.pathname.startsWith("/__saved__/") || url.pathname.startsWith("/api") || url.pathname === "/download" || event.request.method !== "GET") {
    return;
  }

  // A fresh page always wins on a fast connection or explicit reload.
  // A slow launch can use the installed build. Only a successful worker
  // update replaces that build, never a late HTML response on its own.
  if (event.request.mode === "navigate") {
    const network = fetch(event.request);
    const cachedShell = () => match("/").catch(() => undefined);
    event.respondWith(new Promise((resolve) => {
      let settled = false;
      const finish = (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(response);
      };
      const timer = event.request.cache === "reload" || (url.pathname !== "/" && url.pathname !== "/index.html")
        ? undefined
        : setTimeout(async () => {
            const shell = await cachedShell();
            if (shell) finish(shell);
          }, NAVIGATION_PATIENCE_MS);
      network.then(
        async (response) => {
          if (response && response.ok && !response.redirected) {
            finish(response);
            return;
          }
          const shell = await cachedShell();
          finish(shell || response);
        },
        async () => finish(await cachedShell() || Response.error()),
      );
    }));
    return;
  }

  // Hashed build assets: cache-first. Other static files: stale-while-revalidate.
  if (
    url.pathname.startsWith("/assets/") ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".png") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".webmanifest")
  ) {
    const immutable = HASHED_ASSET.test(url.pathname);
    // Match the same URL-only key used at install. CORS module requests can
    // carry a different Origin header on servers that set Vary: Origin.
    const key = immutable ? url.href : event.request;
    const cached = (immutable ? caches.match(key) : match(key)).catch(() => undefined);
    const network = cached.then((hit) => {
      if (hit && immutable) return undefined;
      return fetch(event.request).catch(() => undefined);
    });
    event.waitUntil(network.then((response) => storeResponse(key, response)).catch(() => {}));
    event.respondWith(cached.then((hit) => hit || network.then((response) => response || Response.error())));
  }
});
