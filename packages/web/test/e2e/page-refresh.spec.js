import { test, expect } from "@playwright/test";
import { mockPortal, SESSION } from "./helpers.js";
import { fileURLToPath } from "node:url";

const semesters = [
  { registrationid: "current", registrationcode: "2026ODDSEM" },
  { registrationid: "past", registrationcode: "2026EVESEM" },
];
const marksRow = { subjectcode: "CS101", eventcode: "T1", subjectdesc: "Cached subject", obtainedmarks: 8, fullmarks: 10 };

async function setup(page) {
  await mockPortal(page);
  const calls = [];
  await page.route("**/api/**", async (route) => {
    if (route.request().method() === "GET") {
      const registrationcode = new URL(route.request().url()).pathname.split("/").pop();
      const semester = registrationcode === "2026EVESEM" ? "past" : registrationcode === "2027EVESEM" ? "new" : "current";
      calls.push({ path: "marks-report", body: null });
      return route.fulfill({ contentType: "application/pdf", path: fileURLToPath(new URL(`../fixtures/marks-empty-${semester}.pdf`, import.meta.url)) });
    }
    const path = new URL(route.request().url()).pathname.split("/").pop();
    const payload = route.request().postData();
    calls.push({ path, body: payload ? JSON.parse(payload) : null });
    const responses = {
      "getsemestercode-exammarks": { semestercode: semesters },
      "getstudent-exammarks": { viewmarksbystudent: [{ ...marksRow, subjectdesc: "Updated subject" }] },
      "getsemestercode-withstudentexamevents": { semesterCodeinfo: { semestercode: semesters } },
      getstudentexamevents: { eventcode: { examevent: [{ exameventid: "event" }] } },
      "getstudent-examschedule": { subjectinfo: [] },
      getregistrationList: { registrations: semesters },
      getfaculties: { registrations: [] },
      getsemestercodelist: { registrationcodelist: semesters },
      getsubjectpreference: { subjectpreferencegrid: [] },
      getstudentattendancedetail: { studentattendancelist: [] },
    };
    await route.fulfill({ json: { status: { responseStatus: "Success" }, response: responses[path] ?? {} } });
  });
  await page.addInitScript(({ session, semesters, marksRow }) => {
    if (sessionStorage.getItem("seeded-refresh")) return;
    sessionStorage.setItem("seeded-refresh", "1");
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    const old = Date.now() - 90 * 86400000;
    const cache = (feature, data, parts = [], updatedAt = old) => {
      const key = [feature, session.username, session.instituteid, ...parts].map(encodeURIComponent).join(":");
      localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data: feature.startsWith("marks.") ? { ...data, historyRecovered: true } : data, updatedAt }));
    };
    cache("att.initial", { header: { stynumber: "1" }, semesters, rows: [] }, [], Date.now());
    cache("att.lov", { header: { stynumber: "1" }, semesters }, [], Date.now());
    cache("marks.latest", { semesters, rows: [marksRow] });
    cache("marks.detail", { rows: [{ ...marksRow, subjectdesc: "Past subject" }] }, ["past"]);
    cache("exams.sems", semesters);
    cache("exams.events", [{ exameventid: "event" }], ["current"]);
    cache("exams.rows", [], ["current", "event"]);
    cache("faculty.lov", semesters);
    cache("faculty.detail", { rows: [] }, ["current"]);
  }, { session: SESSION, semesters, marksRow });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
  return calls;
}

const paths = (calls) => calls.map((c) => c.path).sort();
const navigate = (page, name) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name, exact: true }).click();

for (const failFirst of [false, true]) test(`an existing phone cache recovers already lost T1${failFirst ? " after retrying an unavailable report" : " from the official report"}`, async ({ page }) => {
  await setup(page);
  const t2 = { subjectcode: "CS303", subjectdesc: "ARTIFICIAL INTELLIGENCE", eventcode: "TEST-2", obtainedmarks: 13, fullmarks: 25 };
  await page.evaluate(({ session, semesters, t2 }) => {
    const key = ["marks.latest", session.username, session.instituteid].map(encodeURIComponent).join(":");
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data: { semesters, rows: [t2] }, updatedAt: Date.now() }));
  }, { session: SESSION, semesters, t2 });
  await page.route("**/api/studentsexamview/getstudent-exammarks", (route) => route.fulfill({
    json: { status: { responseStatus: "Success" }, response: { viewmarksbystudent: [t2] } },
  }));
  let reportReads = 0;
  await page.route("**/api/studentsexamview/printstudent-exammarks/**", (route) => {
    if (failFirst && reportReads++ === 0) return route.fulfill({ status: 503, body: "Unavailable" });
    return route.fulfill({ contentType: "application/pdf", path: fileURLToPath(new URL("../fixtures/marks-history.pdf", import.meta.url)) });
  });
  await navigate(page, "Results");
  const ai = page.locator(".score-card").filter({ hasText: "CS303" });
  if (failFirst) {
    await expect(page.getByRole("alert")).toContainText("Earlier exam marks could not be recovered");
    await expect(page.getByRole("alert")).toContainText("Failed step: report request.");
    await expect(ai.locator(".score-header .score-value")).toHaveText("13/25");
    await page.getByRole("button", { name: "Retry", exact: true }).click();
  }
  await expect(ai.locator(".score-header .score-value")).toHaveText("20/40", { timeout: 10000 });
  await ai.locator(".score-header").click();
  await expect(ai.locator(".score-exam .score-value")).toHaveText(["7/15", "13/25"]);
  await page.reload();
  await expect(ai.locator(".score-header .score-value")).toHaveText("20/40");
});

async function refresh(page, label) {
  const button = page.getByRole("button", { name: label, exact: true });
  await expect(button).toBeEnabled({ timeout: 10000 });
  await button.click();
  await expect(button).toBeEnabled({ timeout: 10000 });
}

test("old caches survive navigation, focus, day rollover and reload without other-page reads", async ({ page }) => {
  const calls = await setup(page);
  for (const name of ["Results", "Exams", "More", "Attendance", "Results"]) await navigate(page, name);
  await expect(page.getByText("Cached Subject", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new CustomEvent("juet:refresh-attendance"));
  });
  await page.reload();
  await expect(page.getByText("Cached Subject", { exact: true })).toBeVisible();
  expect(calls).toEqual([]);
});

test("Faculty fetches on first expansion, then remembers the card across navigation and reload", async ({ page }) => {
  const calls = await setup(page);
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("juet.cache.faculty.")) localStorage.removeItem(key);
    }
  });
  await navigate(page, "More");
  const card = page.getByRole("button", { name: /^Faculty/ });
  await expect(card).toHaveAttribute("aria-expanded", "false");
  expect(calls).toEqual([]);
  await card.click();
  await expect(page.getByText(/No course or faculty records/)).toBeVisible();
  expect(paths(calls)).toEqual(["getfaculties", "getregistrationList"]);
  calls.length = 0;
  await navigate(page, "Attendance");
  await navigate(page, "More");
  await expect(card).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await expect(card).toHaveAttribute("aria-expanded", "true");
  await card.click();
  await page.reload();
  await expect(card).toHaveAttribute("aria-expanded", "false");
  expect(calls).toEqual([]);
});

test("refresh is per page, cooldowns are independent, and More refreshes Faculty unconditionally", async ({ page }) => {
  const calls = await setup(page);
  for (const name of ["Results", "Exams", "More", "Attendance"]) await navigate(page, name);
  await refresh(page, "Refresh attendance");
  expect(paths(calls)).toEqual(["getstudentattendancedetail"]);
  calls.length = 0;
  await navigate(page, "Results");
  await refresh(page, "Refresh marks");
  await expect(page.getByText("Updated Subject", { exact: true })).toBeVisible();
  expect(paths(calls)).toEqual(["getsemestercode-exammarks", "getstudent-exammarks", "marks-report"]);
  calls.length = 0;
  await refresh(page, "Refresh marks");
  expect(calls).toEqual([]);
  await navigate(page, "Exams");
  await refresh(page, "Refresh exams");
  expect(paths(calls)).toEqual(["getsemestercode-withstudentexamevents", "getstudent-examschedule", "getstudentexamevents"].sort());
  calls.length = 0;
  await navigate(page, "More");
  await refresh(page, "Refresh");
  expect(paths(calls)).toEqual(["getfaculties", "getregistrationList"]);
  calls.length = 0;
  await page.getByRole("button", { name: /^Faculty/ }).click();
  await expect(page.locator("#faculty select")).toHaveValue("current");
  expect(calls).toEqual([]);
});

test("past marks refresh only the selected semester and failed refresh keeps cached content", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  const calls = await setup(page);
  await navigate(page, "Results");
  await expect(page.getByText("Cached Subject", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Select semester" }).selectOption("past");
  await expect(page.getByText("Past Subject", { exact: true })).toBeVisible();
  await page.route("**/api/studentsexamview/getstudent-exammarks", async (route) => {
    calls.push({ path: "getstudent-exammarks", body: JSON.parse(route.request().postData()) });
    await route.fulfill({ status: 503, body: "Unavailable" });
  });
  await refresh(page, "Refresh marks");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("Past Subject", { exact: true })).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(paths(calls)).toEqual(["getstudent-exammarks", "marks-report"]);
  expect(calls.find((c) => c.path === "getstudent-exammarks").body.registrationid).toBe("past");
  calls.length = 0;
  await refresh(page, "Refresh marks");
  expect(calls).toEqual([]);
});

for (const semester of ["current", "past"]) test(`${semester} marks refresh retains T1 when the portal returns only T2, including after reload`, async ({ page }) => {
  await setup(page);
  const t1 = { subjectcode: "CS303", subjectdesc: "ARTIFICIAL INTELLIGENCE", eventcode: "TEST-1", obtainedmarks: 7, fullmarks: 15 };
  await page.evaluate(({ session, semesters, t1 }) => {
    const key = ["marks.latest", session.username, session.instituteid].map(encodeURIComponent).join(":");
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data: { semesters, rows: [t1], historyRecovered: true }, updatedAt: Date.now() }));
    const detailKey = ["marks.detail", session.username, session.instituteid, "past"].map(encodeURIComponent).join(":");
    localStorage.setItem(`juet.cache.${detailKey}`, JSON.stringify({ data: { rows: [t1], historyRecovered: true }, updatedAt: Date.now() }));
  }, { session: SESSION, semesters, t1 });
  await page.route("**/api/studentsexamview/getstudent-exammarks", (route) => route.fulfill({
    json: { status: { responseStatus: "Success" }, response: { viewmarksbystudent: [
      { ...t1, eventcode: "TEST-2", obtainedmarks: 13, fullmarks: 25 },
    ] } },
  }));
  await navigate(page, "Results");
  if (semester === "past") await page.getByRole("combobox", { name: "Select semester" }).selectOption("past");
  await expect(page.locator(".score-header .score-value")).toHaveText("7/15");
  let report;
  await page.route("**/api/studentsexamview/printstudent-exammarks/**", route => { report = route; }, { times: 1 });
  const savedMarks = () => page.evaluate(() => Object.keys(localStorage).sort()
    .filter(key => key.startsWith("juet.cache.marks.")).map(key => localStorage.getItem(key)));
  const before = await savedMarks();
  const button = page.getByRole("button", { name: "Refresh marks" });
  await button.click();
  const pending = page.getByText(/Checking full report/);
  await expect(pending).toBeVisible();
  await expect(page.locator(".score-header .score-value")).toHaveText("20/40");
  await page.locator(".score-header").click();
  await expect(page.locator(".score-exam-label")).toHaveText(["T1", "T2New"]);
  await expect(page.locator(".score-exam .score-value")).toHaveText(["7/15", "13/25"]);
  await expect.poll(() => Boolean(report)).toBe(true);
  expect(await savedMarks()).toEqual(before);
  await report.fallback();
  await expect(pending).toHaveCount(0);
  await expect(button).toBeEnabled();
  await expect(page.locator(".score-exam-label")).toHaveText(["T1", "T2New"]);
  await page.reload();
  await expect(page.locator(".score-header .score-value")).toHaveText("20/40");
  await page.clock.install();
  await page.clock.fastForward(20_001);
  await page.route("**/api/studentsexamview/getstudent-exammarks", (route) => route.fulfill({
    json: { status: { responseStatus: "Success" }, response: { viewmarksbystudent: [
      { ...t1, eventcode: "T1", obtainedmarks: 0 },
    ] } },
  }));
  await refresh(page, "Refresh marks");
  await expect(page.locator(".score-header .score-value")).toHaveText("13/40");
  await page.locator(".score-header").click();
  await expect(page.locator(".score-exam .score-value")).toHaveText(["0/15", "13/25"]);
});

test("a corrected score of zero survives an unavailable report and a reload", async ({ page }) => {
  await setup(page);
  const t1 = { subjectcode: "CS303", eventcode: "TEST-1", obtainedmarks: 7, fullmarks: 15 };
  const t2 = { ...t1, eventcode: "TEST-2", obtainedmarks: 13, fullmarks: 25 };
  await page.evaluate(({ session, semesters, t1, t2 }) => {
    const key = ["marks.latest", session.username, session.instituteid].map(encodeURIComponent).join(":");
    localStorage.setItem("juet.cache." + key, JSON.stringify({
      data: { semesters, rows: [t1, t2], historyRecovered: true }, updatedAt: Date.now(),
    }));
  }, { session: SESSION, semesters, t1, t2 });
  await page.route("**/api/studentsexamview/getstudent-exammarks", route => route.fulfill({
    json: { response: { viewmarksbystudent: [{ ...t1, eventcode: "T1", obtainedmarks: 0 }] } },
  }));
  let report;
  await page.route("**/api/studentsexamview/printstudent-exammarks/**", route => { report = route; });
  await navigate(page, "Results");
  const total = page.locator(".score-header .score-value");
  await expect(total).toHaveText("20/40");
  await page.getByRole("button", { name: "Refresh marks" }).click();
  await expect(total).toHaveText("13/40");
  await expect(page.getByText(/Checking full report/)).toBeVisible();
  await expect.poll(() => Boolean(report)).toBe(true);
  await report.fulfill({ status: 503 });
  await expect(page.getByRole("alert")).toContainText("Earlier exam marks");
  await expect(total).toHaveText("13/40");
  await page.route("**/api/studentsexamview/getstudent-exammarks", route => route.abort());
  await page.reload();
  await expect(total).toHaveText("13/40");
});

test("a new default semester does not inherit the previous semester's marks", async ({ page }) => {
  await setup(page);
  await page.route("**/api/studentcommonsontroller/getsemestercode-exammarks", (route) => route.fulfill({
    json: { status: { responseStatus: "Success" }, response: { semestercode: [
      { registrationid: "new", registrationcode: "2027EVESEM" }, ...semesters,
    ] } },
  }));
  await navigate(page, "Results");
  await refresh(page, "Refresh marks");
  await page.getByRole("combobox", { name: "Select semester" }).selectOption("new");
  await expect(page.locator(".score-header .score-value")).toHaveText("8/10");
  await expect(page.locator(".score-card")).toHaveCount(1);
  await expect(page.getByText("Cached Subject", { exact: true })).toHaveCount(0);
});


test("cooldown survives blocked storage, expires after 20s, and offline refresh does no work", async ({ page }) => {
  const calls = await setup(page);
  await navigate(page, "Results");
  await expect(page.getByText("Cached Subject", { exact: true })).toBeVisible();
  await page.clock.install();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("Full", "QuotaExceededError"); };
  });
  await refresh(page, "Refresh marks");
  expect(calls).toHaveLength(3);
  calls.length = 0;
  await refresh(page, "Refresh marks");
  expect(calls).toEqual([]);
  await page.clock.fastForward(20_001);
  await refresh(page, "Refresh marks");
  expect(calls).toHaveLength(3);
  calls.length = 0;
  await page.clock.fastForward(20_001);
  await page.context().setOffline(true);
  await refresh(page, "Refresh marks");
  expect(calls).toEqual([]);
});

test("Retry revalidates a recent cached result after a failed refresh", async ({ page }) => {
  await setup(page);
  await page.evaluate((session) => {
    const key = ["marks.latest", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem(`juet.cache.${key}`));
    entry.updatedAt = Date.now();
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify(entry));
  }, SESSION);
  let fail = true, calls = 0;
  await page.route("**/api/studentsexamview/getstudent-exammarks", (route) => {
    calls++;
    return fail ? route.fulfill({ status: 503, body: "Unavailable" }) : route.fulfill({ json: {
      response: { viewmarksbystudent: [{ ...marksRow, subjectdesc: "Recovered subject" }] },
    } });
  });
  await navigate(page, "Results");
  await refresh(page, "Refresh marks");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("Cached Subject", { exact: true })).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("Recovered Subject", { exact: true })).toBeVisible();
  expect(calls).toBe(2);
});

test("reconnecting explicitly revalidates even freshly cached attendance", async ({ page }) => {
  const calls = await setup(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("juet:refresh-attendance", { detail: { force: true } })));
  await expect.poll(() => paths(calls)).toEqual(["getstudentattendancedetail"]);
});

test("late feature reads cannot end another semester's refresh or overwrite its data", async ({ page }) => {
  await mockPortal(page);
  await page.goto("/");
  await page.evaluate(async () => {
    window.reader = (await import("/test/fixtures/featureHarness.js")).mount();
    reader.select("sem1");
  });
  const state = () => page.evaluate(() => reader.read());
  await expect.poll(state).toEqual([null, true, true, null, 1]);
  await page.evaluate(() => reader.select("sem2"));
  await expect.poll(state).toEqual([null, true, true, null, 2]);
  await page.evaluate(() => {
    reader.resolve(0, "old");
    reader.setCached("sem2", "interim");
  });
  await expect.poll(state).toEqual(["interim", false, true, null, 2]);
  await page.evaluate(() => reader.resolve(1, "new"));
  await expect.poll(state).toEqual(["new", false, false, null, 2]);
  await page.evaluate(() => reader.select("sem1"));
  await expect.poll(state).toEqual(["old", false, false, null, 2]);
});

test("unkeyed feature reads retry from an error and ignore a superseded response", async ({ page }) => {
  await mockPortal(page);
  await page.goto("/");
  await page.evaluate(async () => {
    window.reader = (await import("/test/fixtures/featureHarness.js")).mount();
    reader.select(undefined);
  });
  const state = () => page.evaluate(() => reader.read());
  await expect.poll(state).toEqual([null, true, true, null, 1]);
  await page.evaluate(() => reader.fail(0));
  await expect.poll(state).toEqual([null, false, false, "offline", 1]);
  await page.evaluate(() => reader.retry());
  await expect.poll(state).toEqual([null, true, true, null, 2]);
  await page.evaluate(() => { window.result = reader.refresh(); });
  await expect.poll(state).toEqual([null, true, true, null, 3]);
  await page.evaluate(() => reader.resolve(2, "current"));
  expect(await page.evaluate(() => window.result)).toBe("current");
  await expect.poll(state).toEqual(["current", false, false, null, 3]);
  await page.evaluate(() => reader.resolve(1, "superseded"));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(await state()).toEqual(["current", false, false, null, 3]);
});

test("a retry batched with an institute switch refreshes only the newly selected institute", async ({ page }) => {
  await mockPortal(page);
  await page.goto("/");
  await page.evaluate(async () => {
    window.reader = (await import("/test/fixtures/featureHarness.js")).mount();
    reader.setCached("campus-1", "first");
    reader.setCached("campus-2", "second");
    reader.select("campus-1");
  });
  const state = () => page.evaluate(() => reader.read());
  await expect.poll(state).toEqual(["first", false, false, null, 0]);
  await page.evaluate(() => {
    reader.select("campus-2");
    reader.retry();
  });
  await expect.poll(() => page.evaluate(() => reader.keys())).toEqual(["campus-2"]);
  await expect.poll(state).toEqual(["second", false, true, null, 1]);
  await page.evaluate(() => reader.resolve(0, "updated"));
  await expect.poll(state).toEqual(["updated", false, false, null, 1]);
});

test("first tap requests class history before the sheet arrives, and cancel keeps the saved result", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "connection", { value: { saveData: true } });
  });
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  await page.route("**/components/SubjectDetailSheet.tsx*", async route => {
    await blocked;
    await route.continue();
  });
  await setup(page);
  const reads = [];
  await page.route("**/api/**/getstudentsubjectpersentage", async route => {
    reads.push(route.request().postDataJSON().subjectid);
    await route.fulfill({ json: { response: { summary: [{ present: "Y", datetime: "28/10/2026 09:00 AM" }] } } });
  });
  await page.evaluate(session => {
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const entry = JSON.parse(localStorage.getItem("juet.cache." + key));
    entry.data.rows = [{ subjectid: "cs", subjectcode: "NETWORKS(CS101)", Psubjectcomponentid: "p1", Ppercentage: 100 }];
    localStorage.setItem("juet.cache." + key, JSON.stringify(entry));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key } }));
  }, SESSION);
  const subject = page.getByRole("button", { name: /Networks, .*attendance/i });
  try {
    await subject.click();
    const cancel = page.getByRole("button", { name: /Opening class history/ });
    await expect(cancel).toBeVisible();
    await expect(subject).toContainText("1/1 classes");
    expect(reads).toEqual(["cs"]);
    await cancel.click();
    await expect(cancel).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await subject.click();
  await expect(page.getByRole("dialog").getByText("All (1)", { exact: true })).toBeVisible();
  expect(reads).toEqual(["cs"]);
});

test("Marks and CGPA refresh independently and a switch rejoins the pending PDF", async ({ page }) => {
  const calls = await setup(page);
  await navigate(page, "Results");
  await page.evaluate(session => {
    const key = ["marks.cgpa.cards", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const data = { cards: [] };
    localStorage.setItem("juet.cache." + key, JSON.stringify({ data, updatedAt: Date.now() }));
  }, SESSION);
  const marks = page.getByRole("radio", { name: "Marks", exact: true });
  const cgpa = page.getByRole("radio", { name: "CGPA", exact: true });
  const refreshMarks = page.getByRole("button", { name: "Refresh marks" });
  const refreshGrades = page.getByRole("button", { name: "Refresh results" });
  let report, grades, gradeReads = 0, reports = 0;
  await page.route("**/api/studentsexamview/printstudent-exammarks/**", route => {
    reports++;
    report = route;
  });
  await page.route("**/api/studentgradecard/getregistrationList", route =>
    route.fulfill({ json: { response: { registrations: [] } } }));
  await page.route("**/api/studentgradecard/getstudentinfo", route => {
    gradeReads++;
    grades = route;
  });
  await refreshMarks.click();
  await expect.poll(() => reports).toBe(1);
  await cgpa.click();
  await refreshGrades.click();
  await expect.poll(() => gradeReads).toBe(1);
  await marks.click();
  await expect(refreshMarks).toBeDisabled();
  await expect(page.getByText("Updated Subject", { exact: true })).toBeVisible();
  await expect(page.getByText(/Checking full report/)).toBeVisible();
  await cgpa.click();
  await expect(refreshGrades).toBeDisabled();
  await report.fallback();
  await expect.poll(() => paths(calls).includes("marks-report")).toBe(true);
  await expect(refreshGrades).toBeDisabled();
  await grades.fulfill({ status: 503 });
  await expect(refreshGrades).toBeEnabled();
  await refreshGrades.click();
  await marks.click();
  await expect(refreshMarks).toBeEnabled({ timeout: 10000 });
  await expect(page.getByText("Updated Subject", { exact: true })).toBeVisible();
  expect(reports).toBe(1);
  expect(gradeReads).toBe(1);
  expect(paths(calls)).toEqual(["getsemestercode-exammarks", "getstudent-exammarks", "marks-report"]);
});

test("a marks alert refreshes the latest report without rereading the past semester", async ({ page }) => {
  const calls = await setup(page);
  await navigate(page, "Results");
  const picker = page.getByRole("combobox", { name: "Select semester" });
  await picker.selectOption("past");
  await expect(page.getByText("Past Subject", { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("juet:refresh-tab", { detail: { key: "marks" } })));
  await expect.poll(() => paths(calls)).toContain("marks-report");
  await expect(page.getByRole("button", { name: "Refresh marks" })).toBeEnabled({ timeout: 10000 });
  expect(paths(calls)).toEqual(["getsemestercode-exammarks", "getstudent-exammarks", "marks-report"]);
  await expect(picker).toHaveValue("past");
  await picker.selectOption("current");
  await expect(page.getByText("Updated Subject", { exact: true })).toBeVisible();
});

test("new attendance registration discovers semesters without a report or reverting newer saved marks", async ({ page }) => {
  const calls = await setup(page);
  const next = { registrationid: "new", registrationcode: "2027EVESEM" };
  await page.evaluate(({ session, next }) => {
    const key = feature => "juet.cache." + [feature, session.username, session.instituteid].map(encodeURIComponent).join(":");
    const attendance = JSON.parse(localStorage.getItem(key("att.initial")));
    attendance.data.registrationid = next.registrationid;
    attendance.data.semesters.unshift(next);
    localStorage.setItem(key("att.initial"), JSON.stringify(attendance));
    const latest = JSON.parse(localStorage.getItem(key("marks.latest")));
    const data = { historyRecovered: true, rows: [{ ...latest.data.rows[0], obtainedmarks: 10 }] };
    localStorage.setItem(key("marks.detail") + ":current", JSON.stringify({ data, updatedAt: Date.now() - 1000 }));
  }, { session: SESSION, next });
  let listReads = 0;
  await page.route("**/api/studentcommonsontroller/getsemestercode-exammarks", route => {
    listReads++;
    return route.fulfill({ json: { response: { semestercode: [next, ...semesters] } } });
  });
  await navigate(page, "Results");
  await expect(page.getByRole("combobox").locator("option")).toHaveCount(3);
  await expect(page.locator(".score-header .score-value")).toHaveText("10/10");
  await page.reload();
  await expect(page.locator(".score-header .score-value")).toHaveText("10/10");
  expect(listReads).toBe(1);
  expect(calls).toEqual([]);
});

test("failed scores keep an expanded semester list, saved rows and a retry on return", async ({ page }) => {
  const calls = await setup(page);
  await page.evaluate(session => {
    const key = "juet.cache." + ["marks.latest", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const old = JSON.parse(localStorage.getItem(key));
    old.data.semesters = old.data.semesters.slice(1);
    localStorage.setItem(key, JSON.stringify(old));
  }, SESSION);
  await page.route("**/api/studentsexamview/getstudent-exammarks", route => route.fulfill({ status: 503 }), { times: 1 });
  await navigate(page, "Results");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("combobox").locator("option")).toHaveCount(2);
  await expect(page.getByRole("combobox")).toHaveValue("past");
  await expect(page.locator(".score-header .score-value")).toHaveText("8/10");
  await page.getByRole("radio", { name: "CGPA", exact: true }).click();
  await page.getByRole("radio", { name: "Marks", exact: true }).click();
  await expect.poll(() => paths(calls)).toContain("marks-report");
  await expect(page.getByRole("button", { name: "Refresh marks" })).toBeEnabled({ timeout: 10000 });
  await page.getByRole("combobox").selectOption("current");
  await expect(page.getByText("Updated Subject", { exact: true })).toBeVisible();
  expect(paths(calls).filter(path => path === "getsemestercode-exammarks")).toHaveLength(2);
});

for (const initial of ["current", "past"]) test(`an empty future semester is rechecked at term start from ${initial}`, async ({ page }) => {
  const calls = await setup(page);
  await page.clock.setFixedTime(new Date("2026-07-10T08:00:00Z"));
  await page.evaluate(({ session, initial }) => {
    const key = feature => "juet.cache." + [feature, session.username, session.instituteid].map(encodeURIComponent).join(":");
    const index = JSON.parse(localStorage.getItem(key("marks.latest")));
    index.data.registrationid = initial;
    delete index.data.rows;
    localStorage.setItem(key("marks.latest"), JSON.stringify(index));
    localStorage.setItem(key("marks.detail") + ":current", JSON.stringify({
      data: { rows: [], historyRecovered: true }, updatedAt: Date.parse("2026-06-15T08:00:00Z"),
    }));
  }, { session: SESSION, initial });
  await navigate(page, "Results");
  const picker = page.getByRole("combobox");
  await expect(picker).toHaveValue(initial);
  if (initial === "past") await picker.selectOption("current");
  await expect(page.getByText("Updated Subject", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh marks" })).toBeEnabled({ timeout: 10000 });
  expect(paths(calls)).toEqual(["getsemestercode-exammarks", "getstudent-exammarks", "marks-report"]);
});

test("an unpublished non-future term with a tableless report falls back cleanly and rechecks daily without refetching the fallback term", async ({ page }) => {
  await mockPortal(page);
  const terms = [
    { registrationid: "new", registrationcode: "2027EVESEM" },
    { registrationid: "past", registrationcode: "2026ODDSEM" },
  ];
  const calls = [];
  await page.clock.install({ time: new Date("2027-01-01T17:00:00Z") });
  await page.route("**/api/studentcommonsontroller/getsemestercode-exammarks", route => {
    calls.push("semesters");
    return route.fulfill({ json: { response: { semestercode: terms } } });
  });
  await page.route("**/api/studentsexamview/getstudent-exammarks", route => {
    const id = route.request().postDataJSON().registrationid;
    calls.push(`rows:${id}`);
    const rows = id === "new" ? [] : [{ subjectcode: "CS303", subjectdesc: "ARTIFICIAL INTELLIGENCE", eventcode: "TEST-2", obtainedmarks: 13, fullmarks: 25 }];
    return route.fulfill({ json: { response: { viewmarksbystudent: rows } } });
  });
  await page.route("**/api/studentsexamview/printstudent-exammarks/**", route => {
    const isNew = route.request().url().endsWith("/2027EVESEM");
    calls.push(`report:${isNew ? "new" : "past"}`);
    const file = isNew ? "marks-empty-new.pdf" : "marks-history.pdf";
    return route.fulfill({ contentType: "application/pdf", path: fileURLToPath(new URL(`../fixtures/${file}`, import.meta.url)) });
  });
  await page.addInitScript(session => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    localStorage.setItem("juet.portal.install.dismissedAt.v1", String(Date.now()));
  }, SESSION);
  await page.goto("/#marks");
  const picker = page.getByRole("combobox", { name: "Select semester" });
  await expect(picker).toHaveValue("past");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator(".score-card").filter({ hasText: "CS303" }).locator(".score-header .score-value")).toHaveText("20/40");

  // Next portal day (past 02:00 IST): recheck only `new`, reuse cached `past`.
  calls.length = 0;
  await page.clock.setFixedTime(new Date("2027-01-02T03:00:00Z"));
  await page.reload();
  await expect(page.locator(".score-card").filter({ hasText: "CS303" }).locator(".score-header .score-value")).toHaveText("20/40");
  await expect(page.getByRole("button", { name: "Refresh marks" })).toBeEnabled({ timeout: 10000 });
  expect(calls.sort()).toEqual(["report:new", "rows:new", "semesters"]);
  await expect(page.getByRole("alert")).toHaveCount(0);

  // Explicit Refresh still re-reads the fallback term.
  calls.length = 0;
  await refresh(page, "Refresh marks");
  expect(calls.sort()).toEqual(["report:new", "report:past", "rows:new", "rows:past", "semesters"]);

  await picker.selectOption("new");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(/No marks records found for Even 2027/)).toBeVisible();
});
