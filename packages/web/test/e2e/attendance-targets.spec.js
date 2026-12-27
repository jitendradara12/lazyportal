import { test, expect } from "@playwright/test";
import { SESSION } from "./helpers.js";
import { openAttendanceSheet } from "./openAttendanceSheet.js";

test.beforeEach(openAttendanceSheet);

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

  test("reduced motion hands a single outside tap to the destination", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const trigger = page.getByRole("button", { name: "Attendance target 70%. Change" });
    const dialog = page.getByRole("dialog");
    await trigger.click();
    await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
    await expect(dialog).toBeVisible();
    await expect(trigger).toBeVisible();
    await dialog.getByRole("button", { name: "Close subject details" }).click();
    await expect(dialog).toHaveCount(0);
    await trigger.click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More" }).tap();
    await expect(page.getByRole("heading", { name: "More", exact: true })).toBeVisible();
    await page.goBack();
    await expect(trigger).toBeVisible();
  });

  test("Back closes the calendar menu before returning to Attendance after a target picker tap", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-10-25T12:00:00+05:30"));
    await page.getByRole("button", { name: /Attendance target .*Change/ }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Calendar" }).tap();
    const add = page.getByRole("button", { name: "Add Deepawali break to calendar" });
    await add.click();
    await expect(add).toHaveAttribute("aria-expanded", "true");
    await page.goBack();
    await expect(add).toBeFocused();
    await expect(page).toHaveURL(/#calendar$/);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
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
    await page.setViewportSize({ width: 393, height: 900 });
    const list = page.getByRole("region", { name: "Subject list" });
    const before = await list.boundingBox();
    await page.getByRole("button", { name: "Attendance target 70%. Change", exact: true }).click();
    await expect(page.getByRole("radiogroup", { name: "Attendance target" })).toBeVisible();
    expect((await list.boundingBox()).y).toBe(before.y);
    for (const width of [320, 360, 393, 1000]) {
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

  test("arrow keys move the checked target and focus together", async ({ page }) => {
    await page.getByRole("button", { name: "Attendance target 70%. Change" }).click();
    const last = page.getByRole("radio", { name: "90%" });
    await page.keyboard.press("ArrowLeft");
    await expect(last).toBeFocused();
    await expect(last).toBeChecked();
    await page.keyboard.press("ArrowDown");
    const first = page.getByRole("radio", { name: "70%" });
    await expect(first).toBeFocused();
    await expect(first).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Attendance target 70%. Change" })).toBeFocused();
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
