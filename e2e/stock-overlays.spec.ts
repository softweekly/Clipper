import { test, expect } from "@playwright/test";

test.describe("Stock overlays (Blender)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("groups bundled overlays and places one on the overlay track", async ({ page }) => {
    await page.locator("header").getByRole("button", { name: "Titles", exact: true }).click();

    // Backend catalog -> picker groups.
    await expect(page.getByText(/Stock .* Energy/)).toBeVisible();
    await expect(page.getByText(/Stock .* Light/)).toBeVisible();
    await expect(page.getByText(/Stock .* Particles/)).toBeVisible();

    await page.locator('[data-library-item="stock:lightning_core"]').click();

    // ensure_stock_overlay -> import -> add_clip, all through the real UI path.
    const status = page.locator('[data-testid="titles-status"]');
    await expect(status).toContainText("Added");
    await expect(status).toContainText("Lightning Strike");

    const overlay = page.locator('[data-testid="timeline-track-v2-dropzone"]');
    await expect(overlay.locator('[data-testid="timeline-clip"]')).toHaveCount(1);
  });

  test("keeps stock overlays separate from title cards and motion graphics", async ({ page }) => {
    await page.locator("header").getByRole("button", { name: "Titles", exact: true }).click();
    await expect(page.getByText("Title Cards")).toBeVisible();
    await expect(page.getByText("Motion Graphics (HyperFrames)")).toBeVisible();
    await expect(page.getByText(/Stock .* Particles/)).toBeVisible();
  });
});
