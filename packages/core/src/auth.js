import { solveCaptcha } from "./captcha.js";
import { CaptchaError, PortalError } from "./errors.js";
export { solveCaptcha };

const PRETOKEN = "/token/pretoken-check";
const GENTOKEN = "/token/generatewebtoken";
const CAPTCHA = "/token/getcaptcha";
const REFRESH = "/token/refreshTokenRequest";

export const authEndpoints = Object.freeze({ post: [PRETOKEN, GENTOKEN, REFRESH], get: [CAPTCHA] });

/** GET captcha (public: no auth headers, no preflight). Returns {hidden, image, imageDataUrl}. */
export async function fetchCaptcha(client, { signal } = {}) {
  const body = await client.getPublic(CAPTCHA, { signal });
  const c = body.response.captcha;
  return { hidden: c.hidden, image: c.image, imageDataUrl: `data:image/png;base64,${c.image}` };
}

/**
 * Refresh a dead session. Plain JSON (official app sends it unencrypted).
 * Returns {ok, token?}: ok means the old token works again; token is set
 * when the server rotates it (field name varies, so sniff a few keys).
 */
export async function refreshSession(client, session, { signal } = {}) {
  const username = session?.username || session?.enrollmentno;
  if (!username) return { ok: false };
  const body = await client.postRaw(
    REFRESH,
    { username, tokendate: session.tokendate ?? new Date().toString() },
    { skipRefresh: true, silent: true, signal }
  );
  const res = body.response ?? {};
  if (res.msg !== "Success") return { ok: false };
  const token =
    ["token", "Token", "newToken", "accessToken", "jwt", "jwttoken"]
      .map((k) => res[k])
      .find((v) => typeof v === "string" && v.length > 0) ?? null;
  return { ok: true, token };
}

/**
 * Full login. First manual login solves the image captcha;
 * afterwards the returned session is persisted by session store.
 * Login never triggers the global 401 refresh: it IS the refresh
 * (silent re-login calls it from inside onRefresh, so a 401 here
 * must surface as CaptchaError/SessionExpiredError, not recurse).
 */
export async function login(
  client,
  { username, password, captchaText, captcha, usertype = "S" },
  { signal } = {},
) {
  const normalized = String(username ?? "").trim().toUpperCase();
  const userField = usertype === "P" && !normalized.startsWith("P") ? `P${normalized}` : normalized;
  const noRefresh = { skipRefresh: true, silent: true, signal };

  const pre = await client.post(
    PRETOKEN,
    {
      username: userField,
      usertype,
      captcha: { captcha: captchaText, hidden: captcha.hidden, image: captcha.image },
    },
    noRefresh
  );
  const { random, otppwd } = pre.response ?? {};
  if (String(otppwd).toUpperCase() === "OTP") {
    throw new PortalError("Complete OTP sign-in on the official JUET portal.", { code: "PORTAL_SIGN_IN" });
  }
  if (otppwd !== "PWD" || random == null || random === "") {
    throw new PortalError("The portal returned incomplete sign-in instructions. Please retry.", { code: "INVALID_RESPONSE" });
  }

  const gen = await client.post(
    GENTOKEN,
    {
      otppwd,
      username: userField,
      passwordotpvalue: password,
      Modulename: "STUDENTMODULE",
      random,
    },
    noRefresh
  );
  const r = gen.response?.regdata ?? {};
  if (r.expiredpassword === "Y") {
    throw new PortalError("Your password expired. Change it on the official JUET portal before reconnecting.", { code: "PORTAL_SIGN_IN" });
  }
  const institute = Array.isArray(r.institutelist) && r.institutelist[0];
  if (typeof r.token !== "string" || !r.token.trim() || !String(institute?.value ?? "").trim()) {
    throw new PortalError("The portal returned an incomplete session. Please retry.", { code: "INVALID_RESPONSE" });
  }
  const candidate = [
    r.tokendate,
    r.TokenDate,
    r.tokenDate,
    r.token_date,
    r.issuedate,
    r.issuedAt,
  ].find((v) => (typeof v === "string" && v.trim().length > 0) || (typeof v === "number" && !Number.isNaN(v)));
  const tokendate = candidate !== undefined ? String(candidate).trim() : new Date().toString();
  return {
    token: r.token,
    clientid: r.clientid,
    companyid: r.companyid ?? null,
    userid: r.userid,
    name: r.name,
    membertype: r.membertype,
    enrollmentno: r.enrollmentno,
    instituteid: institute?.value ?? null,
    institutename: institute?.label ?? null,
    institutelist: r.institutelist ?? [],
    username: userField,
    tokendate,
    bypassValue: r.bypass ?? null,
  };
}

/** Retry rejected automatic guesses; credential and network errors stop immediately. */
export async function loginWithCaptchaRetry(
  client,
  params,
  { signal, maxAttempts = 1, solve = solveCaptcha, onCaptcha } = {},
) {
  let { captcha, captchaText } = params;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    signal?.throwIfAborted();
    if (attempt > 1 || !captcha) {
      captcha = await fetchCaptcha(client, { signal });
      try {
        captchaText = await solve(captcha, { signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        captchaText = "";
      }
      signal?.throwIfAborted();
      onCaptcha?.({ captcha, text: captchaText, attempt });
    }
    signal?.throwIfAborted();
    if (!captchaText) continue;
    try {
      return await login(client, { ...params, captcha, captchaText }, { signal });
    } catch (error) {
      if (error.code !== "CAPTCHA_INVALID" || attempt === maxAttempts) throw error;
    }
  }
  throw new CaptchaError("Couldn't read the captcha. Enter the characters from the image.");
}

