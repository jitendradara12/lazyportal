import test from "node:test";
import assert from "node:assert/strict";

// Setup browser globals before importing useFeature
const values = new Map();
let dispatchedEvents = [];

globalThis.window = {
  dispatchEvent(event) {
    dispatchedEvents.push(event.type);
    return true;
  },
  addEventListener() {},
  removeEventListener() {},
};

globalThis.localStorage = {
  getItem(key) {
    return values.get(key) ?? null;
  },
  setItem(key, value) {
    values.set(key, String(value));
  },
  removeItem(key) {
    values.delete(key);
  },
  clear() {
    values.clear();
  },
};

globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) {
    this.type = type;
    this.detail = init?.detail;
  }
};

const {
  getCached,
  setCached,
  STALE_MS,
  sessionCacheKey,
  resolveFeatureState,
  getCacheGeneration,
  isCacheGenerationCurrent,
  invalidateCacheGeneration,
  requestFeature,
} = await import("../src/hooks/useFeature.ts");

test("automatic and imperative reads share one request and one cache result", async () => {
  let resolve;
  let calls = 0;
  const run = () => { calls++; return new Promise((done) => { resolve = done; }); };
  const automatic = requestFeature("audit.overview", run);
  const manual = requestFeature("audit.overview", run);
  assert.equal(automatic, manual);
  await Promise.resolve();
  assert.equal(calls, 1);
  resolve({ rows: ["latest"] });
  await Promise.all([automatic, manual]);
  assert.deepEqual(getCached("audit.overview").data, { rows: ["latest"] });
});

test("failed shared reads can be retried and logout prevents late cache writes", async () => {
  await assert.rejects(requestFeature("audit.failed", async () => { throw new Error("failed"); }));
  assert.equal((await requestFeature("audit.failed", async () => "recovered")).data, "recovered");
  let resolve;
  const pending = requestFeature("audit.logout", () => new Promise((done) => { resolve = done; }));
  await Promise.resolve();
  invalidateCacheGeneration();
  resolve("discard");
  await pending;
  assert.equal(getCached("audit.logout").data, null);
});

test("getCached returns null for missing or empty keys", () => {
  assert.deepEqual(getCached(undefined), { data: null, updatedAt: null });
  assert.deepEqual(getCached("nonexistent"), { data: null, updatedAt: null });
});

test("session cache keys are isolated by account and institute", () => {
  const campusOne = sessionCacheKey("att.initial", { username: "u1", instituteid: "i1" });
  const campusTwo = sessionCacheKey("att.initial", { username: "u1", instituteid: "i2" });
  const otherUser = sessionCacheKey("att.initial", { username: "u2", instituteid: "i1" });

  assert.match(campusOne, /^att\.initial:/);
  assert.notEqual(campusOne, campusTwo);
  assert.notEqual(campusOne, otherUser);
});

test("changing a feature cache key immediately resolves to that key's cached state", () => {
  values.clear();
  const oldKey = sessionCacheKey("marks.latest", { username: "u1", instituteid: "i1" });
  const newKey = sessionCacheKey("marks.latest", { username: "u1", instituteid: "i2" });
  const nextData = { rows: [{ subjectcode: "NEW-CAMPUS" }] };
  const updatedAt = setCached(newKey, nextData);
  const oldState = {
    cacheKey: oldKey,
    data: { rows: [{ subjectcode: "OLD-CAMPUS" }] },
    updatedAt: 1,
    error: "old error",
    refreshing: true,
    loading: false,
  };

  assert.deepEqual(resolveFeatureState(oldState, newKey, true), {
    cacheKey: newKey,
    data: nextData,
    updatedAt,
    error: null,
    refreshing: false,
    loading: false,
  });
});

test("changing to an uncached feature key hides old data and enters loading state", () => {
  values.clear();
  const oldState = {
    cacheKey: "marks.latest:u1:i1",
    data: { rows: [{ subjectcode: "OLD-CAMPUS" }] },
    updatedAt: 1,
    error: "old error",
    refreshing: true,
    loading: false,
  };

  assert.deepEqual(resolveFeatureState(oldState, "marks.latest:u1:i2", true), {
    cacheKey: "marks.latest:u1:i2",
    data: null,
    updatedAt: null,
    error: null,
    refreshing: false,
    loading: true,
  });
});

test("logout invalidates cache writes started in the previous session", () => {
  const requestGeneration = getCacheGeneration();
  assert.equal(isCacheGenerationCurrent(requestGeneration), true);

  invalidateCacheGeneration();

  assert.equal(isCacheGenerationCurrent(requestGeneration), false);
});

test("setCached stores data with timestamp and retrieves accurately", () => {
  const payload = { rows: [{ subjectcode: "CS101", attendance: 85 }] };
  const time = setCached("test.key", payload);

  assert.ok(typeof time === "number");
  const cached = getCached("test.key");
  assert.deepEqual(cached.data, payload);
  assert.equal(cached.updatedAt, time);
});

test("a migrated score and an incomplete list keep their timestamps before and after a reload", () => {
  for (const updatedAt of [123, null]) {
    setCached("marks.migration", { semesters: [] }, { updatedAt });
    assert.equal(getCached("marks.migration").updatedAt, updatedAt);
    invalidateCacheGeneration();
    assert.equal(getCached("marks.migration").updatedAt, updatedAt);
  }
});

test("an attendance cache write updates consumers without claiming a full sync", () => {
  dispatchedEvents = [];
  globalThis.localStorage.removeItem("juet.portal.last_sync");
  const payload = { rows: [] };
  setCached("att.initial:user123", payload);

  assert.equal(globalThis.localStorage.getItem("juet.portal.last_sync"), null);
  assert.ok(dispatchedEvents.includes("juet:cache-updated"));
  assert.ok(!dispatchedEvents.includes("juet:sync"));
});

test("setCached stores data, timestamp, and optional extra metadata like checksum", () => {
  const key = "att.subject:student1:cs101";
  const data = { L: { total: 11 } };
  const time = setCached(key, data, { checksum: "CS101|11|9|81.8%|L11:9:81.8" });

  const raw = JSON.parse(globalThis.localStorage.getItem(`juet.cache.${key}`));
  assert.deepEqual(raw.data, data);
  assert.equal(raw.updatedAt, time);
  assert.equal(raw.checksum, "CS101|11|9|81.8%|L11:9:81.8");
});

test("writeExtra function computes checksum based on freshly resolved data", () => {
  const key = "att.subject:student1:ma106";
  const resolvedData = { L: { total: 31 }, T: { total: 3 } };
  const writeExtraFn = (d) => ({
    checksum: d.L && d.T ? "MA106|34|31|91.2%" : null,
  });
  const extra = writeExtraFn(resolvedData);
  setCached(key, resolvedData, extra);

  const raw = JSON.parse(globalThis.localStorage.getItem(`juet.cache.${key}`));
  assert.deepEqual(raw.data, resolvedData);
  assert.equal(raw.checksum, "MA106|34|31|91.2%");
});

test("STALE_MS is configured to 2 hours", () => {
  assert.equal(STALE_MS, 2 * 60 * 60 * 1000);
});

test("getCached returns isolated wrapper copy so caller mutation does not corrupt memory cache", () => {
  const key = "test.iso.key";
  setCached(key, { count: 1 });
  const first = getCached(key);
  first.updatedAt = 99999999;
  first.extraProp = "corrupted";
  const second = getCached(key);
  assert.notEqual(second.updatedAt, 99999999);
  assert.equal(second.extraProp, undefined);
});

test("full storage retains the latest result and checksum in memory and notifies consumers", (t) => {
  const key = "audit.storage-full";
  setCached(key, { version: "old" });
  t.mock.method(localStorage, "setItem", () => { throw new Error("QuotaExceededError"); });
  dispatchedEvents = [];
  const updatedAt = setCached(key, { version: "new" }, { checksum: "new-checksum" });
  assert.deepEqual(getCached(key), { data: { version: "new" }, updatedAt, checksum: "new-checksum" });
  assert.ok(dispatchedEvents.includes("juet:cache-updated"));
  // The persisted older value must not replace the newer volatile result.
  assert.equal(getCached(key).data.version, "new");
  invalidateCacheGeneration();
  assert.equal(getCached(key).data.version, "old");
});

test("blocked storage retains reads for the tab but logout clears them", (t) => {
  t.mock.method(localStorage, "getItem", () => { throw new Error("SecurityError"); });
  t.mock.method(localStorage, "setItem", () => { throw new Error("SecurityError"); });
  setCached("audit.blocked-storage", { rows: ["latest"] });
  assert.deepEqual(getCached("audit.blocked-storage").data, { rows: ["latest"] });
  invalidateCacheGeneration();
  assert.equal(getCached("audit.blocked-storage").data, null);
});

test("new overview versions wait for older reads, share their own read, and write the matching checksum", async () => {
  let finishOld, calls = 0;
  const old = requestFeature("audit.version", () => new Promise((resolve) => { finishOld = resolve; }), { checksum: "old" }, "old");
  await Promise.resolve();
  const readNew = () => { calls++; return Promise.resolve("new data"); };
  const latest = requestFeature("audit.version", readNew, { checksum: "new" }, "new");
  const joined = requestFeature("audit.version", readNew, { checksum: "new" }, "new");
  assert.equal(calls, 0);
  finishOld("old data");
  await old;
  assert.equal((await latest).data, "new data");
  assert.deepEqual(await joined, await latest);
  assert.equal(calls, 1);
  assert.equal(getCached("audit.version").checksum, "new");
});

test("logout cancels queued versions and reads that have not started", async () => {
  let finishOld, calls = 0;
  const old = requestFeature("audit.version-logout", () => new Promise((resolve) => { finishOld = resolve; }), {}, "old");
  await Promise.resolve();
  const queued = requestFeature("audit.version-logout", async () => { calls++; }, {}, "new");
  const notStarted = requestFeature("audit.not-started", async () => { calls++; });
  invalidateCacheGeneration();
  finishOld("discard");
  await Promise.all([
    old,
    assert.rejects(queued, { name: "AbortError" }),
    assert.rejects(notStarted, { name: "AbortError" }),
  ]);
  assert.equal(calls, 0);
});

test("logout aborts active shared transports, not just their eventual cache writes", async () => {
  let signal;
  const pending = requestFeature("audit.active-abort", (requestSignal) => {
    signal = requestSignal;
    return new Promise((_, reject) => requestSignal?.addEventListener("abort", () => reject(requestSignal.reason), { once: true }));
  });
  await Promise.resolve();
  invalidateCacheGeneration();
  if (!signal) {
    assert.fail("the shared request must supply a transport cancellation signal");
  }
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(signal.aborted, true);
  assert.equal(getCached("audit.active-abort").data, null);
});

test("a failed older version releases a newer snapshot without retrying the old read", async () => {
  let fail, calls = 0;
  const error = new Error("Portal unavailable");
  const old = requestFeature("audit.version-error", () => new Promise((_, reject) => { fail = reject; }), {}, "old");
  const joinedOld = requestFeature("audit.version-error", async () => { throw new Error("Duplicate old read"); }, {}, "old");
  assert.equal(joinedOld, old);
  await Promise.resolve();
  const readNew = async () => { calls++; return "new data"; };
  const queued = requestFeature("audit.version-error", readNew, { checksum: "new" }, "new");
  const joined = requestFeature("audit.version-error", readNew, { checksum: "new" }, "new");
  assert.equal(calls, 0);
  fail(error);
  await Promise.all([
    assert.rejects(old, (err) => err === error),
    queued,
    joined,
  ]);
  assert.equal((await queued).data, "new data");
  assert.deepEqual(await joined, await queued);
  assert.equal(calls, 1);
  assert.equal(getCached("audit.version-error").checksum, "new");
});

test("logout cancels a newer snapshot even when the older read later rejects", async () => {
  let fail, calls = 0;
  const error = new Error("Old request failed after logout");
  const old = requestFeature("audit.version-error-logout", () => new Promise((_, reject) => { fail = reject; }), {}, "old");
  await Promise.resolve();
  const queued = requestFeature("audit.version-error-logout", async () => { calls++; return "discard"; }, {}, "new");
  invalidateCacheGeneration();
  fail(error);
  await Promise.all([
    assert.rejects(old, (err) => err === error),
    assert.rejects(queued, { name: "AbortError" }),
  ]);
  assert.equal(calls, 0);
  assert.equal(getCached("audit.version-error-logout").data, null);
});

test("getCached handles corrupted invalid JSON in localStorage safely", () => {
  values.set("juet.cache.corrupt-test", "not-a-{valid-json");
  const result = getCached("corrupt-test");
  assert.deepEqual(result, { data: null, updatedAt: null });
});

test("request observers follow the shared owner through logout, replacement and late completion", async () => {
  const { subscribeFeatureRequest, isFeaturePending } = await import("../src/lib/featureCache.ts");
  const key = "audit.pending";
  const transitions = [];
  const unsubscribe = subscribeFeatureRequest(key, () => transitions.push(isFeaturePending(key)));
  let finishOld, finishNew;
  const old = requestFeature(key, () => new Promise(resolve => { finishOld = resolve; }));
  assert.equal(requestFeature(key, async () => "duplicate"), old);
  await requestFeature("audit.unrelated", async () => "other");
  assert.deepEqual(transitions, [true]);
  invalidateCacheGeneration();
  assert.deepEqual(transitions, [true, false]);
  const replacement = requestFeature(key, () => new Promise(resolve => { finishNew = resolve; }));
  finishOld("old");
  await old;
  assert.equal(isFeaturePending(key), true);
  finishNew("fresh");
  await replacement;
  unsubscribe();
  await requestFeature(key, async () => "after unsubscribe");
  assert.deepEqual(transitions, [true, false, true, false]);
});

test("a remount observes only the pending version, and late progress cannot cross logout", async () => {
  const { publishProgress, getFeatureProgress, pendingFeature } = await import("../src/lib/featureCache.ts");
  const key = "marks.detail:owner:campus:semester";
  let oldSignal, finish;
  const old = requestFeature(key, signal => {
    oldSignal = signal;
    publishProgress(key, signal, "old");
    return new Promise(resolve => { finish = resolve; });
  }, undefined, "first");
  await Promise.resolve();
  assert.equal(pendingFeature(key, "first"), old);
  assert.equal(pendingFeature(key, "second"), undefined);
  assert.equal(getFeatureProgress(key), "old");
  invalidateCacheGeneration();
  assert.equal(getFeatureProgress(key), undefined);
  const current = requestFeature(key, signal => {
    publishProgress(key, signal, "new");
    publishProgress(key, oldSignal, "late");
    assert.equal(getFeatureProgress(key), "new");
    return "complete";
  });
  finish("stale");
  await Promise.all([old, current]);
  assert.equal(getFeatureProgress(key), undefined);
  assert.equal(getCached(key).data, "complete");
});
