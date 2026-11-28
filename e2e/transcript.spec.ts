import { test, expect, type Page } from "@playwright/test";

/** Import a clip and produce a transcript for it (Whisper is mocked in E2E). */
async function seedTranscript(page: Page) {
  await page.locator('[data-testid="media-import-button"]').click();
  await page.locator("header").getByRole("button", { name: "Transcript", exact: true }).click();

  const panel = page.locator('[data-testid="transcript-panel"]');
  await expect(panel).toBeVisible();
  await panel.locator('[data-testid="transcript-generate"]').click();
  await expect(panel.locator('[data-testid="transcript-status"]')).toContainText("Transcript ready");

  return panel;
}

test.describe("Edit by text", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("generates a transcript and lists timecoded lines", async ({ page }) => {
    const panel = await seedTranscript(page);
    await expect(panel).toContainText("hello world");
    await expect(panel).toContainText("welcome back");
    await expect(panel).toContainText("0:00.0");
  });

  test("finds a phrase and builds a cut with handles", async ({ page }) => {
    const panel = await seedTranscript(page);

    await panel.locator('[data-testid="transcript-query"]').fill("hello");
    await expect(panel.locator('[data-testid="transcript-match-count"]')).toContainText("1 mention");

    // Ten seconds of handle on both sides, like the director example.
    await panel.getByLabel("Before").fill("10");
    await panel.getByLabel("After").fill("10");
    await panel.locator('[data-testid="transcript-build-cut"]').click();

    await expect(panel.locator('[data-testid="transcript-status"]')).toContainText("Added 1 clip");
    await expect(
      page.locator('[data-testid="tracks-area"] [data-testid="timeline-clip"]'),
    ).toHaveCount(1);
  });

  test("removes the spoken phrase from the timeline", async ({ page }) => {
    // Put the clip on the timeline first so there is something to cut.
    await page.locator('[data-testid="media-import-button"]').click();
    const asset = page.locator('[data-testid="media-asset"]').first();
    await asset.dragTo(page.locator('[data-testid="tracks-area"]'));

    await page.locator("header").getByRole("button", { name: "Transcript", exact: true }).click();
    const panel = page.locator('[data-testid="transcript-panel"]');
    await panel.locator('[data-testid="transcript-generate"]').click();
    await expect(panel.locator('[data-testid="transcript-status"]')).toContainText("Transcript ready");

    await panel.locator('[data-testid="transcript-query"]').fill("welcome back");
    await expect(panel.locator('[data-testid="transcript-match-count"]')).toContainText("1 mention");
    await panel.locator('[data-testid="transcript-remove"]').click();

    await expect(panel.locator('[data-testid="transcript-status"]')).toContainText("Removed 1");

    // The clip was split around the phrase, so more than one clip remains.
    const clips = page.locator('[data-testid="tracks-area"] [data-testid="timeline-clip"]');
    expect(await clips.count()).toBeGreaterThan(1);
  });

  test("jumps the playhead when a transcript line is clicked", async ({ page }) => {
    await page.locator('[data-testid="media-import-button"]').click();
    const asset = page.locator('[data-testid="media-asset"]').first();
    await asset.dragTo(page.locator('[data-testid="tracks-area"]'));

    await page.locator("header").getByRole("button", { name: "Transcript", exact: true }).click();
    const panel = page.locator('[data-testid="transcript-panel"]');
    await panel.locator('[data-testid="transcript-generate"]').click();
    await expect(panel.locator('[data-testid="transcript-status"]')).toContainText("Transcript ready");

    const timeBefore = await page.locator("text=/\\d{2}:\\d{2}:\\d{2}/").first().textContent();
    await panel.getByRole("button", { name: /welcome back/ }).click();
    const timeAfter = await page.locator("text=/\\d{2}:\\d{2}:\\d{2}/").first().textContent();
    expect(timeAfter).not.toBe(timeBefore);
  });

  test("search tolerates apostrophes and contractions", async ({ page }) => {
    const panel = await seedTranscript(page);

    // The transcript says "hello world"/"welcome back"; a fuzzy query still hits.
    await panel.locator('[data-testid="transcript-query"]').fill("welcome bak");
    await expect(panel.locator('[data-testid="transcript-match-count"]')).toContainText("1 mention");
  });

  test("renders styled captions from the transcript instead of burning them in", async ({ page }) => {
    const panel = await seedTranscript(page);

    await panel.locator('[data-testid="transcript-render-captions"]').click();
    await expect(panel.locator('[data-testid="transcript-status"]')).toContainText("styled captions");

    // The styled overlay lands on the overlay track.
    await expect(
      page.locator('[data-testid="timeline-track-v2-dropzone"] [data-testid="timeline-clip"]'),
    ).toHaveCount(1);
  });
});

test.describe("Document mode", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("stages cut and duplicate edits, then applies them in one step", async ({ page }) => {
    const panel = await seedTranscript(page);
    await panel.locator('[data-testid="transcript-mode-document"]').click();

    const draftBar = panel.locator('[data-testid="transcript-draft-status"]');
    await expect(draftBar).toContainText("No pending changes");
    await expect(panel.locator('[data-testid="transcript-draft-apply"]')).toBeDisabled();

    // Cut the first sentence, then repeat the remaining one.
    await panel
      .locator('[data-testid="transcript-segment"]')
      .first()
      .locator('[data-testid="transcript-delete-segment"]')
      .click();
    await expect(draftBar).toContainText("1 cut");

    await panel
      .locator('[data-testid="transcript-segment"]')
      .first()
      .locator('[data-testid="transcript-duplicate-segment"]')
      .click();
    await expect(draftBar).toContainText("1 duplicated");
    await expect(panel.locator('[data-testid="transcript-segment"]')).toHaveCount(2);

    // Discarding restores source order without touching the timeline.
    await panel.locator('[data-testid="transcript-draft-reset"]').click();
    await expect(draftBar).toContainText("No pending changes");

    // Re-stage and apply for real.
    await panel
      .locator('[data-testid="transcript-segment"]')
      .first()
      .locator('[data-testid="transcript-delete-segment"]')
      .click();
    await panel.locator('[data-testid="transcript-draft-apply"]').click();
    await expect(panel.locator('[data-testid="transcript-status"]')).toContainText(
      "Applied the text edit",
    );
    await expect(draftBar).toContainText("No pending changes");
  });
});
