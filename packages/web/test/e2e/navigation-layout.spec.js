import { test, expect } from "@playwright/test";
import { openApp } from "./helpers.js";

for (const [label, title, module] of [
  ["More", "More", "MorePage"],
  ["Calendar", "Academic calendar", "AcademicCalendarPage"],
]) {
  test(`small phone navigation fits and keeps the ${label} title in place during a slow import`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route(`**/src/pages/${module}.tsx*`, async route => {
      await pending;
      await route.continue();
    });
    const heading = page.locator(".tab-panel:visible .app-bar-title");
    let before;
    try {
      await openApp(page, { dashboard: true });
      const nav = page.getByRole("navigation", { name: "Main" });
      await expect(nav).toBeVisible();
      const fits = await nav.locator("button").evaluateAll(buttons => buttons.map(button => {
        const box = button.getBoundingClientRect();
        const text = button.querySelector(".nav-label").getBoundingClientRect();
        return box.width >= 48 && box.height >= 48 && text.left >= box.left - 1 && text.right <= box.right + 1;
      }));
      expect(fits).toEqual([true, true, true, true, true]);
      await nav.getByText(label).click();
      await expect(page.getByText(`Loading ${title}…`)).toBeAttached();
      before = await heading.boundingBox();
    } finally {
      release();
    }
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    const after = await heading.boundingBox();
    expect(after.y).toBeCloseTo(before.y, 0);
    expect(after.x).toBeCloseTo(before.x, 0);
  });
}
