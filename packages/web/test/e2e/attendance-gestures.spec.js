import { test, expect } from "@playwright/test";
import { SESSION } from "./helpers.js";
import { openAttendanceSheet } from "./openAttendanceSheet.js";

test.beforeEach(openAttendanceSheet);

async function pull(page, distance, { cancel = false, slow = false } = {}) {
  const handle = page.locator(".att-sheet-handle");
  const box = await handle.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + distance, { steps: 5 });
  await expect.poll(() => page.getByRole("dialog").evaluate((el) => getComputedStyle(el).translate)).toBe(`0px ${distance}px`);
  if (slow) await page.waitForTimeout(150);
  if (cancel) await handle.dispatchEvent("pointercancel", { pointerId: 1 });
  await page.mouse.up();
}

test("short pulls and cancelled drags return to position; long pulls dismiss", async ({ page }) => {
  await pull(page, 20, { slow: true });
  await expect.poll(() => page.getByRole("dialog").evaluate((el) => getComputedStyle(el).translate)).toBe("0px");
  await pull(page, 60, { cancel: true });
  await expect.poll(() => page.getByRole("dialog").evaluate((el) => getComputedStyle(el).translate)).toBe("0px");
  await pull(page, 120);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("grabbing a moving sheet continues from its visible position", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  await dialog.evaluate(el => {
    el.style.translate = "0 100px";
    const slide = el.getAnimations().find(a => a.transitionProperty === "translate");
    slide.pause();
    slide.currentTime = 80;
  });
  const handle = page.locator(".att-sheet-handle");
  const { x, y } = await handle.boundingBox();
  await page.mouse.move(x + 60, y + 20);
  await page.mouse.down();
  expect(Math.abs((await handle.boundingBox()).y - y)).toBeLessThan(1);
  await page.mouse.move(x + 60, y + 40);
  expect(Math.abs((await handle.boundingBox()).y - y - 20)).toBeLessThan(1);
  await page.mouse.up();
  await expect.poll(() => dialog.evaluate(el => getComputedStyle(el).translate)).toBe("0px");
});

test("history scrolls without dismissing; the close button still works", async ({ page, browserName }) => {
  const dialog = page.getByRole("dialog");
  if (browserName === "webkit") {
    // Playwright cannot send wheel or touch swipes to mobile WebKit.
    await dialog.evaluate((el) => el.scrollBy(0, 300));
  } else {
    await dialog.hover();
    await page.mouse.wheel(0, 300);
  }
  await expect.poll(() => dialog.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => el.querySelector(".att-sheet-top").getBoundingClientRect().top - el.getBoundingClientRect().top)).toBe(0);
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(dialog).toHaveCount(0);
});

async function swipeDown(page) {
  const box = await page.locator(".att-sheet-handle").boundingBox();
  const client = await page.context().newCDPSession(page);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let distance = 20; distance <= 120; distance += 20) {
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + distance }] });
  }
  await expect.poll(() => page.getByRole("dialog").evaluate((el) => getComputedStyle(el).translate)).toBe("0px 120px");
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test("the first tap after a swipe opens a different subject during the exit animation", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Native touch swipes require Chromium's input API");
  await page.evaluate(session => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem("juet.cache." + key));
    entry.data.rows.push({ subjectid: "subject2", subjectcode: "NETWORKS(CS102)", Psubjectcomponentid: "p2" });
    localStorage.setItem("juet.cache." + key, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, SESSION);
  const row = await page.getByRole("button", { name: /Networks, .*attendance/i }).boundingBox();
  await swipeDown(page);
  // A coordinate tap, unlike locator.click(), never waits for overlays or retries.
  await page.touchscreen.tap(row.x + row.width / 2, row.y + row.height / 2);
  const next = page.getByRole("dialog", { name: /Networks/i });
  await expect(next).toBeVisible({ timeout: 1800 });
  await next.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await expect(next).toBeVisible();
});

test("the first tap during dismissal can reopen the same subject", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Native touch swipes require Chromium's input API");
  const row = await page.locator(".att-subject-row").boundingBox();
  await swipeDown(page);
  await page.touchscreen.tap(row.x + row.width / 2, row.y + row.height / 2);
  const sheet = page.locator(".att-sheet-card:not(.closing)");
  await expect(sheet).toBeVisible();
  await sheet.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await expect(sheet).toBeVisible();
});

test("a native touch drag dismisses the mobile sheet", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Native touch swipes require Chromium's input API");
  await swipeDown(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("desktop keeps its centered dialog and Escape dismissal", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(page.locator(".att-sheet-handle")).toBeHidden();
  const box = await page.getByRole("dialog").boundingBox();
  expect(Math.abs(box.x + box.width / 2 - 500)).toBeLessThan(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("pulls and calculator edits do not read back the saved class history", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "All (28)" })).toBeVisible();
  await page.evaluate(() => {
    const read = Storage.prototype.getItem;
    window.historyReads = 0;
    Storage.prototype.getItem = function(key) {
      if (key.startsWith("juet.cache.att.subject")) window.historyReads++;
      return read.call(this, key);
    };
  });
  await pull(page, 15, { slow: true });
  await dialog.getByRole("button", { name: "What-if calculator" }).click();
  await dialog.getByRole("button", { name: "Increase Absent" }).click();
  await expect(dialog.locator(".att-sheet-score")).toHaveText("96.6%");
  await expect(dialog.getByRole("button", { name: "All (28)" })).toBeVisible();
  expect(await page.evaluate(() => window.historyReads)).toBe(0);
});

test("Escape releases pointer capture during a drag", async ({ page }) => {
  const handle = page.locator(".att-sheet-handle");
  const box = await handle.boundingBox();
  await handle.evaluate(el => el.addEventListener("lostpointercapture", () => {
    document.body.dataset.released = "true";
  }, { once: true }));
  await page.mouse.move(box.x + 30, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 30, box.y + 80);
  await expect(page.getByRole("dialog")).toHaveAttribute("data-dragging", "");
  await page.keyboard.press("Escape");
  await page.mouse.move(box.x + 30, box.y + 90);
  await expect(page.locator("body")).toHaveAttribute("data-released", "true");
  await page.mouse.up();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
