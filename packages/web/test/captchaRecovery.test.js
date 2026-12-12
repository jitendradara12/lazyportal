import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { values, session } from "./fixtures/views.js";
import { load } from "./fixtures/ssr.js";

let activeFetch = null;
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => (activeFetch ?? realFetch)(url, init);
beforeEach(() => { activeFetch = null; });
after(() => { globalThis.fetch = realFetch; });

const { classifySectionError } = await load("/src/components/DataViews.tsx");
const { client, store, savedCredentials, cancelSessionRecovery, getSessionStatus, setSessionStatus } = await load("/src/lib/portal.ts");
const { fetchAutosolvedCaptcha, MAX_CAPTCHA_FETCH_ATTEMPTS } = await load("/src/lib/captchaSolve.ts");

// Simulate a browser whose image decoder fails, so a fetched image must remain
// available for manual entry even when autosolving fails.
async function withFailedDecoder(run) {
  const image = globalThis.Image;
  const canvas = globalThis.OffscreenCanvas;
  globalThis.Image = class { async decode() { throw new Error("Cannot decode image"); } };
  globalThis.OffscreenCanvas = class {};
  try { return await run(); }
  finally {
    if (image === undefined) delete globalThis.Image; else globalThis.Image = image;
    if (canvas === undefined) delete globalThis.OffscreenCanvas; else globalThis.OffscreenCanvas = canvas;
  }
}

test("captcha fetch failure rejects after capped retries so login/reconnect can display the error", async (t) => {
  const error = new Error("You are offline.");
  const get = t.mock.method(client, "getPublic", async () => { throw error; });
  await withFailedDecoder(async () => {
    await assert.rejects(fetchAutosolvedCaptcha(), (e) => e === error);
    assert.equal(get.mock.callCount(), MAX_CAPTCHA_FETCH_ATTEMPTS);
  });
});

test("captcha fetch breaks immediately on REQUEST_TIMEOUT and HTTP 429 without retrying", async (t) => {
  for (const error of [
    Object.assign(new Error("Timed out"), { code: "REQUEST_TIMEOUT" }),
    Object.assign(new Error("Too Many Requests"), { status: 429 }),
  ]) {
    const get = t.mock.method(client, "getPublic", async () => { throw error; });
    await withFailedDecoder(async () => {
      await assert.rejects(fetchAutosolvedCaptcha(), (e) => e === error);
      assert.equal(get.mock.callCount(), 1);
    });
    get.mock.restore();
  }
});

test("captcha fetch failure also surfaces when image/canvas APIs are unavailable", async (t) => {
  const error = new Error("Portal unavailable");
  t.mock.method(client, "getPublic", async () => { throw error; });
  await assert.rejects(fetchAutosolvedCaptcha(), (e) => e === error);
});

test("captcha cancellation stays silent and stops further retries", async (t) => {
  const controller = new AbortController();
  const get = t.mock.method(client, "getPublic", async () => {
    controller.abort();
    throw new Error("Aborted");
  });
  await withFailedDecoder(async () => {
    assert.deepEqual(await fetchAutosolvedCaptcha(5, { signal: controller.signal }), {
      captcha: null, text: "", autoSolved: false,
    });
    assert.equal(get.mock.callCount(), 1);
  });
});

test("failed autosolving still returns a fetched captcha for manual entry", async (t) => {
  t.mock.method(client, "getPublic", async () => ({ response: { captcha: { hidden: "fixture", image: "fixture" } } }));
  await withFailedDecoder(async () => {
    const result = await fetchAutosolvedCaptcha();
    assert.equal(result.captcha.hidden, "fixture");
    assert.equal(result.autoSolved, false);
  });
});

test("captcha fetching can recover after a transient network failure", async (t) => {
  let calls = 0;
  t.mock.method(client, "getPublic", async () => {
    if (++calls === 1) throw new Error("Temporary network failure");
    return { response: { captcha: { hidden: "recovered", image: "fixture" } } };
  });
  await withFailedDecoder(async () => {
    const result = await fetchAutosolvedCaptcha();
    assert.equal(result.captcha.hidden, "recovered");
  });
});

test("HTTP 504 through portal client maps to REQUEST_TIMEOUT, stops fetchAutosolvedCaptcha without retrying, and classifies as timeout", async () => {
  let fetchCalls = 0;
  activeFetch = async () => {
    fetchCalls++;
    return new Response(
      JSON.stringify({ status: { responseStatus: "Failure" }, message: "Gateway Timeout", detail: "upstream timeout" }),
      { status: 504, headers: { "content-type": "application/json" } },
    );
  };
  await withFailedDecoder(async () => {
    const err = await fetchAutosolvedCaptcha().catch((e) => e);
    assert.equal(err.name, "PortalError");
    assert.equal(err.code, "REQUEST_TIMEOUT");
    assert.equal(err.status, 504);
    assert.equal(fetchCalls, 1, "HTTP 504 must stop immediately without retry amplification");
    assert.deepEqual(classifySectionError(err.message, true), {
      isOffline: false,
      isDown: false,
      isTimeout: true,
      isTransient: true,
    });
  });
});

test("HTTP 504 during portal onRefresh stops without retry amplification or session expiry", async () => {
  cancelSessionRecovery();
  store.save(session);
  await savedCredentials.save("test-password", { username: session.username, usertype: "S" });
  setSessionStatus("authenticated");

  try {
    let calls = [];
    activeFetch = async (url) => {
      const path = String(url);
      calls.push(path);
      if (path.endsWith("/token/refreshTokenRequest")) {
        return new Response(
          JSON.stringify({ status: { responseStatus: "Failure" }, message: "Gateway Timeout", detail: "upstream timeout" }),
          { status: 504, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 401, headers: { "content-type": "application/json" } });
    };

    const err1 = await client.postRaw("/clxuser/getmenulist", {}).catch((e) => e);
    assert.equal(err1.code, "REQUEST_TIMEOUT");
    assert.equal(err1.status, 504);
    assert.equal(getSessionStatus(), "authenticated");
    assert.equal(values.get("juet.portal.expired"), undefined);
    assert.equal(calls.filter((p) => p.endsWith("/token/refreshTokenRequest")).length, 1);
    assert.equal(calls.filter((p) => p.endsWith("/token/getcaptcha")).length, 0);

    calls = [];
    activeFetch = async (url) => {
      const path = String(url);
      calls.push(path);
      if (path.endsWith("/token/refreshTokenRequest")) {
        return new Response(
          JSON.stringify({ status: { responseStatus: "Success" }, response: { msg: "Fail" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (path.endsWith("/token/getcaptcha")) {
        return new Response("", { status: 504 });
      }
      return new Response("{}", { status: 401, headers: { "content-type": "application/json" } });
    };

    const err2 = await client.postRaw("/clxuser/getmenulist", {}).catch((e) => e);
    assert.equal(err2.code, "REQUEST_TIMEOUT");
    assert.equal(err2.status, 504);
    assert.equal(getSessionStatus(), "authenticated");
    assert.equal(values.get("juet.portal.expired"), undefined);
    assert.equal(calls.filter((p) => p.endsWith("/token/getcaptcha")).length, 1);
  } finally {
    cancelSessionRecovery();
    savedCredentials.clear();
    store.clear();
    setSessionStatus("authenticated");
  }
});
