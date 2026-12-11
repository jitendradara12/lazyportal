// Build, run vite preview, then CHROME=/path/to/chrome node scripts/bench-attendance.mjs [runs]
// Measures main-thread script time, not the wall time of a gesture or network calls.
import { chromium } from "@playwright/test";
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const runs = Number(process.argv[2] ?? 5);
const page = await browser.newPage({ viewport: { width: 412, height: 915 }, serviceWorkers: "block" });
await page.route("**/api/**", r => r.fulfill({ json: { response: {} } }));
await page.route("**/_vercel/**", r => r.fulfill({ status: 204 }));
await page.addInitScript(() => {
  const row = { subjectid: "s", subjectcode: "Networks", Lsubjectcomponentid: "l", Ltotalclass: 60, Ltotalpresent: 45 };
  const semesters = [{ registrationid: "r", registrationcode: "2026ODDSEM" }];
  const rows = Array.from({ length: 60 }, (_, i) => ({
    datetime: `${1 + i % 28}/${8 + Math.floor(i / 28)}/2026 09:00 AM`, present: i % 4 ? "Y" : "N",
  }));
  localStorage.setItem("juet.portal.session.v1", JSON.stringify({ token: "test", username: "bench", instituteid: "i" }));
  localStorage.setItem("juet.portal.install.dismissedAt.v1", String(Date.now()));
  for (const [key, data] of [
    ["att.initial:bench:i", { semesters, rows: [row] }],
    ["att.subject:bench:i:r:s", { L: { rows } }],
  ]) localStorage.setItem("juet.cache." + key, JSON.stringify({ data, updatedAt: Date.now() }));
  const get = Storage.prototype.getItem;
  window.historyReads = 0;
  Storage.prototype.getItem = function(key) {
    if (key.startsWith("juet.cache.att.subject")) window.historyReads++;
    return get.call(this, key);
  };
});
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
await page.goto(process.env.BASE ?? "http://127.0.0.1:4173");
await page.locator(".att-subject-row").click();
await page.locator(".att-log-row").nth(59).waitFor();
await page.locator(".att-sim-toggle-btn").click();
await page.waitForTimeout(700);
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
const read = async () => (await cdp.send("Performance.getMetrics")).metrics.find(m => m.name === "ScriptDuration").value;
const handle = await page.locator(".att-sheet-handle").boundingBox();
const results = [];
for (let i = 0; i <= runs; i++) {
  await page.mouse.move(160, handle.y + 20);
  await page.mouse.down();
  await page.evaluate(() => { window.historyReads = 0; });
  const start = await read();
  await page.mouse.move(160, handle.y + 80, { steps: 40 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const mid = await read();
  const dragReads = await page.evaluate(() => window.historyReads);
  await page.evaluate(async () => {
    const more = document.querySelector('[aria-label="Increase Present"]');
    const less = document.querySelector('[aria-label="Decrease Present"]');
    for (let i = 0; i < 20; i++) {
      (i < 10 ? more : less).click();
      await new Promise(resolve => setTimeout(resolve, 60));
    }
  });
  const end = await read();
  const edits = await page.evaluate(() => window.historyReads);
  if (i) results.push({ dragMs: (mid - start) * 1000, dragReads, stepMs: (end - mid) * 1000, stepReads: edits - dragReads });
}
for (const key of Object.keys(results[0])) {
  const samples = results.map(r => r[key]).sort((a, b) => a - b);
  console.log(key, samples[Math.floor(samples.length / 2)].toFixed(1), samples.map(n => n.toFixed(1)));
}
await browser.close();
