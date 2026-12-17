import { test, expect } from "@playwright/test";
import { setup } from "./resultsSetup.js";

test("degree progress and student records are on demand and use the selected term", async ({ page }) => {
  await setup(page);
  const reads = [];
  const reply = (name, response) => page.route("**/api/**/" + name, route => {
    reads.push(name);
    const body = route.request().postDataJSON();
    return route.fulfill({ json: { status: { responseStatus: "Success" },
      response: typeof response === "function" ? response(body) : response } });
  });
  await reply("getCreadits", { totalreqcredit: 160, earnedcredit: 94, registeredCredits: 20 });
  await reply("getStudentInfo", { registrationList: [
    { registrationid: "current", registrationcode: "2026ODDSEM" },
    { registrationid: "past", registrationcode: "2026EVESEM" },
  ] });
  await reply("getStudentRegistrationInfo", body => ({
    getStudentRegistrationInfo: [{ regallow: "Y", regconfirmation: body.studentregistrationid === "past" ? "Y" : "N", datecount: 1 }],
  }));
  await reply("getDataForFeedback", { gridData: "1" });

  await page.getByRole("radio", { name: "CGPA" }).click();
  await expect(page.getByText("Degree credits")).toBeVisible();
  expect(reads).toEqual([]);
  await page.getByText("Degree credits").click();
  await expect(page.getByText("46 left if you pass all registered courses")).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByText("Registration & documents").click();
  expect(reads).toEqual(["getCreadits"]);
  await page.getByLabel("Check status").selectOption("registration");
  await expect(page.getByText("Registration not yet confirmed.")).toBeVisible();
  const semester = page.getByLabel("Registration semester");
  await expect(semester.locator("option:checked")).toHaveText("Odd 2026");
  await semester.selectOption("past");
  await expect(page.getByText(/Registration confirmed/)).toBeVisible();
  await page.getByLabel("Check status").selectOption("feedback");
  await expect(page.getByRole("link", { name: /pending feedback/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Fee receipts/ })).toHaveAttribute("href", /studentfeeledger$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
