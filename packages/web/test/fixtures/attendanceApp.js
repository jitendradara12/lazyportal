import { afterEach, beforeEach } from "node:test";
import { setImmediate } from "node:timers/promises";
import { storage, browser } from "./attendanceDom.js";
import { load } from "./ssr.js";
import { SubjectDetailSheet } from "./sheet.js";

// React DOM checks browser capabilities on import. Install the document first.
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AttendancePage } = await load("/src/pages/AttendancePage.tsx");
const { useSession } = await load("/src/hooks/useSession.ts");
const { sessionCacheKey, setCached, invalidateCacheGeneration } = await load("/src/hooks/useFeature.ts");
const { client, store, setSessionStatus, transport } = await load("/src/lib/portal.ts");
const { syncAttendanceDetails } = await load("/src/lib/attendanceSync.ts");
const { getSubjectCacheKey } = await load("/src/lib/subjectHistory.ts");
const { computeSubjectRowChecksum } = await load("/src/lib/portalSchedule.ts");

const { post, postRaw } = client;
const { usesProxyFor } = transport;
afterEach(() => {
  client.post = post;
  client.postRaw = postRaw;
  transport.usesProxyFor = usesProxyFor;
});

beforeEach(() => {
  storage.clear();
  invalidateCacheGeneration();
  browser.visibility = "visible";
  browser.online = true;
  setSessionStatus("authenticated");
  client.postRaw = async () => ({
    response: {
      headerlist: [{ stynumber: "4" }],
      semlist: [{ registrationid: "sem1", registrationcode: "2026ODDSEM", registrationdesc: "Odd 2026" }],
    },
  });
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSession(overrides = {}) {
  return {
    username: "student-1",
    enrollmentno: "student-1",
    instituteid: "inst-1",
    institutename: "Campus 1",
    name: "Test Student",
    membertype: "S",
    token: "token-1",
    tokendate: "Sat Nov 14 2026",
    ...overrides,
  };
}

function seedOverview(session, rows, updatedAt = Date.now()) {
  const semesters = [{ registrationid: "sem1", registrationcode: "2026ODDSEM", registrationdesc: "Odd 2026" }];
  setCached(sessionCacheKey("att.initial", session), {
    header: { stynumber: "4" },
    semesters,
    rows,
  });
  // Overwrite updatedAt if explicitly requested
  if (updatedAt !== undefined) {
    const key = `juet.cache.${sessionCacheKey("att.initial", session)}`;
    const parsed = JSON.parse(storage.get(key));
    parsed.updatedAt = updatedAt;
    storage.set(key, JSON.stringify(parsed));
  }
  storage.set(`juet.portal.sem.${sessionCacheKey("semester", session, "attendance")}`, "sem1");
  return semesters;
}

const logs = (total, present = total) => ({
  summary: Array.from({ length: total }, (_, i) => ({
    present: i < present ? "Y" : "N",
    datetime: `${String(i + 1).padStart(2, "0")}/10/2026 09:00 AM`,
  })),
});

async function mount(element) {
  const container = globalThis.document.createElement("div");
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    root,
    async rerender(nextElement) {
      await act(async () => {
        root.render(nextElement);
      });
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

async function flush() {
  await act(async () => {
    await setImmediate();
    await setImmediate();
  });
}

export {
  act, createElement, AttendancePage, SubjectDetailSheet, useSession,
  sessionCacheKey, setCached, client, store, transport,
  syncAttendanceDetails, getSubjectCacheKey, computeSubjectRowChecksum, deferred, makeSession,
  seedOverview, logs, mount, flush, storage,
  browser,
};
