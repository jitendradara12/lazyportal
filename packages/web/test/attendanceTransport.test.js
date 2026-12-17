import { test } from "node:test";
import assert from "node:assert/strict";
import {
  act, createElement, AttendancePage, useSession,
  client, store, transport, deferred, sessionCacheKey, setCached,
  makeSession, seedOverview, logs, mount, flush,
  browser,
} from "./fixtures/attendanceApp.js";

test("5. Silent token renewal (juet:renewed) updates session.token and does NOT abort in-flight syncAttendanceDetails", async () => {
  transport.usesProxyFor = async () => false;
  const session = makeSession({ username: "renew-inflight-user", token: "old-token" });
  store.save(session);
  const rows = [
    { subjectid: "s0", subjectcode: "Networks(CS301)", Lsubjectcomponentid: "l0", Lpercentage: 100 },
  ];
  seedOverview(session, rows);

  const detailGate = deferred();
  let abortedDuringFetch = false;
  let fetchCount = 0;
  client.post = async (_endpoint, _payload, opts) => {
    fetchCount++;
    opts?.signal?.addEventListener("abort", () => {
      abortedDuringFetch = true;
    });
    await detailGate.promise;
    return { response: logs(5, 4) };
  };

  let sessionSeen = null;
  function Harness() {
    const { session: liveSession, logout } = useSession();
    sessionSeen = liveSession;
    return liveSession ? createElement(AttendancePage, { session: liveSession, onLogout: logout }) : null;
  }

  const mounted = await mount(createElement(Harness));

  try {
    await flush();
    assert.equal(fetchCount, 1);
    assert.equal(abortedDuringFetch, false);
    assert.equal(sessionSeen.token, "old-token");

    // Dispatch silent token renewal (new object reference, new token & tokendate)
    const renewed = { ...session, token: "new-token", tokendate: "Sun Nov 15 2026" };
    store.save(renewed);
    await act(async () => {
      globalThis.window.dispatchEvent(new CustomEvent("juet:renewed", { detail: renewed }));
    });
    await flush();

    assert.equal(sessionSeen.token, "new-token", "useSession must propagate renewed token so callers like institute switch preserve it");
    assert.equal(abortedDuringFetch, false, "juet:renewed must NOT abort in-flight syncAttendanceDetails");
    assert.equal(fetchCount, 1, "must not restart a second sync wave");

    detailGate.resolve();
    await flush();
    assert.match(mounted.container.textContent, /4\/5 classes/);

    // Also test AttendancePage directly receiving a new session object ref with same identity & new token
    const row1 = { subjectid: "s1", subjectcode: "Security(CS302)", Lsubjectcomponentid: "l1", Lpercentage: 100 };
    const gate2 = deferred();
    let aborted2 = false;
    let count2 = 0;
    const directSession = makeSession({ username: "direct-prop-user", token: "tok-a" });
    seedOverview(directSession, [row1]);
    client.post = async (_endpoint, _payload, opts) => {
      count2++;
      opts?.signal?.addEventListener("abort", () => { aborted2 = true; });
      await gate2.promise;
      return { response: logs(2, 2) };
    };
    await mounted.rerender(createElement(AttendancePage, { session: directSession, onLogout() {} }));
    await flush();
    assert.equal(count2, 1);
    await mounted.rerender(createElement(AttendancePage, { session: { ...directSession, token: "tok-b" }, onLogout() {} }));
    await flush();
    assert.equal(aborted2, false, "AttendancePage sync effect must not abort on token-only prop change");
    assert.equal(count2, 1);
    gate2.resolve();
    await flush();
  } finally {
    detailGate.resolve();
    await mounted.unmount();
  }
});

test("7. Proxy mode skips background detail sync on mount, resume, and manual refresh while on-demand SubjectDetailSheet still fetches", async () => {
  const session = makeSession({ username: "proxy-on-demand-user" });
  const rows = [
    { subjectid: "s0", subjectcode: "Algorithms(CS401)", Lsubjectcomponentid: "l0", Lpercentage: 90 },
    { subjectid: "s1", subjectcode: "Compilers(CS402)", Lsubjectcomponentid: "l1", Lpercentage: 85 },
  ];
  const semesters = seedOverview(session, rows);
  setCached(sessionCacheKey("att.lov", session), { semesters });
  let registrationCalls = 0;
  client.postRaw = async () => {
    registrationCalls++;
    return { response: { semlist: semesters } };
  };
  let overviewCalls = 0;
  const detailCalls = [];
  client.post = async (endpoint, payload) => {
    if (endpoint.includes("getstudentattendancedetail")) {
      overviewCalls++;
      return { response: { studentattendancelist: rows } };
    }
    detailCalls.push(payload.subjectid);
    return { response: logs(4, 3) };
  };

  const mounted = await mount(createElement(AttendancePage, { session, onLogout() {} }));
  try {
    await flush();
    assert.deepEqual(detailCalls, [], "proxy mode must not fan out background detail sync on mount");

    // visibilitychange and online must not trigger background detail sync in proxy mode
    browser.visibility = "hidden";
    await act(async () => {
      globalThis.document.dispatchEvent(new Event("visibilitychange"));
    });
    browser.visibility = "visible";
    await act(async () => {
      globalThis.document.dispatchEvent(new Event("visibilitychange"));
      globalThis.window.dispatchEvent(new Event("online"));
    });
    await flush();
    assert.deepEqual(detailCalls, [], "proxy mode must not fan out background detail sync on resume");

    // Manual refresh must run only the 1-call overview without fanning out detail requests
    const refreshBtn = mounted.container.findAll(
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "Refresh attendance",
    )[0];
    assert.ok(refreshBtn, "Refresh button should exist");
    await act(async () => {
      refreshBtn.click();
    });
    await flush();
    assert.equal(registrationCalls, 0, "reuse the warm registration list");
    assert.equal(overviewCalls, 1, "manual refresh should refresh the overview once");
    assert.deepEqual(detailCalls, [], "manual refresh in proxy mode must not fan out subject detail reads");

    // Tapping a subject row opens SubjectDetailSheet and fetches only that subject on demand
    const s0Row = mounted.container.findAll(
      (el) => el.tagName === "BUTTON" && (el.getAttribute("aria-label") || "").includes("Algorithms"),
    )[0];
    assert.ok(s0Row, "Algorithms row button should exist");
    await act(async () => {
      s0Row.click();
    });
    await flush();
    // Wait a tick for lazy SubjectDetailSheet Suspense resolution if needed
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    await flush();
    assert.deepEqual(detailCalls, ["s0"], "tapping a subject must fetch only that subject on demand");
    assert.match(mounted.container.textContent, /3\/4 classes/);
  } finally {
    await mounted.unmount();
  }
});
