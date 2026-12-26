// Run after a production build. DIST may point to a saved build for comparison.
import { chromium } from "@playwright/test";
import { images } from "../test/fixtures/captcha.js";
import { preview } from "vite";
import { fileURLToPath } from "node:url";

const RUNS = Number(process.argv.slice(2).find(arg => arg !== "--check") ?? 5);
const SESSION = { token: "t", username: "bench", name: "Bench", instituteid: "i" };
const png = "iVBORw0KGgoAAAANSUhEUgAAATYAAAA8CAIAAABjMgEsAAAAyElEQVR4nO3TMQEAMAyAsPo33TrYO45EAQ+zQNj8DgBeLAppFoU0i0KaRSHNopBmUUizKKRZFNIsCmkWhTSLQppFIc2ikGZRSLMopFkU0iwKaRaFNItCmkUhzaKQZlFIsyikWRTSLAppFoU0i0KaRSHNopBmUUizKKRZFNIsCmkWhTSLQppFIc2ikGZRSLMopFkU0iwKaRaFNItCmkUhzaKQZlFIsyikWRTSLAppFoU0i0KaRSHNopBmUUizKKRZFNIsCmkWhbQDlfEqwDC7A+kAAAAASUVORK5CYII=";

const rows = Array.from({ length: 8 }, (_, i) => ({
  subjectcode: `S${i}`, subjectid: String(i), individualsubjectcode: `CS${i}`,
  Lsubjectcomponentid: `l${i}`, Lpercentage: 63 + i * 4, LTpercentage: 63 + i * 4,
}));

function mock(url, auto) {
  const ok = (response) => ({ status: { responseStatus: "Success" }, response });
  if (url.includes("getstudentInforegistrationforattendence")) {
    return ok({ headerlist: [{ stynumber: "1" }], semlist: [{ registrationid: "1", registrationcode: "26E" }] });
  }
  if (url.includes("getstudentattendancedetail")) return ok({ studentattendancelist: rows });
  if (url.includes("captcha")) return ok({ captcha: { hidden: "x", image: auto ? images[0] : png } });
  return ok({});
}

if (!Number.isSafeInteger(RUNS) || RUNS < 1) throw new Error("Expected a positive run count");

// Playwright routing disables HTTP caching. Mock inside Vite instead, with
// production cache headers and no dev proxy or access to the live portal.
const server = await preview({
  configFile: false, root: fileURLToPath(new URL("../", import.meta.url)),
  build: { outDir: process.env.DIST ?? "dist" },
  preview: { host: "127.0.0.1", port: 0, open: false },
  plugins: [{
    name: "benchmark-fixtures",
    configurePreviewServer({ middlewares }) {
      middlewares.use((req, res, next) => {
        if (req.url.startsWith("/api/")) {
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          const body = JSON.stringify(mock(req.url, req.headers.cookie === "fixture=auto"));
          const timer = setTimeout(() => res.end(body), req.url.includes("attend") ? 300 : 0);
          res.on("close", () => clearTimeout(timer));
        } else if (req.url.startsWith("/_vercel/")) {
          res.writeHead(204).end();
        } else {
          res.setHeader("Cache-Control", req.url.startsWith("/assets/") ? "public,max-age=31536000,immutable" : "no-cache");
          next();
        }
      });
    },
  }],
});

function observe(scenario) {
  const dashboard = scenario === "attendance";
  const content = dashboard ? ".att-subject-row" : scenario === "login" ? "#auth-password" : "#auth-captcha-input:enabled";
  const metrics = window.bench = { cls: 0, lcp: 0, event: 0 };
  const watch = (type, record, options = {}) => {
    new PerformanceObserver(list => list.getEntries().forEach(record)).observe({ type, buffered: true, ...options });
  };
  let first = 0, last = 0, score = 0;
  watch("layout-shift", e => {
    if (e.hadRecentInput) return;
    if (!score || e.startTime - last >= 1000 || e.startTime - first >= 5000) {
      first = e.startTime;
      score = 0;
    }
    last = e.startTime;
    score += e.value;
    metrics.cls = Math.max(metrics.cls, score);
  });
  watch("largest-contentful-paint", e => metrics.lcp = e.startTime);
  watch("event", e => {
    if (e.interactionId) metrics.event = Math.max(metrics.event, e.duration);
  }, { durationThreshold: 16 });
  const observer = new MutationObserver(() => {
    if (!metrics.screen && document.querySelector(dashboard ? ".att-page" : "#auth-password")) {
      metrics.screen = performance.now();
    }
    if (document.querySelector(content)) {
      metrics.content = performance.now();
      observer.disconnect();
    }
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
}

async function measure(browser, scenario) {
  const dashboard = scenario === "attendance";
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, serviceWorkers: "block",
  });
  const origin = server.resolvedUrls.local[0];
  if (scenario === "login") await context.addCookies([{ url: origin, name: "fixture", value: "auto" }]);
  if (dashboard) await context.addInitScript(session => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
  }, SESSION);
  await context.addInitScript(observe, scenario);
  const results = [];
  for (const cache of ["cold", "warm"]) {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setBlockedURLs", { urls: ["https://*"] });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.goto(origin);
    await page.waitForFunction(() => window.bench.content, null, { timeout: 15000 });
    if (dashboard && cache === "cold" && !await page.evaluate(() => JSON.parse(localStorage.getItem("juet.cache.att.initial:bench:i"))?.data?.rows?.length)) {
      throw new Error("Missing cached attendance from cold visit");
    }
    await page.waitForTimeout(1500);
    if (scenario === "login" && await page.locator("#auth-captcha-input, .auth-retry").count()) {
      throw new Error("Automatic captcha unexpectedly fell back to manual entry");
    }
    const metrics = await page.evaluate(() => {
      const resources = performance.getEntriesByType("resource").filter(r => r.name.startsWith(location.origin + "/assets/"));
      return {
        ...window.bench, fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime,
        assetKiB: resources.reduce((n, r) => n + r.transferSize, 0) / 1024,
      };
    });
    if (!metrics.lcp || !metrics.fcp) throw new Error("Missing paint samples");
    if (scenario === "login") {
      // Check that our fixture really was solved. Type only after sampling
      // because the first interaction ends LCP observation.
      await page.locator("#auth-username").fill("bench");
      await page.locator("#auth-password").fill("fixture");
      await page.locator(".auth-submit-btn:enabled").waitFor({ timeout: 5000 });
    }
    if (dashboard && cache === "warm") {
      const nav = page.getByRole("navigation", { name: "Main" });
      for (const name of ["More", "Attendance", "More"]) {
        await nav.getByRole("button", { name }).tap();
        await page.locator(name === "More" ? ".profile" : ".att-subject-row").first().waitFor();
      }
      await page.waitForTimeout(300);
      metrics.event = await page.evaluate(() => window.bench.event);
      metrics.sessionCls = await page.evaluate(() => window.bench.cls);
    } else delete metrics.event;
    results.push({ scenario: scenario + " " + cache, ...metrics });
    await page.close();
  }
  await context.close();
  return results;
}

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const samples = [];
  for (let i = 0; i < RUNS; i++) {
    for (const scenario of ["login", "manual", "attendance"]) samples.push(...await measure(browser, scenario));
  }
  for (const scenario of new Set(samples.map(r => r.scenario))) {
    const runs = samples.filter(r => r.scenario === scenario);
    const result = { scenario };
    for (const key of Object.keys(runs[0]).filter(k => k !== "scenario")) {
      const values = runs.map(r => r[key]).sort((a, b) => a - b);
      result[key] = +((values[Math.floor(RUNS / 2)] + values[Math.floor((RUNS - 1) / 2)]) / 2).toFixed(key.toLowerCase().endsWith("cls") ? 4 : 1);
    }
    console.log(JSON.stringify(result));
    // Keep variable runner timings informational. Guard layout and bytes instead.
    if (process.argv.includes("--check")) {
      const maxCLS = scenario.startsWith("manual") ? 0.05 : 0.02;
      const maxKiB = scenario.endsWith("warm") ? 5 : scenario.startsWith("attendance") ? 171 : 119;
      if (result.cls > maxCLS || result.assetKiB > maxKiB) {
        console.error(`${scenario} exceeds budget (CLS ${maxCLS}, assets ${maxKiB} KiB)`);
        process.exitCode = 1;
      }
    }
  }
} finally {
  await browser?.close();
  await server.close();
}
