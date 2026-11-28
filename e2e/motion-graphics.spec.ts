import { test, expect } from "@playwright/test";

test.describe("Motion graphics (HyperFrames)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("renders a motion graphic from the Titles panel onto the overlay track", async ({ page }) => {
    await page.locator("header").getByRole("button", { name: "Titles", exact: true }).click();
    await expect(page.getByText("Motion Graphics (HyperFrames)")).toBeVisible();

    // "Lower Third" also exists as a static title template, so target the
    // motion-graphic entry explicitly. Selecting it opens the variable dialog.
    await page.locator('[data-library-item="mg:lower-third"]').click();

    const dialog = page.locator('[data-testid="motion-graphic-dialog"]');
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-testid="mg-var-name"]').fill("Ada Lovelace");
    await dialog.locator('[data-testid="mg-render"]').click();

    const status = page.locator('[data-testid="titles-status"]');
    await expect(status).toContainText("Added");
    await expect(status).toContainText("overlay track");

    // The graphic lands on the overlay track (v2) as a real clip.
    const overlay = page.locator('[data-testid="timeline-track-v2-dropzone"]');
    await expect(overlay.locator('[data-testid="timeline-clip"]')).toHaveCount(1);
  });

  test("keeps the static title cards alongside motion graphics", async ({ page }) => {
    await page.locator("header").getByRole("button", { name: "Titles", exact: true }).click();
    await expect(page.getByText("Title Cards")).toBeVisible();
    await expect(page.getByText("Motion Graphics (HyperFrames)")).toBeVisible();
  });
});
