import { test } from "node:test";
import assert from "node:assert/strict";
import {
  act, createElement, AttendancePage, sessionCacheKey, setCached,
  client, transport, getSubjectCacheKey, computeSubjectRowChecksum, makeSession,
  seedOverview, logs, mount, flush, storage,
  browser,
} from "./fixtures/attendanceApp.js";

test("3a. AttendancePage auto-resumes failed/partial detail sync on visibilitychange->visible without retry loops", async () => {
  transport.usesProxyFor = async () => false;
  const session = makeSession({ username: "vis-resume-user" });
  const rows = [
    { subjectid: "s0", subjectcode: "DSA(CS201)", Lsubjectcomponentid: "l0", Lpercentage: 100 },
    { subjectid: "s1", subjectcode: "DBMS(CS202)", Lsubjectcomponentid: "l1", Lpercentage: 100 },
  ];
  seedOverview(session, rows);

  let mode = "fail-s1";
  const reads = [];
  client.post = async (_endpoint, payload) => {
    reads.push(payload.subjectid);
    if (payload.subjectid === "s1" && mode !== "ok") {
      throw Object.assign(new Error("Unavailable"), { status: 503 });
    }
    return { response: logs(2, 2) };
  };

  browser.visibility = "hidden";
  const mounted = await mount(
    createElement(AttendancePage, { session, onLogout() {} }),
  );

  try {
    await flush();
    assert.deepEqual(reads, ["s0", "s1"]);
    assert.match(mounted.container.textContent, /Some class details could not be updated/);

    // Returning visible while still failing should retry ONCE, fail while visible, and NOT loop.
    browser.visibility = "visible";
    await act(async () => {
      globalThis.document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    assert.deepEqual(reads, ["s0", "s1", "s1"], "must retry only missing subject s1 once");
    assert.match(mounted.container.textContent, /Some class details could not be updated/);

    // A spurious visibilitychange while already visible must not loop.
    await act(async () => {
      globalThis.document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    assert.deepEqual(reads, ["s0", "s1", "s1"]);

    // Backgrounding again and returning once portal recovers finishes remaining s1.
    browser.visibility = "hidden";
    await act(async () => {
      globalThis.document.dispatchEvent(new Event("visibilitychange"));
    });
    mode = "ok";
    browser.visibility = "visible";
    await act(async () => {
      globalThis.document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    assert.deepEqual(reads, ["s0", "s1", "s1", "s1"]);
    assert.doesNotMatch(mounted.container.textContent, /Some class details could not be updated/);
    assert.match(mounted.container.textContent, /2\/2 classes/);
  } finally {
    await mounted.unmount();
  }
});

test("3b. AttendancePage uses a single overview retry on reconnect", async () => {
  const session = makeSession({ username: "online-att-err-user" });
  const attErrKey = sessionCacheKey("att.initial", session);
  let overviewCalls = 0;
  let failOverview = true;
  client.post = async (endpoint) => {
    if (endpoint.includes("getstudentattendancedetail")) {
      overviewCalls++;
      if (failOverview) {
        const err = new Error("You are offline");
        err.code = "NETWORK_ERROR";
        throw err;
      }
      return {
        response: {
          studentattendancelist: [],
        },
      };
    }
    return { response: {} };
  };

  browser.online = false;
  const mounted = await mount(
    createElement(AttendancePage, { session, onLogout() {} }),
  );

  try {
    await flush();
    assert.equal(overviewCalls, 1);
    assert.match(mounted.container.textContent, /You are offline/);

    // The page owns recovery even when the error banner is mounted.
    failOverview = false;
    browser.online = true;
    await act(async () => {
      globalThis.window.dispatchEvent(new Event("online"));
    });
    await flush();
    assert.equal(overviewCalls, 2, `expected exactly 1 retry (total 2 calls), got ${overviewCalls} (${attErrKey})`);
    assert.doesNotMatch(mounted.container.textContent, /You are offline/);
  } finally {
    await mounted.unmount();
  }
});

test("4. AttendancePage re-evaluates auto-sync after manual refresh ends without clobbering refreshError", async () => {
  transport.usesProxyFor = async () => false;
  const session = makeSession({ username: "manual-refresh-user" });
  const rows = [
    { subjectid: "s0", subjectcode: "Math(MA101)", Lsubjectcomponentid: "l0", Lpercentage: 100 },
    { subjectid: "s1", subjectcode: "Physics(PH101)", Lsubjectcomponentid: "l1", Lpercentage: 100 },
  ];
  seedOverview(session, rows);

  // Pre-cache s0 so only s1 needs deep fetch.
  setCached(getSubjectCacheKey(session.username, "sem1", rows[0], session.instituteid), { L: logs(2, 2) }, {
    checksum: computeSubjectRowChecksum(rows[0]),
  });

  // Fail initial auto-sync for s1, then test manual refresh failing vs succeeding.
  let scenario = "fail-initial";
  const detailCalls = [];
  client.post = async (endpoint, payload) => {
    if (endpoint.includes("getstudentattendancedetail")) {
      if (scenario === "manual-fail") throw new Error("Manual overview failed");
      return {
        response: {
          studentattendancelist: rows,
        },
      };
    }
    detailCalls.push(payload.subjectid);
    if (scenario === "fail-initial") throw Object.assign(new Error("Unavailable"), { status: 503 });
    return { response: logs(3, 3) };
  };

  const mounted = await mount(
    createElement(AttendancePage, { session, onLogout() {} }),
  );

  try {
    await flush();
    assert.deepEqual(detailCalls, ["s1"]);

    // 4a: Manual refresh fails and sets refreshError -> auto-sync must NOT run and clobber refreshError.
    scenario = "manual-fail";
    const refreshBtn = mounted.container.findAll(
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "Refresh attendance",
    )[0];
    assert.ok(refreshBtn, "Refresh button should exist");

    await act(async () => {
      refreshBtn.click();
    });
    await flush();
    assert.match(mounted.container.textContent, /Manual overview failed/);
    assert.deepEqual(detailCalls, ["s1"], "auto-sync must not run while refreshError is visible");

    // 4b: Next manual refresh after throttle window clears refreshError and completes remaining subject s1.
    const realNow = Date.now;
    Date.now = () => realNow() + 120_000;
    try {
      scenario = "ok";
      await act(async () => {
        refreshBtn.click();
      });
      await flush();
      assert.doesNotMatch(mounted.container.textContent, /Manual overview failed/);
      assert.equal(detailCalls.filter((id) => id === "s1").length >= 2, true);
    } finally {
      Date.now = realNow;
    }
  } finally {
    await mounted.unmount();
  }
});

test("4b. AttendancePage re-runs auto-sync for remaining subjects when handleRefresh finishes early without refreshError", async () => {
  transport.usesProxyFor = async () => false;
  const session = makeSession({ username: "manual-early-exit-user" });
  const rows = [
    { subjectid: "s0", subjectcode: "Math(MA101)", Lsubjectcomponentid: "l0", Lpercentage: 100 },
  ];
  seedOverview(session, rows);

  // Fail initial auto-sync so s0 remains unsynced.
  let failDetail = true;
  const detailReads = [];
  client.post = async (endpoint, payload) => {
    if (endpoint.includes("getstudentattendancedetail")) {
      return { response: { studentattendancelist: rows } };
    }
    detailReads.push(payload.subjectid);
    if (failDetail) throw Object.assign(new Error("Unavailable"), { status: 503 });
    return { response: logs(2, 2) };
  };

  const mounted = await mount(
    createElement(AttendancePage, { session, onLogout() {} }),
  );

  try {
    await flush();
    assert.deepEqual(detailReads, ["s0"]);

    // Make s0 succeed and start a manual refresh that returns early due to throttle
    // (manualController clears without refreshError or isRefreshing changing):
    // auto-sync re-evaluates after the cooldown check and syncs s0.
    failDetail = false;
    storage.set(`juet.portal.last_refresh_${sessionCacheKey("refresh.attendance", session)}`, String(Date.now()));
    const refreshBtn = mounted.container.findAll(
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "Refresh attendance",
    )[0];
    await act(async () => {
      refreshBtn.click();
    });
    await flush();
    assert.deepEqual(detailReads, ["s0", "s0"]);
    assert.match(mounted.container.textContent, /2\/2 classes/);
  } finally {
    await mounted.unmount();
  }
});

test("6. AttendancePage never renders a semester selector and completes manual refresh across latest-semester rollover", async () => {
  transport.usesProxyFor = async () => false;
  const session = makeSession({ username: "rollover-user" });
  const oldRow = { subjectid: "s-old", subjectcode: "Old Subject(OS100)", Lsubjectcomponentid: "l-old", Lpercentage: 100 };
  const newRow = { subjectid: "s-new", subjectcode: "New Subject(NS200)", Lsubjectcomponentid: "l-new", Lpercentage: 100 };
  seedOverview(session, [oldRow]);
  // Pre-seed oldRow's detail so initial mount is idle, and expire att.lov so manual refresh re-reads LOV.
  setCached(getSubjectCacheKey(session.username, "sem1", oldRow, session.instituteid), { L: logs(2, 2) }, {
    checksum: computeSubjectRowChecksum(oldRow),
  });
  storage.delete(`juet.cache.${sessionCacheKey("att.lov", session)}`);

  let rolledOver = false;
  client.postRaw = async () => ({
    response: {
      headerlist: [{ stynumber: "4" }],
      semlist: rolledOver
        ? [
            { registrationid: "sem2", registrationcode: "2027EVENSEM", registrationdesc: "Even 2027" },
            { registrationid: "sem1", registrationcode: "2026ODDSEM", registrationdesc: "Odd 2026" },
          ]
        : [
            { registrationid: "sem1", registrationcode: "2026ODDSEM", registrationdesc: "Odd 2026" },
            { registrationid: "sem0", registrationcode: "2026EVENSEM", registrationdesc: "Even 2026" },
          ],
    },
  });
  client.post = async (endpoint, payload) => {
    if (endpoint.includes("getstudentattendancedetail")) {
      return {
        response: {
          studentattendancelist: payload.registrationid === "sem2" ? [newRow] : [oldRow],
        },
      };
    }
    return { response: logs(3, 3) };
  };

  const mounted = await mount(createElement(AttendancePage, { session, onLogout() {} }));
  try {
    await flush();
    assert.match(mounted.container.textContent, /Old Subject/);
    assert.equal(mounted.container.findAll((el) => el.tagName === "SELECT").length, 0);

    rolledOver = true;
    const refreshBtn = mounted.container.findAll(
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "Refresh attendance",
    )[0];
    await act(async () => {
      refreshBtn.click();
    });
    await flush();

    assert.match(mounted.container.textContent, /New Subject/);
    assert.match(mounted.container.textContent, /3\/3 classes/);
    assert.doesNotMatch(mounted.container.textContent, /Old Subject/);
    assert.equal(mounted.container.findAll((el) => el.tagName === "SELECT").length, 0);
  } finally {
    await mounted.unmount();
  }
});

test("Android leaves quiet counts labelled saved until opening the subject checks for new classes", async t => {
  transport.usesProxyFor = async () => false;
  const now = Date.UTC(2026, 11, 13, 6);
  const day = 86400000;
  t.mock.method(Date, "now", () => now);
  const session = makeSession();
  const row = { subjectid: "quiet", subjectcode: "Algorithms(CS201)", Lsubjectcomponentid: "l", Lpercentage: 100 };
  seedOverview(session, [row]);
  const key = getSubjectCacheKey(session.username, "sem1", row, session.instituteid);
  storage.set(`juet.cache.${key}`, JSON.stringify({
    data: { L: logs(5) }, checksum: computeSubjectRowChecksum(row),
    updatedAt: now - day, unchangedSince: now - 8 * day,
  }));
  const reads = [];
  client.post = async (_, payload) => {
    reads.push(payload.subjectid);
    return { response: logs(6) };
  };
  const mounted = await mount(createElement(AttendancePage, { session }));
  try {
    await flush();
    await act(async () => window.dispatchEvent(new Event("online")));
    await flush();
    assert.deepEqual(reads, []);
    assert.match(mounted.container.textContent, /Saved 5\/5 classes/);
    const button = mounted.container.findAll(el => el.tagName === "BUTTON" &&
      el.getAttribute("aria-label")?.includes("Algorithms"))[0];
    await act(async () => { button.click(); });
    await flush();
    assert.deepEqual(reads, ["quiet"]);
    assert.match(mounted.container.textContent, /6\/6 classes/);
  } finally {
    await mounted.unmount();
  }
});
