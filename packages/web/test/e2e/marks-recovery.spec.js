import { course } from "./resultsSetup.js";
import { test, expect } from "@playwright/test";
import { mockPortal, SESSION } from "./helpers.js";
import { fileURLToPath } from "node:url";

const readerModes = ["normal browser", "null marks list", "no stream async iterator", "no workers", "no offscreen canvas"];
for (const readerMode of readerModes) test(`a fresh login recovers missing marks from the report: ${readerMode}`, async ({ page }) => {
  await page.addInitScript((mode) => {
    if (mode === "no stream async iterator") delete ReadableStream.prototype[Symbol.asyncIterator];
    if (mode === "no workers") {
      window.Worker = class {
        constructor() { throw new DOMException("Workers unavailable", "SecurityError"); }
      };
    }
    if (mode === "no offscreen canvas") delete window.OffscreenCanvas;
  }, readerMode);
  await mockPortal(page);
  const semesters = [{ registrationid: "current", registrationcode: "2026ODDSEM" }];
  await page.route("**/api/studentcommonsontroller/getsemestercode-exammarks", (route) => route.fulfill({
    json: { response: { semestercode: semesters } },
  }));
  await page.route("**/api/studentsexamview/getstudent-exammarks", (route) => route.fulfill({
    json: { response: { viewmarksbystudent: readerMode === "null marks list" ? null : [
      { subjectcode: "CS303", subjectdesc: "ARTIFICIAL INTELLIGENCE", eventcode: "TEST-2", obtainedmarks: 13, fullmarks: 25 },
    ] } },
  }));
  await page.route("**/api/studentsexamview/printstudent-exammarks/**", (route) => route.fulfill({
    contentType: "application/pdf", path: fileURLToPath(new URL("../fixtures/marks-history.pdf", import.meta.url)),
  }));
  await page.addInitScript((session) => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    localStorage.setItem("juet.portal.install.dismissedAt.v1", String(Date.now()));
  }, SESSION);
  await page.goto("/#marks");
  const ai = page.locator(".score-card").filter({ hasText: "CS303" });
  await expect(ai.locator(".score-header .score-value")).toHaveText("20/40", { timeout: 10_000 });
  await ai.locator(".score-header").click();
  await expect(ai.locator(".score-exam-label")).toHaveText(["T1", "T2"]);
  await expect(ai.locator(".score-exam .score-value")).toHaveText(["7/15", "13/25"]);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("marks appear before either PDF finishes and stay scoped to the selected semester", async ({ page }) => {
  await mockPortal(page);
  await page.addInitScript((session) => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    localStorage.setItem("juet.portal.install.dismissedAt.v1", String(Date.now()));
  }, SESSION);
  const semesters = [
    { registrationid: "current", registrationcode: "2026ODDSEM" },
    { registrationid: "past", registrationcode: "2026EVESEM" },
  ];
  await page.route("**/api/studentcommonsontroller/getsemestercode-exammarks", (route) =>
    route.fulfill({ json: { response: { semestercode: semesters } } }));
  await page.route("**/api/studentsexamview/getstudent-exammarks", (route) => {
    const past = route.request().postDataJSON().registrationid === "past";
    const row = { subjectcode: past ? "CS109" : "CS303", eventcode: "TEST-2", obtainedmarks: past ? 9 : 13, fullmarks: 25 };
    return route.fulfill({ json: { response: { viewmarksbystudent: [row] } } });
  });
  const reports = new Map();
  await page.route("**/api/studentsexamview/printstudent-exammarks/**", (route) => {
    reports.set(route.request().url().split("/").at(-2), route);
  });
  await page.goto("/#marks");
  const picker = page.getByRole("combobox", { name: "Select semester" });
  const status = page.getByText(/Loading earlier exams/);
  const score = page.locator(".score-header .score-value");
  await expect(score).toHaveText("13/25");
  await expect(status).toBeVisible();
  await picker.selectOption("past");
  await expect(score).toHaveText("9/25");
  await expect.poll(() => reports.size).toBe(2);
  const cachedMarks = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("juet.cache.marks.")));
  expect(await cachedMarks()).toEqual([]);
  await reports.get("current").fulfill({
    contentType: "application/pdf", path: fileURLToPath(new URL("../fixtures/marks-history.pdf", import.meta.url)),
  });
  await expect.poll(cachedMarks).toHaveLength(2);
  const snapshots = await page.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => key.startsWith("juet.cache.marks.")).map(([, value]) => JSON.parse(value).data));
  expect(snapshots.find(row => row.semesters)).toEqual({ semesters, registrationid: "current" });
  expect(snapshots.filter(row => row.rows)).toHaveLength(1);
  await expect(score).toHaveText("9/25");
  await expect(status).toBeVisible();
  await reports.get("past").fulfill({ status: 503, body: "Unavailable" });
  await expect(status).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("Earlier exam marks");
  await expect(score).toHaveText("9/25");
  await picker.selectOption("current");
  await expect(course(page, "CS303").locator(".score-header .score-value")).toHaveText("20/40");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a cold marks failure after switching views retains the discovered semesters", async ({ page }) => {
  await mockPortal(page);
  await page.addInitScript(session => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
  }, SESSION);
  const semesters = [
    { registrationid: "current", registrationcode: "2026ODDSEM" },
    { registrationid: "past", registrationcode: "2026EVESEM" },
  ];
  await page.route("**/api/studentcommonsontroller/getsemestercode-exammarks", route =>
    route.fulfill({ json: { response: { semestercode: semesters } } }));
  let delayed;
  await page.route("**/api/studentsexamview/getstudent-exammarks", route => { delayed = route; });
  await page.goto("/#marks");
  await expect.poll(() => !!delayed).toBe(true);
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await page.getByRole("radio", { name: "Marks", exact: true }).click();
  await delayed.fulfill({ status: 503 });
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("combobox").locator("option")).toHaveCount(2);
});
