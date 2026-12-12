import { test, expect } from "@playwright/test";
import { computeSubjectRowChecksum } from "../../src/lib/portalSchedule.ts";
import { SESSION } from "./helpers.js";
import { openAttendanceSheet } from "./openAttendanceSheet.js";

test.beforeEach(openAttendanceSheet);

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
