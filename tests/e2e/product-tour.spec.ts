import { expect, test } from "@playwright/test";
import { TOUR_STEPS } from "../../app/components/tour/tour-steps";

// The tour opens by itself for real visitors, but never under automation
// (navigator.webdriver), so the rest of the suite isn't blocked by a dialog.
test("the tour stays closed under automation and opens from the top bar", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/login");
  await page.waitForTimeout(1200);
  await expect(page.locator(".tour-dialog[open]")).toHaveCount(0);

  await page.getByRole("button", { name: "Take the tour" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: TOUR_STEPS[0].title })).toBeVisible();

  // Next walks every chapter; each one shows its own animated scene.
  for (let i = 1; i < TOUR_STEPS.length; i++) {
    await dialog.getByRole("button", { name: i === 1 ? /Show me around/ : /^Next/ }).click();
    await expect(dialog.getByRole("heading", { name: TOUR_STEPS[i].title })).toBeVisible();
    await expect(dialog.locator(".tour-scene")).toHaveCount(1);
  }
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByRole("heading", { name: TOUR_STEPS.at(-2)!.title })).toBeVisible();

  // Dots jump straight to a chapter; arrow keys move between them.
  await dialog.getByRole("tab", { name: new RegExp(`Step 3:`) }).click();
  await expect(dialog.getByRole("heading", { name: TOUR_STEPS[2].title })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("heading", { name: TOUR_STEPS[3].title })).toBeVisible();

  // Escape closes it and remembers it was seen.
  await page.keyboard.press("Escape");
  await expect(page.locator(".tour-dialog[open]")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("tailr-tour-seen:v1"))).toBeTruthy();

  // "Try it" closes the tour and goes to the feature.
  await page.getByRole("button", { name: "Take the tour" }).click();
  await dialog.getByRole("tab", { name: /Step 2:/ }).click();
  await dialog.getByRole("link", { name: /Open Profile/ }).click();
  await expect(page).toHaveURL(/\/(profile|login)/);
  await expect(page.locator(".tour-dialog[open]")).toHaveCount(0);
  expect(errors).toEqual([]);
});
