import { test, expect } from "@playwright/test";
import { computeSubjectRowChecksum } from "../../src/lib/portalSchedule.ts";
import { mockPortal, SESSION } from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await mockPortal(page);
  const row = { subjectid: "subject1", subjectcode: "TEST SUBJECT(CS101)", Psubjectcomponentid: "p1", Ppercentage: 100 };
  await page.addInitScript(({ session, row, checksum }) => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    const semesters = [{ registrationid: "sem1", registrationcode: "2026ODDSEM" }];
    const cache = (feature, data, parts = [], extra = {}) => {
      const key = [feature, session.username, session.instituteid, ...parts].map(encodeURIComponent).join(":");
      localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data, updatedAt: Date.now(), ...extra }));
    };
    cache("att.initial", { header: null, semesters, rows: [row] });
    cache("att.lov", { header: null, semesters });
    cache("att.subject", { P: { student_attdsummarylist: Array.from({ length: 28 }, (_, i) => ({ datetime: `${i + 1}/10/2026 09:00 AM`, present: "Y" })) } }, ["sem1", "subject1"], { checksum });
  }, { session: SESSION, row, checksum: computeSubjectRowChecksum(row) });
  await page.goto("/");
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  // Wait for the entrance animation before measuring the handle.
  await page.getByRole("dialog").evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
  });
});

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

test.describe("attendance target control", () => {
  test.beforeEach(async ({ page }) => {
    await page.getByRole("button", { name: "Close subject details" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("stays behind the title bar when scrolled", async ({ page }) => {
    await page.getByRole("button", { name: "Attendance target 70%. Change", exact: true }).click();
    const options = page.getByRole("radiogroup", { name: "Attendance target", exact: true });
    await options.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished));
      // Give this one-subject fixture the same scroll range as a full timetable.
      document.querySelector(".att-list").style.minHeight = "1500px";
      window.scrollBy({ top: el.getBoundingClientRect().top - 30, behavior: "instant" });
    });
    await expect.poll(() => options.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const bar = document.querySelector(".att-page .app-bar");
      return bar.contains(document.elementFromPoint(box.x + 20, box.y + 20));
    })).toBe(true);
    await expect.poll(() => page.getByRole("heading", { name: "Attendance", exact: true }).evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
  });

  test("a touch scroll dismisses the menu without jumping back to its opening position", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Native touch input requires Chromium's input API");
    await page.locator(".att-list").evaluate((el) => { el.style.minHeight = "2000px"; });
    await page.getByRole("button", { name: "Attendance target 70%. Change", exact: true }).click();
    const options = page.getByRole("radiogroup", { name: "Attendance target", exact: true });
    await options.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished));
    });
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 500 }] });
    for (let y = 460; y >= 180; y -= 40) {
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 200, y }] });
      await page.waitForTimeout(20);
    }
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(options).toHaveCount(0);
    // Let the dismissal, history traversal and touch momentum finish.
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(200);
  });

  test("closes after selection with reduced motion and can be reused", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [from, to] of [[70, 90], [90, 80]]) {
      await page.getByRole("button", { name: `Attendance target ${from}%. Change`, exact: true }).click();
      await page.getByRole("radiogroup", { name: "Attendance target", exact: true }).getByRole("radio", { name: `${to}%`, exact: true }).click();
      await expect(page.getByRole("button", { name: `Attendance target ${to}%. Change`, exact: true })).toBeVisible();
    }
  });

  test("dismisses without changing the target on Escape or outside tap", async ({ page }) => {
    const trigger = page.getByRole("button", { name: "Attendance target 70%. Change", exact: true });
    await trigger.click();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeVisible();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.getByRole("heading", { name: "Attendance", exact: true }).click();
    await expect(trigger).toBeVisible();
    await trigger.click();
    await page.goBack();
    await expect(trigger).toBeVisible();
    await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
  });

  test("reserves space for choices beside filters without showing a semester picker", async ({ page }) => {
    await page.evaluate((session) => {
      const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
      const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
      entry.data.rows[0].Ppercentage = 60;
      entry.data.semesters.push({ registrationid: "sem2", registrationcode: "2026EVENSEM" });
      localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
      window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
    }, SESSION);
    await expect(page.getByRole("tablist", { name: "Filter subjects" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Select semester" })).toHaveCount(0);
    await page.getByRole("button", { name: "Attendance target 70%. Change", exact: true }).click();
    for (const width of [320, 393, 1000]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.locator(".page-toolbar").evaluate((el) => {
        const choices = el.querySelector(".target-fab-options").getBoundingClientRect();
        return [...el.querySelectorAll(".att-filter")].every((control) => {
          const box = control.getBoundingClientRect();
          return choices.right <= box.left || choices.left >= box.right || choices.bottom <= box.top || choices.top >= box.bottom;
        }) && document.documentElement.scrollWidth <= window.innerWidth;
      })).toBe(true);
    }
  });

  test("rapid selections keep the last choice and leave no delayed close behind", async ({ page }) => {
    const trigger = page.getByRole("button", { name: "Attendance target 70%. Change", exact: true });
    await trigger.click();
    const choices = page.getByRole("radiogroup", { name: "Attendance target", exact: true });
    await choices.evaluate((el) => {
      el.querySelectorAll("button")[2].click();
      el.querySelectorAll("button")[1].click();
    });
    const updated = page.getByRole("button", { name: "Attendance target 80%. Change", exact: true });
    await expect(updated).toBeVisible();
    await expect(updated).toBeFocused();
    await updated.click();
    await expect(choices.getByRole("radio", { name: "80%", exact: true })).toBeChecked();
    await page.waitForTimeout(600);
    await expect(choices).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(updated).toBeVisible();
  });
});

test("More saves the default target across reloads and calculator overrides", async ({ page }) => {
  const calculator = page.getByRole("radiogroup", { name: "Target percentage", exact: true });
  await expect(calculator.getByRole("radio", { name: "70%", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  for (const target of [80, 90, 70]) {
    await page.goto("/#more");
    const preference = page.getByRole("radiogroup", { name: "Default attendance target", exact: true });
    await preference.getByRole("radio", { name: `${target}%`, exact: true }).click();
    await page.reload();
    await expect(preference.getByRole("radio", { name: `${target}%`, exact: true })).toBeChecked();
    await page.goto("/#attendance");
    await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
    await expect(calculator.getByRole("radio", { name: `${target}%`, exact: true })).toBeChecked();
    await calculator.getByRole("radio", { name: `${target === 70 ? 90 : 70}%`, exact: true }).click();
    await page.getByRole("button", { name: "Close subject details" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
    await expect(calculator.getByRole("radio", { name: `${target}%`, exact: true })).toBeChecked();
    await page.getByRole("button", { name: "Close subject details" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("More edits the three attendance target choices across reloads and attendance views", async ({ page }) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.goto("/#more");
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole("button", { name: "Edit target choices", exact: true }).click();
  await page.getByRole("textbox", { name: "Target choice 1", exact: true }).fill("60");
  await page.getByRole("textbox", { name: "Target choice 2", exact: true }).fill("60");
  await page.getByRole("button", { name: "Save target choices", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("unique");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("textbox", { name: "Target choice 1", exact: true }).fill("50");
  await page.getByRole("textbox", { name: "Target choice 2", exact: true }).fill("60");
  await page.getByRole("textbox", { name: "Target choice 3", exact: true }).fill("80");
  await page.getByRole("button", { name: "Save target choices", exact: true }).click();

  const preference = page.getByRole("radiogroup", { name: "Default attendance target", exact: true });
  for (const t of [50, 60, 80]) {
    await expect(preference.getByRole("radio", { name: `${t}%`, exact: true })).toBeVisible();
  }
  await expect(preference.getByRole("radio", { name: "50%", exact: true })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.reload();
  await expect(preference.getByRole("radio", { name: "50%", exact: true })).toBeChecked();

  await page.goto("/#attendance");
  await page.getByRole("button", { name: "Attendance target 50%. Change", exact: true }).click();
  const fabOptions = page.getByRole("radiogroup", { name: "Attendance target", exact: true });
  await expect(fabOptions.getByRole("radio", { name: "60%", exact: true })).toBeVisible();
  await fabOptions.getByRole("radio", { name: "60%", exact: true }).click();

  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  const calculator = page.getByRole("radiogroup", { name: "Target percentage", exact: true });
  await expect(calculator.getByRole("radio", { name: "50%", exact: true })).toBeVisible();
  await expect(calculator.getByRole("radio", { name: "60%", exact: true })).toBeChecked();
});

test("Discreet mode neutralizes attendance overview, advice and class history", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Close subject details" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("switch", { name: "Discreet mode" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Attendance/ }).click();
  const percentage = page.locator(".att-row-pct");
  const originalPercentage = await percentage.textContent();
  const textColor = await page.locator("body").evaluate((el) => getComputedStyle(el).color);
  await expect(percentage).toHaveCSS("color", textColor);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect(page.locator(".att-sheet-score")).toHaveCSS("color", textColor);
  const neutralText = await page.locator(".att-sheet-ratio-label").evaluate((el) => getComputedStyle(el).color);
  await expect(page.locator(".att-advice-inline.bunk").first()).toHaveCSS("color", neutralText);
  await expect(page.locator(".log-badge.present").first()).toHaveCSS("color", neutralText);
  await expect(page.locator(".log-badge.present").first()).toHaveText("Present");
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(percentage).toHaveText(originalPercentage);
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("switch", { name: "Discreet mode" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: /^Attendance/ }).click();
  expect(await percentage.evaluate((el) => getComputedStyle(el).color)).not.toBe(textColor);
});

test("short pulls and cancelled drags return to position; long pulls dismiss", async ({ page }) => {
  await pull(page, 20, { slow: true });
  await expect.poll(() => page.getByRole("dialog").evaluate((el) => getComputedStyle(el).translate)).toBe("0px");
  await pull(page, 60, { cancel: true });
  await expect.poll(() => page.getByRole("dialog").evaluate((el) => getComputedStyle(el).translate)).toBe("0px");
  await pull(page, 120);
  await expect(page.getByRole("dialog")).toHaveCount(0);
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

for (const addTutorial of [false, true]) {
test(`${addTutorial ? "adding a tutorial" : "changed overview"} keeps saved history and calculator visible during a failed update`, async ({ page }) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/**/getstudentsubjectpersentage", async (route) => {
    await gate;
    await route.fulfill({ status: 503, body: "Unavailable" });
  });
  await page.evaluate(({ session, addTutorial }) => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.data.rows[0].Ppercentage = 90;
    if (addTutorial) {
      const row = entry.data.rows[0];
      delete row.Psubjectcomponentid;
      delete row.Ppercentage;
      Object.assign(row, { Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "new-tutorial", LTpercentage: 90 });
      const subjectKey = ["att.subject", session.username, session.instituteid, "sem1", "subject1"].map(encodeURIComponent).join(":");
      const saved = JSON.parse(localStorage.getItem(`juet.cache.${subjectKey}`));
      saved.data = { L: saved.data.P };
      localStorage.setItem(`juet.cache.${subjectKey}`, JSON.stringify(saved));
    }
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, { session: SESSION, addTutorial });
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  const dialog = page.getByRole("dialog");
  try {
    await expect(dialog.getByRole("button", { name: "All (28)", exact: true })).toBeVisible();
    await expect(dialog.getByRole("radiogroup", { name: "Target percentage", exact: true })).toBeVisible();
    await expect(dialog.locator(".att-sheet-score")).toHaveText("90.0%");
    await expect(dialog.locator(".att-sheet-ratio-val")).toHaveText("28 / 28");
  } finally {
    release();
  }
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "All (28)", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "What-if calculator", exact: true })).toBeVisible();
  await expect(dialog.locator(".att-sheet-ratio-val")).toHaveText("28 / 28");
});
}

test("yesterday's overview failing does not block an uncached subject", async ({ page }) => {
  await page.addInitScript((session) => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.updatedAt = Date.now() - 86400000;
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    const subject = ["att.subject", session.username, session.instituteid, "sem1", "subject1"].map(encodeURIComponent).join(":");
    localStorage.removeItem(`juet.cache.${subject}`);
  }, SESSION);
  await page.route("**/api/**/getstudentattendancedetail", (route) => route.fulfill({ status: 503, body: "Unavailable" }));
  await page.route("**/api/**/getstudentsubjectpersentage", (route) => route.fulfill({ json: {
    status: { responseStatus: "Success" }, response: { student_attdsummarylist: [{ datetime: "28/10/2026 09:00 AM", present: "Y" }] },
  } }));
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "All (1)", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Loading class breakdown…", { exact: true })).toHaveCount(0);
});

test("a timed-out read releases shared work so reopening can retry without losing saved history", async ({ page }) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.clock.install();
  let calls = 0, release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/**/getstudentsubjectpersentage", async (route) => {
    calls++;
    if (calls === 1) await gate;
    await route.fulfill({ json: { status: { responseStatus: "Success" }, response: {
      student_attdsummarylist: Array.from({ length: 30 }, (_, i) => ({ present: i < 27 ? "Y" : "N", datetime: "28/10/2026 09:00 AM" })),
    } } });
  });
  await page.evaluate((session) => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.data.rows[0].Ppercentage = 90;
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, SESSION);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect.poll(() => calls).toBe(1);
  try {
    await page.clock.fastForward(60_001);
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("too long");
    await expect(page.getByRole("dialog").getByRole("button", { name: "All (28)", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Close subject details" }).click();
    await page.clock.runFor(250);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "All (30)", exact: true })).toBeVisible();
    expect(calls).toBe(2);
  } finally {
    release();
  }
});

test("session recovery is visible and its failure preserves saved history with a retry", async ({ page }) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/**/getstudentsubjectpersentage", (route) => route.fulfill({ status: 401, body: "" }));
  await page.route("**/api/token/refreshTokenRequest", async (route) => {
    await gate;
    await route.fulfill({ status: 401, body: "" });
  });
  await page.evaluate((session) => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.data.rows[0].Ppercentage = 90;
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, SESSION);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  const dialog = page.getByRole("dialog");
  try {
    await expect(dialog.getByRole("status")).toHaveText("Reconnecting to JUET's portal…");
    await expect(dialog.getByRole("button", { name: "All (28)", exact: true })).toBeVisible();
  } finally {
    release();
  }
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "All (28)", exact: true })).toBeVisible();
});

test("a newer overview arriving during a breakdown read gets its own revalidation", async ({ page }) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  let calls = 0, release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/**/getstudentsubjectpersentage", async (route) => {
    calls++;
    if (calls === 1) await gate;
    await route.fulfill({ json: { response: {
      student_attdsummarylist: Array.from({ length: calls === 1 ? 30 : 32 }, (_, i) => ({
        present: calls === 1 ? (i < 27 ? "Y" : "N") : (i < 24 ? "Y" : "N"),
        datetime: "28/10/2026 09:00 AM",
      })),
    } } });
  });
  const update = (percentage) => page.evaluate(({ session, percentage }) => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.data.rows[0].Ppercentage = percentage;
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, { session: SESSION, percentage });
  await update(90);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect.poll(() => calls).toBe(1);
  await update(75);
  release();
  await expect(page.getByRole("dialog").getByRole("button", { name: "All (32)", exact: true })).toBeVisible();
  expect(calls).toBe(2);
});

test("a normal 25-second portal response shows progress and succeeds on its first attempt", async ({ page }, testInfo) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.clock.install();
  let release, calls = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/**/getstudentsubjectpersentage", async (route) => {
    calls++;
    await gate;
    await route.fulfill({ json: { response: { student_attdsummarylist: [
      { datetime: "28/10/2026 09:00 AM", present: "Y" },
    ] } } });
  });
  await page.evaluate((session) => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.data.rows[0] = { ...entry.data.rows[0], totalclass: 1, totalpresent: 1, Ptotalclass: 1, Ptotalpresent: 1, Ppercentage: 100 };
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, SESSION);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect.poll(() => calls).toBe(1);
  const dialog = page.getByRole("dialog");
  try {
    await expect(dialog.getByRole("status")).toHaveText("Updating breakdown…");
    await page.clock.runFor(100);
    await page.clock.fastForward(8_001);
    await expect(dialog.getByRole("status")).toContainText("Just wait, JUET's server is responding really slow.");
    await expect(dialog.getByRole("button", { name: "All (28)", exact: true })).toBeVisible();
    for (const [name, width, height] of [["mobile", 412, 839], ["desktop", 1280, 900]]) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: testInfo.outputPath(`slow-portal-${name}.png`), animations: "disabled" });
    }
    await page.clock.fastForward(17_000);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(dialog.getByRole("button", { name: "All (1)", exact: true })).toBeVisible();
  await expect(dialog.getByRole("status")).toHaveCount(0);
  expect(calls).toBe(1);
});

test("retrying a failed tutorial preserves saved history and reuses its successful lecture", async ({ page }) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  let lectureReads = 0, tutorialReads = 0, releaseTutorial;
  const firstTutorial = new Promise((resolve) => { releaseTutorial = resolve; });
  const record = (present) => ({ present, datetime: "28/10/2026 09:00 AM" });
  await page.route("**/api/**/getstudentsubjectpersentage", async (route) => {
    const payload = JSON.parse(route.request().postData());
    const lecture = payload.cmpidkey[0].subjectcomponentid === "lecture";
    if (lecture) lectureReads++;
    else tutorialReads++;
    if (!lecture && tutorialReads === 1) {
      await firstTutorial;
      return route.fulfill({ status: 503, body: "Unavailable" });
    }
    await route.fulfill({ json: { response: { student_attdsummarylist: lecture
      ? [record("Y"), record("Y"), record("Y")] : [record("N")] } } });
  });
  await page.evaluate((session) => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.data.rows[0] = { subjectid: "subject1", subjectcode: "TEST SUBJECT(CS101)",
      Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "tutorial", LTpercentage: 75 };
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    const detailKey = ["att.subject", session.username, session.instituteid, "sem1", "subject1"].map(encodeURIComponent).join(":");
    const component = { student_attdsummarylist: [{ present: "Y", datetime: "27/10/2026 09:00 AM" }] };
    localStorage.setItem(`juet.cache.${detailKey}`, JSON.stringify({ data: { L: component, T: component }, updatedAt: Date.now(), checksum: "old" }));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, SESSION);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("status")).toHaveText("Updating breakdown…");
  releaseTutorial();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "All (2)", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "All (4)", exact: true })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(lectureReads).toBe(1);
  expect(tutorialReads).toBe(2);
});

test("a cold history shows its completed lecture while the tutorial is still loading", async ({ page }) => {
  const renderLoops = [];
  page.on("console", message => {
    if (/Maximum update depth/.test(message.text())) renderLoops.push(message.text());
  });
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  let releaseTutorial;
  const tutorial = new Promise(resolve => { releaseTutorial = resolve; });
  const reads = [];
  await page.route("**/api/**/getstudentsubjectpersentage", async route => {
    const payload = JSON.parse(route.request().postData());
    const component = payload.cmpidkey[0].subjectcomponentid;
    reads.push(component);
    if (component === "tutorial") await tutorial;
    await route.fulfill({ json: { response: { summary: [{ present: component === "lecture" ? "Y" : "N", datetime: "28/10/2026 09:00 AM" }] } } });
  });
  await page.evaluate(session => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.data.rows[0] = { subjectid: "subject1", subjectcode: "TEST SUBJECT(CS101)",
      Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "tutorial", LTpercentage: 75 };
    const subjectKey = ["att.subject", session.username, session.instituteid, "sem1", "subject1"].map(encodeURIComponent).join(":");
    localStorage.removeItem(`juet.cache.${subjectKey}`);
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, SESSION);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  const dialog = page.getByRole("dialog");
  try {
    await expect(dialog.getByRole("button", { name: "All (1)", exact: true })).toBeVisible();
    await expect(dialog.getByRole("status")).toHaveText("Updating breakdown…");
    expect(reads.sort()).toEqual(["lecture", "tutorial"]);
    await page.evaluate(() => new Promise(resolve => {
      let frames = 0;
      const frame = () => ++frames === 15 ? resolve() : requestAnimationFrame(frame);
      requestAnimationFrame(frame);
    }));
    expect(renderLoops).toEqual([]);
  } finally { releaseTutorial(); }
  await expect(dialog.getByRole("button", { name: "All (2)", exact: true })).toBeVisible();
  await expect(dialog.getByRole("status")).toHaveCount(0);
});

test("subjects with no attendance cache the portal's empty result on demand without a page error", async ({ page }) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  let reads = 0;
  await page.route("**/api/**/getstudentsubjectpersentage", route => {
    reads++;
    return route.fulfill({ status: 404, json: { status: { responseStatus: "Failure", errors: ["NO Attendance Found"] } } });
  });
  await page.evaluate(session => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.data.rows.push(
      { subjectid: "minor", subjectcode: "MINOR PROJECT-1(CS211)", Lsubjectcomponentid: "minor", Lpercentage: 0 },
      { subjectid: "internship", subjectcode: "SUMMER INTERNSHIP(CS003)", Psubjectcomponentid: "internship", Ppercentage: 0 },
    );
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, SESSION);
  await expect(page.getByRole("button", { name: /^Minor Project-1,/ })).toBeVisible();
  // Proxy mode must not fan out background detail requests before the user taps a subject.
  expect(reads).toBe(0);
  await expect(page.getByRole("alert")).toHaveCount(0);

  for (const [index, name] of ["Minor Project-1", "Summer Internship"].entries()) {
    await page.getByRole("button", { name: new RegExp(`^${name},`) }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("No attendance recorded for this subject.", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await page.getByRole("button", { name: "Close subject details" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: new RegExp(`^${name},`) })).toContainText("No attendance recorded");
    expect(reads).toBe(index + 1);
  }
  // Reopening a cached empty subject does not trigger another read.
  await page.getByRole("button", { name: /^Minor Project-1,/ }).click();
  await expect(page.getByRole("dialog").getByText("No attendance recorded for this subject.", { exact: true })).toBeVisible();
  expect(reads).toBe(2);
});

test("proxy mode skips background caching for other subjects and fetches them on demand", async ({ page }) => {
  let releaseFirst;
  const first = new Promise(resolve => { releaseFirst = resolve; });
  const reads = [];
  await page.route("**/api/**/getstudentsubjectpersentage", async route => {
    const payload = JSON.parse(route.request().postData());
    reads.push(payload.subjectid);
    if (payload.subjectid === "subject1") await first;
    await route.fulfill({ json: { response: { summary: [{ present: "Y", datetime: "28/10/2026 09:00 AM" }] } } });
  });
  await page.evaluate(session => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.data.rows[0] = { ...entry.data.rows[0], totalclass: 1, totalpresent: 1, Ptotalclass: 1, Ptotalpresent: 1, Ppercentage: 100 };
    entry.data.rows.push({ subjectid: "subject2", subjectcode: "SECOND SUBJECT(CS102)", Psubjectcomponentid: "p2", Ppercentage: 100 });
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, SESSION);
  const dialog = page.getByRole("dialog");
  try {
    await expect.poll(() => reads).toEqual(["subject1"]);
    await expect(dialog.getByRole("button", { name: "All (28)", exact: true })).toBeVisible();
  } finally { releaseFirst(); }
  await expect(dialog.getByRole("button", { name: "All (1)", exact: true })).toBeVisible();
  await expect(dialog).toBeVisible();
  // Give any unintended background sync a chance to fire; proxy mode must stay at ["subject1"].
  await page.waitForTimeout(150);
  expect(reads).toEqual(["subject1"]);
  expect(await page.evaluate(session => {
    const key = ["att.subject", session.username, session.instituteid, "sem1", "subject2"].map(encodeURIComponent).join(":");
    return localStorage.getItem(`juet.cache.${key}`);
  }, SESSION)).toBeNull();

  // Tapping subject2 fetches and caches it on demand.
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: /Second Subject, .*attendance/i }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "All (1)", exact: true })).toBeVisible();
  expect(reads).toEqual(["subject1", "subject2"]);
  await expect.poll(() => page.evaluate(session => {
    const key = ["att.subject", session.username, session.instituteid, "sem1", "subject2"].map(encodeURIComponent).join(":");
    return Boolean(JSON.parse(localStorage.getItem(`juet.cache.${key}`))?.checksum);
  }, SESSION)).toBe(true);
});

test("what-if calculator syncs with absent rows, uses consistent base math, and resets cleanly", async ({ page }) => {
  const dialog = page.getByRole("dialog");

  // With 0 absents (28 / 28), Wrongly absent is hidden and absent rows do not exist
  await expect(dialog.getByText("overall attendance")).toHaveCount(0);
  await expect(dialog.locator(".att-sheet-ratio-label")).toHaveText("attended");
  await dialog.getByRole("button", { name: "What-if calculator", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Increase Present", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Increase Absent", exact: true })).toBeVisible();
  await expect(dialog.getByText("Leave", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Wrongly absent", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Projected:", { exact: true })).toHaveCount(0);

  // Close and reopen with 20 / 28 (8 absents)
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(dialog).toHaveCount(0);

  const updatedChecksum = computeSubjectRowChecksum({
    subjectid: "subject1",
    subjectcode: "TEST SUBJECT(CS101)",
    Psubjectcomponentid: "p1",
    Ppercentage: 71.4,
  });
  await page.evaluate(({ session, updatedChecksum }) => {
    const initKey = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const initEntry = JSON.parse(localStorage.getItem(`juet.cache.${initKey}`));
    initEntry.data.rows[0].Ppercentage = 71.4;
    localStorage.setItem(`juet.cache.${initKey}`, JSON.stringify(initEntry));
    const subKey = ["att.subject", session.username, session.instituteid, "sem1", "subject1"].map(encodeURIComponent).join(":");
    const subEntry = JSON.parse(localStorage.getItem(`juet.cache.${subKey}`));
    subEntry.checksum = updatedChecksum;
    subEntry.data = {
      P: {
        student_attdsummarylist: Array.from({ length: 28 }, (_, i) => ({
          datetime: `${String(i + 1).padStart(2, "0")}/10/2026 09:00 AM`,
          present: i < 20 ? "Y" : "N",
        })),
      },
    };
    localStorage.setItem(`juet.cache.${subKey}`, JSON.stringify(subEntry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key: initKey } }));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key: subKey } }));
  }, { session: SESSION, updatedChecksum });

  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect(dialog.locator(".att-sheet-score")).toHaveText("71.4%");
  await expect(dialog.locator(".att-sheet-ratio-val")).toHaveText("20 / 28");
  await expect(dialog.locator(".att-sheet-ratio-label")).toHaveText("attended");
  await expect(dialog.locator(".att-advice-inline")).toHaveText("Cannot bunk more");

  // Switch target to 80% -> "Attend 12 more" (no "class"/"classes")
  await dialog.getByRole("radiogroup", { name: "Target percentage", exact: true }).getByRole("radio", { name: "80%", exact: true }).click();
  await expect(dialog.locator(".att-advice-inline")).toHaveText("Attend 12 more");

  // Collapsed absent rows are NOT tappable
  await expect(dialog.locator(".att-log-row.is-interactive")).toHaveCount(0);
  await expect(dialog.locator(".att-log-toggle")).toHaveCount(0);

  // Expand calculator -> Wrongly absent shows 0 / 8 limit, decrement buttons are aria-disabled at 0, absent rows become tappable
  await dialog.getByRole("button", { name: "What-if calculator", exact: true }).click();
  await expect(dialog.getByText("Wrongly absent", { exact: true })).toBeVisible();
  await expect(dialog.locator(".att-stepper-row-val")).toHaveText("0 / 8");
  await expect(dialog.getByRole("button", { name: "Decrease Present", exact: true })).toHaveAttribute("aria-disabled", "true");
  await expect(dialog.getByRole("button", { name: "Decrease Absent", exact: true })).toHaveAttribute("aria-disabled", "true");
  await expect(dialog.getByRole("button", { name: "Decrease Wrongly absent", exact: true })).toHaveAttribute("aria-disabled", "true");
  await expect(dialog.locator(".att-log-row.is-interactive")).toHaveCount(8);

  // Filter to Absent (8), tap the oldest absent row (last in newest-first list)
  await dialog.getByRole("button", { name: "Absent (8)", exact: true }).click();
  const absentButtons = dialog.locator(".att-log-toggle");
  await expect(absentButtons).toHaveCount(8);
  await absentButtons.last().click();
  await expect(absentButtons.last().locator(".log-badge.edited")).toHaveText("Edited");
  await expect(dialog.locator(".att-stepper-row-val")).toHaveText("1 / 8");
  await expect(dialog.getByRole("button", { name: "Decrease Wrongly absent", exact: true })).toHaveAttribute("aria-disabled", "false");
  // Filter count stays bound to real portal data and edited row stays in place
  await expect(dialog.getByRole("button", { name: "Absent (8)", exact: true })).toBeVisible();
  await expect(dialog.locator(".att-log-row")).toHaveCount(8);

  // Press + on Wrongly absent -> flips newest unflipped absent row (index 0)
  await dialog.getByRole("button", { name: "Increase Wrongly absent", exact: true }).click();
  await expect(absentButtons.first().locator(".log-badge.edited")).toHaveText("Edited");
  await expect(dialog.locator(".att-stepper-row-val")).toHaveText("2 / 8");
  // Press - on Wrongly absent -> un-flips most recently flipped row (index 0), leaving last row edited
  await dialog.getByRole("button", { name: "Decrease Wrongly absent", exact: true }).click();
  await expect(absentButtons.first().locator(".log-badge.absent")).toHaveText("Absent");
  await expect(absentButtons.last().locator(".log-badge.edited")).toHaveText("Edited");
  await expect(dialog.locator(".att-stepper-row-val")).toHaveText("1 / 8");

  // Add +2 Present and +1 Absent (and confirm their decrement buttons become enabled when > 0)
  await dialog.getByRole("button", { name: "Increase Present", exact: true }).click();
  await dialog.getByRole("button", { name: "Increase Present", exact: true }).click();
  await dialog.getByRole("button", { name: "Increase Absent", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Decrease Present", exact: true })).toHaveAttribute("aria-disabled", "false");
  await expect(dialog.getByRole("button", { name: "Decrease Absent", exact: true })).toHaveAttribute("aria-disabled", "false");

  // Hero shows 74.2%, 23 / 31 attended · was 71.4%, Reset in top-right, live advice
  await expect(dialog.locator(".att-sheet-score")).toHaveText("74.2%");
  await expect(dialog.locator(".att-sheet-ratio-val")).toHaveText("23 / 31");
  await expect(dialog.locator(".att-sheet-ratio-label")).toHaveText("attended");
  await expect(dialog.locator(".att-sheet-score-orig")).toHaveText("· was 71.4%");
  await expect(dialog.locator(".att-advice-inline")).toHaveText("Attend 9 more");
  await expect(dialog.getByRole("button", { name: "Reset what-if simulation", exact: true })).toBeVisible();

  // Collapsing keeps simulation live, shows "+2 · −1 · 1 edited" next to chevron, keeps Edited badge non-tappable
  await dialog.getByRole("button", { name: /What-if calculator/ }).click();
  await expect(dialog.locator(".att-sim-summary")).toHaveText("+2 · \u22121 · 1 edited");
  await expect(dialog.locator(".att-sheet-score")).toHaveText("74.2%");
  await expect(dialog.locator(".att-log-row.is-interactive")).toHaveCount(0);
  await expect(dialog.locator(".att-log-row .log-badge.edited")).toHaveText("Edited");

  // Reset restores actual numbers while keeping chosen 80% target untouched
  await dialog.getByRole("button", { name: "Reset what-if simulation", exact: true }).click();
  await expect(dialog.locator(".att-sheet-score-orig")).toHaveCount(0);
  await expect(dialog.locator(".att-sheet-score")).toHaveText("71.4%");
  await expect(dialog.locator(".att-sheet-ratio-val")).toHaveText("20 / 28");
  await expect(dialog.getByRole("radiogroup", { name: "Target percentage", exact: true }).getByRole("radio", { name: "80%", exact: true })).toBeChecked();
  await expect(dialog.locator(".att-advice-inline")).toHaveText("Attend 12 more");

  // Re-simulate, close sheet, and reopen -> resets back to actual attendance
  await dialog.getByRole("button", { name: "What-if calculator", exact: true }).click();
  await dialog.getByRole("button", { name: "Increase Present", exact: true }).click();
  await expect(dialog.locator(".att-sheet-score")).toHaveText("72.4%");
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect(dialog.locator(".att-sheet-score")).toHaveText("71.4%");
  await expect(dialog.locator(".att-sheet-ratio-val")).toHaveText("20 / 28");
  await expect(dialog.locator(".att-sheet-score-orig")).toHaveCount(0);
});

test("saved breakdown simulation derives its baseline percentage from log counts without jumping", async ({ page }) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.route("**/api/**/getstudentsubjectpersentage", () => {});
  await page.evaluate((session) => {
    const initKey = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const initEntry = JSON.parse(localStorage.getItem(`juet.cache.${initKey}`));
    initEntry.data.rows[0].Ppercentage = 91.1;
    localStorage.setItem(`juet.cache.${initKey}`, JSON.stringify(initEntry));
    const subKey = ["att.subject", session.username, session.instituteid, "sem1", "subject1"].map(encodeURIComponent).join(":");
    const subEntry = JSON.parse(localStorage.getItem(`juet.cache.${subKey}`));
    subEntry.data = {
      P: {
        student_attdsummarylist: Array.from({ length: 40 }, (_, i) => ({
          datetime: `${String((i % 28) + 1).padStart(2, "0")}/10/2026 09:00 AM`,
          present: i < 37 ? "Y" : "N",
        })),
      },
    };
    localStorage.setItem(`juet.cache.${subKey}`, JSON.stringify(subEntry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key: initKey } }));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key: subKey } }));
  }, SESSION);

  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".att-sheet-score")).toHaveText("91.1%");
  await expect(dialog.locator(".att-sheet-ratio-val")).toHaveText("37 / 40");

  await dialog.getByRole("button", { name: "What-if calculator", exact: true }).click();
  await dialog.getByRole("button", { name: "Increase Present", exact: true }).click();
  await expect(dialog.locator(".att-sheet-score")).toHaveText("92.7%");
  await expect(dialog.locator(".att-sheet-ratio-val")).toHaveText("38 / 41");
  await expect(dialog.locator(".att-sheet-score-orig")).toHaveText("· was 92.5%");
});

test("updating breakdown shows animated status and a single class skeleton above saved classes in dark mode, filter switches, and reduced motion", async ({ page }) => {
  await page.getByRole("button", { name: "Close subject details" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/**/getstudentsubjectpersentage", async (route) => {
    await gate;
    const updated = Array.from({ length: 29 }, (_, i) => ({
      datetime: `${String(29 - i).padStart(2, "0")}/10/2026 09:00 AM`,
      present: i === 2 ? "N" : "Y",
    }));
    await route.fulfill({ json: { response: { student_attdsummarylist: updated } } });
  });

  await page.evaluate((session) => {
    document.documentElement.setAttribute("data-theme", "dark");
    const initKey = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const initEntry = JSON.parse(localStorage.getItem(`juet.cache.${initKey}`));
    initEntry.data.rows[0] = {
      ...initEntry.data.rows[0],
      totalclass: 29,
      totalpresent: 28,
      Ptotalclass: 29,
      Ptotalpresent: 28,
      Ppercentage: 96.6,
    };
    localStorage.setItem(`juet.cache.${initKey}`, JSON.stringify(initEntry));
    const subKey = ["att.subject", session.username, session.instituteid, "sem1", "subject1"].map(encodeURIComponent).join(":");
    const subEntry = JSON.parse(localStorage.getItem(`juet.cache.${subKey}`));
    subEntry.data = {
      P: {
        student_attdsummarylist: Array.from({ length: 28 }, (_, i) => ({
          datetime: `${String(28 - i).padStart(2, "0")}/10/2026 09:00 AM`,
          present: i === 1 ? "N" : "Y",
        })),
      },
    };
    localStorage.setItem(`juet.cache.${subKey}`, JSON.stringify(subEntry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key: initKey } }));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key: subKey } }));
  }, SESSION);

  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  const dialog = page.getByRole("dialog");

  try {
    const status = dialog.getByRole("status");
    await expect(status).toHaveText("Updating breakdown…");
    await expect(dialog.locator(".att-status-spinner")).toBeVisible();
    await expect(dialog.locator(".att-log-skeleton-row")).toHaveCount(1);
    await expect(dialog.locator(".att-log-row")).toHaveCount(28);
    expect(await dialog.locator(".att-log-list").evaluate((el) => (
      el.firstElementChild?.classList.contains("att-log-skeleton-row") &&
      el.children[1]?.classList.contains("att-log-row")
    ))).toBe(true);

    // Switching to Absent or Present keeps status alive without inserting a fake skeleton row
    await dialog.getByRole("button", { name: "Absent (1)", exact: true }).click();
    await expect(status).toHaveText("Updating breakdown…");
    await expect(dialog.locator(".att-log-skeleton-row")).toHaveCount(0);
    await expect(dialog.locator(".att-log-row")).toHaveCount(1);

    await dialog.getByRole("button", { name: "Present (27)", exact: true }).click();
    await expect(status).toHaveText("Updating breakdown…");
    await expect(dialog.locator(".att-log-skeleton-row")).toHaveCount(0);
    await expect(dialog.locator(".att-log-row")).toHaveCount(27);

    await dialog.getByRole("button", { name: "All (28)", exact: true }).click();
    await expect(dialog.locator(".att-log-skeleton-row")).toHaveCount(1);

    // Reduced motion disables continuous spin/shimmer animations while keeping status & skeleton visible
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(status).toBeVisible();
    await expect(dialog.locator(".att-log-skeleton-row")).toBeVisible();
    expect(await dialog.locator(".att-status-spinner").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
  } finally {
    release();
  }

  await expect(dialog.getByRole("status")).toHaveCount(0);
  await expect(dialog.locator(".att-log-skeleton-row")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "All (29)", exact: true })).toBeVisible();
  await expect(dialog.locator(".att-log-row")).toHaveCount(29);
  await expect(dialog.locator(".att-log-row").first()).toContainText("29 Oct, 9:00 AM");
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
