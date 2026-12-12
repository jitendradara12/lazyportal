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
  await expect(page.locator(".cgpa-hero-meta")).toContainText("After semester 4");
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
  await expect(page.locator(".cgpa-hero-meta")).toContainText("After semester 2");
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

test("CGPA forecaster opens on S5, applies target chips, toggles subject planner, fits 320px and 1280px, and respects Discreet mode", async ({ page }) => {
  const requests = await setup(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.getByRole("radio", { name: "CGPA" }).click();

  await page.getByRole("radio", { name: "Forecast Semester 5" }).click();
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Projected CGPA");
  await expect(page.locator(".cgpa-hero .cgpa-forecast-badge")).toHaveText("Forecast");
  await expect(page.getByRole("button", { name: "Reset forecast" })).toBeVisible();

  const chip80 = page.getByRole("button", { name: "8.00 CGPA → 8.33 SGPA" });
  const chipKeep = page.getByRole("button", { name: "Keep 7.92 → 7.94 SGPA" });
  const chip85 = page.getByRole("button", { name: "8.50 CGPA (needs >10 in 1 sem)" });
  await expect(chip80).toBeEnabled();
  await expect(chipKeep).toBeEnabled();
  await expect(chip85).toBeDisabled();

  await chip80.click();
  await expect(chip80).toHaveClass(/is-active/);
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.00");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("After semester 5");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("▲ 0.08 from S4");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("832/1040 pts (104 cr)");
  await expect(page.locator(".cgpa-term-stats")).toContainText("8.33");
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
  await expect(page.locator(".cgpa-term-stats")).toContainText("8.43");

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
      await page.getByRole("radio", { name: "Quick slider" }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await page.locator(".cgpa-targets").evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
    }
  }

  await page.reload();
  await expect(page.getByRole("radio", { name: "CGPA", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".cgpa-hero .cgpa-forecast-badge")).toHaveText("Forecast");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(1);

  await page.getByRole("radio", { name: /^Semester 4:/ }).click();
  await expect(page.locator(".cgpa-hero .cgpa-forecast-badge")).toHaveText("Forecast saved");
  await page.getByRole("radio", { name: /Forecast Semester 5/ }).click();
  await chip80.click();
  const activeColorsBefore = await page.evaluate(() => ({
    badgeBg: getComputedStyle(document.querySelector(".cgpa-hero .cgpa-forecast-badge")).backgroundColor,
    chipBg: getComputedStyle(document.querySelector(".cgpa-target-chip.is-active")).backgroundColor,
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
    badgeBg: getComputedStyle(document.querySelector(".cgpa-hero .cgpa-forecast-badge")).backgroundColor,
    chipBg: getComputedStyle(document.querySelector(".cgpa-target-chip.is-active")).backgroundColor,
    barBorder: getComputedStyle(document.querySelector(".gpa-col.is-forecast.is-active .gpa-bar")).borderTopColor,
  }));
  expect(activeColorsDiscreet.badgeBg).not.toBe(activeColorsBefore.badgeBg);
  expect(activeColorsDiscreet.chipBg).not.toBe(activeColorsBefore.chipBg);
  expect(activeColorsDiscreet.barBorder).not.toBe(activeColorsBefore.barBorder);

  await page.getByRole("button", { name: "Reset forecast" }).click();
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Cumulative GPA");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("empty portal CGPA state shows interactive S1-S8 forecast buttons, hides redundant semester picker, and keeps unavailable notice while forecasting", async ({ page }) => {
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
  await expect(page.getByRole("heading", { name: "Results aren't on JUET's portal yet" })).toBeVisible();
  await expect(page.locator(".cgpa-empty")).toContainText("you're in semester 1 now.");
  await expect(page.locator(".gpa-cols [role='radio']")).toHaveCount(8);
  await expect(page.locator(".gpa-future-plus")).toHaveCount(8);

  await page.getByRole("radio", { name: "Forecast Semester 1" }).click();
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Projected CGPA");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.00");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("After semester 1");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("168/210 pts (21 cr)");
  await expect(page.locator(".cgpa-targets")).toContainText("8.50 CGPA → 8.50 SGPA");
  await expect(page.locator(".cgpa-empty.is-compact")).toBeVisible();
  await expect(page.locator(".cgpa-empty.is-compact")).toContainText("Results aren't on JUET's portal yet");
  await expect(page.locator(".cgpa-empty.is-compact")).toContainText("you're in semester 1 now.");
  await expect(page.getByRole("combobox", { name: "Select semester" })).toHaveCount(0);
  await expectNoChartOverlap(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("radio", { name: "Forecast Semester 5" }).click();
  await expect(page.locator(".cgpa-hero-meta")).toContainText("After semester 5");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(2);

  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("button", { name: "Reset forecast" }).click();
  await expect(page.locator(".cgpa-hero")).toHaveCount(0);
  await expect(page.locator(".cgpa-empty:not(.is-compact)")).toBeVisible();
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
  await expect(page.locator(".cgpa-hero-label")).toHaveText("Projected CGPA");
  await expect(page.locator(".cgpa-hero .cgpa-forecast-badge")).toHaveText("Forecast");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(1);

  const refreshBtn = page.getByRole("button", { name: "Refresh results", exact: true });
  await expect(refreshBtn).toBeEnabled();
  await refreshBtn.click();

  await expect(page.locator(".cgpa-hero-label")).toHaveText("Cumulative GPA");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.05");
  await expect(page.locator(".cgpa-hero-meta")).toContainText("After semester 5");
  await expect(page.locator(".cgpa-hero .cgpa-forecast-badge")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reset forecast" })).toHaveCount(0);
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
  await page.getByRole("radio", { name: "Forecast Semester 5" }).click();
  await page.getByRole("radio", { name: /Forecast Semester 1/ }).click();
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(2);

  const refreshBtn = page.getByRole("button", { name: "Refresh results", exact: true });
  await expect(refreshBtn).toBeEnabled();
  await refreshBtn.click();

  await expect(page.locator(".cgpa-hero-label")).toHaveText("Cumulative GPA");
  await expect(page.locator(".cgpa-hero-value")).toHaveText("7.92");
  await expect(page.locator(".cgpa-hero .cgpa-forecast-badge")).toHaveText("Forecast saved");
  await expect(page.locator(".gpa-col.is-forecast")).toHaveCount(1);
  await expect(page.locator(".paper-table")).toContainText("Operating Systems");
  await expect(page.locator(".cgpa-empty")).toHaveCount(0);

  await page.getByRole("radio", { name: /Forecast Semester 5/ }).click();
  await page.getByRole("button", { name: "8.00 CGPA → 8.33 SGPA" }).click();
  await expect(page.locator(".cgpa-hero-value")).toHaveText("8.00");
});

test("forecast edits keep sibling courses and semesters across another tab's changes, reload and reset", async ({ page }) => {
  await setup(page);
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  const selectSemester = (sty) => page.getByRole("radio", { name: `Forecast Semester ${sty}` }).click();
  await selectSemester(5);
  await page.getByRole("radio", { name: "By subject" }).click();
  const grades = page.locator(".planner-grade-select");
  await grades.first().selectOption("O");
  await grades.nth(1).selectOption("F");
  await selectSemester(6);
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

  await selectSemester(5);
  await grades.nth(3).selectOption("C");
  await page.reload();
  await expect(slider).toHaveValue("7.5");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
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
