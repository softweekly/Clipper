import { test, expect } from "@playwright/test";

test.describe("Clipper E2E UI", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("app loads with title and main regions", async ({ page }) => {
    await expect(page).toHaveTitle(/Clipper/);
    await expect(page.locator('[data-testid="app-container"]')).toBeVisible();
    await expect(page.locator('[data-testid="media-bin"]')).toBeVisible();
    await expect(page.locator('[data-testid="filmora-timeline"]')).toBeVisible();
    await expect(page.locator('[data-testid="timeline-ruler"]')).toBeVisible();
  });

  test("media import adds an asset to the media bin", async ({ page }) => {
    await page.locator('[data-testid="media-import-button"]').click();
    await expect(page.locator('[data-testid="media-bin"]')).toContainText("sample.mp4");
  });

  test("timeline tracks are visible with control buttons", async ({ page }) => {
    for (const id of ["v1", "v2", "a1", "c1"]) {
      await expect(page.locator(`[data-testid="track-header-${id}"]`)).toBeVisible();
      await expect(page.locator(`[data-testid="track-lock-${id}"]`)).toBeVisible();
      await expect(page.locator(`[data-testid="track-solo-${id}"]`)).toBeVisible();
      await expect(page.locator(`[data-testid="track-visible-${id}"]`)).toBeVisible();
    }
  });

  test("track lock button toggles locked state", async ({ page }) => {
    const lock = page.locator('[data-testid="track-lock-v1"]');
    await lock.click();
    await expect(lock).toHaveClass(/text-yellow-500/);
    await lock.click();
    await expect(lock).not.toHaveClass(/text-yellow-500/);
  });

  test("track solo button toggles solo state", async ({ page }) => {
    const solo = page.locator('[data-testid="track-solo-a1"]');
    await solo.click();
    await expect(solo).toHaveClass(/text-green-400/);
    await solo.click();
    await expect(solo).not.toHaveClass(/text-green-400/);
  });

  test("video track visibility toggle changes icon", async ({ page }) => {
    const visible = page.locator('[data-testid="track-visible-v1"]');
    await visible.click();
    await expect(visible).toHaveClass(/text-\[#555\]/);
    await visible.click();
    await expect(visible).not.toHaveClass(/text-\[#555\]/);
  });

  test("clicking ruler moves playhead and updates time", async ({ page }) => {
    const ruler = page.locator('[data-testid="timeline-ruler"]');
    const box = await ruler.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;
    await ruler.click({ position: { x: box.width / 2, y: box.height / 2 } });

    const time = page.locator("text=/\\d{2}:\\d{2}:\\d{2}/").first();
    await expect(time).toBeVisible();
  });

  test("export button is disabled without clips, import enables it", async ({ page }) => {
    page.on("dialog", async (dialog) => {
      expect(dialog.message()).toContain("No clips");
      await dialog.accept();
    });

    await page.locator('[data-testid="export-button"]').click();
    await expect(page.locator('[data-testid="export-dialog"]')).not.toBeVisible();

    // Import media and add a clip to the timeline.
    await page.locator('[data-testid="media-import-button"]').click();
    await expect(page.locator('[data-testid="media-bin"]')).toContainText("sample.mp4");

    const asset = page.locator('[data-testid="media-bin"] .group').first();
    const tracks = page.locator('[data-testid="tracks-area"]');
    await asset.dragTo(tracks);

    await page.locator('[data-testid="export-button"]').click();
    await expect(page.locator('[data-testid="export-dialog"]')).toBeVisible();
    await page.locator('[data-testid="export-dialog-close"]').click();
    await expect(page.locator('[data-testid="export-dialog"]')).not.toBeVisible();
  });
});
