import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const offline = await readFile(new URL("../../public/offline.html", import.meta.url), "utf8");
const LIVE = "https://lazyportal-tan.vercel.app/";

test("local Android error page waits through HTTP outages and recovers using a readable HEAD", async ({ page }) => {
  let healthy = false, checks = 0;
  await page.clock.install();
  await page.route("https://localhost/**", (route) => route.fulfill({
    contentType: "text/html", body: offline.replace('src="offline.jpg"', 'src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"'),
  }));
  await page.route(LIVE, (route) => {
    if (route.request().method() === "HEAD") {
      checks++;
      return route.fulfill({ status: healthy ? 200 : 503, contentType: "text/html",
        headers: { "Access-Control-Allow-Origin": "https://localhost" }, body: "" });
    }
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Live app</title>Recovered" });
  });
  await page.goto("https://localhost/offline.html");
  await page.clock.runFor(5000);
  await expect.poll(() => checks).toBe(1);
  await expect(page).toHaveURL("https://localhost/offline.html");
  await expect(page.getByRole("button", { name: "Try Again" })).toBeEnabled();
  healthy = true;
  await page.clock.runFor(10000);
  await expect.poll(() => checks).toBe(2);
  await expect(page).toHaveURL(LIVE);
});

test("mismatched recovery CORS permission fails safely without navigating", async ({ page }) => {
  await page.clock.install();
  await page.route("https://localhost/**", (route) => route.fulfill({ contentType: "text/html", body: offline }));
  let checks = 0;
  await page.route(LIVE, (route) => {
    checks++;
    // Playwright automatically adds an allowing CORS header when it is absent;
    // an explicit mismatch exercises the browser's real rejection path.
    return route.fulfill({ status: 200, contentType: "text/html",
      headers: { "Access-Control-Allow-Origin": "https://unrelated.invalid" }, body: "" });
  });
  await page.goto("https://localhost/offline.html");
  await page.clock.runFor(5000);
  await expect.poll(() => checks).toBe(1);
  await expect(page).toHaveURL("https://localhost/offline.html");
  await expect(page.getByRole("button", { name: "Try Again" })).toBeEnabled();
});

// Dev mode never registers sw.js. Exercise the emitted worker in a fresh
// origin, with no Vite proxy or external portal connectivity.
for (const platform of ["browser", "Android", "legacy Android"]) test(`${platform} production shell uses the supported offline policy`, async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright service worker inspection requires Chromium");
  test.slow(); // Includes a minified production build before the browser checks.
  const { build, preview } = await import("vite");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const outDir = await mkdtemp(join(tmpdir(), "lazyportal-offline-"));
  let server;
  try {
    await build({ logLevel: "error", build: { outDir } });
    server = await preview({
      configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 },
    });
    const origin = "http://127.0.0.1:" + server.httpServer.address().port;
    await context.route("**/api/**", route => route.fulfill({ json: { response: { semlist: [] } } }));
    if (platform === "browser") {
      // Block React so these links can only come from the production head.
      // Only signed-out visits need a separate screen chunk.
      const probe = await context.newPage();
      await probe.route("**/assets/**", route => route.abort());
      await probe.goto(origin);
      const preloads = probe.locator('head link[rel="modulepreload"]');
      const login = preloads.and(probe.locator('[href*="/assets/LoginPage-"]'));
      const dashboard = preloads.and(probe.locator('[href*="/assets/DashboardPage-"]'));
      await expect(login).toHaveCount(1);
      await expect(dashboard).toHaveCount(0);
      await probe.evaluate(() => localStorage.setItem("juet.portal.session.v1", "session"));
      await probe.reload();
      await expect(login).toHaveCount(0);
      await expect(dashboard).toHaveCount(0);
      await probe.close();
    }
    if (platform !== "browser") {
      await context.route("https://api.github.com/**", route => route.abort());
      await context.addInitScript(offlineShell => {
        window.androidBridge = {};
        window.Capacitor = {
          PluginHeaders: [{ name: "NativeInteractions", methods: [{ name: "getAppVersion", rtype: "promise" }] }],
          async nativePromise(_, method) {
            if (method === "getAppVersion") {
              window.versionReads = (window.versionReads ?? 0) + 1;
              return { version: "1.0.0", offlineShell };
            }
          },
        };
      }, platform === "Android" ? true : undefined);
    }
    await page.addInitScript(() => {
      localStorage.setItem("juet.portal.session.v1", JSON.stringify({ username: "offline", token: "test", instituteid: "i" }));
      localStorage.setItem("juet.portal.install.dismissedAt.v1", String(Date.now()));
      localStorage.setItem("juet.cache.marks.latest:offline:i", JSON.stringify({
        updatedAt: Date.now(), data: {
          semesters: [{ registrationid: "r", registrationcode: "2026ODDSEM" }], historyRecovered: true,
          rows: [{ subjectcode: "PH304", eventcode: "T1", obtainedmarks: 12, fullmarks: 15 }],
        },
      }));
    });
    await page.goto(origin);
    if (platform !== "browser") {
      await expect.poll(() => page.evaluate(() => window.versionReads)).toBe(1);
      if (platform === "legacy Android") {
        // Simulate opening an older APK after an upgrade or WebView downgrade.
        await page.evaluate(async () => {
          await navigator.serviceWorker.register("/sw.js");
          await navigator.serviceWorker.ready;
        });
        await page.reload();
        await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
        return;
      }
    }
    const bootStyles = await page.locator('head link[rel="stylesheet"]').evaluateAll(links =>
      links.filter(link => link.getAttribute("href").startsWith("/assets/index-")).map(link => link.href));
    expect(bootStyles).toHaveLength(1);
    const critical = await (await context.request.get(bootStyles[0])).text();
    expect(critical).toContain(".att-subject-row");
    expect(critical).toContain(".att-log-type-tag");
    expect(critical).not.toMatch(/\.score-header|\.mg-grid|\.auth-canvas|\.more-preferences-group|\.att-sheet-card/);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    const cached = await page.evaluate(async () => {
      const cache = await caches.open((await caches.keys()).find(key => key.startsWith("juet-portal-")));
      return (await cache.keys()).map(request => new URL(request.url).pathname);
    });
    expect(cached.some(path => path.startsWith("/assets/marks-"))).toBe(true);
    expect(cached.filter(path => /pdf|^\/api/.test(path))).toEqual([]);

    await page.close();
    await context.setOffline(true);
    const offlinePage = await context.newPage();
    await offlinePage.goto(origin);
    if (platform === "Android") {
      await expect.poll(() => offlinePage.evaluate(() => window.versionReads)).toBe(1);
      expect(await offlinePage.evaluate(() => window.Capacitor.isNativePlatform())).toBe(true);
    }
    await expect(offlinePage.getByRole("heading", { name: "Attendance" })).toBeVisible();
    // An open tab may outlive several deployments. Let idle imports finish,
    // then simulate the worker retiring this build before the first tab tap.
    const lazyFiles = cached.filter(path => /^\/assets\/(marks|AcademicCalendarPage|CalendarButton)-/.test(path));
    expect(lazyFiles.some(path => path.endsWith(".css"))).toBe(true);
    await offlinePage.waitForFunction(files => {
      const loaded = performance.getEntriesByType("resource").filter(entry => entry.responseEnd);
      return files.every(path => loaded.some(entry => new URL(entry.name).pathname === path));
    }, lazyFiles);
    await offlinePage.evaluate(async () => {
      for (const key of await caches.keys()) if (key.startsWith("juet-portal-")) await caches.delete(key);
    });
    const nav = offlinePage.getByRole("navigation");
    await nav.getByText("Results").click();
    await expect(offlinePage.locator(".score-header .score-value")).toHaveText("12/15");
    await expect(offlinePage.locator(".score-header")).toHaveCSS("display", "flex");
    await nav.getByText("Calendar").click();
    await expect(offlinePage.locator(".mg-grid")).toHaveCSS("display", "grid");
    await expect(offlinePage.getByRole("heading", { name: "Academic calendar", exact: true })).toBeVisible();
  } finally {
    await server?.close();
    await rm(outDir, { recursive: true, force: true });
  }
});

test("the WebView readiness probe stays false until sign-in has mounted", async ({ page }) => {
  const { mockPortal } = await import("./helpers.js");
  await mockPortal(page);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route("**/pages/LoginPage.tsx*", async route => {
    await pending;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  try {
    await expect(page.locator(".boot-fallback")).toBeVisible();
    expect(await page.locator("#root").evaluate(root => root.childElementCount)).toBe(0);
  } finally {
    release();
  }
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.locator(".boot-fallback")).toHaveCount(0);
});

test("a failed background tab download leaves attendance open and preserves reload recovery for an actual tap", async ({ page }) => {
  const { mockPortal, SESSION } = await import("./helpers.js");
  await mockPortal(page);
  await page.addInitScript(session => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    sessionStorage.boots = String(Number(sessionStorage.boots || 0) + 1);
    window.requestIdleCallback = callback => {
      window.prefetchTabs = callback;
      return 1;
    };
  }, SESSION);
  // Keep the chunk unavailable for the entire first document, including
  // browsers that issue another request when the user taps the tab.
  let failures = 0;
  let documents = 0;
  page.on("request", request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
  });
  await page.route("**/sections/exams.tsx*", route => {
    if (documents > 1) return route.continue();
    failures++;
    return route.abort();
  });
  await page.goto("/");
  await page.waitForFunction(() => typeof window.prefetchTabs === "function");
  await page.evaluate(() => window.prefetchTabs());
  await expect.poll(() => failures).toBe(1);
  // A different tab's successful import must still be usable.
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByText("Calendar").click();
  await expect(page.getByRole("heading", { name: "Academic calendar", exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.boots)).toBe("1");
  await nav.getByText("Exams").click();
  await expect(page.getByRole("button", { name: "Refresh exams", exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.boots)).toBe("2");
  expect(await page.evaluate(() => sessionStorage.getItem("juet.chunk-reload"))).toBeNull();
});

test("APK fallback works without a worker and a reload returns to the hosted build", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Android WebView fallback");
  test.slow(); // Builds the packaged shell with the APK base path.
  const { build } = await import("vite");
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const outDir = await mkdtemp(join(tmpdir(), "lazyportal-apk-"));
  try {
    await build({ base: "/__saved__/", logLevel: "error", build: { outDir } });
    let online = true;
    await page.route("**/*", route => {
      const url = route.request().url();
      if (online && url === LIVE) return route.fulfill({ contentType: "text/html", body: "Hosted build" });
      const file = url.startsWith(LIVE + "__saved__/") && url.slice((LIVE + "__saved__/").length);
      if (file && /^(index\.html|offline\.html|assets\/[\w-]+(?:\.[\w-]+)*\.(css|m?js))$/.test(file)) {
        return route.fulfill({ path: join(outDir, file) });
      }
      return route.abort("internetdisconnected");
    });
    await page.goto(LIVE);
    await page.evaluate(() => {
      localStorage.setItem("juet.portal.session.v1", JSON.stringify({ username: "offline", token: "test", instituteid: "i" }));
      localStorage.setItem("juet.cache.att.initial:offline:i", JSON.stringify({
        updatedAt: Date.now(), data: { semesters: [], rows: [{ subjectid: "s", subjectcode: "NETWORKS(CS101)", Lpercentage: 80 }] },
      }));
      localStorage.setItem("juet.cache.marks.latest:offline:i", JSON.stringify({
        updatedAt: Date.now(), data: {
          semesters: [{ registrationid: "r", registrationcode: "2026ODDSEM" }], historyRecovered: true,
          rows: [{ subjectcode: "PH304", eventcode: "T1", obtainedmarks: 12, fullmarks: 15 }],
        },
      }));
    });
    online = false;
    await page.goto(LIVE + "__saved__/index.html");
    await expect(page.locator(".att-subject-row")).toContainText(/Networks/i);
    await page.getByRole("navigation").getByText("Results").click();
    await expect(page.locator(".score-header .score-value")).toHaveText("12/15");
    await expect(page.locator(".score-header")).toHaveCSS("display", "flex");
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
    online = true;
    await page.reload();
    await expect(page.getByText("Hosted build")).toBeVisible();
    await page.evaluate(() => localStorage.removeItem("juet.portal.session.v1"));
    online = false;
    await page.goto(LIVE + "__saved__/index.html", { waitUntil: "commit" });
    await expect(page.getByRole("button", { name: "Try Again" })).toBeVisible();
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
