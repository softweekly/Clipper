import { test, expect, type Page } from "@playwright/test";

/**
 * Import a clip, place it on the timeline, then ask the Director for a draft.
 *
 * The E2E harness mocks `chat_with_ai` to answer "preview the cut" with a
 * `render_preview` tool call, so this exercises the real registry handler, the
 * segmentation helper, and the artifact renderer without an LLM.
 */
async function seedTimelineAndChat(page: Page) {
  await page.locator('[data-testid="media-import-button"]').click();
  const asset = page.locator('[data-testid="media-asset"]').first();
  const tracks = page.locator('[data-testid="tracks-area"]');
  await asset.dragTo(tracks);
  await expect(tracks.locator('[data-testid="timeline-clip"]')).toHaveCount(1);

  await page.getByRole("button", { name: "AI Director", exact: true }).click();
  return page.getByPlaceholder("Command the director...");
}

test.describe("Draft previews in chat", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("renders a playable draft artifact for the cut", async ({ page }) => {
    const field = await seedTimelineAndChat(page);
    await field.fill("preview the cut");
    await field.press("Enter");

    const artifacts = page.locator('[data-testid="chat-artifacts"]');
    await expect(artifacts).toBeVisible();
    await expect(artifacts).toContainText("Draft preview");
    await expect(artifacts.locator("video")).toHaveCount(1);

    // The draft was rendered through the export pipeline into the previews folder.
    const exported = await page.evaluate(
      () => (window as Window & { __lastExport?: { settings?: { outputPath?: string } } }).__lastExport,
    );
    expect(exported?.settings?.outputPath).toContain("Previews/preview-");
  });

  test("reuses the cached draft instead of re-rendering", async ({ page }) => {
    const field = await seedTimelineAndChat(page);

    await field.fill("preview the cut");
    await field.press("Enter");
    await expect(page.locator('[data-testid="chat-artifacts"] video')).toHaveCount(1);

    const firstPath = await page.evaluate(
      () => (window as Window & { __lastExport?: { settings?: { outputPath?: string } } }).__lastExport
        ?.settings?.outputPath,
    );

    await field.fill("preview the cut");
    await field.press("Enter");
    await expect(page.locator('[data-testid="chat-artifacts"] video')).toHaveCount(2);

    // Both artifacts point at the same cached file; no second render happened.
    const secondPath = await page.evaluate(
      () => (window as Window & { __lastExport?: { settings?: { outputPath?: string } } }).__lastExport
        ?.settings?.outputPath,
    );
    expect(secondPath).toBe(firstPath);
  });
});
