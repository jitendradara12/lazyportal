import { test, expect } from "@playwright/test";
import { createServer } from "vite";

test("offline demo opens all tabs without a portal or a real account", async ({ page, baseURL }, testInfo) => {
  const server = await createServer({
    configFile: "demo/vite.config.js",
    cacheDir: testInfo.outputPath("vite"),
    server: { port: 5200, strictPort: false, hmr: false },
  });
  try {
    await server.listen();
    const url = server.resolvedUrls.local[0];
    expect(new URL(url).origin).not.toBe(new URL(baseURL).origin);
    const external = [];
    await page.route("**/*", route => {
      const request = route.request().url();
      if (request.startsWith(url)) return route.continue();
      external.push(request);
      return route.abort();
    });
    await page.goto(url);
    const nav = page.getByRole("navigation", { name: "Main" });
    const open = name => nav.getByRole("button", { name, exact: true }).click();
    await page.getByRole("button", { name: /Theory of Computation, .*attendance/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Close subject details" }).click();
    await open("Results");
    await expect(page.locator(".score-card")).toHaveCount(6);
    await page.getByText("CGPA", { exact: true }).first().click();
    await expect(page.locator(".cgpa-hero")).toBeVisible();
    await open("Exams");
    await expect(page.getByText("LT-3").first()).toBeVisible();
    await open("Calendar");
    await expect(page.getByRole("heading", { name: "Academic calendar" })).toBeVisible();
    await open("More");
    await expect(page.getByText("Demo Student")).toBeVisible();
    await page.getByRole("button", { name: /^Faculty/ }).click();
    await expect(page.getByText("Kabir Shah")).toBeVisible();
    await page.getByRole("button", { name: "Logout", exact: true }).click();
    const signIn = page.getByRole("heading", { name: "Sign in", exact: true });
    await expect(signIn).toBeVisible();
    await page.reload();
    await expect(signIn).toBeVisible();
    expect((await page.request.post(url + "api/demo-probe")).status()).toBe(503);
    expect(external).toEqual([]);
  } finally {
    await server.close();
  }
});
