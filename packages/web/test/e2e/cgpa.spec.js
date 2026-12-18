import { test, expect } from "@playwright/test";
import { mockPortal, SESSION } from "./helpers.js";
import { setup, gradeCards } from "./resultsSetup.js";

async function serveCards(page, cards) {
  const reads = [];
  await page.route("**/api/studentgradecard/**", route => {
    const { registrationid } = route.request().postDataJSON();
    if (registrationid) {
      reads.push(registrationid);
      const card = cards.find(c => c.registrationid === registrationid);
      if (!card?.rows) return route.fulfill({ status: 503 });
      return route.fulfill({ json: { response: { gradecard: card.rows } } });
    }
    const response = route.request().url().endsWith("/getstudentinfo")
      ? { studentinfo: { branchid: "b", programid: "p" } }
      : { registrations: cards.map(({ rows, ...term }) => term) };
    return route.fulfill({ json: { response } });
  });
  return reads;
}

async function expectNoChartOverlap(page) {
  const label = page.locator(".gpa-col.is-active .gpa-bar-value");
  const dot = page.locator(".gpa-dot.is-active");
  await expect(label).toHaveCSS("opacity", "1");
  const [a, b] = await Promise.all([label.boundingBox(), dot.boundingBox()]);
  expect(a).not.toBeNull();
  expect(b).not.toBeNull();
  const intersects = !(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
  expect(intersects).toBe(false);
}

test("CGPA view updates hero across completed semesters, formats subject names, left-aligns grades, and emphasizes points", async ({ page }) => {
  const requests = await setup(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.getByRole("radio", { name: "CGPA" }).click();

  await expect(page.locator(".cgpa-hero-label")).toHaveText("Cumulative GPA");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await expect(page.locator(".cgpa-term-head h2")).toHaveText("Semester 4");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("▼ 0.31 from S3");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("657/830 pts (83 cr)");
  await expect(page.getByRole("radio", { name: /^Semester 4:/ })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".paper-table")).toContainText("OS Lab");
  await expect(page.locator(".paper-table")).toContainText("DBMS Lab");
  await expectNoChartOverlap(page);

  const gradeLayout = await page.locator(".paper-table").evaluate((table) => {
    const header = table.querySelector("thead th.grade-col");
    const cells = [...table.querySelectorAll("tbody td.paper-grade")];
    const headerRect = header.getBoundingClientRect();
    const cellRects = cells.map((c) => c.getBoundingClientRect());
    const strong = table.querySelector("tbody td.paper-points strong");
    const of = table.querySelector("tbody td.paper-points .paper-of");
    return {
      headerAlign: getComputedStyle(header).textAlign,
      cellAligns: cellRects.map((_, i) => getComputedStyle(cells[i]).textAlign),
      headerLeft: headerRect.left,
      cellLefts: cellRects.map((r) => r.left),
      strongSize: parseFloat(getComputedStyle(strong).fontSize),
      strongWeight: parseInt(getComputedStyle(strong).fontWeight, 10),
      ofSize: parseFloat(getComputedStyle(of).fontSize),
      ofWeight: parseInt(getComputedStyle(of).fontWeight, 10),
      strongColor: getComputedStyle(strong).color,
      ofColor: getComputedStyle(of).color,
    };
  });
  expect(gradeLayout.headerAlign).toBe("left");
  for (const align of gradeLayout.cellAligns) expect(align).toBe("left");
  for (const left of gradeLayout.cellLefts) {
    expect(Math.abs(left - gradeLayout.headerLeft)).toBeLessThanOrEqual(1.5);
  }
  expect(gradeLayout.strongSize).toBeGreaterThanOrEqual(17);
  expect(gradeLayout.strongWeight).toBeGreaterThanOrEqual(700);
  expect(gradeLayout.ofSize).toBeLessThanOrEqual(12.5);
  expect(gradeLayout.ofWeight).toBeLessThan(gradeLayout.strongWeight);
  expect(gradeLayout.ofColor).not.toBe(gradeLayout.strongColor);

  await page.getByRole("radio", { name: /^Semester 2:/ }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.29");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("▲ 0.26 from S1");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("348/420 pts (42 cr)");
  await expect(page.locator(".cgpa-term-head h2")).toHaveText("Semester 2");
  await expect(page.locator(".paper-table")).toContainText("Introduction to 3D Printing");
  expect(await page.locator(".paper-table").textContent()).not.toContain("3d");
  await expect(page.locator(".paper-table")).toContainText("UI/UX Lab");
  await expect(page.locator(".paper-table")).toContainText("DBMS Lab");
  await expect(page.locator(".paper-table")).toContainText("Internet of Things (IoT) and NoSQL");
  await expect(page.locator(".paper-table")).toContainText("Engineering Physics - 2");
  await expectNoChartOverlap(page);
  expect(requests).toEqual([]);
});

test("CGPA forecaster opens on S5, toggles subject planner, fits 320px and 1280px, and respects Discreet mode", async ({ page }) => {
  const requests = await setup(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.getByRole("radio", { name: "CGPA" }).click();

  await page.getByRole("radio", { name: "Forecast Semester 5" }).click();
  await page.getByRole("button", { name: /Save semester/ }).click();
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Projected CGPA");
  await expect(page.getByRole("button", { name: /Clear S/ })).toBeVisible();

  await page.getByRole("slider").fill("8.35");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.00");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("▲ 0.08 from S4");
  await expect(page.locator(".cgpa-scrubber-val")).toHaveText("8.35");
  await expect(page.locator(".gpa-line path.is-forecast")).toHaveCount(1);
  await expect(page.locator(".gpa-dot.is-forecast.is-active")).toHaveCount(1);
  await expectNoChartOverlap(page);

  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.getByRole("radio", { name: "By subject" }).click();
  const planner = page.locator(".planner-table");
  await expect(planner).toBeVisible();
  await expect(planner.locator("tbody select.planner-grade-select")).toHaveCount(8);

  await planner.locator("tbody select.planner-grade-select").nth(0).selectOption("O");
  await planner.locator("tbody select.planner-grade-select").nth(1).selectOption("A+");
  await planner.locator("tbody select.planner-grade-select").nth(3).selectOption("B+");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.02");
  await expect(page.locator(".cgpa-subject-sgpa")).toContainText("8.43");

  await planner.locator(".planner-credit-btn").first().click();
  await expect(planner.locator(".planner-credit-btn").first()).toHaveText("3 cr");
  await page.getByRole("button", { name: "+ Add subject" }).click();
  await expect(planner.locator("tbody select.planner-grade-select")).toHaveCount(9);

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await page.getByRole("radio", { name: "By subject" }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await planner.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
      await page.getByRole("radio", { name: "By SGPA" }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await page.locator(".cgpa-scrubber").evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
    }
  }

  await page.reload();
  await expect(page.getByRole("radio", { name: "CGPA", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(1);

  await page.getByRole("radio", { name: /^Semester 4:/ }).click();
  await page.getByRole("radio", { name: /Forecast Semester 5/ }).click();
  const activeColorsBefore = await page.evaluate(() => ({
    barBorder: getComputedStyle(document.querySelector(".gpa-col.is-forecast.is-active .gpa-bar")).borderTopColor,
  }));

  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("switch", { name: "Discreet mode" }).click();
  await nav.getByRole("button", { name: "Results", exact: true }).click();

  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.getByRole("radio", { name: /^Semester 2:/ }).click();
    const upColor = await page.locator(".cgpa-delta.is-up").evaluate((el) => getComputedStyle(el).color);
    await page.getByRole("radio", { name: /^Semester 4:/ }).click();
    const downColor = await page.locator(".cgpa-delta.is-down").evaluate((el) => getComputedStyle(el).color);
    const onSurface = await page.locator(".cgpa-hero-value").evaluate((el) => getComputedStyle(el).color);
    expect(upColor).toBe(onSurface);
    expect(downColor).toBe(onSurface);
  }

  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.getByRole("radio", { name: /Forecast Semester 5/ }).click();
  const activeColorsDiscreet = await page.evaluate(() => ({
    barBorder: getComputedStyle(document.querySelector(".gpa-col.is-forecast.is-active .gpa-bar")).borderTopColor,
  }));
  expect(activeColorsDiscreet.barBorder).not.toBe(activeColorsBefore.barBorder);

  await page.getByRole("button", { name: /Clear S/ }).click();
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Cumulative GPA");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("a year of forecasts autosaves across semester changes and reload without changing published grades", async ({ page }) => {
  const requests = await setup(page);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();

  const chartTop = () => page.locator(".gpa-chart").evaluate(el => el.getBoundingClientRect().top);
  const value = page.locator(".cgpa-hero-value");
  const slider = page.getByRole("slider");
  const semester5 = page.getByRole("radio", { name: /Forecast Semester 5/ });
  const semester6 = page.getByRole("radio", { name: /Forecast Semester 6/ });
  await expect(value).toHaveText("7.92");
  const publishedTop = await chartTop();
  await semester5.click();
  await expect(page.locator(".cgpa-hero").getByRole("button", { name: "Save semester 5 forecast" })).toBeInViewport();
  expect(await chartTop()).toBeCloseTo(publishedTop, 0);
  await slider.fill("8.5");
  await expect(value).toHaveText("8.03");
  await expect(page.getByRole("button", { name: "Clear S5 forecast" })).toBeVisible();

  await semester6.click();
  await page.getByRole("button", { name: "Increase credits" }).click();
  await expect(page.getByRole("button", { name: "Clear S6 forecast" })).toBeVisible();
  await page.getByRole("button", { name: "Decrease credits" }).click();
  await slider.fill("9");
  await expect(value).toHaveText("8.20");
  expect(await chartTop()).toBeCloseTo(publishedTop, 0);
  await page.reload();
  await expect(slider).toHaveValue("9");
  await expect(value).toHaveText("8.20");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(2);
  await expect(page.locator(".gpa-future-plus")).toHaveCount(2);
  await expectNoChartOverlap(page);

  await page.getByRole("radio", { name: /^Semester 4:/ }).click();
  await expect(value).toHaveText("7.92");
  await expect(page.locator(".paper-table")).toContainText("Operating Systems");
  await expect(page.locator(".cgpa-actions")).toHaveCount(0);
  await semester5.click();
  await expect(slider).toHaveValue("8.5");
  await expect(value).toHaveText("8.03");
  await expectNoChartOverlap(page);
  await slider.fill("9");
  await semester6.click();
  await expect(value).toHaveText("8.28");
  await page.getByRole("button", { name: "Clear S6 forecast" }).click();
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(1);
  await expect(semester5).toHaveAttribute("aria-checked", "true");
  await expect(value).toHaveText("8.13");
  expect(requests).toEqual([]);
});

test("the empty chart keeps all eight semesters and untouched previews can be saved or dismissed", async ({ page }) => {
  await mockPortal(page);
  const requests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
  });
  await page.addInitScript((session) => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    localStorage.setItem("juet.portal.install.dismissedAt.v1", String(Date.now()));
    const cache = (feature, data, parts = []) => {
      const key = [feature, session.username, session.instituteid, ...parts].map(encodeURIComponent).join(":");
      localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data, updatedAt: Date.now() }));
    };
    const semesters = [{ registrationid: "odd", registrationcode: "2026ODDSEM" }];
    cache("att.initial", { header: {}, semesters, rows: [] });
    cache("att.lov", { header: {}, semesters });
    cache("marks.latest", { semesters, rows: [], historyRecovered: true });
    cache("marks.cgpa.cards", { cards: [] });
  }, { ...SESSION, enrollmentno: "251B123" });

  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/#marks");
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();

  await expect(page.getByRole("combobox", { name: "Select semester" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "No published results yet" })).toBeVisible();
  await expect(page.locator(".gpa-future-plus")).toHaveCount(8);
  await page.getByRole("radio", { name: "Forecast Semester 4" }).click();
  await expect(page.getByRole("button", { name: "Save semester 4 forecast" })).toBeVisible();
  await expect(page.locator(".gpa-cols [role=radio]")).toHaveCount(8);
  await page.getByRole("radio", { name: "Forecast Semester 1" }).click();
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(1);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".gpa-future-plus")).toHaveCount(8);
  await page.getByRole("radio", { name: "Forecast Semester 1" }).click();
  await page.getByRole("button", { name: /Save semester/ }).click();
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Projected CGPA");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.00");
  await expect(page.locator(".cgpa-empty")).toHaveCount(0);
  await expect(page.getByRole("slider")).toHaveValue("8");
  await expectNoChartOverlap(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("radio", { name: "Forecast Semester 5" }).click();
  await page.getByRole("button", { name: /Save semester/ }).click();
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(2);

  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("button", { name: /Clear S/ }).click();
  await expect(page.locator(".cgpa-term-head h2")).toHaveText("Semester 1");
  await page.getByRole("button", { name: /Clear S/ }).click();
  await expect(page.locator(".cgpa-empty")).toBeVisible();
  await expect(page.locator(".gpa-future-plus")).toHaveCount(8);
  expect(requests).toEqual([]);
});

test("refresh reconciles newly published S5 over active S5 forecast and loads real S5 subjects", async ({ page }) => {
  await setup(page);
  const detailCalls = await serveCards(page, [
    ...gradeCards,
    { registrationid: "r5", stynumber: 5, rows: [
      { subjectcode: "CS501", subjectdesc: "COMPILER DESIGN", gradepoint: 9, earnedcredit: 12, grade: "A+" },
      { subjectcode: "CS502", subjectdesc: "CLOUD COMPUTING", gradepoint: 8, earnedcredit: 8, grade: "A" },
    ] },
  ]);

  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await page.getByRole("radio", { name: "Forecast Semester 5" }).click();
  await page.getByRole("button", { name: /Save semester/ }).click();
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Projected CGPA");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(1);

  const refreshBtn = page.getByRole("button", { name: "Refresh results", exact: true });
  await expect(refreshBtn).toBeEnabled();
  await refreshBtn.click();

  await expect(page.locator(".cgpa-hero-label")).toHaveText("Cumulative GPA");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.05");
  await expect(page.locator(".cgpa-term-head h2")).toHaveText("Semester 5");
  await expect(page.getByRole("button", { name: /Clear S/ })).toHaveCount(0);
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Semester 5: SGPA 8.60, CGPA 8.05" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".paper-table")).toContainText("Compiler Design");
  await expect(page.locator(".paper-table")).toContainText("Cloud Computing");
  expect(detailCalls).toContain("r4");
  expect(detailCalls).toContain("r5");

  const storedForecasts = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("juet.portal.marks.cgpa.forecast"));
    return key ? localStorage.getItem(key) : null;
  });
  expect(storedForecasts).toBeNull();
});

test("refresh from empty portal state prunes superseded S1 forecast while keeping future S5 forecast", async ({ page }) => {
  await mockPortal(page);
  await serveCards(page, gradeCards);

  await page.addInitScript((session) => {
    if (sessionStorage.getItem("seeded-empty-refresh")) return;
    sessionStorage.setItem("seeded-empty-refresh", "1");
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    localStorage.setItem("juet.portal.install.dismissedAt.v1", String(Date.now()));
    const semesters = [{ registrationid: "odd", registrationcode: "2026ODDSEM" }];
    const cache = (feature, data, parts = []) => {
      const key = [feature, session.username, session.instituteid, ...parts].map(encodeURIComponent).join(":");
      localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data, updatedAt: Date.now() }));
    };
    cache("att.initial", { header: {}, semesters, rows: [] });
    cache("att.lov", { header: {}, semesters });
    cache("marks.latest", { semesters, rows: [], historyRecovered: true });
    cache("marks.cgpa.cards", { cards: [] });
  }, { ...SESSION, enrollmentno: "241B123" });

  await page.goto("/#marks");
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await page.getByRole("radio", { name: "Forecast Semester 1" }).click();
  await page.getByRole("button", { name: /Save semester/ }).click();
  await page.getByRole("radio", { name: "Forecast Semester 5" }).click();
  await page.getByRole("button", { name: /Save semester/ }).click();
  await page.getByRole("radio", { name: /Forecast Semester 1/ }).click();
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(2);

  const refreshBtn = page.getByRole("button", { name: "Refresh results", exact: true });
  await expect(refreshBtn).toBeEnabled();
  await refreshBtn.click();

  await expect(page.locator(".cgpa-hero-label")).toHaveText("Cumulative GPA");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(1);
  await expect(page.locator(".paper-table")).toContainText("Operating Systems");
  await expect(page.locator(".cgpa-empty")).toHaveCount(0);

  await page.getByRole("radio", { name: /Forecast Semester 5/ }).click();
  await page.getByRole("slider").fill("8.35");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.00");
});

test("forecast edits keep sibling courses and semesters across another tab's changes, reload and reset", async ({ page }) => {
  await setup(page);
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await page.getByRole("radio", { name: "Forecast Semester 5" }).click();
  await page.getByRole("radio", { name: "By subject" }).click();
  const grades = page.locator(".planner-grade-select");
  await grades.first().selectOption("O");
  await grades.nth(1).selectOption("F");
  await page.getByRole("radio", { name: "Forecast Semester 6" }).click();
  const slider = page.getByRole("slider");
  await slider.press("End");
  await slider.press("ArrowLeft");
  await expect(slider).toHaveValue("9.95");

  // Write from another document so the browser delivers a genuine storage event.
  const writer = await page.context().newPage();
  await writer.route("**/writer", (route) => route.fulfill({ contentType: "text/html", body: "<p>Writer</p>" }));
  await writer.goto("/writer");
  await writer.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("juet.portal.marks.cgpa.forecast"));
    const plan = JSON.parse(localStorage.getItem(key));
    plan[5].courses[2].grade = "P";
    plan[6].sgpa = 7.5;
    localStorage.setItem(key, JSON.stringify(plan));
  });
  await expect(slider).toHaveValue("7.5");

  await page.getByRole("radio", { name: /Forecast Semester 5/ }).click();
  await grades.nth(3).selectOption("C");
  await page.reload();
  await expect(slider).toHaveValue("7.5");
  await page.getByRole("button", { name: /Clear S/ }).click();
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(1);
  await expect(page.locator(".cgpa-term-head h2")).toHaveText("Semester 5");
  await expect.poll(() => grades.evaluateAll((rows) => rows.slice(0, 4).map((row) => row.value)))
    .toEqual(["O", "F", "P", "C"]);

  await writer.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("juet.portal.marks.cgpa.forecast"));
    localStorage.removeItem(key);
  });
  await expect(page.locator(".cgpa-term-head h2")).toHaveText("Semester 4");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(0);
  await writer.close();
});

const historyKey = "juet.cache.marks.cgpa.cards:" + SESSION.username + ":" + SESSION.instituteid;

test("cold load builds every chart point from cards only, with no picker or detail requests", async ({ page }) => {
  const requests = await setup(page);
  await page.evaluate(key => {
    localStorage.removeItem(key);
    localStorage.setItem(key.replace(".cards:", ".latest:"), JSON.stringify({
      data: { semesters: [{ stynumber: 1, sgpa: 10, cgpa: 10 }] }, updatedAt: Date.now(),
    }));
  }, historyKey);
  const cards = [
    { registrationid: "new", registrationcode: "2025ODDSEM", rows: [] },
    { registrationid: "past", registrationcode: "2024ODDSEM", rows: [
      { subjectcode: "CS1", subjectdesc: "ALGORITHMS", grade: "A", earnedcredit: "4", gradepoint: "8" },
    ] },
    { registrationid: "current", registrationcode: "2025EVESEM", rows: [
      { subjectcode: "CS2", subjectdesc: "SYSTEMS", grade: "B", earnedcredit: 1, gradepoint: 6 },
    ] },
  ];
  const reads = await serveCards(page, cards);
  await page.getByRole("radio", { name: "CGPA" }).click();
  await expect(page.getByRole("radio", { name: "Semester 2: SGPA 6.00, CGPA 7.60" })).toBeChecked();
  await expect(page.getByRole("combobox")).toHaveCount(0);
  await expect(page.locator(".paper-table")).toContainText("Systems");
  await page.getByRole("radio", { name: /^Semester 1:/ }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.00");
  await expect(page.locator(".paper-table")).toContainText("Algorithms");
  await page.getByRole("radio", { name: "Marks", exact: true }).click();
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.60");
  expect(reads.sort()).toEqual(["current", "new", "past"]);
  expect(requests).toHaveLength(5);
  expect(requests.every(url => url.includes("/studentgradecard/"))).toBe(true);
});

test("missing card blocks cumulative totals until retry, keeping successful cards", async ({ page }) => {
  await setup(page);
  await page.evaluate(key => localStorage.removeItem(key), historyKey);
  const cards = structuredClone(gradeCards);
  cards[1].rows = null;
  const reads = await serveCards(page, cards);
  await page.getByRole("radio", { name: "CGPA" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("—");
  await expect(page.locator(".cgpa-term-stats")).toContainText("7.00");
  await expect(page.locator(".paper-table")).toContainText("OS Lab");
  reads.length = 0;
  cards[1].rows = gradeCards[1].rows;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(reads).toEqual(["r2"]);
});

test("manual refresh after a failed card also discovers newly published grades", async ({ page }) => {
  await setup(page);
  await page.evaluate(key => localStorage.removeItem(key), historyKey);
  const cards = structuredClone(gradeCards);
  cards[1].rows = null;
  cards.push({ registrationid: "r5", stynumber: 5, rows: [] });
  const reads = await serveCards(page, cards);
  await page.getByRole("radio", { name: "CGPA" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  reads.length = 0;
  cards[1].rows = gradeCards[1].rows;
  cards[4].rows = [{ subjectcode: "CS501", gradepoint: 9, earnedcredit: 4, grade: "A+" }];
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect(page.getByRole("radio", { name: "Semester 5: SGPA 9.00, CGPA 7.97" })).toBeChecked();
  expect(reads.sort()).toEqual(["r1", "r2", "r3", "r4", "r5"]);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("duplicate registrations do not turn S4 into S5 or erase an S5 forecast", async ({ page }) => {
  await setup(page);
  await serveCards(page, [...gradeCards, { ...gradeCards[3], registrationid: "other" }]);
  await page.getByRole("radio", { name: "CGPA" }).click();
  await page.getByRole("radio", { name: "Forecast Semester 5" }).click();
  await page.getByRole("button", { name: /Save semester/ }).click();
  const refresh = page.getByRole("button", { name: "Refresh results" });
  await refresh.click();
  await expect(refresh).toBeEnabled();
  await expect(page.getByRole("radio", { name: /Forecast Semester 5/ })).toBeChecked();
  await page.getByRole("radio", { name: /^Semester 4:/ }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await expect(page.locator(".paper-table tbody tr")).toHaveCount(8);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a correction in an earlier card updates all later CGPAs without changing their SGPAs", async ({ page }) => {
  await setup(page);
  const cards = structuredClone(gradeCards);
  cards[0].rows[0].gradepoint = 9;
  cards[0].rows[0].grade = "A+";
  await serveCards(page, cards);
  await page.getByRole("radio", { name: "CGPA" }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect(page.getByRole("radio", { name: "Semester 4: SGPA 7.00, CGPA 7.87" })).toBeChecked();
  await expect(page.locator(".cgpa-hero-meta")).toContainText("653/830 pts (83 cr)");
  await page.getByRole("radio", { name: /^Semester 1:/ }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.82");
  await expect(page.locator(".paper-grade").first()).toHaveText("A+");
});

for (const missing of ["semester", "subject"]) test(`a missing ${missing} preserves saved grades and timestamp`, async ({ page }) => {
  await setup(page);
  const snapshot = () => page.evaluate(key => localStorage.getItem(key), historyKey);
  const before = await snapshot();
  const cards = structuredClone(gradeCards);
  if (missing === "semester") cards.shift();
  else cards[3].rows.shift();
  await serveCards(page, cards);
  await page.getByRole("radio", { name: "CGPA" }).click();
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect(page.getByRole("alert")).toContainText("saved results");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await expect(page.locator(".paper-table")).toContainText("OS Lab");
  await expect(page.locator(".cgpa-term-stats")).toContainText("7.00");
  await expect(page.locator(".paper-table")).toContainText("Operating Systems");
  expect(await snapshot()).toEqual(before);
});

test("an old empty history rechecks once on the next portal day", async ({ page }) => {
  await setup(page);
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({
    data: { cards: [] }, updatedAt: Date.now() - 86400000,
  })), historyKey);
  const reads = await serveCards(page, [{ registrationid: "first", rows: [] }]);
  const cgpa = page.getByRole("radio", { name: "CGPA", exact: true });
  await cgpa.click();
  await expect.poll(() => reads.length).toBe(1);
  await expect(page.getByRole("button", { name: "Refresh results" })).toBeEnabled();
  await page.getByRole("radio", { name: "Marks", exact: true }).click();
  await cgpa.click();
  await expect(page.getByRole("heading", { name: "No published results yet" })).toBeVisible();
  expect(reads).toEqual(["first"]);
});
