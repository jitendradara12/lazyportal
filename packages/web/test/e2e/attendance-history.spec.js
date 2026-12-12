import { test, expect } from "@playwright/test";
import { SESSION } from "./helpers.js";
import { openAttendanceSheet } from "./openAttendanceSheet.js";

test.beforeEach(openAttendanceSheet);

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
