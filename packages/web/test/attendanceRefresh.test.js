import { test } from "node:test";
import assert from "node:assert/strict";
import { values, session, semester, sessionCacheKey } from "./fixtures/views.js";
import { auditRow, auditLogs, overview, base, cacheHistory } from "./fixtures/attendanceRows.js";
import { load } from "./fixtures/ssr.js";

const { client } = await load("/src/lib/portal.ts");
const { syncAttendanceDetails, runManualAttendanceRefresh, readAttendanceOverview } = await load("/src/lib/attendanceSync.ts");
const { refreshSubjectDetail } = await load("/src/lib/subjectHistory.ts");
const { computeSubjectRowChecksum } = await load("/src/lib/portalSchedule.ts");
const { getCached, invalidateCacheGeneration } = await load("/src/hooks/useFeature.ts");

test("cache-only attendance visits preserve sync time and emit no sync event", async (t) => {
  const row = { ...auditRow("p1"), Ptotalclass: 7, Ptotalpresent: 7 };
  cacheHistory(row, 7, 7, 86400000);
  const post = t.mock.method(client, "post", async () => { throw new Error("Unexpected history fetch"); });
  const events = t.mock.method(window, "dispatchEvent");
  for (const previous of [null, "1000", "3000"]) {
    values.delete("juet.portal.last_sync");
    if (previous !== null) values.set("juet.portal.last_sync", previous);
    const overviewUpdatedAt = previous === null ? undefined : 1000;
    assert.equal((await syncAttendanceDetails({ session, rows: [row], base, overviewUpdatedAt })).complete, true);
    assert.equal(values.get("juet.portal.last_sync") ?? null, previous);
  }
  assert.equal(post.mock.callCount(), 0);
  assert.equal(events.mock.callCount(), 0);
});

test("a real overview read advances sync time without refetching unchanged history", async (t) => {
  const row = auditRow("p1");
  cacheHistory(row, 7);
  values.set("juet.portal.last_sync", "1000");
  const post = t.mock.method(client, "post", async () => { throw new Error("Unexpected history fetch"); });
  const events = t.mock.method(window, "dispatchEvent");
  const overviewUpdatedAt = Date.now() - 1000;
  await syncAttendanceDetails({ session, rows: [row], base, overviewUpdatedAt });
  assert.equal(values.get("juet.portal.last_sync"), String(overviewUpdatedAt));
  assert.equal(events.mock.callCount(), 1);
  assert.equal(events.mock.calls[0].arguments[0].type, "juet:sync");
  assert.equal(post.mock.callCount(), 0);
  // Returning to this cached overview later must not advance the timestamp.
  await syncAttendanceDetails({ session, rows: [row], base, overviewUpdatedAt });
  assert.equal(values.get("juet.portal.last_sync"), String(overviewUpdatedAt));
  assert.equal(events.mock.callCount(), 1);
});

test("a completed history read records its actual completion time", async (t) => {
  const row = auditRow("p1");
  const completedAt = Date.now();
  t.mock.method(Date, "now", () => completedAt);
  t.mock.method(client, "post", async () => ({ response: auditLogs(8) }));
  await syncAttendanceDetails({ session, rows: [row], base, overviewUpdatedAt: completedAt - 1000 });
  assert.equal(values.get("juet.portal.last_sync"), String(completedAt));
});

test("unchanged count-verified subjects cause no history requests across seven daily checks", async (t) => {
  const rows = [{ ...auditRow("p1"), Ptotalclass: 7, Ptotalpresent: 7 }, { ...auditRow("p2", 80), Ptotalclass: 5, Ptotalpresent: 4 }];
  cacheHistory(rows[0], 7, 7, 8 * 86400000);
  cacheHistory(rows[1], 5, 4, 8 * 86400000);
  const post = t.mock.method(client, "post", async () => { throw new Error("Unexpected history fetch"); });
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now);
  for (let day = 0; day < 7; day++) {
    clock.mock.mockImplementation(() => now + day * 86400000);
    assert.equal((await syncAttendanceDetails({ session, rows, base })).complete, true);
  }
  assert.equal(post.mock.callCount(), 0);
});

test("background sync fetches only changed, missing, or incomplete subject history", async (t) => {
  const original = { ...auditRow("unchanged"), Ptotalclass: 7, Ptotalpresent: 7 };
  cacheHistory(original, 7, 7, 8 * 86400000);
  const changed = auditRow("changed", 100);
  cacheHistory(changed, 5);
  const incomplete = auditRow("incomplete");
  const key = sessionCacheKey("att.subject", session, "sem1", incomplete.subjectid);
  values.set(`juet.cache.${key}`, JSON.stringify({ data: { P: null }, updatedAt: Date.now(), checksum: computeSubjectRowChecksum(incomplete) }));
  const rows = [original, { ...changed, Ppercentage: 80 }, auditRow("missing"), incomplete];
  const calls = [];
  t.mock.method(client, "post", async (_path, payload) => {
    calls.push(payload.subjectid);
    return { response: auditLogs(5, payload.subjectid === "changed" ? 4 : 5) };
  });
  assert.equal((await syncAttendanceDetails({ session, rows, base })).complete, true);
  assert.deepEqual(calls.sort(), ["changed", "incomplete", "missing"]);
  assert.equal((await syncAttendanceDetails({ session, rows, base })).complete, true);
  assert.equal(calls.length, 3);
});

test("manual refresh skips unchanged count-verified history across days", async (t) => {
  const rows = [{ ...auditRow("p1"), Ptotalclass: 7, Ptotalpresent: 7 }, { ...auditRow("weekly", 80), Ptotalclass: 5, Ptotalpresent: 4 }];
  cacheHistory(rows[0], 7, 7, 8 * 86400000);
  cacheHistory(rows[1], 5, 4, 8 * 86400000);
  const post = t.mock.method(client, "post", async () => { throw new Error("Unexpected history fetch"); });
  let reads = 0;
  const result = await runManualAttendanceRefresh({ session, baselineRows: rows, readOverview: async () => { reads++; return overview(rows); } });
  assert.equal(reads, 1);
  assert.equal(result.changed, false);
  assert.equal(post.mock.callCount(), 0);
});

test("manual refresh fetches only the subjects changed in the fresh overview", async (t) => {
  const rows = [auditRow("changed"), auditRow("weekly", 80)];
  for (const row of rows) cacheHistory(row, 5, 4);
  const freshRows = [{ ...rows[0], Ppercentage: 80 }, rows[1]];
  const calls = [];
  t.mock.method(client, "post", async (_path, payload) => {
    calls.push(payload.subjectid);
    return { response: auditLogs(5, 4) };
  });
  const result = await runManualAttendanceRefresh({ session, baselineRows: rows, readOverview: async () => overview(freshRows) });
  assert.equal(result.changed, true);
  assert.deepEqual(calls, ["changed"]);
});

test("a partial failure preserves completed siblings and records sync time once retry finishes", async (t) => {
  const rows = [auditRow("p1", 80), auditRow("p2", 80)];
  const calls = { p1: 0, p2: 0 };
  let fail = true;
  t.mock.method(client, "post", async (_path, payload) => {
    calls[payload.subjectid]++;
    if (payload.subjectid === "p2" && fail) { const error = new Error("detail failed"); error.status = 500; throw error; }
    return { response: auditLogs(5, 4) };
  });
  const run = () => runManualAttendanceRefresh({ session, baselineRows: rows, readOverview: async () => overview(rows) });
  await assert.rejects(run(), /detail failed/);
  assert.equal(values.get("juet.portal.last_sync"), undefined);
  fail = false;
  const result = await run();
  assert.equal(result.changed, true);
  assert.ok(Number(values.get("juet.portal.last_sync")) > 0);
  assert.deepEqual(calls, { p1: 1, p2: 2 });
});

test("manual retry rechecks a successful sibling if its overview changed", async (t) => {
  let rows = [auditRow("p1"), auditRow("p2")];
  const calls = { p1: 0, p2: 0 };
  let fail = true;
  t.mock.method(client, "post", async (_path, payload) => {
    calls[payload.subjectid]++;
    if (payload.subjectid === "p2" && fail) throw new Error("Try again");
    return { response: auditLogs(5, !fail && payload.subjectid === "p1" ? 4 : 5) };
  });
  const run = () => runManualAttendanceRefresh({ session, baselineRows: rows, readOverview: async () => overview(rows) });
  await assert.rejects(run(), /Try again/);
  rows = [{ ...rows[0], Ppercentage: 80 }, rows[1]];
  fail = false;
  assert.equal((await run()).changed, true);
  assert.deepEqual(calls, { p1: 2, p2: 2 });
});

test("a new portal day preserves matching count-covered subject caches across retries", async (t) => {
  const rows = [{ ...auditRow("p1"), Ptotalclass: 8, Ptotalpresent: 8 }, auditRow("p2")];
  const calls = { p1: 0, p2: 0 };
  let fail = true;
  t.mock.method(client, "post", async (_path, payload) => {
    calls[payload.subjectid]++;
    if (payload.subjectid === "p2" && fail) throw new Error("Try again");
    return { response: auditLogs(8) };
  });
  const run = () => runManualAttendanceRefresh({ session, baselineRows: rows, readOverview: async () => overview(rows) });
  await assert.rejects(run(), /Try again/);
  const tomorrow = Date.now() + 86400000;
  t.mock.method(Date, "now", () => tomorrow);
  fail = false;
  await run();
  assert.deepEqual(calls, { p1: 1, p2: 2 });
});

test("an unchanged completed refresh reports changed: false", async (t) => {
  const row = auditRow("p1");
  const key = sessionCacheKey("att.subject", session, "sem1", "p1");
  values.set(`juet.cache.${key}`, JSON.stringify({ data: { P: auditLogs(8) }, updatedAt: Date.now() - 86400000 }));
  t.mock.method(client, "post", async () => ({ response: auditLogs(8) }));
  const result = await runManualAttendanceRefresh({ session, baselineRows: [row], readOverview: async () => overview([row]) });
  assert.equal(result.changed, false);
});

test("cancelling a refresh retains completed reads", async (t) => {
  let finish, started;
  const ready = new Promise((resolve) => { started = resolve; });
  let current = true;
  t.mock.method(client, "post", async () => { started(); return new Promise((resolve) => { finish = resolve; }); });
  const row = auditRow("p1");
  const run = runManualAttendanceRefresh({ session, baselineRows: [row], readOverview: async () => overview([row]), isCurrent: () => current });
  await ready;
  current = false;
  finish({ response: auditLogs(8) });
  assert.equal(await run, null);
  assert.ok(getCached(sessionCacheKey("att.subject", session, "sem1", "p1")).data);
});

test("malformed component responses reject without overwriting valid state", async (t) => {
  t.mock.method(client, "post", async () => ({ response: null }));
  const row = auditRow("p1");
  await assert.rejects(runManualAttendanceRefresh({ session, baselineRows: [row], readOverview: async () => overview([row]) }), /incomplete class records/);
});

test("a queued subject loaded by expansion is not fetched again when its worker becomes free", async (t) => {
  const rows = [auditRow("p1"), auditRow("p2"), auditRow("p3")];
  const calls = { p1: 0, p2: 0, p3: 0 };
  const pending = {};
  let started;
  const ready = new Promise((resolve) => { started = resolve; });
  t.mock.method(client, "post", async (_path, payload) => {
    const id = payload.subjectid;
    calls[id]++;
    if (id !== "p1") return { response: auditLogs(8) };
    return new Promise((resolve) => {
      pending[id] = resolve;
      if (pending.p1) started();
    });
  });
  const batch = syncAttendanceDetails({ session, rows, base });
  await ready;
  await refreshSubjectDetail(session, rows[2], base);
  pending.p1({ response: auditLogs(8) });
  assert.equal((await batch).complete, true);
  assert.deepEqual(calls, { p1: 1, p2: 1, p3: 1 });
});


test("daily overview reads do not renew the registration cache; it expires after a week", async (t) => {
  const start = Date.now();
  let day = 0;
  t.mock.method(Date, "now", () => start + day * 86400000);
  const lov = t.mock.method(client, "postRaw", async () => ({ response: {
    headerlist: [{ stynumber: "4" }], semlist: [{ ...semester, registrationid: day >= 7 ? "sem2" : "sem1" }],
  } }));
  const detail = t.mock.method(client, "post", async () => ({ response: { studentattendancelist: [auditRow("p1")] } }));
  const key = sessionCacheKey("att.lov", session);
  for (day = 0; day < 7; day++) {
    assert.equal((await readAttendanceOverview(session)).semesters[0].registrationid, "sem1");
    assert.equal(getCached(key).updatedAt, start);
  }
  assert.equal(lov.mock.callCount(), 1);
  assert.equal((await readAttendanceOverview(session)).semesters[0].registrationid, "sem2");
  assert.equal(lov.mock.callCount(), 2);
  assert.equal(detail.mock.callCount(), 8);
});

test("logout cancels the overview transport and prevents a late registration cache write", async (t) => {
  let release, sentSignal;
  t.mock.method(client, "postRaw", (_path, _payload, options) => {
    sentSignal = options?.signal;
    return new Promise((resolve) => { release = resolve; });
  });
  t.mock.method(client, "post", async () => ({ response: { studentattendancelist: [] } }));
  const { requestFeature } = await load("/src/hooks/useFeature.ts");
  const pending = requestFeature(sessionCacheKey("att.initial", session), signal => readAttendanceOverview(session, signal));
  await Promise.resolve();
  invalidateCacheGeneration();
  values.clear();
  release({ response: { headerlist: [], semlist: [semester] } });
  await pending.catch(error => assert.equal(error.name, "AbortError"));
  assert.equal(getCached(sessionCacheKey("att.lov", session)).data, null);
  assert.equal(sentSignal?.aborted, true);
});

test("a full browser store does not refetch successful subject history on the next visit", async (t) => {
  const row = auditRow("storage-full-subject");
  t.mock.method(localStorage, "setItem", () => { throw new Error("QuotaExceededError"); });
  const post = t.mock.method(client, "post", async () => ({ response: auditLogs(8) }));
  assert.equal((await syncAttendanceDetails({ session, rows: [row], base })).complete, true);
  assert.equal((await syncAttendanceDetails({ session, rows: [row], base })).complete, true);
  assert.equal(post.mock.callCount(), 1);
});

test("stable percentage-only logs back off in the queue, but manual checks find same-percentage additions", async t => {
  let day = 0, count = 5;
  t.mock.method(Date, "now", () => Date.UTC(2026, 10, 1 + day, 6));
  const rows = [auditRow("stable")];
  const reads = [];
  t.mock.method(client, "post", async () => {
    reads.push(day);
    return { response: auditLogs(count) };
  });
  const sync = () => syncAttendanceDetails({ session, rows, base });
  for (; day <= 20; day++) assert.equal((await sync()).complete, true);
  assert.deepEqual(reads, [0, 1, 2, 3, 4, 5, 6, 7, 14]);
  day = 20;
  count++;
  const result = await runManualAttendanceRefresh({ session, baselineRows: rows, readOverview: async () => overview(rows) });
  assert.equal(result.changed, true);
  day++;
  await sync();
  assert.deepEqual(reads.slice(-2), [20, 21], "a real log change restores daily checks");
});

test("a corrected overview bypasses background backoff for just that subject", async t => {
  let day = 0;
  t.mock.method(Date, "now", () => Date.UTC(2026, 10, 1 + day, 6));
  const rows = [auditRow("quiet"), auditRow("correction")];
  const reads = [];
  t.mock.method(client, "post", async (_, { subjectid }) => {
    reads.push(subjectid);
    return { response: auditLogs(5, day === 8 ? 4 : 5) };
  });
  for (day of [0, 7, 8]) {
    if (day === 8) rows[1].Ppercentage = 80;
    assert.equal((await syncAttendanceDetails({ session, rows, base })).complete, true);
  }
  assert.deepEqual(reads, ["quiet", "correction", "quiet", "correction", "correction"]);
});
