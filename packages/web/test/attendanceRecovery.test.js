import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { values, session, semester, sessionCacheKey, cache, selectSemester, render } from "./fixtures/views.js";
import { auditRow, auditLogs, overview, base, cacheHistory } from "./fixtures/attendanceRows.js";
import { SubjectDetailSheet } from "./fixtures/sheet.js";
import { load } from "./fixtures/ssr.js";

const { AttendancePage } = await load("/src/pages/AttendancePage.tsx");
const { client } = await load("/src/lib/portal.ts");
const { pauseAttendanceSync, syncAttendanceDetails, runManualAttendanceRefresh } = await load("/src/lib/attendanceSync.ts");
const { refreshSubjectDetail } = await load("/src/lib/subjectHistory.ts");
const { getCached, invalidateCacheGeneration } = await load("/src/hooks/useFeature.ts");

test("malformed object responses preserve the old history", async (t) => {
  const row = auditRow("malformed-object", 80);
  const key = cacheHistory({ ...row, Ppercentage: 100 }, 7);
  let response;
  t.mock.method(client, "post", async () => ({ response }));
  for (response of [{}, { summary: [null] }]) {
    await assert.rejects(runManualAttendanceRefresh({ session, baselineRows: [row], readOverview: async () => overview([row]) }), /incomplete class records/);
    assert.equal(getCached(key).data.P.student_attdsummarylist.length, 7);
  }
});

test("background detail retry reuses successful subjects", async (t) => {
  const rows = [auditRow("retry1"), auditRow("retry2")];
  const calls = [];
  let fail = true;
  t.mock.method(client, "post", async (_path, payload) => {
    calls.push(payload.subjectid);
    if (payload.subjectid === "retry2" && fail) throw new Error("Try again");
    return { response: auditLogs(5) };
  });
  assert.equal((await syncAttendanceDetails({ session, rows, base })).complete, false);
  fail = false;
  assert.equal((await syncAttendanceDetails({ session, rows, base })).complete, true);
  assert.deepEqual(calls.sort(), ["retry1", "retry2", "retry2"]);
});

test("an open sheet pauses queued subjects and resume reuses its completed read", async (t) => {
  const rows = Array.from({ length: 7 }, (_, i) => auditRow(`pause${i + 1}`));
  let finishFirst, firstStarted;
  const gate = new Promise(resolve => { finishFirst = resolve; });
  const started = new Promise((resolve) => { firstStarted = resolve; });
  const calls = [];
  t.mock.method(client, "post", async (_path, payload) => {
    calls.push(payload.subjectid);
    if (["pause1", "pause2", "pause3", "pause4", "pause5", "pause6"].includes(payload.subjectid)) {
      if (calls.length === 6) firstStarted();
      await gate;
    }
    return { response: auditLogs(8) };
  });
  const batch = syncAttendanceDetails({ session, rows, base });
  await started;
  const resume = pauseAttendanceSync();
  try {
    finishFirst();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ["pause1", "pause2", "pause3", "pause4", "pause5", "pause6"]);
    await refreshSubjectDetail(session, rows[6], base);
    assert.deepEqual(calls, ["pause1", "pause2", "pause3", "pause4", "pause5", "pause6", "pause7"]);
  } finally {
    resume();
  }
  assert.equal((await batch).complete, true);
  assert.deepEqual(calls, ["pause1", "pause2", "pause3", "pause4", "pause5", "pause6", "pause7"]);
});

test("a timed-out manual refresh keeps cache, releases both shared maps, and retries once", async (t) => {
  const { createClient } = await import("../../core/src/client.js");
  const row = auditRow("timeout", 80);
  cacheHistory({ ...row, Ppercentage: 100 }, 7);
  let signal, fail = true, calls = 0;
  const transportClient = createClient({ baseUrl: "https://fixture.invalid", requestTimeoutMs: 10,
    fetchImpl: async (_url, init) => {
      calls++;
      signal = init.signal;
      if (fail) return new Promise(() => {});
      return new Response(JSON.stringify({ response: auditLogs(10, 8) }));
    },
  });
  t.mock.method(client, "post", transportClient.post);
  const run = () => runManualAttendanceRefresh({ session, baselineRows: [row], readOverview: async () => overview([row]) });
  const key = sessionCacheKey("att.subject", session, "sem1", row.subjectid);
  const before = getCached(key);
  await assert.rejects(run, (error) => error.code === "REQUEST_TIMEOUT");
  assert.equal(signal.aborted, true);
  assert.deepEqual(getCached(key), before);
  assert.equal(values.get("juet.portal.last_sync"), undefined);
  fail = false;
  const result = await run();
  assert.equal(result.changed, true);
  assert.equal(calls, 2);
});

test("a manual refresh cannot settle using a shared read from an older overview", async (t) => {
  const oldRow = auditRow("overview-race", 100);
  const row = { ...oldRow, Ppercentage: 80 };
  let resolveOld, startedOld, resolveNew, startedNew;
  const oldStarted = new Promise((resolve) => { startedOld = resolve; });
  const newStarted = new Promise((resolve) => { startedNew = resolve; });
  let calls = 0;
  t.mock.method(client, "post", async () => {
    calls++;
    return new Promise((resolve) => {
      if (calls === 1) { resolveOld = resolve; startedOld(); }
      else { resolveNew = resolve; startedNew(); }
    });
  });
  const expanded = refreshSubjectDetail(session, oldRow, base);
  await oldStarted;
  const manual = runManualAttendanceRefresh({ session, baselineRows: [oldRow], readOverview: async () => overview([row]) });
  // Let manual refresh join the older in-flight read before completing it.
  await new Promise((resolve) => setImmediate(resolve));
  resolveOld({ response: auditLogs(8) });
  await expanded;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 2, "read again using the newer overview");
  await newStarted;
  resolveNew({ response: auditLogs(10, 8) });
  const result = await manual;
  assert.equal(result.changed, true);
});

test("partial component retries reuse a completed lecture", async (t) => {
  const row = { subjectid: "partial-components", subjectcode: "Test(PC1)",
    Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "tutorial", LTpercentage: 100 };
  const key = sessionCacheKey("att.subject", session, "sem1", row.subjectid);
  values.set(`juet.cache.${key}`, JSON.stringify({
    data: { L: auditLogs(8), T: auditLogs(3) }, updatedAt: Date.now() - 1000, checksum: "old",
  }));
  const before = getCached(key);
  const calls = [];
  let failTutorial = true;
  t.mock.method(client, "post", async (_path, payload) => {
    const component = payload.cmpidkey[0].subjectcomponentid;
    calls.push(component);
    if (component === "tutorial" && failTutorial) throw new Error("Tutorial unavailable");
    return { response: auditLogs(component === "lecture" ? 9 : 4) };
  });
  const run = () => runManualAttendanceRefresh({ session, baselineRows: [row], readOverview: async () => overview([row]) });
  await assert.rejects(run, /Tutorial unavailable/);
  assert.deepEqual(getCached(key), before);
  failTutorial = false;
  await run();
  assert.deepEqual(calls, ["lecture", "tutorial", "tutorial"]);
});

for (const change of ["overview", "component", "semester", "account", "institute", "portal day"]) {
  test(`partial components are discarded after a changed ${change}`, async (t) => {
    const row = { subjectid: "partial-scope", subjectcode: "Test(PS1)",
      Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "tutorial", LTpercentage: 100 };
    let fail = true, lectureReads = 0;
    t.mock.method(client, "post", async (_path, payload) => {
      if (payload.cmpidkey[0].subjectcomponentid.startsWith("lecture")) {
        lectureReads++;
        return { response: auditLogs(9, change === "overview" && !fail ? 8 : 9) };
      }
      if (fail) throw new Error("Tutorial unavailable");
      return { response: auditLogs(change === "overview" ? 1 : 4) };
    });
    await assert.rejects(refreshSubjectDetail(session, row, base));
    fail = false;
    const nextRow = { ...row }, nextSession = { ...session }, nextBase = { ...base };
    if (change === "overview") nextRow.LTpercentage = 90;
    if (change === "component") nextRow.Lsubjectcomponentid = "lecture-new";
    if (change === "semester") nextBase.registrationid = "sem2";
    if (change === "account") nextSession.username = "other-student";
    if (change === "institute") nextSession.instituteid = "other-campus";
    if (change === "portal day") {
      const nextDay = Date.now() + 86400000;
      t.mock.method(Date, "now", () => nextDay);
    }
    await refreshSubjectDetail(nextSession, nextRow, nextBase);
    assert.equal(lectureReads, 2);
  });
}

test("malformed completed components are fetched again and a full success clears partial retry reuse", async (t) => {
  const row = { subjectid: "partial-malformed", subjectcode: "Test(PM1)",
    Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "tutorial", LTpercentage: 100 };
  let fail = true, lectureReads = 0;
  t.mock.method(client, "post", async (_path, payload) => {
    if (payload.cmpidkey[0].subjectcomponentid === "lecture") {
      lectureReads++;
      return { response: fail ? {} : auditLogs(9) };
    }
    if (fail) throw new Error("Tutorial unavailable");
    return { response: auditLogs(4) };
  });
  await assert.rejects(refreshSubjectDetail(session, row, base));
  fail = false;
  await refreshSubjectDetail(session, row, base);
  assert.equal(lectureReads, 2, "malformed lecture was not reused");
  await refreshSubjectDetail(session, row, base);
  assert.equal(lectureReads, 3, "full success did not leave a hidden completed cache");
});

test("logout prevents a late component failure from restoring its partial checkpoint", async (t) => {
  const row = { subjectid: "partial-logout", subjectcode: "Test(PL1)",
    Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "tutorial", LTpercentage: 100 };
  let failTutorial;
  t.mock.method(client, "post", async (_path, payload) => {
    if (payload.cmpidkey[0].subjectcomponentid === "lecture") return { response: auditLogs(9) };
    return new Promise((_, reject) => { failTutorial = reject; });
  });
  const read = refreshSubjectDetail(session, row, base);
  await new Promise((resolve) => setImmediate(resolve));
  invalidateCacheGeneration();
  values.clear();
  failTutorial(new Error("Late tutorial failure"));
  await assert.rejects(read, /Late tutorial failure/);
  assert.deepEqual([...values.keys()], []);
});

test("a request timeout halts the background sync queue to protect slow portals", async (t) => {
  const rows = Array.from({ length: 7 }, (_, i) => auditRow(`to${i + 1}`));
  const calls = [];
  t.mock.method(client, "post", async (_path, payload) => {
    calls.push(payload.subjectid);
    if (payload.subjectid === "to1") {
      const err = new Error("JUET's portal took too long to respond. Please retry.");
      err.code = "REQUEST_TIMEOUT";
      throw err;
    }
    return { response: auditLogs(5) };
  });
  const res = await syncAttendanceDetails({ session, rows, base });
  assert.equal(res.complete, false);
  assert.deepEqual(calls, ["to1", "to2", "to3", "to4", "to5", "to6"], "no queued subjects start after the in-flight timeout");
});

test("a network error or 504 halts the background sync queue", async (t) => {
  const rows = Array.from({ length: 7 }, (_, i) => auditRow(`net${i + 1}`));
  const calls = [];
  t.mock.method(client, "post", async (_path, payload) => {
    calls.push(payload.subjectid);
    if (payload.subjectid === "net1") {
      const err = new Error("Gateway Timeout");
      err.code = "NETWORK_ERROR";
      err.status = 504;
      throw err;
    }
    return { response: auditLogs(5) };
  });
  const res = await syncAttendanceDetails({ session, rows, base });
  assert.equal(res.complete, false);
  assert.deepEqual(calls, ["net1", "net2", "net3", "net4", "net5", "net6"], "no queued subjects start after the in-flight network error");
});

test("subjects without attendance complete sync and reuse their empty history checksums", async (t) => {
  const rows = [auditRow("minor", 0), auditRow("internship", 0)];
  const calls = t.mock.method(client, "post", async () => {
    throw Object.assign(new Error("NO Attendance Found"), { code: "PORTAL_ERROR", status: 404, errors: ["NO Attendance Found"] });
  });
  const first = await syncAttendanceDetails({ session, rows, base });
  assert.equal(first.complete, true);
  assert.deepEqual(first.errors, []);
  assert.equal(calls.mock.callCount(), 2);
  assert.equal((await syncAttendanceDetails({ session, rows, base })).complete, true);
  assert.equal(calls.mock.callCount(), 2, "matching empty history is cached like populated history");
  cache("att.initial", overview(rows));
  selectSemester("attendance");
  const html = render(AttendancePage);
  assert.equal((html.match(/No attendance recorded/g) ?? []).length, 2);
  assert.doesNotMatch(html, /Class details unavailable/);
});

test("successful components are saved and visible while a sibling is still pending", async (t) => {
  const row = { subjectid: "progressive", subjectcode: "Test(PR1)",
    Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "tutorial", LTpercentage: 100 };
  let finishTutorial;
  t.mock.method(client, "post", async (_path, payload) => {
    if (payload.cmpidkey[0].subjectcomponentid === "tutorial") await new Promise(resolve => { finishTutorial = resolve; });
    return { response: auditLogs(9) };
  });
  const read = refreshSubjectDetail(session, row, base);
  await new Promise(resolve => setImmediate(resolve));
  try {
    const partialKey = sessionCacheKey("att.subject.pending", session, "sem1", row.subjectid);
    assert.deepEqual(getCached(partialKey).data, { L: auditLogs(9) });
    const html = renderToStaticMarkup(createElement(SubjectDetailSheet, {
      session, row, ...semester, onClose() {}, onLogout() {},
    }));
    assert.match(html, /All \(9\)/);
    assert.equal(getCached(sessionCacheKey("att.subject", session, "sem1", row.subjectid)).checksum, undefined);
  } finally { finishTutorial(); await read; }
});

test("sync reports one coherent terminal failure with its unfinished subjects", async (t) => {
  const states = [];
  const rows = Array.from({ length: 7 }, (_, i) => auditRow(`state${i + 1}`));
  t.mock.method(client, "post", async () => { throw Object.assign(new Error("Timed out"), { code: "REQUEST_TIMEOUT" }); });
  const result = await syncAttendanceDetails({ session, rows, base, onProgress: state => states.push(state) });
  assert.equal(result.complete, false);
  assert.deepEqual(states.map(state => state.phase), ["running", "failed"]);
  assert.equal(states.at(-1).done, 6);
  assert.equal(states.at(-1).total, 7);
  assert.deepEqual([...states.at(-1).pending], ["state7"]);
});

test("a paused sync cancels immediately without waiting for the open sheet", async (t) => {
  const resume = pauseAttendanceSync();
  const controller = new AbortController();
  const calls = t.mock.method(client, "post", async () => ({ response: auditLogs(5) }));
  let settled = false;
  const batch = syncAttendanceDetails({ session, rows: [auditRow("paused-cancel")], base, signal: controller.signal })
    .then(result => { settled = true; return result; });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await new Promise(resolve => setImmediate(resolve));
  try { assert.equal(settled, true); }
  finally { resume(); await batch; }
  assert.equal((await batch).complete, false);
  assert.equal(calls.mock.callCount(), 0);
});

test("cancelling a sync releases its owner while a shared history read can finish into cache", async (t) => {
  const row = auditRow("cancel-shared");
  let finish;
  const calls = t.mock.method(client, "post", () => new Promise(resolve => { finish = () => resolve({ response: auditLogs(5) }); }));
  const controller = new AbortController();
  let settled = false;
  const batch = syncAttendanceDetails({ session, rows: [row], base, signal: controller.signal })
    .then(result => { settled = true; return result; });
  await new Promise(resolve => setImmediate(resolve));
  const joined = refreshSubjectDetail(session, row, base);
  controller.abort();
  await new Promise(resolve => setImmediate(resolve));
  try { assert.equal(settled, true); }
  finally { finish(); await Promise.all([batch, joined]); }
  assert.equal((await batch).complete, false);
  assert.equal(calls.mock.callCount(), 1);
  assert.deepEqual((await joined).data, { P: auditLogs(5) });
});

test("releasing a sheet twice cannot break the next sheet's pause", async (t) => {
  const oldResume = pauseAttendanceSync();
  oldResume();
  oldResume();
  const resume = pauseAttendanceSync();
  const calls = t.mock.method(client, "post", async () => ({ response: auditLogs(5) }));
  const batch = syncAttendanceDetails({ session, rows: [auditRow("idempotent-pause")], base });
  await new Promise(resolve => setImmediate(resolve));
  try { assert.equal(calls.mock.callCount(), 0); }
  finally { resume(); await batch; }
  assert.equal(calls.mock.callCount(), 1);
});
