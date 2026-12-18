import { test, expect } from "@playwright/test";
import { mockPortal, SESSION } from "./helpers.js";
import { setup } from "./resultsSetup.js";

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
    localStorage.setItem(
      `juet.portal.${["semester", session.username, session.instituteid, "grades"].map(encodeURIComponent).join(":")}`,
      "past",
    );
    const cache = (feature, data, parts = []) => {
      const key = [feature, session.username, session.instituteid, ...parts].map(encodeURIComponent).join(":");
      localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data, updatedAt: Date.now() }));
    };
    const semesters = [{ registrationid: "odd", registrationcode: "2026ODDSEM" }];
    cache("att.initial", { header: {}, semesters, rows: [] });
    cache("att.lov", { header: {}, semesters });
    cache("marks.latest", { semesters, rows: [], historyRecovered: true });
    cache("marks.cgpa.latest", {
      student: { studentid: "12345", stynumber: 1 },
      currentsem: 1,
      semesters: [],
    });
    cache("marks.grades.latest", {
      info: null,
      semesters: [
        { registrationid: "odd", registrationcode: "2026ODDSEM" },
        { registrationid: "past", registrationcode: "2025EVESEM" },
      ],
      rows: [],
    });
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
  const detailCalls = [];
  await page.route("**/api/studentsgpacgpa/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname.split("/").pop();
    const payload = route.request().postData();
    const body = payload ? JSON.parse(payload) : null;
    if (endpoint === "loadData") {
      return route.fulfill({ json: { status: { responseStatus: "Success" }, response: { studentInfo: [{ studentid: "12345", name: "Test Student", enrollmentno: "241B123", stynumber: 5 }] } } });
    }
    if (endpoint === "checkIfstudentmasterexist") {
      return route.fulfill({ json: { status: { responseStatus: "Success" }, response: { studentlov: { currentsemester: 5 } } } });
    }
    if (endpoint === "getallsemesterdata") {
      return route.fulfill({
        json: {
          status: { responseStatus: "Success" },
          response: {
            semesterList: [
              { stynumber: 1, sgpa: 8.03, cgpa: 8.03, earnedcredit: 19.5 },
              { stynumber: 2, sgpa: 8.51, cgpa: 8.29, earnedcredit: 22.5 },
              { stynumber: 3, sgpa: 8.1, cgpa: 8.23, earnedcredit: 20 },
              { stynumber: 4, sgpa: 7.0, cgpa: 7.92, earnedcredit: 21 },
              { stynumber: 5, sgpa: 8.6, cgpa: 8.05, earnedcredit: 20 },
            ],
          },
        },
      });
    }
    if (endpoint === "getallsemesterdatadetail") {
      detailCalls.push(body?.stynumber);
      const rows = body?.stynumber === 5
        ? [
            { subjectcode: "CS501", subjectdesc: "COMPILER DESIGN", gradepoint: 9, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 36, grade: "A+", fail: "N" },
            { subjectcode: "CS502", subjectdesc: "CLOUD COMPUTING", gradepoint: 8, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 32, grade: "A", fail: "N" },
            { subjectcode: "CS571", subjectdesc: "COMPILER DESIGN LAB", gradepoint: 10, coursecreditpoint: 1, earnedcredit: 1, sgpapoints: 10, grade: "O", fail: "N" },
          ]
        : [
            { subjectcode: "CS401", subjectdesc: "OPERATING SYSTEMS", gradepoint: 8, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 32, grade: "A", fail: "N" },
          ];
      return route.fulfill({ json: { status: { responseStatus: "Success" }, response: { semesterList: rows } } });
    }
    return route.fallback();
  });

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
  expect(detailCalls).toContain(4);
  expect(detailCalls).toContain(5);

  const storedForecasts = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("juet.portal.marks.cgpa.forecast"));
    return key ? localStorage.getItem(key) : null;
  });
  expect(storedForecasts).toBeNull();
});

test("refresh from empty portal state prunes superseded S1 forecast while keeping future S5 forecast", async ({ page }) => {
  await mockPortal(page);
  await page.route("**/api/studentsgpacgpa/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname.split("/").pop();
    const payload = route.request().postData();
    const body = payload ? JSON.parse(payload) : null;
    if (endpoint === "loadData") {
      return route.fulfill({ json: { status: { responseStatus: "Success" }, response: { studentInfo: [{ studentid: "12345", name: "Test Student", enrollmentno: "241B123", stynumber: 4 }] } } });
    }
    if (endpoint === "checkIfstudentmasterexist") {
      return route.fulfill({ json: { status: { responseStatus: "Success" }, response: { studentlov: { currentsemester: 4 } } } });
    }
    if (endpoint === "getallsemesterdata") {
      return route.fulfill({
        json: {
          status: { responseStatus: "Success" },
          response: {
            semesterList: [
              { stynumber: 1, sgpa: 8.03, cgpa: 8.03, earnedcredit: 19.5 },
              { stynumber: 2, sgpa: 8.51, cgpa: 8.29, earnedcredit: 22.5 },
              { stynumber: 3, sgpa: 8.1, cgpa: 8.23, earnedcredit: 20 },
              { stynumber: 4, sgpa: 7.0, cgpa: 7.92, earnedcredit: 21 },
            ],
          },
        },
      });
    }
    if (endpoint === "getallsemesterdatadetail") {
      expect(body?.stynumber).toBe(4);
      return route.fulfill({
        json: {
          status: { responseStatus: "Success" },
          response: {
            semesterList: [
              { subjectcode: "CS401", subjectdesc: "OPERATING SYSTEMS", gradepoint: 8, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 32, grade: "A", fail: "N" },
            ],
          },
        },
      });
    }
    return route.fallback();
  });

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
    cache("marks.cgpa.latest", { student: { studentid: "12345", stynumber: 1 }, currentsem: 1, semesters: [] });
    cache("marks.grades.latest", { info: null, semesters, rows: [] });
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

test("SGPA 500 with no saved terms still shows the grade card without an outage banner", async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("juet.cache.marks.cgpa.")) localStorage.removeItem(key);
    }
  });
  await page.route("**/api/studentsgpacgpa/loadData", route => route.fulfill({ status: 500 }));
  const responses = {
    getstudentinfo: { studentinfo: { branchid: "b", programid: "p" } },
    getregistrationList: { registrations: [
      { registrationid: "current", registrationcode: "2026ODDSEM" },
      { registrationid: "past", registrationcode: "2026EVESEM" },
    ] },
    showstudentgradecard: { gradecard: [{ subjectcode: "CS101", subjectdesc: "ALGORITHMS", grade: "A", earnedcredit: 4 }] },
  };
  const cards = [];
  await page.route("**/api/studentgradecard/**", route => {
    const id = route.request().postDataJSON().registrationid;
    if (id) cards.push(id);
    return route.fulfill({ json: { response: id === "current"
      ? { gradecard: [] } : responses[route.request().url().split("/").pop()] } });
  });
  await page.getByRole("radio", { name: "CGPA" }).click();
  await expect(page.locator(".paper-table")).toContainText("Algorithms");
  await expect(page.getByRole("alert")).toHaveCount(0);

  const picker = page.getByRole("combobox", { name: "Select semester" });
  await picker.selectOption("current");
  await expect(page.getByText("No grades published for this semester.")).toBeVisible();
  cards.length = 0;
  await page.clock.install();
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect.poll(() => cards).toEqual(["current"]);
  await expect(page.getByRole("button", { name: "Refresh results" })).toBeEnabled();
  expect(cards).toEqual(["current"]);
  await page.clock.fastForward(20_001);
  await picker.selectOption("past");
  await expect(page.locator(".paper-table")).toContainText("Algorithms");

  responses.showstudentgradecard.gradecard = [];
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect(page.getByRole("alert")).toContainText("saved results");
  await expect(page.locator(".paper-table")).toContainText("Algorithms");
});

test("SGPA 500 and empty details keep saved results and timestamps without requesting a grade card", async ({ page }) => {
  const requests = await setup(page);
  const snapshot = () => page.evaluate(() =>
    Object.entries(localStorage).filter(([key]) => key.startsWith("juet.cache.marks.cgpa.")).sort());
  const before = await snapshot();
  await page.route("**/api/studentsgpacgpa/loadData", route => route.fulfill({ status: 500 }));
  await page.route("**/api/studentsgpacgpa/getallsemesterdatadetail", route =>
    route.fulfill({ json: { response: { semesterList: [] } } }));
  await page.getByRole("radio", { name: "CGPA" }).click();
  const refresh = page.getByRole("button", { name: "Refresh results" });
  await refresh.click();
  await expect(page.getByRole("alert")).toContainText("saved results");
  await expect(refresh).toBeEnabled();
  expect(requests.filter(url => url.endsWith("/getallsemesterdatadetail"))).toHaveLength(1);
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await expect(page.locator(".paper-table")).toContainText("OS Lab");
  expect(await snapshot()).toEqual(before);
  expect(requests.filter(url => url.includes("/studentgradecard/"))).toEqual([]);
});

test("an old empty CGPA fallback retries on the next visit and stays quiet on same-day switches", async ({ page }) => {
  await setup(page);
  await page.evaluate(session => {
    const key = ["marks.cgpa.latest", session.username, session.instituteid].map(encodeURIComponent).join(":");
    localStorage.setItem("juet.cache." + key, JSON.stringify({
      data: { student: null, semesters: [] }, updatedAt: Date.now() - 86400000,
    }));
  }, SESSION);
  let reads = 0;
  await page.route("**/api/studentsgpacgpa/loadData", route => {
    reads++;
    return route.fulfill({ status: 500 });
  });
  const cgpa = page.getByRole("radio", { name: "CGPA", exact: true });
  await cgpa.click();
  await expect.poll(() => reads).toBe(1);
  await expect(page.getByRole("button", { name: "Refresh results" })).toBeEnabled();
  await page.getByRole("radio", { name: "Marks", exact: true }).click();
  await cgpa.click();
  await expect(page.getByRole("heading", { name: "No published results yet" })).toBeVisible();
  expect(reads).toBe(1);
});

const holdSummary = page => page.route("**/api/studentsgpacgpa/loadData", route => route.fulfill({
  status: 400, json: { status: { responseStatus: "Failure", errors: ["Invalid URL"] } },
}));

test("a held CGPA summary still shows the available grade card and recovers on refresh", async ({ page }) => {
  const requests = await setup(page);
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("juet.cache.marks.cgpa.")) localStorage.removeItem(key);
    }
  });
  await holdSummary(page);
  const responses = {
    getstudentinfo: { studentinfo: { branchid: "b", programid: "p" } },
    getregistrationList: { registrations: [{ registrationid: "even", registrationcode: "2026EVESEM" }] },
    showstudentgradecard: { gradecard: [
      { subjectcode: "C1", subjectdesc: "ALGORITHMS", grade: "B+", earnedcredit: "4", gradepoint: "7" },
      { subjectcode: "C2", subjectdesc: "NETWORKS", grade: "A", earnedcredit: "1", gradepoint: "8" },
    ] },
  };
  await page.route("**/api/studentgradecard/**", route =>
    route.fulfill({ json: { response: responses[route.request().url().split("/").pop()] } }));
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await expect(page.locator(".paper-table")).toContainText("Algorithms");
  await expect(page.locator(".paper-sum")).toContainText("36 points ÷ 5 credits = 7.20 SGPA");
  await expect(page.getByText(/Registry/)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(requests.filter(url => url.includes("/studentsgpacgpa/"))).toHaveLength(1);
  expect(requests.filter(url => url.endsWith("/showstudentgradecard"))).toHaveLength(1);

  await page.route("**/api/studentsgpacgpa/loadData", route => route.fulfill({
    json: { response: { studentInfo: [{ studentid: "s", stynumber: 1 }] } },
  }));
  await page.route("**/api/studentsgpacgpa/getallsemesterdata", route => route.fulfill({
    json: { response: { semesterList: [{ stynumber: 1, sgpa: 7.2, cgpa: 7.2 }] } },
  }));
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.20");
  await expect(page.getByText(/Registry/)).toHaveCount(0);
});

test("a held CGPA summary preserves previously published terms and their timestamp", async ({ page }) => {
  const requests = await setup(page);
  const saved = () => page.evaluate(() =>
    Object.entries(localStorage).find(([key]) => key.startsWith("juet.cache.marks.cgpa.latest:"))[1]);
  const before = await saved();
  await holdSummary(page);
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect(page.getByRole("alert")).toContainText(/Registry.*saved results/);
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  expect(await saved()).toEqual(before);
  expect(requests.some(url => url.includes("/studentgradecard/"))).toBe(false);
});

test("a held CGPA summary rechecks an old empty grade card only once per portal day", async ({ page }) => {
  const requests = await setup(page);
  await page.evaluate(session => {
    const seed = (feature, data) => {
      const key = "juet.cache." + [feature, session.username, session.instituteid].map(encodeURIComponent).join(":");
      localStorage.setItem(key, JSON.stringify({ data, updatedAt: Date.now() - 86400000 }));
    };
    seed("marks.cgpa.latest", { student: null, semesters: [], onHold: true });
    seed("marks.grades.latest", { info: null, semesters: [], rows: [] });
  }, SESSION);
  await holdSummary(page);
  const cgpa = page.getByRole("radio", { name: "CGPA", exact: true });
  await cgpa.click();
  await expect(page.getByRole("button", { name: "Refresh results" })).toBeEnabled();
  await expect(page.getByRole("heading", { name: "No grade card available" })).toBeVisible();
  await page.getByRole("radio", { name: "Marks", exact: true }).click();
  await cgpa.click();
  await expect(page.getByText(/Registry/)).toBeVisible();
  expect(requests.filter(url => url.endsWith("/getstudentinfo"))).toHaveLength(1);
});

async function setupGradeHistory(page, respond) {
  await setup(page);
  const semesters = ["2026EVESEM", "2025ODDSEM", "2025EVESEM"].map((registrationcode, i) =>
    ({ registrationid: String(3 - i), registrationcode }));
  await page.evaluate(({ session, semesters }) => {
    const cache = (name, data) => {
      const key = [name, session.username, session.instituteid].map(encodeURIComponent).join(":");
      localStorage.setItem("juet.cache." + key, JSON.stringify({ data, updatedAt: Date.now() }));
    };
    cache("marks.cgpa.latest", { student: null, semesters: [], onHold: true });
    cache("marks.grades.latest", {
      info: { branchid: "b", programid: "p" }, semesters, registrationid: "3",
      rows: [{ subjectcode: "C3", subjectdesc: "Algorithms", earnedcredit: 4, gradepoint: 7, grade: "B+" }],
    });
  }, { session: SESSION, semesters });
  await holdSummary(page);
  const reads = [];
  await page.route("**/api/studentgradecard/showstudentgradecard", async route => {
    const id = route.request().postDataJSON().registrationid;
    reads.push(id);
    await respond(route, id, reads);
  });
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await expect(page.locator(".cgpa-term-stats dd")).toHaveText("7.00");
  expect(reads).toEqual([]);
  return reads;
}

function sendGrade(route, id, gp = id === "1" ? 10 : 8) {
  return route.fulfill({ json: { response: { gradecard: [{
    subjectcode: "C" + id, subjectdesc: "Subject " + id, earnedcredit: id === "1" ? 1 : 3,
    gradepoint: gp, grade: gp === 10 ? "O" : "A",
  }] } } });
}

test("calculated CGPA rejoins card reads across switches, and follows semester corrections", async ({ page }) => {
  let first;
  const reads = await setupGradeHistory(page, async (route, id, calls) => {
    if (calls.length === 1) { first = route; return; }
    await sendGrade(route, id, calls.length === 2 ? 8 : 10);
  });
  const picker = page.getByRole("combobox");
  const hero = page.locator(".cgpa-hero-value");
  await page.getByRole("button", { name: "Calculate CGPA" }).click();
  await expect.poll(() => reads).toEqual(["1"]);
  await page.getByRole("radio", { name: "Marks", exact: true }).click();
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await expect(page.getByRole("button", { name: "Calculating…" })).toBeDisabled();
  await picker.selectOption("1");
  await sendGrade(first, "1");
  await expect(page.locator(".cgpa-term-stats dd")).toHaveText("10.00");
  await expect.poll(() => reads).toEqual(["1", "2"]);
  await picker.selectOption("3");
  await expect(hero).toHaveText("7.75");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("62 points ÷ 8 credits");
  await picker.selectOption("2");
  await expect(hero).toHaveText("8.50");
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect(hero).toHaveText("10.00");
  await picker.selectOption("3");
  await expect(hero).toHaveText("8.50");
  expect(reads).toEqual(["1", "2", "2"]);
});

test("calculated CGPA never shows a partial average and retry only loads the missing card", async ({ page }) => {
  const reads = await setupGradeHistory(page, async (route, id, calls) => {
    if (calls.length === 2) return route.fulfill({ status: 503 });
    await sendGrade(route, id);
  });
  await page.getByRole("button", { name: "Calculate CGPA" }).click();
  const retry = page.getByRole("button", { name: "Retry CGPA" });
  await expect(retry).toBeVisible();
  await expect(page.locator(".cgpa-hero-value")).toHaveCount(0);
  await expect(page.locator(".paper-table")).toContainText("Algorithms");
  await retry.click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.75");
  await page.route("**/api/studentsgpacgpa/loadData", route => route.fulfill({ status: 503 }));
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.75");
  expect(reads).toEqual(["1", "2", "2"]);
});

test("official results replace an active grade-card calculation without fetching more history", async ({ page }) => {
  let pending;
  const reads = await setupGradeHistory(page, async (route, id) => {
    if (id === "1") { pending = route; return; }
    await sendGrade(route, id);
  });
  await page.getByRole("button", { name: "Calculate CGPA" }).click();
  await expect.poll(() => !!pending).toBe(true);
  await page.route("**/api/studentsgpacgpa/loadData", route => route.fulfill({
    json: { response: { studentInfo: [{ studentid: "s", stynumber: 3 }] } },
  }));
  await page.route("**/api/studentsgpacgpa/getallsemesterdata", route => route.fulfill({
    json: { response: { semesterList: [{ stynumber: 3, sgpa: 7, cgpa: 8.12 }] } },
  }));
  await page.getByRole("button", { name: "Refresh results" }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.12");
  await pending.fulfill({ json: { response: { gradecard: [{ subjectcode: "X", credits: 2, gradepoint: 8 }] } } });
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some(k =>
    k.startsWith("juet.cache.marks.grades.detail:") && k.endsWith(":1")))).toBe(true);
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Cumulative GPA");
  expect(reads).toEqual(["1"]);
});

test("CGPA follows a corrected card and published results from another tab", async ({ page }) => {
  const reads = await setupGradeHistory(page, (route, id) => sendGrade(route, id));
  const writer = await page.context().newPage();
  await writer.route("**/writer", route => route.fulfill({ contentType: "text/html", body: "<p>Writer</p>" }));
  await writer.goto("/writer");
  await writer.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("juet.cache.marks.grades.latest:"));
    const card = JSON.parse(localStorage.getItem(key)).data;
    card.rows[0].gradepoint = 8;
    localStorage.setItem(key, JSON.stringify({ data: card, updatedAt: Date.now() }));
  });
  await expect(page.locator(".cgpa-term-stats dd")).toHaveText("8.00");
  await page.getByRole("button", { name: "Calculate CGPA" }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.25");
  expect(reads).toEqual(["1", "2"]);
  await writer.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith("juet.cache.marks.cgpa.latest:"));
    const data = { student: null, semesters: [{ stynumber: 3, sgpa: 8, cgpa: 8.24 }] };
    localStorage.setItem(key, JSON.stringify({ data, updatedAt: Date.now() }));
  });
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.24");
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Cumulative GPA");
});
