import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { shellManifest } from "../scripts/offline-shell.mjs";

const source = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const origin = "https://app.example";

const js = "/assets/index-11111111.js";
const css = "/assets/index-22222222.css";
const tab = "/assets/marks-33333333.js";
const html = `<script src="${js}"></script><link href="${css}">`;
const shell = { version: "build", required: [js, css], optional: [tab] };
const serve = async path => path === "/" ? new Response(html, { headers: { "content-type": "text/html" } })
  : new Response(path, { headers: { "content-type": path.endsWith(".css") ? "text/css" : "text/javascript" } });

function worker({ saveData = false, network = async () => new Response("fresh"), failWrites = false, beforeWrite = async () => {} } = {}) {
  const listeners = new Map();
  const entries = new Map();
  const calls = [];
  // Manually fired timers: the tests decide when the navigation patience period has elapsed.
  const timers = [];
  const key = (request) => new URL(typeof request === "string" ? request : request.url, origin).href;
  const caches = {
    async match(request) { return entries.get(key(request))?.clone(); },
    async open() {
      return { async put(request, response) {
        await beforeWrite();
        if (failWrites) throw new Error("Quota exceeded");
        entries.set(key(request), response.clone());
      } };
    },
  };
  vm.runInNewContext(source, {
    self: { shell, navigator: { connection: { saveData } }, addEventListener: (name, fn) => listeners.set(name, fn), skipWaiting: () => {} },
    location: { origin }, URL, Response, caches,
    setTimeout: (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; },
    clearTimeout: (timer) => { if (timer) timer.cleared = true; },
    fetch: async (request) => { calls.push(typeof request === "string" ? request : request.url); return network(request); },
  });
  return {
    calls, entries, timers,
    elapse: async () => { for (const timer of timers) if (!timer.cleared) { timer.cleared = true; await timer.fn(); } },
    seed(path, text) { entries.set(key(path), new Response(text)); },
    read(path) { return entries.get(key(path))?.clone().text(); },
    async install() {
      const lifetime = [];
      listeners.get("install")({ waitUntil(promise) { lifetime.push(promise); } });
      await Promise.all(lifetime);
    },
    dispatch(path, { mode = "cors", method = "GET", cache } = {}) {
      const lifetime = [];
      let response;
      listeners.get("fetch")({
        request: { url: key(path), mode, method, cache },
        respondWith(promise) { response = Promise.resolve(promise); },
        waitUntil(promise) { lifetime.push(promise); },
      });
      return { response, settled: () => Promise.all(lifetime) };
    },
  };
}

test("cached hashed bundles make zero network requests on repeat visits", async () => {
  const sw = worker();
  sw.seed("/assets/index-Abcd1234.js", "cached bundle");
  for (let visit = 0; visit < 20; visit++) {
    const event = sw.dispatch("/assets/index-Abcd1234.js");
    assert.equal(await (await event.response).text(), "cached bundle");
    await event.settled();
  }
  assert.equal(sw.calls.length, 0);
});

test("a new deployment's hash fetches new bytes and remains available offline", async () => {
  let online = true;
  const sw = worker({ network: async () => {
    if (!online) throw new Error("Offline");
    return new Response("new bundle");
  } });
  sw.seed("/assets/index-OldHash1.js", "old bundle");
  const fresh = sw.dispatch("/assets/index-NewHash2.js");
  assert.equal(await (await fresh.response).text(), "new bundle");
  await fresh.settled();
  online = false;
  assert.equal(await (await sw.dispatch("/assets/index-NewHash2.js").response).text(), "new bundle");
  assert.equal(sw.calls.length, 1);
});

test("unversioned assets still revalidate in the background", async () => {
  for (const path of ["/icon-512.png", "/manifest.webmanifest", "/assets/unversioned.js"]) {
    const sw = worker();
    sw.seed(path, "old");
    const event = sw.dispatch(path);
    assert.equal(await (await event.response).text(), "old");
    await event.settled();
    assert.equal(await sw.read(path), "fresh");
    assert.equal(sw.calls.length, 1);
  }
});

test("navigation stays network-first but only an installed build replaces the offline shell", async () => {
  let online = true;
  const sw = worker({ network: async () => {
    if (!online) throw new Error("Offline");
    return new Response("new shell");
  } });
  sw.seed("/", "old shell");
  const event = sw.dispatch("/", { mode: "navigate" });
  assert.equal(await (await event.response).text(), "new shell");
  await event.settled();
  online = false;
  assert.equal(await (await sw.dispatch("/", { mode: "navigate" }).response).text(), "old shell");
  assert.equal(await (await sw.dispatch("/other", { mode: "navigate" }).response).text(), "old shell");
});

test("cache write failures never break an online page or asset load", async () => {
  const sw = worker({ failWrites: true });
  for (const [path, mode] of [["/", "navigate"], ["/assets/index-Abcd1234.js", "cors"]]) {
    const event = sw.dispatch(path, { mode });
    assert.equal(await (await event.response).text(), "fresh");
    await event.settled();
  }
});

test("cache writes extend worker lifetime without delaying the response", async () => {
  let finishWrite;
  const pending = new Promise((resolve) => { finishWrite = resolve; });
  const sw = worker({ beforeWrite: () => pending });
  const event = sw.dispatch(js);
  assert.equal(await (await event.response).text(), "fresh");
  let settled = false;
  const writing = event.settled().then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  finishWrite();
  await writing;
  assert.equal(await sw.read(js), "fresh");
});

test("failed network responses are not saved as successful assets", async () => {
  const sw = worker({ network: async () => new Response("missing", { status: 404 }) });
  const path = "/assets/index-Abcd1234.js";
  const event = sw.dispatch(path);
  assert.equal((await event.response).status, 404);
  await event.settled();
  assert.equal(await sw.read(path), undefined);
});

test("API traffic, /download redirect, and non-GET requests bypass the service worker", () => {
  const sw = worker();
  sw.seed("/", "cached shell");
  for (const [path, method, mode] of [
    ["/api/token/getcaptcha", "GET", "cors"],
    ["/api/attendance", "POST", "cors"],
    ["/__saved__/index.html", "GET", "navigate"],
    ["/__saved__/assets/entry.js", "GET", "cors"],
    ["/download", "GET", "navigate"],
    ["/icon.svg", "HEAD", "cors"],
    ["/assets/index-Abcd1234.js", "POST", "cors"],
  ]) {
    assert.equal(sw.dispatch(path, { method, mode }).response, undefined);
  }
  assert.equal(sw.calls.length, 0);
  assert.equal(sw.entries.size, 1);
});

test("offline cache misses return a network error rather than an invalid undefined response", async () => {
  const sw = worker({ network: async () => { throw new Error("Offline"); } });
  for (const [path, mode] of [["/", "navigate"], ["/assets/index-Abcd1234.js", "cors"]]) {
    const event = sw.dispatch(path, { mode });
    assert.equal((await event.response).type, "error");
    await event.settled();
  }
});

test("a stalled navigation opens the cached shell within 200ms and ignores late HTML from another build", async () => {
  let finish;
  const sw = worker({ network: () => new Promise((resolve) => { finish = resolve; }) });
  sw.seed("/", "old shell");
  const event = sw.dispatch("/", { mode: "navigate" });
  await sw.elapse();
  assert.equal(await (await event.response).text(), "old shell");
  finish(new Response("new shell"));
  await event.settled();
  assert.equal(sw.timers[0].ms, 200);
  assert.equal(await sw.read("/"), "old shell");
});

test("a stalled navigation with no cached shell keeps waiting for the network", async () => {
  let finish;
  const sw = worker({ network: () => new Promise((resolve) => { finish = resolve; }) });
  const event = sw.dispatch("/", { mode: "navigate" });
  await sw.elapse();
  let answered = false;
  event.response.then(() => { answered = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answered, false);
  finish(new Response("first shell"));
  assert.equal(await (await event.response).text(), "first shell");
});

test("a navigation answered by the network cancels its patience timer", async () => {
  const sw = worker();
  sw.seed("/", "old shell");
  const event = sw.dispatch("/", { mode: "navigate" });
  assert.equal(await (await event.response).text(), "fresh");
  await event.settled();
  assert.ok(sw.timers.every((timer) => timer.cleared));
});

test("reload navigations wait for the fresh shell instead of racing the patience timer", async () => {
  let finish;
  const sw = worker({ network: () => new Promise((resolve) => { finish = resolve; }) });
  sw.seed("/", "old shell");
  const event = sw.dispatch("/", { mode: "navigate", cache: "reload" });
  await sw.elapse();
  let answered = false;
  event.response.then(() => { answered = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answered, false);
  finish(new Response("new shell"));
  assert.equal(await (await event.response).text(), "new shell");
});

test("first install covers offline startup and unvisited tabs, respecting Save-Data", async () => {
  for (const saveData of [true, false]) {
    const sw = worker({ saveData, network: serve });
    await sw.install();
    const files = saveData ? [js, css] : [js, css, tab];
    assert.deepEqual(sw.calls, ["/", ...files]);
    assert.equal(await sw.read("/"), html);
    for (const path of files) assert.equal(await (await sw.dispatch(path).response).text(), path);
    assert.equal(sw.calls.length, 1 + files.length);
  }
});

test("missing, redirected, HTML or mismatched resources cannot install a broken build", async () => {
  for (const [path, bad] of [
    [tab, new Response("", { status: 404 })],
    [css, Response.redirect(origin)],
    [js, new Response(html, { headers: { "content-type": "text/html" } })],
    ["/", new Response("other deployment", { headers: { "content-type": "text/html" } })],
  ]) {
    const sw = worker({ network: async url => url === path ? bad : serve(url) });
    await assert.rejects(sw.install());
    assert.equal(await sw.read("/"), undefined);
  }
  await assert.rejects(worker({ network: serve, failWrites: true }).install());
});

test("build includes tab chunks but excludes the PDF decoders and worker", () => {
  const chunk = (name, path) => ({ name, type: "chunk", fileName: path.slice(1) });
  const bundle = [
    chunk("index", js), chunk("marks", tab), chunk("pdf", "/assets/pdf-12345678.js"),
    chunk("pdfTextFast", "/assets/pdfTextFast-12345678.js"),
    { type: "asset", fileName: css.slice(1) }, { type: "asset", fileName: "assets/pdf.worker.min-12345678.mjs" },
  ];
  const manifest = shellManifest(bundle, html);
  assert.deepEqual(manifest.required, [js, css]);
  assert.deepEqual(manifest.optional, [tab]);
  assert.notEqual(manifest.version, shellManifest(bundle, html + " ").version);
  assert.throws(() => shellManifest(bundle, "no assets"));
});

test("direct links start only the requested screen before blocking CSS and keep tab assets optional", async () => {
  const { preloadLogin } = await import("../scripts/preload-login.mjs");
  const chunk = (source, fileName, imports = []) => ({
    type: "chunk", facadeModuleId: "/src/" + source + ".tsx", fileName, imports,
  });
  const bundle = Object.fromEntries([
    { ...chunk("main", js.slice(1)), isEntry: true },
    chunk("pages/LoginPage", "assets/login.js"),
    chunk("lib/common", "assets/common.js", ["assets/nested.js", js.slice(1)]),
    chunk("lib/nested", "assets/nested.js"),
    chunk("pages/AcademicCalendarPage", "assets/calendar.js"),
    chunk("sections/marks", tab.slice(1), [js.slice(1), "assets/shared.js", "assets/common.js"]),
    { ...chunk("lib/shared", "assets/shared.js"), viteMetadata: { importedCss: new Set(["assets/shared.css"]) } },
    { type: "asset", fileName: "assets/shared.css" },
    { type: "asset", fileName: css.slice(1) },
  ].map(file => [file.fileName, file]));
  const page = preloadLogin().transformIndexHtml.handler(html.replace("<link ", '<link rel="stylesheet" '), { bundle });
  const script = page.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.ok(page.indexOf(script) < page.indexOf('rel="stylesheet"'));
  const links = (path, signedIn = true) => {
    const paths = [];
    vm.runInNewContext(script, {
      URLSearchParams, location: new URL(path, origin),
      localStorage: signedIn === null ? undefined : { getItem: () => signedIn ? "session" : null },
      document: { createElement: () => ({}), head: { appendChild: link => paths.push(link.href) } },
    });
    return paths;
  };
  assert.deepEqual(links("/"), []);
  assert.deepEqual(links("/#marks"), [tab, "/assets/shared.js", "/assets/common.js", "/assets/nested.js", "/assets/shared.css"]);
  assert.deepEqual(links("/?mode=cgpa"), links("/#marks"));
  assert.deepEqual(links("/#marks", false), ["/assets/login.js"]);
  assert.deepEqual(links("/", null), ["/assets/login.js"]);
  assert.deepEqual(links("/#calendar", false), ["/assets/login.js", "/assets/calendar.js"]);
  assert.deepEqual(shellManifest(bundle, page).required, [js, css, "/assets/login.js"].sort());
});
