import { test, expect } from "@playwright/test";
import sharp from "sharp";
import { images } from "../fixtures/captcha.js";
import { mockPortal, SESSION } from "./helpers.js";

const response = image => ({ status: { responseStatus: "Success" }, response: { captcha: { hidden: image === images[0] ? "first" : "fresh", image } } });

async function setup(page, { reject = 0, passwordError = false } = {}) {
  await mockPortal(page);
  let fetched = 0;
  const submitted = [];
  await page.route("**/api/token/getcaptcha", route => route.fulfill({ json: response(images[Math.min(fetched++, 1)]) }));
  await page.route("**/api/token/pretoken-check", async route => {
    submitted.push(JSON.parse(route.request().postData()).captcha);
    await route.fulfill({ json: submitted.length <= reject
      ? { status: { responseStatus: "Failure", errors: ["Invalid captcha submitted."] } }
      : { status: { responseStatus: "Success" }, response: { random: "fixture", otppwd: "fixture" } } });
  });
  await page.route("**/api/token/generatewebtoken", route => route.fulfill({ json: passwordError
    ? { status: { responseStatus: "Failure", errors: ["Wrong password"] } }
    : { status: { responseStatus: "Success" }, response: { regdata: { ...SESSION, enrollmentno: SESSION.username } } } }));
  return { submitted, fetches: () => fetched };
}
async function openLogin(page) {
  await page.goto("/");
  await page.getByLabel("Enrollment no", { exact: true }).fill("test-student");
  await page.getByLabel("Password", { exact: true }).fill("fixture-password");
}

test("one click retries an automatic rejection with a fresh challenge", async ({ page }) => {
  const state = await setup(page, { reject: 1 });
  await openLogin(page);
  await page.getByRole("button", { name: "Enter portal", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  expect(state.submitted.map(c => [c.hidden, c.captcha])).toEqual([["first", "8ywx3"], ["fresh", "r2g6p"]]);
  expect(state.fetches()).toBe(2);
});

test("a password error preserves the image and answer without retrying", async ({ page }) => {
  const state = await setup(page, { passwordError: true });
  await openLogin(page);
  await page.getByRole("button", { name: "Enter portal", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Wrong password");
  await expect(page.getByLabel("Captcha", { exact: true })).toHaveCount(0);
  expect(state.submitted[0].captcha).toBe("8ywx3");
  expect(state.fetches()).toBe(1);
  expect(state.submitted).toHaveLength(1);
});

test("only exhausted retries reveal manual entry, and manual rejections get a fresh image", async ({ page }) => {
  const state = await setup(page, { reject: 9 });
  await openLogin(page);
  const submit = page.getByRole("button", { name: "Enter portal", exact: true });
  await expect(submit).toBeEnabled();
  await expect(page.getByAltText("Captcha image")).toHaveCount(0);
  await submit.click();
  const answer = page.getByLabel("Captcha", { exact: true });
  await expect(answer).toBeFocused();
  await expect(answer).toBeEmpty();
  await expect(page.getByAltText("Captcha image")).toBeVisible();
  expect(state.submitted).toHaveLength(8);
  expect(state.fetches()).toBe(9);
  await page.getByLabel("Captcha", { exact: true }).fill("ABCDE");
  await expect(page.getByLabel("Captcha", { exact: true })).toHaveValue("abcde");
  await page.getByRole("button", { name: "Enter portal", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Enter the characters from the new image");
  await expect(page.getByLabel("Captcha", { exact: true })).toBeEmpty();
  await expect(page.getByLabel("Captcha", { exact: true })).toBeFocused();
  expect(state.submitted).toHaveLength(9);
  expect(state.fetches()).toBe(10);
});

for (const reconnect of [false, true]) test(`slow automatic retries in ${reconnect ? "Reconnect" : "Login"}`, async ({ page }) => {
  await mockPortal(page);
  let calls = 0, release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route("**/api/token/getcaptcha", async route => {
    if (++calls > 1) {
      await pending;
      await route.fulfill({ json: response(images[0]) }).catch(() => {});
    } else {
      const blank = await sharp({ create: { width: 310, height: 60, channels: 3, background: "white" } }).png().toBuffer();
      await route.fulfill({ json: response(blank.toString("base64")) });
    }
  });
  if (reconnect) {
    await page.addInitScript(session => localStorage.setItem("juet.portal.session.v1", JSON.stringify(session)), SESSION);
  }
  await page.goto("/");
  if (reconnect) {
    await expect(page.getByRole("heading", { name: "Attendance", exact: true })).toBeVisible();
    await page.evaluate(async () => {
      const resource = performance.getEntriesByType("resource").find(r => new URL(r.name).pathname === "/src/lib/portal.ts");
      const { setSessionStatus } = await import(resource.name);
      setSessionStatus("expired");
    });
    await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  }
  await expect.poll(() => calls).toBe(2);
  if (!reconnect) {
    await expect(page.getByAltText("Captcha image")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Type it myself" })).toHaveCount(0);
    release();
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("enterkeyhint", "go");
    await expect(page.getByLabel("Captcha", { exact: true })).toHaveCount(0);
    return;
  }
  const image = await page.getByAltText("Captcha image").getAttribute("src");
  await page.getByRole("button", { name: "Type it myself" }).click();
  await page.getByLabel("Captcha", { exact: true }).fill("abcde");
  release();
  await expect(page.getByText("Type the characters above.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Captcha", { exact: true })).toHaveValue("abcde");
  await expect(page.getByAltText("Captcha image")).toHaveAttribute("src", image);
  await expect(page.getByRole("button", { name: "Type it myself" })).toHaveCount(0);
  expect(calls).toBe(2);
});

test("reconnect retries an automatic rejection using the saved password", async ({ page }) => {
  const state = await setup(page, { reject: 1 });
  await page.addInitScript(() => {
    localStorage.setItem("juet.portal.last_user", "test-student");
    localStorage.setItem("juet.portal.last_usertype", "S");
    localStorage.setItem("juet.portal.saved_pw", "fixture-password");
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Enter portal" })).toBeEnabled();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.evaluate(async session => {
    const resource = performance.getEntriesByType("resource").find(r => new URL(r.name).pathname === "/src/lib/portal.ts");
    const { store, setSessionStatus } = await import(resource.name);
    store.save(session);
    window.dispatchEvent(new CustomEvent("juet:renewed", { detail: session }));
    setSessionStatus("expired");
  }, SESSION);
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Renew session" });
  await expect(dialog.getByLabel("Captcha", { exact: true })).toHaveValue("r2g6p");
  await dialog.getByRole("button", { name: "Reconnect", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.submitted.map(c => c.captcha)).toEqual(["r2g6p", "r2g6p"]);
});

test("Go from password submits when the captcha is filled automatically", async ({ page }) => {
  const state = await setup(page);
  await openLogin(page);
  const password = page.getByLabel("Password", { exact: true });
  await expect(password).toHaveAttribute("enterkeyhint", "go");
  await password.press("Enter");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  expect(state.submitted).toHaveLength(1);
});

test("manual fallback leaves the password field focused", async ({ page }) => {
  await mockPortal(page);
  await page.goto("/");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("fixture-password");
  await expect(page.getByText("Type the characters above.")).toBeVisible();
  await expect(password).toBeFocused();
  await page.getByRole("radio", { name: "Parent" }).click();
  await expect(password).toBeEmpty();
});

test("narrow sign-in supports keyboard FAQ navigation and reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await mockPortal(page);
  await page.goto("/");
  const faq = page.getByRole("button", { name: "About JUET Lazyportal & FAQs" });
  const student = page.getByRole("radio", { name: "Student" });
  const parent = page.getByRole("radio", { name: "Parent" });
  await student.press("ArrowRight");
  await expect(parent).toBeChecked();
  await expect(parent).toBeFocused();
  await parent.press("ArrowLeft");
  await expect(student).toBeChecked();
  await expect(student).toBeFocused();
  await faq.press("Enter");
  await expect(faq).toHaveAttribute("aria-expanded", "true");
  const first = page.getByRole("button", { name: "What is JUET Lazyportal?" });
  const next = page.getByRole("button", { name: "Which password should I use?" });
  await first.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText(/JUET Lazyportal is an open-source/)).toBeVisible();
  await next.press("Space");
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(next).toHaveAttribute("aria-expanded", "true");
  await next.press("Enter");
  await expect(next).toHaveAttribute("aria-expanded", "false");
  await faq.press("Space");
  await expect(first).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("automatic captcha stays hidden, enrollment displays in uppercase and the form is balanced on tall phones", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/");
  await expect(page.getByText("with your student portal account (CampusLynx)")).toBeVisible();
  const enrollment = page.getByLabel("Enrollment no", { exact: true });
  await enrollment.fill("24aBc123");
  await expect(enrollment).toHaveCSS("text-transform", "uppercase");
  await expect(enrollment).toHaveValue("24aBc123");

  await page.setViewportSize({ width: 412, height: 1000 });
  await page.getByLabel("Password", { exact: true }).fill("fixture-password");
  const submit = page.getByRole("button", { name: "Enter portal" });
  await expect(submit).toBeEnabled();
  await expect(page.getByText(/captcha filled automatically/i)).toHaveCount(0);
  await expect(page.getByAltText("Captcha image")).toHaveCount(0);
  const header = await page.getByRole("heading", { name: "Sign in", exact: true }).boundingBox();
  expect(header.y).toBeGreaterThan(120);
  await expect(submit).toBeInViewport({ ratio: 1 });
  expect(state.fetches()).toBe(1);
  expect(state.submitted).toHaveLength(0);
});

test("an unavailable image offers refresh and a successful retry hides the challenge", async ({ page }) => {
  await setup(page);
  await page.route("**/api/token/getcaptcha", route => route.fulfill({ status: 429, body: "" }), { times: 1 });
  await openLogin(page);
  await expect(page.getByText("Captcha unavailable")).toBeVisible();
  const submit = page.getByRole("button", { name: "Enter portal" });
  await expect(submit).toBeDisabled();
  await page.getByRole("button", { name: "Refresh captcha" }).click();
  await expect(submit).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByAltText("Captcha image")).toHaveCount(0);
});

for (const { width, height, manualLimit } of [
  { width: 320, height: 568, manualLimit: 150 },
  { width: 412, height: 915, manualLimit: 110 },
  { width: 1280, height: 960, manualLimit: 100 },
]) {
  for (const unavailable of [false, true]) {
    test(`login at ${width}px keeps credentials in place when captcha ${unavailable ? "fails" : "needs manual entry"}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await mockPortal(page);
      let release;
      const pending = new Promise(resolve => { release = resolve; });
      await page.route("**/api/token/getcaptcha", async route => {
        await pending;
        if (unavailable) await route.fulfill({ status: 429, body: "" });
        else await route.fallback();
      });
      const password = page.getByLabel("Password", { exact: true });
      const submit = page.getByRole("button", { name: "Enter portal" });
      let initial, submitTop;
      try {
        await page.goto("/");
        await submit.waitFor();
        initial = await password.boundingBox();
        submitTop = (await submit.boundingBox()).y;
      } finally {
        release();
      }
      await expect(page.getByText(unavailable ? "Captcha unavailable" : "Type the characters above.")).toBeVisible();
      expect(await password.boundingBox()).toEqual(initial);
      const displacement = Math.abs((await submit.boundingBox()).y - submitTop);
      expect(displacement).toBeLessThanOrEqual(unavailable ? 96 : manualLimit);
      await expect(submit).toBeInViewport({ ratio: 1 });
      if (unavailable) await expect(page.getByRole("textbox", { name: "Captcha" })).toHaveCount(0);
    });
  }
}
