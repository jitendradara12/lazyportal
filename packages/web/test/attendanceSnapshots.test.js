import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import {
  act, createElement, AttendancePage, SubjectDetailSheet, sessionCacheKey,
  setCached, client, transport, syncAttendanceDetails, getSubjectCacheKey,
  computeSubjectRowChecksum, deferred, makeSession, seedOverview, logs,
  mount, flush, browser,
} from "./fixtures/attendanceApp.js";

test("1. SubjectDetailSheet releases pauseAttendanceSync after a failed detail read and pauses again on retry", async () => {
  const session = makeSession({ username: "sheet-err-user" });
  const row0 = { subjectid: "s0", subjectcode: "Algorithms(CS101)", Lsubjectcomponentid: "l0", Lpercentage: 100 };
  const row1 = { subjectid: "s1", subjectcode: "Networks(CS102)", Lsubjectcomponentid: "l1", Lpercentage: 100 };
  const base = { registrationid: "sem1", registrationcode: "2026ODDSEM" };

  let failS0 = true;
  const s0RetryGate = deferred();
  const s1Gate = deferred();
  const reads = [];

  client.post = async (_endpoint, payload) => {
    reads.push(payload.subjectid);
    if (payload.subjectid === "s0") {
      if (failS0) throw Object.assign(new Error("Service unavailable"), { status: 503 });
      await s0RetryGate.promise;
      return { response: logs(2) };
    }
    await s1Gate.promise;
    return { response: logs(2) };
  };

  const mounted = await mount(
    createElement(SubjectDetailSheet, {
      row: row0,
      registrationid: base.registrationid,
      registrationcode: base.registrationcode,
      session,
      onClose() {},
      onLogout() {},
    }),
  );

  try {
    await flush();
    assert.match(mounted.container.textContent, /JUET's portal is down|Service unavailable/);
    assert.deepEqual(reads, ["s0"]);

    // Background sync for another subject must NOT stay paused while the failed sheet stays open.
    const bgSync = syncAttendanceDetails({ session, rows: [row1], base });
    await setImmediate();
    assert.deepEqual(reads, ["s0", "s1"], "background sync must not be held paused by a failed SubjectDetailSheet");
    s1Gate.resolve();
    assert.equal((await bgSync).complete, true);

    // Clicking Retry pauses background sync again while retrying.
    failS0 = false;
    const retryBtn = mounted.container.findAll(
      (el) => el.tagName === "BUTTON" && el.textContent.includes("Retry"),
    )[0];
    assert.ok(retryBtn, "Retry button should be rendered");

    await act(async () => {
      retryBtn.click();
    });

    const row2 = { subjectid: "s2", subjectcode: "OS(CS103)", Lsubjectcomponentid: "l2", Lpercentage: 100 };
    const pausedSync = syncAttendanceDetails({ session, rows: [row2], base });
    await setImmediate();
    assert.equal(reads.includes("s2"), false, "background sync should pause while retrying SubjectDetailSheet");

    s0RetryGate.resolve();
    await flush();
    await setImmediate();
    assert.equal(reads.includes("s2"), true, "background sync resumes once retry completes");
    await pausedSync;
  } finally {
    s0RetryGate.resolve();
    s1Gate.resolve();
    await mounted.unmount();
  }
});

test("2. AttendancePage reads the scoped cache after sheet closes and ignores unrelated or stale events", async (t) => {
  const session = makeSession({ username: "cache-sync-user" });
  const row0 = { subjectid: "s0", subjectcode: "Compilers", Lsubjectcomponentid: "l0" };
  seedOverview(session, [row0]);

  client.post = async () => {
    throw Object.assign(new Error("Offline"), { code: "NETWORK_ERROR" });
  };

  const mounted = await mount(
    createElement(AttendancePage, { session, onLogout() {} }),
  );

  try {
    await flush();
    assert.match(mounted.container.textContent, /Tap for history/);

    // Dispatch juet:cache-updated for another user / institute / semester / pending key: must be ignored.
    const otherUserKey = getSubjectCacheKey("other-user", "sem1", row0, session.instituteid);
    const otherSemKey = getSubjectCacheKey(session.username, "sem2", row0, session.instituteid);
    const pendingKey = sessionCacheKey("att.subject.pending", session, "sem1", "s0");
    await act(async () => {
      setCached(otherUserKey, { L: logs(2, 2) });
      setCached(otherSemKey, { L: logs(2, 2) });
      setCached(pendingKey, { L: logs(2, 2) });
    });
    assert.match(mounted.container.textContent, /Tap for history/);

    // Now simulate a SubjectDetailSheet read completing after the sheet closed.
    const targetKey = getSubjectCacheKey(session.username, "sem1", row0, session.instituteid);
    await act(async () => {
      setCached(targetKey, { L: logs(4, 3) }, { checksum: "c0" });
    });

    assert.doesNotMatch(mounted.container.textContent, /Tap for history/);
    assert.match(mounted.container.textContent, /3\/4 classes/);

    // A delayed notification for this key must reread its newest cache entry,
    // rather than restore the earlier 3/4 snapshot held by a callback.
    await act(async () => {
      setCached(targetKey, { L: logs(5, 5) }, { checksum: "c0" });
    });
    const cacheReads = t.mock.method(localStorage, "getItem");
    await act(async () => {
      window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key: targetKey } }));
    });
    assert.match(mounted.container.textContent, /5\/5 classes/);

    assert.ok(cacheReads.mock.calls.filter(call => call.arguments[0] === `juet.cache.${targetKey}`).length <= 1,
      "a duplicate notification checks the entry without rescanning the overview");

    // An older write must not make the visible counts go backward when its
    // notification arrives after the newer detail.
    await act(async () => {
      localStorage.setItem(`juet.cache.${targetKey}`, JSON.stringify({
        data: { L: logs(4, 3) }, updatedAt: Date.now() - 60_000, checksum: "c0",
      }));
      window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key: targetKey } }));
    });
    assert.match(mounted.container.textContent, /5\/5 classes/);
    await act(async () => { seedOverview(session, [{ ...row0 }]); });
    assert.match(mounted.container.textContent, /5\/5 classes/, "a fresh overview render preserves the newer displayed history");
  } finally {
    await mounted.unmount();
  }
});

test("2b. opening a cached sheet reveals cross-tab history without a local cache event", async (t) => {
  const session = makeSession({ username: "sheet-cache-user" });
  const row = { subjectid: "s0", subjectcode: "Compilers", Lsubjectcomponentid: "l0" };
  seedOverview(session, [row]);
  const key = getSubjectCacheKey(session.username, "sem1", row, session.instituteid);
  const checksum = computeSubjectRowChecksum(row);
  setCached(key, { L: logs(4, 3) }, { checksum });
  client.post = async () => { throw Object.assign(new Error("Offline"), { code: "NETWORK_ERROR" }); };
  const reads = t.mock.method(localStorage, "getItem");
  const targetReads = () => reads.mock.calls.filter(({ arguments: [key] }) =>
    key === "juet.portal.attendance.targets" || key === "juet.portal.attendance.default_target").length;
  const mounted = await mount(createElement(AttendancePage, { session, onLogout() {} }));
  try {
    await flush();
    assert.match(mounted.container.textContent, /3\/4 classes/);
    assert.equal(targetReads(), 2, "rows and target control share one preference pair");
    localStorage.setItem(`juet.cache.${key}`, JSON.stringify({
      data: { L: logs(5, 5) }, updatedAt: Date.now() + 1000, checksum,
    }));
    assert.match(mounted.container.textContent, /3\/4 classes/);

    const rowButton = mounted.container.findAll((el) => el.tagName === "BUTTON" && el.getAttribute("aria-label")?.startsWith("Compilers,"))[0];
    await act(async () => { rowButton.click(); });
    await flush();
    assert.equal(targetReads(), 4, "the sheet reads one additional preference pair");
    assert.match(mounted.container.textContent, /5\/5 classes/);
  } finally {
    await mounted.unmount();
  }
});

test("nine independent history completions read just their own entries and survive a batched update", async t => {
  const session = makeSession({ username: "incremental" });
  const rows = Array.from({ length: 9 }, (_, i) => ({
    subjectid: "s" + i, subjectcode: "Subject " + i, Lsubjectcomponentid: "l" + i,
  }));
  seedOverview(session, rows);
  const keys = rows.map(row => getSubjectCacheKey(session.username, "sem1", row, session.instituteid));
  const mounted = await mount(createElement(AttendancePage, { session, onLogout() {} }));
  try {
    await flush();
    const reads = t.mock.method(localStorage, "getItem");
    for (const [i, key] of keys.entries()) {
      await act(async () => { setCached(key, { L: logs(10, i + 1) }); });
    }
    const historyReads = reads.mock.calls.map(call => call.arguments[0]).filter(k => k.startsWith("juet.cache.att.subject:"));
    assert.deepEqual(historyReads, keys.map(key => "juet.cache." + key));
    for (let i = 1; i <= 9; i++) assert.ok(mounted.container.textContent.includes(i + "/10 classes"));
    await act(async () => {
      // A write from another tab and a same-tab completion in one render.
      const key = "juet.cache." + keys[0];
      localStorage.setItem(key, JSON.stringify({ data: { L: logs(11, 8) }, updatedAt: Date.now() }));
      window.dispatchEvent(Object.assign(new Event("storage"), { key }));
      setCached(keys[1], { L: logs(12, 9) });
    });
    assert.match(mounted.container.textContent, /8\/11 classes/);
    assert.match(mounted.container.textContent, /9\/12 classes/);
  } finally {
    await mounted.unmount();
  }
});

test("a warm native dashboard reads each saved history once and does no storage work for history on resume", async t => {
  transport.usesProxyFor = async () => false;
  const session = makeSession({ username: "warm-dashboard" });
  const rows = Array.from({ length: 9 }, (_, i) => ({
    subjectid: "s" + i, subjectcode: "Subject " + i, Lsubjectcomponentid: "l" + i,
    Ltotalclass: 40, Ltotalpresent: 30,
  }));
  seedOverview(session, rows);
  const keys = rows.map(row => getSubjectCacheKey(session.username, "sem1", row, session.instituteid));
  for (const key of keys) setCached(key, { L: logs(40, 30) });
  const requests = [];
  client.post = async (_, payload) => {
    requests.push(payload.subjectid);
    return { response: logs(40, 30) };
  };
  const reads = t.mock.method(localStorage, "getItem");
  const count = () => reads.mock.calls.filter(c => c.arguments[0].startsWith("juet.cache.att.subject:")).length;
  const mounted = await mount(createElement(AttendancePage, { session }));
  const resume = async () => {
    await act(async () => {
      browser.visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      browser.visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
  };
  try {
    await flush();
    const boot = count();
    await resume();
    const resumed = count() - boot;
    assert.deepEqual(requests, []);
    assert.deepEqual({ boot, resumed }, { boot: 9, resumed: 0 });

    // Changing advice should only use the already displayed counts.
    await act(async () => {
      window.dispatchEvent(new CustomEvent("juet:persistent-state", {
        detail: { key: "attendance.default_target", value: "80" },
      }));
    });
    assert.match(mounted.container.textContent, /Need 10 classes/);
    assert.equal(count(), boot);

    // If another tab removes a history, the next resume should fetch only that one.
    const key = "juet.cache." + keys[4];
    await act(async () => {
      localStorage.removeItem(key);
      window.dispatchEvent(Object.assign(new Event("storage"), { key }));
    });
    await resume();
    assert.deepEqual(requests, ["s4"]);
    await resume();
    assert.deepEqual(requests, ["s4"]);
  } finally {
    await mounted.unmount();
  }
});

test("a pending history dot survives remount, stays scoped to its account and clears on failure", async () => {
  transport.usesProxyFor = async () => true;
  const session = makeSession();
  const other = makeSession({ username: "other" });
  const rows = [{ subjectid: "s0", subjectcode: "Networks(CS101)", Lsubjectcomponentid: "l0", Lpercentage: 100 }];
  seedOverview(session, rows);
  seedOverview(other, rows);
  const gate = deferred();
  let reads = 0;
  client.post = async () => {
    reads++;
    await gate.promise;
    throw Object.assign(new Error("Unavailable"), { status: 503 });
  };
  const page = account => createElement(AttendancePage, { session: account });
  let mounted = await mount(page(session));
  const dots = () => mounted.container.findAll(el => el.getAttribute("aria-label") === "Updating class details").length;
  try {
    const button = mounted.container.findAll(el => el.getAttribute("aria-label")?.includes("Networks"))[0];
    await act(async () => { button.click(); });
    await flush();
    assert.equal(reads, 1);
    await mounted.unmount();
    mounted = await mount(page(other));
    assert.equal(dots(), 0);
    await mounted.rerender(page(session));
    assert.equal(dots(), 1);
    await act(async () => { gate.resolve(); });
    await flush();
    assert.equal(dots(), 0);
    assert.equal(reads, 1);
  } finally {
    gate.resolve();
    await mounted.unmount();
  }
});
