import { expect } from "@playwright/test";
import { mockPortal, SESSION } from "./helpers.js";

import { gradeCards, seedResults } from "../fixtures/results.js";
export { gradeCards };

export async function setup(page) {
  await mockPortal(page);
  const requests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
  });
  await page.addInitScript(seedResults, { session: { ...SESSION, enrollmentno: "241B123" }, cards: gradeCards });
  await page.goto("/#marks");
  await expect(page.getByRole("heading", { name: "Results", exact: true })).toBeVisible();
  await expect(page.locator(".score-card")).toHaveCount(6);
  return requests;
}

export const course = (page, code) => page.locator(".score-card").filter({ has: page.locator(".att-code", { hasText: code }) });
