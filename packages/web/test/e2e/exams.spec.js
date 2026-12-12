import { test, expect } from "@playwright/test";
import { mockPortal, SESSION } from "./helpers.js";

async function setup(page, { multi = false, scheduleHandler } = {}) {
  await mockPortal(page);
  if (scheduleHandler) await page.route("**/api/**/getstudent-examschedule", scheduleHandler);
  await page.clock.install({ time: new Date("2026-10-23T08:00:00+05:30") });
  await page.addInitScript(({ session, multi, missing }) => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    localStorage.setItem("juet.portal.install.dismissedAt.v1", String(Date.now()));
    const semesters = [{ registrationid: "current", registrationcode: "2026ODDSEM" }];
    if (multi) semesters.push({ registrationid: "past", registrationcode: "2026EVESEM" });
    const cache = (feature, data, parts = []) => {
      const key = [feature, session.username, session.instituteid, ...parts].map(encodeURIComponent).join(":");
      localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data, updatedAt: Date.now() }));
    };
    cache("att.initial", { header: {}, semesters, rows: [] });
    cache("att.lov", { header: {}, semesters });
    cache("exams.sems", semesters);
    const events = [{ exameventid: "event", exameventdesc: "TEST-2" }];
    if (multi) {
      events.push({ exameventid: "third", exameventdesc: "TEST-3" }, { exameventid: "makeup", exameventdesc: "Make-up Test" });
      if (!missing) cache("exams.rows", [
        { datetime: "25/10/2026", datetimeupto: "09:30 am to 12:30 pm", subjectdesc: "Operating Systems", roomcode: "LT-2", seatno: "D7" },
      ], ["current", "third"]);
      cache("exams.rows", [{ datetime: "04/10/2026", subjectdesc: "Algorithms" }], ["current", "makeup"]);
      cache("exams.events", events.slice(0, 2), ["past"]);
      cache("exams.rows", [{ datetime: "14/04/2026", subjectdesc: "Discrete Mathematics" }], ["past", "event"]);
      cache("exams.rows", [{ datetime: "03/05/2026", subjectdesc: "Calculus" }], ["past", "third"]);
    }
    cache("exams.events", events, ["current"]);
    cache("exams.rows", [
      { datetime: "22/10/2026", datetimeupto: "09:30 am to 12:30 pm", subjectdesc: "Computer Networks", roomcode: "LT-3", seatno: "B5" },
      { datetime: "23/10/2026", datetimeupto: "09:30 am to 12:30 pm", subjectdesc: "Artificial Intelligence", roomcode: "LT-3", seatno: "B5" },
      { datetime: "26/10/2026", datetimeupto: "09:30 am to 12:30 pm", subjectdesc: "Probability Theory and Random Processes", roomcode: "LT-4", seatno: "C8" },
      { subjectdesc: "Economics" },
    ], ["current", "event"]);
  }, { session: SESSION, multi, missing: !!scheduleHandler });
  await page.goto("/#exams");
  await expect(page.getByRole("heading", { name: "Exams", exact: true })).toBeVisible();
}

test("All merges exam events by time and keeps completed semesters collapsed", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await setup(page, { multi: true });
  const filter = name => page.getByRole("button", { name, exact: true });
  const subjects = page.locator(".exam-timeline .exam-subject:visible");
  const past = page.locator("summary[aria-label='Past exams (2)']");
  await expect(filter("All")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".exams-page .app-bar-sub")).toHaveCount(0);
  await expect(subjects).toHaveText(["Artificial Intelligence", "Operating Systems", "Probability Theory and Random Processes"]);
  await expect(page.locator(".exam-timeline .exam-time strong:visible")).toHaveText(["T2", "T3", "T2"]);
  await expect(page.locator(".exam-list .exam-subject")).toHaveText("Economics");
  await expect(past).toBeVisible();
  await page.screenshot({ path: `/tmp/exams-all-${test.info().project.name}.png`, scale: "css" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await past.click();
  await expect(subjects.first()).toHaveText("Algorithms");
  await filter("T3").click();
  await expect(subjects).toHaveText(["Operating Systems"]);
  await expect(page.locator(".exam-time strong, .exam-list")).toHaveCount(0);
  await filter("Make-up").click();
  await expect(page.locator("summary[aria-label='Past exams (1)']")).toBeVisible();
  await expect(subjects).toHaveCount(0);
  await filter("T3").click();
  await page.getByLabel("Select semester").selectOption("past");
  await expect(filter("All")).toHaveAttribute("aria-pressed", "true");
  await expect(past).toBeVisible();
  await expect(subjects).toHaveCount(0);
  await expect(page.getByText("No exams scheduled yet.")).toHaveCount(0);
  await past.click();
  await expect(subjects).toHaveText(["Discrete Mathematics", "Calculus"]);
});

test("a missing event can retry without losing or refetching cached exams", async ({ page }) => {
  const reads = [];
  const scheduleHandler = async route => {
    reads.push(route.request().postDataJSON().exameventid);
    if (reads.length === 1) return route.fulfill({ json: { status: { responseStatus: "Failure", message: "Schedule unavailable" } } });
    return route.fulfill({ json: { status: { responseStatus: "Success" }, response: {
      subjectinfo: [{ datetime: "25/10/2026", subjectdesc: "Operating Systems" }],
    } } });
  };
  await setup(page, { multi: true, scheduleHandler });
  await expect(page.getByRole("alert")).toContainText("T3");
  await expect(page.getByText("Artificial Intelligence", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("Operating Systems", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(reads).toEqual(["third", "third"]);
});

test("timeline, icon-only actions and calendar contents work on mobile", async ({ page }) => {
  await setup(page);
  await expect(page.getByRole("img", { name: "Crushed", exact: true })).not.toBeVisible();
  await expect(page.getByRole("img", { name: "Up next", exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "Upcoming", exact: true })).toBeVisible();
  const toggle = page.locator("summary[aria-label='Past exams (1)']");
  await expect(toggle).toHaveAccessibleName("Past exams (1)");
  await toggle.click();
  await expect(page.getByRole("img", { name: "Crushed", exact: true })).toBeVisible();
  await expect(page.locator(".exam-timeline .exam-subject")).toHaveText([
    "Computer Networks", "Artificial Intelligence", "Probability Theory and Random Processes",
  ]);
  await toggle.click();
  await expect(page.getByRole("heading", { name: "Computer Networks", exact: true })).not.toBeVisible();
  await expect(page.getByRole("heading", { name: "Artificial Intelligence", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Probability Theory and Random Processes", exact: true })).toBeVisible();
  const add = page.getByRole("button", { name: "Add Artificial Intelligence to calendar", exact: true });
  await expect(add).toHaveText("");
  await add.click();
  const google = page.getByRole("link", { name: "Google Calendar", exact: true });
  await expect(google).toBeVisible();
  const url = new URL(await google.getAttribute("href"));
  expect(url.searchParams.get("location")).toBe("LT3-B5");
  expect(url.searchParams.get("dates")).toBe("20261023T040000Z/20261023T070000Z");
  await page.keyboard.press("Escape");
  await expect(google).not.toBeVisible();
  await expect(add).toBeFocused();
  await expect(page.getByRole("button", { name: "Calendar unavailable until exam times are announced" })).toBeDisabled();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export upcoming exams", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("exams.ics");
  const stream = await download.createReadStream();
  let content = "";
  for await (const chunk of stream) content += chunk.toString();
  expect(content.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  expect(content).not.toContain("SUMMARY:Computer Networks");
  expect(content).toContain("LOCATION:LT3-B5");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `/tmp/exams-${test.info().project.name}.png`, fullPage: true });
  await page.clock.fastForward(2 * 60 * 60 * 1000);
  await expect(page.getByRole("img", { name: "In progress", exact: true })).toBeVisible();
  await page.clock.fastForward(3 * 60 * 60 * 1000);
  await expect(page.locator("summary[aria-label='Past exams (2)']")).toBeVisible();
  await expect(page.locator(".exam-stop.is-next .exam-subject")).toHaveText("Probability Theory and Random Processes");
});

test("per-exam calendar file and outside dismissal", async ({ page }) => {
  await setup(page);
  const add = page.getByRole("button", { name: "Add Artificial Intelligence to calendar", exact: true });
  await add.click();
  await page.getByRole("heading", { name: "Exams", exact: true }).click();
  await expect(page.getByRole("link", { name: "Google Calendar" })).not.toBeVisible();
  await add.click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Calendar file (.ics)", exact: true }).click();
  const stream = await (await downloadPromise).createReadStream();
  let content = "";
  for await (const chunk of stream) content += chunk.toString();
  expect(content.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(content).toContain("SUMMARY:Artificial Intelligence");
});

test("native bridge receives exam details and falls back when unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    window.__calendarCalls = [];
    window.Capacitor = {
      PluginHeaders: [{ name: "ExamCalendar", methods: [{ name: "insert", rtype: "promise" }] }],
      nativePromise: async (plugin, method, event) => {
        window.__calendarCalls.push({ plugin, method, event });
        if (window.__calendarFail) throw new Error("No calendar app");
      },
    };
  });
  await setup(page);
  const add = page.getByRole("button", { name: "Add Artificial Intelligence to calendar", exact: true });
  await add.click();
  await expect.poll(() => page.evaluate(() => window.__calendarCalls.length)).toBe(1);
  const [call] = await page.evaluate(() => window.__calendarCalls);
  expect(call.plugin).toBe("ExamCalendar");
  expect(call.method).toBe("insert");
  expect(call.event.location).toBe("LT3-B5");
  expect(call.event.start).toBe(Date.parse("2026-10-23T09:30:00+05:30"));
  await expect(page.getByRole("link", { name: "Google Calendar" })).not.toBeVisible();
  await page.evaluate(() => { window.__calendarFail = true; });
  await add.click();
  await expect(page.getByRole("link", { name: "Google Calendar" })).toBeVisible();
});

test("desktop timeline and calendar picker fit without overflow", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setup(page);
  await page.getByRole("button", { name: "Add Artificial Intelligence to calendar", exact: true }).click();
  await expect(page.getByRole("link", { name: "Google Calendar" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: `/tmp/exams-desktop-${test.info().project.name}.png`, fullPage: true });
});

async function nativeExportBridge(page, { legacy = false } = {}) {
  await page.addInitScript(({ legacy }) => {
    window.androidBridge = {};
    window.__calendarCalls = [];
    // A native export must never try a WebView blob download.
    URL.createObjectURL = () => { throw new Error("Blob downloads are unavailable in WebView"); };
    window.Capacitor = {
      PluginHeaders: legacy ? [] : [{ name: "ExamCalendar", methods: [
        { name: "insert", rtype: "promise" }, { name: "exportCalendar", rtype: "promise" },
      ] }],
      nativePromise: async (plugin, method, data) => {
        window.__calendarCalls.push({ plugin, method, data });
        if (method === "insert") throw new Error("No calendar app");
        if (window.__exportFail) throw new Error("Could not save file");
        return { cancelled: Boolean(window.__exportCancelled) };
      },
    };
  }, { legacy });
}

test("native bulk and single-exam files use the save bridge, including cancellation", async ({ page }) => {
  await nativeExportBridge(page);
  await setup(page);
  const bulk = page.getByRole("button", { name: "Export upcoming exams", exact: true });
  await bulk.click();
  await expect(bulk).toBeEnabled();
  const [call] = await page.evaluate(() => window.__calendarCalls);
  expect(call.method).toBe("exportCalendar");
  expect(call.data.content.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  expect(call.data.content).toContain("LOCATION:LT3-B5");
  await page.getByRole("button", { name: "Add Artificial Intelligence to calendar", exact: true }).click();
  await page.getByRole("button", { name: "Calendar file (.ics)", exact: true }).click();
  await expect(page.getByRole("link", { name: "Google Calendar" })).not.toBeVisible();
  const calls = await page.evaluate(() => window.__calendarCalls);
  expect(calls.map((call) => call.method)).toEqual(["exportCalendar", "insert", "exportCalendar"]);
  expect(calls[2].data.content.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  await page.evaluate(() => { window.__exportCancelled = true; });
  await bulk.click();
  await expect(bulk).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("native write failures show a retryable error instead of pretending to download", async ({ page }) => {
  await nativeExportBridge(page);
  await setup(page);
  await page.evaluate(() => { window.__exportFail = true; });
  const bulk = page.getByRole("button", { name: "Export upcoming exams", exact: true });
  await bulk.click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t save calendar");
  await expect(bulk).toBeEnabled();
  await page.evaluate(() => { window.__exportFail = false; });
  await bulk.click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.evaluate(() => { window.__exportFail = true; });
  await page.getByRole("button", { name: "Add Artificial Intelligence to calendar", exact: true }).click();
  const single = page.getByRole("button", { name: "Calendar file (.ics)", exact: true });
  await single.click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t save calendar");
  await expect(single).toBeEnabled();
  await page.evaluate(() => { window.__exportFail = false; });
  await single.click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("legacy APKs offer Google Calendar without broken file-export actions", async ({ page }) => {
  await nativeExportBridge(page, { legacy: true });
  await setup(page);
  await expect(page.getByRole("button", { name: "Export upcoming exams", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Add Artificial Intelligence to calendar", exact: true }).click();
  await expect(page.getByRole("link", { name: "Google Calendar" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Calendar file (.ics)", exact: true })).toHaveCount(0);
});

test("parked Exams and Calendar clocks sleep and catch up on return", async ({ page }) => {
  await setup(page);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(page.getByRole("img", { name: "Up next", exact: true })).toBeVisible();
  await nav.getByText("Calendar").click();
  await expect(page.getByRole("heading", { name: "Academic calendar", exact: true })).toBeVisible();
  await nav.getByText("Attendance").click();
  await page.clock.fastForward(2 * 60 * 60 * 1000);
  await nav.getByText("Exams").click();
  await expect(page.getByRole("img", { name: "In progress", exact: true })).toBeVisible();
  await page.clock.fastForward(3 * 60 * 60 * 1000);
  await expect(page.locator("summary[aria-label='Past exams (2)']")).toBeVisible();
});
