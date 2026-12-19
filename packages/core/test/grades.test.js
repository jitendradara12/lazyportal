import { test } from "node:test";
import assert from "node:assert/strict";
import { getGradeHistory } from "../src/features.js";

const session = { instituteid: "i" };

function portal(registrations, read, studentinfo = { branchid: "b", programid: "p" }) {
  return {
    async post(path, body, { signal }) {
      if (path === "/studentgradecard/getstudentinfo") return { response: { studentinfo } };
      if (path === "/studentgradecard/getregistrationList") return { response: { registrations } };
      assert.equal(path, "/studentgradecard/showstudentgradecard");
      return { response: { gradecard: await read(body, signal) } };
    },
  };
}

test("one bounded read per distinct started registration, preserving registration order and empty cards", async () => {
  const controller = new AbortController();
  const terms = ["b", "a", "c", "b"].map(registrationid => ({ registrationid }));
  terms.unshift({ registrationid: "future", registrationcode: "2099EVESEM" });
  const calls = [];
  let active = 0, peak = 0;
  const client = portal(terms, async (body, signal) => {
    calls.push(body);
    assert.equal(signal, controller.signal);
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    return body.registrationid === "b" ? [] : [{ gradepoint: 8 }];
  });
  const { cards } = await getGradeHistory(client, session, { signal: controller.signal });
  assert.equal(peak, 2);
  assert.deepEqual(calls, ["b", "a", "c"].map(registrationid => ({
    instituteid: "i", registrationid, programid: "p", branchid: "b",
  })));
  assert.deepEqual(cards.map(card => card.registrationid), ["b", "a", "c"]);
  assert.deepEqual(cards.map(card => card.rows.length), [0, 1, 1]);
});

test("retry only reuses cards from the same program and branch", async () => {
  const terms = ["a", "b"].map(registrationid => ({ registrationid }));
  const retry = await getGradeHistory(portal(terms, ({ registrationid }) => {
    if (registrationid === "b") throw new Error("Timeout");
    return [{ gradepoint: 7 }];
  }), session);
  assert.equal(retry.cards[1].rows, null);
  for (const branchid of ["b", "other"]) {
    const calls = [];
    const client = portal(terms, ({ registrationid }) => {
      calls.push(registrationid);
      return [{ gradepoint: 8 }];
    }, { branchid, programid: "p" });
    await getGradeHistory(client, session, { retry });
    assert.deepEqual(calls, branchid === "b" ? ["b"] : ["a", "b"]);
  }
});

test("an expired session or cancellation stops further batches", async () => {
  const terms = [1, 2, 3].map(registrationid => ({ registrationid }));
  for (const code of ["SESSION_EXPIRED", "ABORT_ERR"]) {
    const calls = [];
    const client = portal(terms, ({ registrationid }) => {
      calls.push(registrationid);
      throw Object.assign(new Error("Stopped"), { code });
    });
    await assert.rejects(getGradeHistory(client, session), { code });
    assert.ok(!calls.includes(3));
  }
});

test("sliding pool starts the next term immediately instead of waiting for a slow sibling", async () => {
  const gates = [0, 1, 2].map(() => {
    let resolve;
    return { promise: new Promise((done) => { resolve = done; }), resolve };
  });
  const started = [];
  const client = portal(["a", "b", "c"].map((registrationid) => ({ registrationid })), async ({ registrationid }) => {
    const idx = { a: 0, b: 1, c: 2 }[registrationid];
    started.push(registrationid);
    await gates[idx].promise;
    return [{ gradepoint: idx + 7 }];
  });
  const pending = getGradeHistory(client, session);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ["a", "b"]);
  // Finish b while a is still blocked; c must start immediately.
  gates[1].resolve();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(started, ["a", "b", "c"]);
  gates[2].resolve();
  gates[0].resolve();
  const { cards } = await pending;
  assert.deepEqual(cards.map((c) => c.registrationid), ["a", "b", "c"]);
});

test("session expiry rejects immediately even while a sibling grade request stalls", async () => {
  const expired = Object.assign(new Error("Session expired"), { code: "SESSION_EXPIRED" });
  const started = [];
  let releaseSibling;
  const client = portal([{ registrationid: "a" }, { registrationid: "b" }, { registrationid: "c" }], ({ registrationid }) => {
    started.push(registrationid);
    if (registrationid === "a") return Promise.reject(expired);
    return new Promise((resolve) => { releaseSibling = resolve; });
  });
  await assert.rejects(getGradeHistory(client, session), (err) => err === expired);
  assert.deepEqual(started, ["a", "b"], "must not start queued terms after session expiry");
  releaseSibling([]);
});

test("empty history needs no grade call, malformed registration cannot become a partial history", async () => {
  assert.deepEqual((await getGradeHistory(portal([], null), session)).cards, []);
  await assert.rejects(getGradeHistory(portal([{}], null), session), { code: "INVALID_RESPONSE" });
  await assert.rejects(getGradeHistory(portal([{ registrationid: 1 }], null, {}), session), { code: "INVALID_RESPONSE" });
});
