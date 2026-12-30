import { test, expect } from "@playwright/test";
import snapshot from "../data/ipos.json";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(snapshot.fetchedAt));
});

test("navigation, source links, chart, filters and theme work on the built site", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "IPO Meter" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Live \(/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /^Listing gains/ }).click();
  await expect(page).toHaveURL(/#listing-gains$/);
  await expect(page.locator("article")).toHaveCount(snapshot.listings.length);
  if (snapshot.listings.length) {
    await page.getByLabel("Sort listings").selectOption("highest");
    const best = Math.max(...snapshot.listings.map(item => item.gainPercent));
    await expect(page.locator("article").first()).toContainText(best.toFixed(2) + "%");
    await page.getByRole("button", { name: "Show gain distribution" }).click();
    await expect(page.locator("figure svg").first()).toBeVisible();
    const search = page.getByRole("searchbox");
    await search.fill("impossible-company-1234");
    await expect(page.getByText("No IPOs match your search")).toBeVisible();
    const listing = snapshot.listings.find(item => item.proof) ?? snapshot.listings[0];
    await search.fill(listing.name);
    const row = page.locator("article").filter({ hasText: listing.name }).first();
    await row.locator("summary").click();
    await expect(row).toContainText("Listing gain =");
    if (listing.proof) {
      await expect(row.getByRole("link", { name: /Opening price/ })).toHaveAttribute("href", listing.proof.openUrl);
    }
  }
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: /^Listing gains/ })).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: /^Closed/ }).click();
  await expect(page.getByLabel("Sort by")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the static backup works if the API is offline and refresh stays read-only", async ({ page }) => {
  let posts = 0;
  page.on("request", request => { if (request.method() === "POST") posts++; });
  await page.route("**/api/ipos", route => route.fulfill({ status: 503 }));
  await page.goto("/#listing-gains");
  await expect(page.locator("#updated")).toContainText(snapshot.fetchedAtIst);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("status")).toContainText("No newer snapshot");
  expect(posts).toBe(0);
});
