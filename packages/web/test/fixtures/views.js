import { beforeEach } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "./ssr.js";

// Render the actual views with fixture caches; effects do not run, so no portal
// requests are made. This also checks the first frame between chained reads.
const values = new Map();
globalThis.localStorage = {
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
};
const docAttributes = new Map();
globalThis.document = {
  addEventListener() {},
  removeEventListener() {},
  documentElement: {
    setAttribute: (k, v) => docAttributes.set(k, v),
    getAttribute: (k) => docAttributes.get(k) ?? null,
  },
  querySelector: () => null,
};
globalThis.window = {
  navigator: globalThis.navigator,
  document: globalThis.document,
  setTimeout: () => 0,
  clearTimeout() {},
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
};
const session = { username: "test-student", instituteid: "test-campus", token: "test-token" };
const semester = { registrationid: "sem1", registrationcode: "2026ODDSEM" };
const { sessionCacheKey } = await load("/src/hooks/useFeature.ts");
beforeEach(() => values.clear());

function cache(feature, data, ...parts) {
  const key = sessionCacheKey(feature, session, ...parts);
  values.set(`juet.cache.${key}`, JSON.stringify({ data, updatedAt: Date.now() }));
}
function selectSemester(feature) {
  values.set(`juet.portal.sem.${sessionCacheKey("semester", session, feature)}`, "sem1");
}
function render(Component) {
  return renderToStaticMarkup(createElement(Component, { session, onBack() {}, onLogout() {} }));
}

export { values, session, semester, sessionCacheKey, cache, selectSemester, render };
