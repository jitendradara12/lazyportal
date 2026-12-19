import test from "node:test";
import assert from "node:assert/strict";
import { clearOnLogout } from "../src/lib/storageKeys.ts";
import { cacheUpdated, refreshAttendance } from "../src/lib/appEvents.ts";

test("logout removes student records but preserves device preferences and login hints", () => {
  for (const key of ["juet.cache.att.initial:user", "juet.portal.sem.marks", "juet.portal.card.faculty",
    "juet.portal.last_sync", "juet.portal.expired"]) assert.equal(clearOnLogout(key), true, key);
  for (const key of ["juet.portal.theme", "juet.portal.last_user", "juet.portal.last_usertype",
    "juet.portal.results.mode", "other.cache.att.initial"]) assert.equal(clearOnLogout(key), false, key);
});

test("window events interoperate with existing listeners and unsubscribe cleanly", () => {
  globalThis.window = new EventTarget();
  try {
    const seen = [];
    window.addEventListener("juet:refresh-attendance", e => seen.push(e.detail));
    refreshAttendance.emit({ force: true });
    const stop = cacheUpdated.subscribe(e => seen.push(e.detail.key));
    window.dispatchEvent(new CustomEvent("juet:cache-updated", { detail: { key: "att.initial" } }));
    stop();
    cacheUpdated.emit({ key: "ignored" });
    assert.deepEqual(seen, [{ force: true }, "att.initial"]);
  } finally {
    delete globalThis.window;
  }
});
