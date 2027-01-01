import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "../src/client.js";
import { getAttendance, isFutureSemester } from "../src/features.js";

describe("attendanceOverview", () => {
  it("a malformed HTTP 200 stops after one overview request, even with two cached terms", async () => {
    const lov = { semesters: [{ registrationid: "current" }, { registrationid: "previous" }] };
    for (const body of ["", "<html>Maintenance</html>", "null"]) {
      let calls = 0;
      const client = createClient({
        baseUrl: "https://example.test",
        fetchImpl: async () => {
          calls++;
          return new Response(calls === 2 ? JSON.stringify({ response: { semlist: lov.semesters } }) : body);
        },
      });
      await assert.rejects(getAttendance(client, {}, lov), { code: "INVALID_RESPONSE", status: 200 });
      assert.equal(calls, 1);
    }
  });

  it("getAttendance chains LOV default semester into detail", async () => {
    const calls = [];
    const fake = {
      async postRaw(endpoint, payload) {
        calls.push([endpoint, payload]);
        return {
          response: {
            headerlist: [{ stynumber: "4" }],
            semlist: [{ registrationid: "r1", registrationcode: "REG-1" }],
          },
        };
      },
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        return { response: { studentattendancelist: [{ subjectcode: "S1" }], currentSem: "1" } };
      },
    };
    const { rows } = await getAttendance(fake, { instituteid: "i1" });
    assert.equal(rows.length, 1);
    assert.deepEqual(calls[1][1], {
      instituteid: "i1",
      stynumber: "4",
      registrationid: "r1",
      registrationcode: "REG-1",
    });
  });

  it("getAttendance returns empty rows when no semesters", async () => {
    const fake = {
      async postRaw() { return { response: { headerlist: [], semlist: [] } }; },
      async post() { throw new Error("should not be called"); },
    };
    const { rows } = await getAttendance(fake, {});
    assert.deepEqual(rows, []);
  });

  it("attendance forwards cancellation through both reads and never retries an abort", async () => {
    const controller = new AbortController();
    const signals = [];
    const lov = { semesters: [{ registrationid: "r1" }] };
    let fail = false, lovReads = 0;
    const fake = {
      async postRaw(_path, _payload, options) {
        lovReads++;
        signals.push(options?.signal);
        return { response: { semlist: lov.semesters } };
      },
      async post(_path, _payload, options) {
        signals.push(options?.signal);
        if (fail) throw new DOMException("Cancelled", "AbortError");
        return { response: { studentattendancelist: [] } };
      },
    };
    await getAttendance(fake, {}, undefined, { signal: controller.signal });
    assert.deepEqual(signals, [controller.signal, controller.signal]);
    fail = true;
    await assert.rejects(getAttendance(fake, {}, lov, { signal: controller.signal }), { name: "AbortError" });
    assert.equal(lovReads, 1);
  });

  it("getAttendance reuses cachedLov without postRaw", async () => {
    let postRawCalled = false;
    const fake = {
      async postRaw() {
        postRawCalled = true;
        throw new Error("should not call LOV when cachedLov provided");
      },
      async post() {
        return { response: { studentattendancelist: [{ subjectcode: "S1" }], currentSem: "1" } };
      },
    };
    const cachedLov = {
      header: { stynumber: "4" },
      semesters: [{ registrationid: "r1", registrationcode: "REG-1" }],
    };
    const res = await getAttendance(fake, { instituteid: "i1" }, cachedLov);
    assert.equal(postRawCalled, false);
    assert.equal(res.rows.length, 1);
  });

  it("getAttendance falls back to fresh LOV if cachedLov detail fetch fails", async () => {
    let attempts = 0;
    const fake = {
      async postRaw() {
        return {
          response: {
            headerlist: [{ stynumber: "5" }],
            semlist: [{ registrationid: "r2", registrationcode: "REG-2" }],
          },
        };
      },
      async post(endpoint, payload) {
        attempts++;
        if (payload.registrationid === "stale-r1") throw new Error("Stale registration");
        return { response: { studentattendancelist: [{ subjectcode: "S2" }], currentSem: "2" } };
      },
    };
    const staleLov = {
      header: { stynumber: "4" },
      semesters: [{ registrationid: "stale-r1", registrationcode: "REG-1" }],
    };
    const res = await getAttendance(fake, { instituteid: "i1" }, staleLov);
    assert.equal(attempts, 2);
    assert.equal(res.registrationcode, "REG-2");
    assert.equal(res.rows[0].subjectcode, "S2");
  });

  it("malformed successful attendance responses reject without an extra LOV request", async () => {
    const cachedLov = { semesters: [{ registrationid: "r1" }] };
    for (const response of [null, {}, { studentattendancelist: {} }, { studentattendancelist: [null] }]) {
      let lovReads = 0;
      const fake = {
        async post() { return { response }; },
        async postRaw() { lovReads++; return { response: { semlist: [] } }; },
      };
      await assert.rejects(getAttendance(fake, {}, cachedLov), { code: "INVALID_RESPONSE" });
      assert.equal(lovReads, 0);
    }
    await assert.rejects(getAttendance({ async postRaw() { return { response: {} }; } }, {}), { code: "INVALID_RESPONSE" });
  });

  it("an explicitly empty attendance list is valid", async () => {
    const fake = {
      async postRaw() { return { response: { semlist: [{ registrationid: "r1", registrationcode: "REG-1" }] } }; },
      async post() { return { response: { studentattendancelist: [] } }; },
    };
    assert.deepEqual((await getAttendance(fake, {}, { semesters: [{ registrationid: "r1" }] })).rows, []);
  });

  it("getAttendance falls back to semesters[1] without re-fetching LOV when non-future semesters[0] is empty", async () => {
    let lovCalls = 0;
    const detailCalls = [];
    const fake = {
      async postRaw() {
        lovCalls++;
        return { response: { semlist: [] } };
      },
      async post(_endpoint, payload) {
        detailCalls.push(payload.registrationid);
        return {
          response: {
            studentattendancelist: payload.registrationid === "past" ? [{ subjectcode: "CS101" }] : [],
          },
        };
      },
    };
    const cachedLov = {
      header: { stynumber: "4" },
      semesters: [
        { registrationid: "current", registrationcode: "2027EVESEM" },
        { registrationid: "past", registrationcode: "2026ODDSEM" },
      ],
    };
    const res = await getAttendance(fake, { instituteid: "i1" }, cachedLov);
    assert.equal(lovCalls, 0);
    assert.deepEqual(detailCalls, ["current", "past"]);
    assert.equal(res.registrationid, "past");
    assert.equal(res.registrationcode, "2026ODDSEM");
    assert.equal(res.semesters, cachedLov.semesters);
    assert.equal(res.rows[0].subjectcode, "CS101");
  });

  it("getAttendance keeps empty semesters[0] when semesters[1] is also empty", async () => {
    let lovCalls = 0;
    const detailCalls = [];
    const fake = {
      async postRaw() {
        lovCalls++;
        return { response: { semlist: [] } };
      },
      async post(_endpoint, payload) {
        detailCalls.push(payload.registrationid);
        return { response: { studentattendancelist: [] } };
      },
    };
    const cachedLov = {
      header: { stynumber: "4" },
      semesters: [
        { registrationid: "current", registrationcode: "2027EVESEM" },
        { registrationid: "past", registrationcode: "2026ODDSEM" },
      ],
    };
    const res = await getAttendance(fake, { instituteid: "i1" }, cachedLov);
    assert.equal(lovCalls, 0);
    assert.deepEqual(detailCalls, ["current", "past"]);
    assert.equal(res.registrationid, "current");
    assert.deepEqual(res.rows, []);
  });

  it("getAttendance falls back to semesters[1] when upcoming semesters[0] has no rows", async () => {
    const calls = [];
    const fake = {
      async postRaw() {
        return {
          response: {
            headerlist: [{ stynumber: "4" }],
            semlist: [
              { registrationid: "r2099", registrationcode: "2099EVEN" },
              { registrationid: "r2026", registrationcode: "2026ODD" },
            ],
          },
        };
      },
      async post(_endpoint, payload) {
        calls.push(payload.registrationid);
        if (payload.registrationid === "r2099") return { response: { studentattendancelist: [], currentSem: "5" } };
        return { response: { studentattendancelist: [{ subjectcode: "CS101" }], currentSem: "4" } };
      },
    };
    const res = await getAttendance(fake, { instituteid: "i1" });
    assert.deepEqual(calls, ["r2099", "r2026"]);
    assert.equal(res.registrationid, "r2026");
    assert.equal(res.registrationcode, "2026ODD");
    assert.equal(res.semesters[0].registrationid, "r2099");
    assert.equal(res.rows[0].subjectcode, "CS101");
  });

  it("getAttendance falls back to semesters[1] when upcoming semesters[0] throws non-fatal portal error", async () => {
    const fake = {
      async postRaw() {
        return {
          response: {
            headerlist: [{ stynumber: "4" }],
            semlist: [
              { registrationid: "r2099", registrationcode: "2099EVESEM" },
              { registrationid: "r2026", registrationcode: "2026ODDSEM" },
            ],
          },
        };
      },
      async post(_endpoint, payload) {
        if (payload.registrationid === "r2099") {
          throw new Error("This facility will be available from 01-January-2099");
        }
        return { response: { studentattendancelist: [{ subjectcode: "CS101" }], currentSem: "4" } };
      },
    };
    const res = await getAttendance(fake, { instituteid: "i1" });
    assert.equal(res.registrationid, "r2026");
    assert.equal(res.registrationcode, "2026ODDSEM");
    assert.equal(res.rows.length, 1);
  });

  it("isFutureSemester respects injected now and falls back to registrationdesc", () => {
    const jan2027 = new Date(2027, 0, 15);
    assert.equal(isFutureSemester({ registrationcode: "2027EVESEM" }, jan2027), false);
    assert.equal(isFutureSemester({ registrationcode: "2027ODDSEM" }, jan2027), true);
    assert.equal(isFutureSemester({ registrationcode: "2027ODDSEM" }, new Date(2027, 6, 1)), false);
    assert.equal(isFutureSemester({ registrationdesc: "2099EVESEM" }, jan2027), true);
    assert.equal(isFutureSemester({ registrationcode: "", registrationdesc: "2099EVESEM" }, jan2027), true);
    assert.equal(isFutureSemester({ registrationcode: "2026ODDSEM", registrationdesc: "2099EVESEM" }, jan2027), false);
  });

  it("getAttendance with cachedLov falls back directly to semesters[1] on future-semester non-fatal error without re-fetching LOV", async () => {
    let lovCalls = 0;
    const detailCalls = [];
    const fake = {
      async postRaw() {
        lovCalls++;
        return { response: { headerlist: [], semlist: [] } };
      },
      async post(_endpoint, payload) {
        detailCalls.push(payload.registrationid);
        if (payload.registrationid === "r2099") {
          throw new Error("This facility will be available from 01-January-2099");
        }
        return { response: { studentattendancelist: [{ subjectcode: "CS101" }], currentSem: "4" } };
      },
    };
    const cachedLov = {
      header: { stynumber: "4" },
      semesters: [
        { registrationid: "r2099", registrationcode: "2099EVESEM" },
        { registrationid: "r2026", registrationcode: "2026ODDSEM" },
      ],
    };
    const res = await getAttendance(fake, { instituteid: "i1" }, cachedLov);
    assert.equal(lovCalls, 0);
    assert.deepEqual(detailCalls, ["r2099", "r2026"]);
    assert.equal(res.registrationid, "r2026");
    assert.equal(res.registrationcode, "2026ODDSEM");
    assert.equal(res.semesters, cachedLov.semesters);
    assert.equal(res.rows.length, 1);
  });

  it("getAttendance with cachedLov still refreshes LOV when future fallback returns null or primary is non-future", async () => {
    // 1. Future semesters[0] errors and semesters[1] returns 0 rows -> refreshes LOV
    let lovCalls = 0;
    const detailCalls = [];
    const fakeEmptyFallback = {
      async postRaw() {
        lovCalls++;
        return {
          response: {
            headerlist: [{ stynumber: "5" }],
            semlist: [{ registrationid: "r-fresh", registrationcode: "2026ODDSEM" }],
          },
        };
      },
      async post(_endpoint, payload) {
        detailCalls.push(payload.registrationid);
        if (payload.registrationid === "r2099") {
          throw new Error("This facility will be available from 01-January-2099");
        }
        if (payload.registrationid === "r-stale-prev") {
          return { response: { studentattendancelist: [] } };
        }
        return { response: { studentattendancelist: [{ subjectcode: "CS201" }], currentSem: "5" } };
      },
    };
    const res1 = await getAttendance(fakeEmptyFallback, { instituteid: "i1" }, {
      header: { stynumber: "4" },
      semesters: [
        { registrationid: "r2099", registrationcode: "2099EVESEM" },
        { registrationid: "r-stale-prev", registrationcode: "2026ODDSEM" },
      ],
    });
    assert.equal(lovCalls, 1);
    assert.deepEqual(detailCalls, ["r2099", "r-stale-prev", "r-fresh"]);
    assert.equal(res1.registrationid, "r-fresh");

    // 2. Non-future semesters[0] errors on cachedLov -> refreshes LOV immediately without probing semesters[1]
    let nonFutureLovCalls = 0;
    const nonFutureDetailCalls = [];
    const fakeNonFuture = {
      async postRaw() {
        nonFutureLovCalls++;
        return {
          response: {
            headerlist: [{ stynumber: "5" }],
            semlist: [{ registrationid: "r-new", registrationcode: "2026ODDSEM" }],
          },
        };
      },
      async post(_endpoint, payload) {
        nonFutureDetailCalls.push(payload.registrationid);
        if (payload.registrationid === "r-stale") throw new Error("Stale registration");
        return { response: { studentattendancelist: [{ subjectcode: "CS301" }], currentSem: "5" } };
      },
    };
    const res2 = await getAttendance(fakeNonFuture, { instituteid: "i1" }, {
      header: { stynumber: "4" },
      semesters: [
        { registrationid: "r-stale", registrationcode: "2026ODDSEM" },
        { registrationid: "r-old", registrationcode: "2026EVESEM" },
      ],
    });
    assert.equal(nonFutureLovCalls, 1);
    assert.deepEqual(nonFutureDetailCalls, ["r-stale", "r-new"]);
    assert.equal(res2.registrationid, "r-new");

    // 3. Uncached LOV with future semesters[0] throwing and empty semesters[1] calls semesters[1] only once
    const uncachedDetailCalls = [];
    const fakeUncached = {
      async postRaw() {
        return {
          response: {
            headerlist: [{ stynumber: "4" }],
            semlist: [
              { registrationid: "r2099", registrationcode: "2099EVESEM" },
              { registrationid: "r2026", registrationcode: "2026ODDSEM" },
            ],
          },
        };
      },
      async post(_endpoint, payload) {
        uncachedDetailCalls.push(payload.registrationid);
        if (payload.registrationid === "r2099") throw new Error("Not available yet");
        return { response: { studentattendancelist: [] } };
      },
    };
    await assert.rejects(() => getAttendance(fakeUncached, { instituteid: "i1" }), /Not available yet/);
    assert.deepEqual(uncachedDetailCalls, ["r2099", "r2026"]);
  });

  it("getAttendance does not retry LOV on fatal auth or network error", async () => {
    let postRawCalled = false;
    const fake = {
      async postRaw() {
        postRawCalled = true;
        return { response: {} };
      },
      async post() {
        const err = new Error("Session expired");
        err.code = "SESSION_EXPIRED";
        err.status = 401;
        throw err;
      },
    };
    const cachedLov = {
      header: { stynumber: "4" },
      semesters: [{ registrationid: "r1", registrationcode: "REG-1" }],
    };
    await assert.rejects(
      () => getAttendance(fake, { instituteid: "i1" }, cachedLov),
      { code: "SESSION_EXPIRED" }
    );
    assert.equal(postRawCalled, false);
  });

  it("getAttendance ignores non-array cachedLov.semesters and fetches fresh LOV once", async () => {
    let lovCalls = 0;
    const fake = {
      async postRaw() {
        lovCalls++;
        return { response: { headerlist: [{ stynumber: 2 }], semlist: [{ registrationid: "r1", registrationcode: "S1" }] } };
      },
      async post() {
        return { response: { studentattendancelist: [{ subjectcode: "CS1" }], currentSem: "S1" } };
      },
    };
    const res = await getAttendance(fake, { instituteid: "i1" }, { semesters: "not-an-array" });
    assert.equal(lovCalls, 1);
    assert.equal(res.rows.length, 1);
  });
});
