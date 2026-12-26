import { test, expect } from "@playwright/test";
import { mockPortal, SESSION } from "./helpers.js";

for (const width of [320, 393, 412]) {
  test(`attendance keeps the first row in place as results and filters arrive at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockPortal(page);
    await page.addInitScript(session => localStorage.setItem("juet.portal.session.v1", JSON.stringify(session)), SESSION);
    const ok = response => ({ json: { status: { responseStatus: "Success" }, response } });
    await page.route("**/api/**/getstudentInforegistrationforattendence", route => route.fulfill(ok({
      headerlist: [{ stynumber: "1" }], semlist: [{ registrationid: "sem1", registrationcode: "2026ODDSEM" }],
    })));
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route("**/api/**/getstudentattendancedetail", async route => {
      await gate;
      await route.fulfill(ok({ studentattendancelist: [
        { subjectid: "one", subjectcode: "NETWORKS(CS101)", Psubjectcomponentid: "p1", Ppercentage: 60 },
        { subjectid: "two", subjectcode: "EXTREMELYLONGUNBROKENSUBJECTNAME(CS102)", Psubjectcomponentid: "p2", Ppercentage: 100 },
      ] }));
    });
    let before;
    try {
      await page.goto("/");
      const skeleton = page.locator(".att-list .m3-skeleton-row").first();
      await expect(skeleton).toBeVisible();
      before = await skeleton.boundingBox();
    } finally {
      release();
    }
    await expect(page.getByRole("tablist", { name: "Filter subjects" })).toBeVisible();
    const rows = page.locator(".att-subject-row");
    const after = await rows.first().boundingBox();
    expect(Math.abs(after.y - before.y)).toBeLessThan(1);
    expect(Math.abs(after.height - before.height)).toBeLessThan(1);
    expect(await rows.last().locator(".att-subject-name").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
}
