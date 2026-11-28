import { test, expect, type Page } from "@playwright/test";

/**
 * The E2E harness mocks `chat_with_ai` to answer specific prompts with tool
 * calls, so these tests exercise the real registry handlers and artifact
 * renderers without an LLM.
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

test.describe("Seeing the cut", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("renders captured frames as image artifacts", async ({ page }) => {
    const field = await seedTimelineAndChat(page);
    await field.fill("look at the cut");
    await field.press("Enter");

    const artifacts = page.locator('[data-testid="chat-artifacts"]');
    await expect(artifacts).toBeVisible();
    await expect(artifacts.locator("img")).toHaveCount(2);
    await expect(artifacts).toContainText("@ 0:02.0");
    // The contact sheet caption explains the cell order the Director relies on.
    await expect(artifacts).toContainText("cells left-to-right");
  });

  test("renders the timeline map with one block per clip", async ({ page }) => {
    const field = await seedTimelineAndChat(page);
    await field.fill("map the timeline");
    await field.press("Enter");

    const map = page.locator('[data-testid="chat-timeline-map"]');
    await expect(map).toBeVisible();
    await expect(map.locator("button")).toHaveCount(1);
    await expect(map).toContainText("1 track(s) · 1 clip(s)");
  });
});
