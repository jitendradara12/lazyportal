import { test, expect } from "@playwright/test";
import { portalApiPolicy } from "../../../core/src/portalTransport.js";
import { computeSubjectRowChecksum } from "../../src/lib/portalSchedule.ts";
import { mockPortal, SESSION, waitForLogin } from "./helpers.js";

async function mockNative(page, widget = false) {
  await page.addInitScript(widget => {
    window.__native = { enabled: false, haptics: 0, hides: 0, mounts: [], widget: [] };
    window.androidBridge = {};
    window.Capacitor = {
      PluginHeaders: [{ name: "NativeInteractions", methods: [
        ...(widget ? ["syncWidgetAttendance", "clearWidgetAttendance"].map(name => ({ name, rtype: "promise" })) : []),
        { name: "addListener", rtype: "callback" },
        ...["removeAllListeners", "removeListener", "setBackEnabled", "defaultBack", "haptic", "hideKeyboard", "screenMounted"].map((name) => ({ name, rtype: "promise" })),
      ] }],
      nativeCallback(_plugin, method, _options, callback) {
        if (method === "addListener") window.__native.back = callback;
        return "test-listener";
      },
      async nativePromise(_plugin, method, options) {
        if (method === "syncWidgetAttendance") window.__native.widget.push(options);
        if (method === "clearWidgetAttendance") window.__native.widget.push(null);
        if (method === "setBackEnabled") window.__native.enabled = options.enabled;
        if (method === "haptic") window.__native.haptics++;
        if (method === "hideKeyboard") window.__native.hides++;
        if (method === "screenMounted") window.__native.mounts.push({
          heading: document.querySelector("#root h1")?.textContent,
          fields: Object.keys(options ?? {}),
        });
      },
    };
  }, widget);
}

async function dashboard(page, { widget = false, session = SESSION } = {}) {
  await mockPortal(page);
  await mockNative(page, widget);
  const row = { subjectid: "subject1", subjectcode: "TEST SUBJECT(CS101)", Psubjectcomponentid: "p1", Ppercentage: 100 };
  await page.addInitScript(({ session, row, checksum }) => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    const semesters = [{ registrationid: "sem1", registrationcode: "2026ODDSEM" }];
    const cache = (feature, data, parts = [], extra = {}) => {
      const key = [feature, session.username, session.instituteid, ...parts].map(encodeURIComponent).join(":");
      localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data, updatedAt: Date.now(), ...extra }));
    };
    cache("att.initial", { header: null, semesters, rows: [row] });
    cache("att.lov", { header: null, semesters });
    cache("exams.sems", semesters);
    cache("exams.events", [{ exameventid: "event1" }], ["sem1"]);
    cache("exams.rows", [{ subjectdesc: "TEST EXAM (CS101)", datetime: "01/12/2099", datetimefrom: "09:00 AM", datetimeupto: "12:00 PM" }], ["sem1", "event1"]);
    cache("att.subject", { P: { student_attdsummarylist: [{ datetime: "1/10/2026 09:00 AM", present: "Y" }] } }, ["sem1", "subject1"], { checksum });
  }, { session, row, checksum: computeSubjectRowChecksum(row) });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
}

test("widget receives the committed summary, follows saved preferences and clears on logout", async ({ page }) => {
  await dashboard(page, { widget: true });
  const latest = () => page.evaluate(() => window.__native.widget.at(-1));
  const model = target => ({
    version: 1, title: `Attendance · ${target}%`, badge: "All safe",
    rows: [{ name: "Test Subject", pct: "100.0%", meta: "Cannot bunk more" }],
  });
  await expect.poll(latest).toEqual(model(70));
  await page.getByRole("navigation", { name: "Main" }).getByText("More").click();
  await page.getByRole("button", { name: "Edit target choices" }).click();
  await page.getByRole("textbox", { name: "Target choice 1" }).fill("67");
  await page.getByRole("button", { name: "Save target choices" }).click();
  await expect.poll(latest).toEqual(model(67));
  const discreet = page.getByRole("switch", { name: "Discreet mode" });
  await discreet.click();
  await expect.poll(latest).toEqual({
    version: 1, title: "Attendance", badge: "Discreet",
    rows: [{ name: "Open JUET Portal", pct: "", meta: "View attendance in the app" }],
  });
  await discreet.click();
  await expect.poll(latest).toEqual(model(67));
  await page.getByRole("button", { name: "Logout", exact: true }).click();
  await waitForLogin(page);
  expect(await latest()).toBeNull();
});

async function delayedHistory(page) {
  await mockPortal(page);
  await mockNative(page, true);
  await page.addInitScript(({ session, policy }) => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    const key = ["att.initial", session.username, session.instituteid].map(encodeURIComponent).join(":");
    const data = {
      semesters: [{ registrationid: "sem1", registrationcode: "2026ODDSEM" }],
      rows: [{ subjectid: "subject1", subjectcode: "Math", Lsubjectcomponentid: "l1", Lpercentage: 100 }],
    };
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data, updatedAt: Date.now() }));
    window.finishHistory = {};
    window.Capacitor.PluginHeaders.push({ name: "PortalHttp",
      methods: ["request", "capabilities", "cancel"].map(name => ({ name, rtype: "promise" })) });
    const native = window.Capacitor.nativePromise;
    window.Capacitor.nativePromise = async (plugin, method, options) => {
      if (plugin !== "PortalHttp") return native(plugin, method, options);
      if (method === "capabilities") return policy;
      if (method !== "request") return;
      let response;
      if (options.path.endsWith("getstudentattendancedetail")) {
        response = { studentattendancelist: ["Physics", "Networks"].map(name => ({
          subjectid: name, subjectcode: name, Lsubjectcomponentid: name, Lpercentage: 100,
        })) };
      } else if (options.path.endsWith("getstudentsubjectpersentage")) {
        const { subjectid } = JSON.parse(options.body);
        await new Promise(resolve => { window.finishHistory[subjectid] = resolve; });
        response = { student_attdsummarylist: [{ datetime: "01/10/2026 09:00 AM", present: "Y" }] };
      } else {
        response = { headerlist: [{ stynumber: "4" }], semlist: data.semesters };
      }
      return { status: 200, headers: { "content-type": "application/json" },
        body: btoa(JSON.stringify({ status: { responseStatus: "Success" }, response })) };
    };
  }, { session: SESSION, policy: portalApiPolicy });
  await page.goto("/");
  await page.waitForFunction(() => !!window.finishHistory.subject1);
}

test("widget follows target changes while class history is pending and publishes final advice", async ({ page }) => {
  await delayedHistory(page);
  const latest = () => page.evaluate(() => window.__native.widget.at(-1));
  await expect.poll(latest).toMatchObject({ rows: [{ meta: "Class counts unavailable" }] });
  await page.getByRole("navigation", { name: "Main" }).getByText("More").click();
  await page.getByRole("button", { name: "Edit target choices" }).click();
  await page.getByRole("textbox", { name: "Target choice 1" }).fill("67");
  await page.getByRole("button", { name: "Save target choices" }).click();
  await expect.poll(latest).toMatchObject({ title: "Attendance · 67%" });
  await page.evaluate(() => window.finishHistory.subject1());
  await expect.poll(latest).toMatchObject({ rows: [{ meta: "Cannot bunk more" }] });
});

test("manual refresh publishes the overview and final widget without per-subject writes", async ({ page }) => {
  await delayedHistory(page);
  await page.evaluate(() => window.finishHistory.subject1());
  const updates = () => page.evaluate(() => window.__native.widget);
  await expect.poll(async () => (await updates()).at(-1)?.rows[0].meta).toBe("Cannot bunk more");
  await page.evaluate(() => { window.__native.widget = []; });
  await page.getByRole("button", { name: "Refresh attendance" }).click();
  await page.waitForFunction(() => !!window.finishHistory.Physics && !!window.finishHistory.Networks);
  await expect.poll(updates).toMatchObject([{ rows: [
    { name: "Physics", meta: "Class counts unavailable" }, { name: "Networks", meta: "Class counts unavailable" },
  ] }]);
  await page.evaluate(() => window.finishHistory.Physics());
  await expect(page.getByRole("button", { name: /Physics, .*attendance/ })).toContainText("1/1 classes");
  expect(await updates()).toHaveLength(1);
  await page.evaluate(() => window.finishHistory.Networks());
  await expect.poll(updates).toMatchObject([expect.anything(), { rows: [
    { meta: "Cannot bunk more" }, { meta: "Cannot bunk more" },
  ] }]);
});

test("changing institute clears the previous widget before publishing new subjects", async ({ page }) => {
  const institutelist = [{ value: SESSION.instituteid, label: "First" }, { value: "second", label: "Second" }];
  await dashboard(page, { widget: true, session: { ...SESSION, institutelist } });
  await expect.poll(() => page.evaluate(() => window.__native.widget.at(-1)?.rows.length)).toBe(1);
  await page.getByRole("navigation", { name: "Main" }).getByText("More").click();
  await page.evaluate(() => { window.__native.widget = []; });
  await page.getByRole("combobox", { name: "Select institute" }).selectOption("second");
  await expect.poll(() => page.evaluate(() => window.__native.widget[0])).toBeNull();
  expect(await page.evaluate(() => window.__native.widget.some(data => data?.rows.some(row => row.name === "Test Subject")))).toBe(false);
});

test("signed-out startup clears any widget left by an interrupted logout", async ({ page }) => {
  await mockPortal(page);
  await mockNative(page, true);
  await page.goto("/");
  await waitForLogin(page);
  await expect.poll(() => page.evaluate(() => window.__native.widget.at(-1))).toBeNull();
});

test("demo attendance stays out of the widget", async ({ page }) => {
  await dashboard(page, { widget: true, session: { ...SESSION, token: "demo-token" } });
  await expect(page.getByRole("button", { name: /Test Subject, .*attendance/i })).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByText("More").click();
  await page.getByRole("switch", { name: "Discreet mode" }).click();
  expect(await page.evaluate(() => window.__native.widget)).toEqual([null]);
});

test("an older APK without widget methods can display attendance and log out", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await dashboard(page);
  await expect(page.getByRole("button", { name: /Test Subject, .*attendance/i })).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByText("More").click();
  await page.getByRole("button", { name: "Logout", exact: true }).click();
  await waitForLogin(page);
  expect(errors).toEqual([]);
});

test("native mount waits for the login chunk and skips the boot spinner", async ({ page }) => {
  await mockPortal(page);
  await mockNative(page);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route("**/pages/LoginPage.tsx*", async route => {
    await pending;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "commit" });
    await expect(page.locator(".boot-fallback")).toBeVisible();
    expect(await page.evaluate(() => window.__native.mounts)).toEqual([]);
  } finally {
    release();
  }
  await waitForLogin(page);
  expect(await page.evaluate(() => window.__native.mounts)).toEqual([{ heading: "Sign in", fields: [] }]);
});

test("native mount reports the signed-in screen only once across tab switches", async ({ page }) => {
  await dashboard(page);
  await page.getByRole("navigation", { name: "Main" }).getByText("More").click();
  await expect(page.getByRole("heading", { name: "More", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__native.mounts)).toEqual([{ heading: "Attendance", fields: [] }]);
});

const back = async (page) => {
  await expect.poll(() => page.evaluate(() => window.__native.enabled)).toBe(true);
  await page.evaluate(() => window.__native.back({}));
};

for (const native of [false, true]) test(`Attendance navigation from a direct tab link stays inside the ${native ? "Android" : "browser"} app`, async ({ page }) => {
  await mockPortal(page);
  if (native) await mockNative(page);
  await page.route("**/before-app", route => route.fulfill({ contentType: "text/html", body: "Previous page" }));
  await page.goto("/before-app");
  await page.addInitScript(session => localStorage.setItem("juet.portal.session.v1", JSON.stringify(session)), SESSION);
  await page.goto("/#more");
  const navigation = page.getByRole("navigation", { name: "Main" });
  await expect(navigation.getByRole("button", { name: "More", exact: true })).toHaveAttribute("aria-current", "page");
  await navigation.getByRole("button", { name: /^Attendance/ }).click();
  await expect(page).toHaveURL("http://127.0.0.1:5173/");
  await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
});

test("Attendance navigation still consumes the app's tab history after a reload", async ({ page }) => {
  await dashboard(page);
  const navigation = page.getByRole("navigation", { name: "Main" });
  await navigation.getByRole("button", { name: "Results", exact: true }).click();
  await navigation.getByRole("button", { name: "More", exact: true }).click();
  await page.reload();
  await navigation.getByRole("button", { name: /^Attendance/ }).click();
  await expect(page).toHaveURL("http://127.0.0.1:5173/");
  expect(await page.evaluate(() => history.state)).toBeNull();
  await page.goForward();
  await expect(page).toHaveURL("http://127.0.0.1:5173/#more");
});

test("notification and manual tab switches share a history entry and keep calendar state", async ({ page }) => {
  await mockPortal(page);
  await mockNative(page);
  await page.clock.install({ time: new Date("2026-10-25T12:00:00+05:30") });
  await page.addInitScript(session => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    window.refreshes = [];
    window.addEventListener("juet:refresh-tab", e => window.refreshes.push(e.detail.key));
  }, SESSION);
  await page.goto("/?tab=calendar&refresh=1");
  const nav = page.getByRole("navigation", { name: "Main" });
  const holidays = page.getByRole("button", { name: "Holidays", exact: true });
  await expect(holidays).toBeVisible();
  await expect(page).toHaveURL("http://127.0.0.1:5173/#calendar");
  expect(await page.evaluate(() => [window.__native.haptics, window.refreshes])).toEqual([0, ["calendar"]]);
  const entries = await page.evaluate(() => history.length);
  await holidays.click();
  await page.evaluate(() => window.scrollTo({ top: 180, behavior: "instant" }));
  await nav.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("heading", { name: "More", exact: true })).toBeVisible();
  await nav.getByRole("button", { name: "Calendar", exact: true }).click();
  await expect(holidays).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(180, 0);
  expect(await page.evaluate(() => history.length)).toBe(entries);
  await back(page);
  await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
  await expect(page).toHaveURL("http://127.0.0.1:5173/");
});

test("a missing tab only retries on demand, then leaves saved attendance usable", async ({ page }) => {
  const reads = [0, 0];
  let navigations = 0;
  await page.route("**/src/pages/MorePage.tsx*", route => {
    reads[navigations - 1]++;
    return route.abort();
  });
  page.on("request", request => { if (request.isNavigationRequest()) navigations++; });
  await dashboard(page);
  await expect.poll(() => reads[0]).toBe(1);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(navigations).toBe(1);
  expect(reads).toEqual([1, 0]);
  await back(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByText("More").click();
  await expect(page.getByRole("alert")).toContainText("This tab couldn’t load");
  expect(navigations).toBe(2);
  // WebKit retries the failed prefetch on tap. Chromium caches its rejection.
  expect([1, 2]).toContain(reads[0]);
  expect(reads[1]).toBe(1);
  const afterRecovery = [...reads];
  await back(page);
  await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
  await nav.getByText("More").click();
  await expect(page.getByRole("alert")).toContainText("This tab couldn’t load");
  expect(navigations).toBe(2);
  expect(reads).toEqual(afterRecovery);
});

test("Android Back closes attendance, returns home, then releases system Back", async ({ page }) => {
  await dashboard(page);
  await expect.poll(() => page.evaluate(() => window.__native.enabled)).toBe(false);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await back(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__native.enabled)).toBe(false);
  await page.getByRole("navigation").getByRole("button", { name: "Results", exact: true }).click();
  await back(page);
  await expect(page.getByRole("navigation").getByRole("button", { name: "Attendance", exact: true })).toHaveAttribute("aria-current", "page");
  await expect.poll(() => page.evaluate(() => window.__native.enabled)).toBe(false);
});

test("hidden attendance sheets do not intercept Back from another tab", async ({ page }) => {
  await dashboard(page);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await page.evaluate(() => { window.location.hash = "marks"; });
  await expect(page.getByRole("navigation").getByRole("button", { name: "Results", exact: true })).toHaveAttribute("aria-current", "page");
  // Inspect the first frame on return, before a tab animation can finish.
  await page.addStyleTag({ content: ".tab-panel, .page-body { animation-play-state: paused !important; }" });
  await back(page);
  await expect(page.getByRole("dialog")).toBeVisible();
  const coversNavigation = await page.locator(".att-sheet-backdrop").evaluate(el =>
    el.contains(document.elementFromPoint(innerWidth / 2, innerHeight - 20)));
  expect(coversNavigation).toBe(true);
  await back(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("selection haptics happen on changes and skip repeated selection", async ({ page }) => {
  await dashboard(page);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await page.getByRole("radio", { name: "80%", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__native.haptics)).toBe(1);
  await page.getByRole("radio", { name: "80%", exact: true }).click();
  expect(await page.evaluate(() => window.__native.haptics)).toBe(1);
  await page.getByRole("button", { name: "What-if calculator" }).click();
  await page.getByRole("button", { name: "Increase Present" }).click();
  await expect.poll(() => page.evaluate(() => window.__native.haptics)).toBe(2);
});

test("calendar menus close before leaving Exams", async ({ page }) => {
  await dashboard(page);
  await page.getByRole("navigation").getByRole("button", { name: "Exams", exact: true }).click();
  await page.getByRole("button", { name: /Add Test Exam to calendar/i }).click();
  await expect(page.getByRole("group", { name: "Add to calendar" })).toBeVisible();
  await back(page);
  await expect(page.getByRole("group", { name: "Add to calendar" })).toHaveCount(0);
  await expect(page.getByRole("navigation").getByRole("button", { name: "Exams", exact: true })).toHaveAttribute("aria-current", "page");
  await back(page);
  await expect.poll(() => page.evaluate(() => window.__native.enabled)).toBe(false);
});

test("Android Back closes an academic calendar menu, then returns home", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-25T12:00:00+05:30") });
  await dashboard(page);
  await page.getByRole("navigation").getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Add Holi break to calendar", exact: true }).click();
  await expect(page.getByRole("group", { name: "Add to calendar" })).toBeVisible();
  await back(page);
  await expect(page.getByRole("group", { name: "Add to calendar" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Academic calendar", exact: true })).toBeVisible();
  await back(page);
  await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__native.enabled)).toBe(false);
});

test("reconnect takes Back before the subject sheet underneath it", async ({ page }) => {
  await dashboard(page);
  await page.getByRole("button", { name: /Test Subject, .*attendance/i }).click();
  await page.evaluate(async () => {
    const resource = performance.getEntriesByType("resource").find((r) => new URL(r.name).pathname === "/src/lib/portal.ts");
    const { setSessionStatus } = await import(resource.name);
    setSessionStatus("expired");
  });
  await page.getByRole("button", { name: "Reconnect", exact: true }).dispatchEvent("click");
  await expect(page.getByRole("dialog", { name: "Renew session" })).toBeVisible();
  await back(page);
  await expect(page.getByRole("dialog", { name: "Renew session" })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Test Subject" })).toBeVisible();
  await back(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test.describe("desktop logout", () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1440, height: 1280 } });

  test("the sign-in card stays centered after resizing and logging out", async ({ page }) => {
    await mockPortal(page);
    await page.addInitScript(session => {
      localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
      localStorage.setItem("juet.portal.last_user", session.username);
    }, SESSION);
    await page.goto("/#more");
    const logout = page.getByRole("button", { name: "Logout", exact: true });
    await expect(logout).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await logout.click();
    await waitForLogin(page);
    await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
    const card = page.locator(".auth-card-container");
    await expect.poll(() => card.evaluate(el => {
      const { top, bottom } = el.getBoundingClientRect();
      return Math.abs(top - (innerHeight - bottom));
    })).toBeLessThan(2);
  });
});

test("reconnect scrolls its dialog to keep captcha visible above the keyboard", async ({ page }) => {
  await dashboard(page);
  await page.evaluate(async () => {
    const resource = performance.getEntriesByType("resource").find((r) => new URL(r.name).pathname === "/src/lib/portal.ts");
    const { setSessionStatus } = await import(resource.name);
    setSessionStatus("expired");
  });
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Renew session" });
  await expect(dialog.getByLabel("Password", { exact: true })).toBeVisible();
  const captcha = dialog.getByLabel("Captcha", { exact: true });
  await captcha.focus();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, "height", { configurable: true, get: () => 360 });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator("html")).toHaveAttribute("data-keyboard-open", "");
  await expect.poll(() => captcha.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(344);
  await expect(dialog.locator(".auth-captcha-group")).toBeInViewport({ ratio: 1 });
  await expect.poll(() => dialog.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test("login keyboard advances fields and keeps the active field above a reduced viewport", async ({ page }) => {
  await mockPortal(page);
  await page.goto("/");
  await waitForLogin(page);
  await page.locator("#auth-username").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Captcha", { exact: true })).toBeFocused();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, "height", { configurable: true, get: () => 360 });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator("html")).toHaveAttribute("data-keyboard-open", "");
  await expect.poll(() => page.getByLabel("Captcha", { exact: true }).evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(360);
  await expect.poll(() => page.locator(".auth-captcha-group").evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
  await page.evaluate(() => {
    delete window.visualViewport.height;
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator("html")).not.toHaveAttribute("data-keyboard-open", "");
});

test("Results and More share one alerts status read when the app resumes", async ({ page }) => {
  await mockPortal(page);
  await page.addInitScript(session => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    window.androidBridge = {};
    window.reads = 0;
    window.permission = "prompt";
    window.Capacitor = {
      PluginHeaders: [{ name: "Alerts", methods: [
        { name: "getStatus", rtype: "promise" },
        { name: "setMuted", rtype: "promise" },
        { name: "consumePendingAction", rtype: "promise" },
        { name: "addListener", rtype: "callback" },
      ] }],
      nativeCallback() { return "listener"; },
      async nativePromise(plugin, method) {
        if (method === "setMuted") return new Promise((_, reject) => {
          window.rejectMute = () => reject(new Error("Could not save"));
        });
        if (method !== "getStatus") return {};
        window.reads++;
        return { supported: true, permission: window.permission, muted: false };
      },
    };
  }, SESSION);
  await page.goto("/#marks");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(page.getByText("Get notified when marks or SGPA drop")).toBeVisible();
  await nav.getByText("More").click();
  await expect(page.getByText("Permission needed")).toBeVisible();
  await page.evaluate(() => {
    window.reads = 0;
    window.permission = "granted";
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByText("Marks & exams", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.reads)).toBe(1);
  const mute = page.getByRole("switch", { name: "Mute alerts" });
  await mute.click();
  await expect(mute).toBeChecked();
  await page.evaluate(async () => {
    window.dispatchEvent(new Event("focus"));
    await new Promise(resolve => requestAnimationFrame(() => resolve()));
    window.rejectMute();
  });
  expect(await page.evaluate(() => window.reads)).toBe(1);
  await expect(mute).not.toBeChecked();
  await nav.getByText("Results").click();
  await expect(page.getByText("Get notified when marks or SGPA drop")).toHaveCount(0);
});
