import { test, expect, type Page } from "@playwright/test";

/** Record a short take so the timeline has a clip to work with. */
async function recordTake(page: Page) {
  await page.locator("header").getByRole("button", { name: "Record", exact: true }).click();
  const panel = page.locator('[data-testid="recording-panel"]');
  await expect(panel).toBeVisible();

  await panel.locator('[data-testid="record-start-stop"]').click();
  await expect(panel.locator('[data-testid="record-status"]')).toContainText("recording");
  await panel.locator('[data-testid="record-start-stop"]').click();
  await expect(panel.locator('[data-testid="record-status"]')).toContainText("Added");

  // Back to the timeline: close the recorder panel by switching tabs.
  await page.locator("header").getByRole("button", { name: "Media", exact: true }).click();
}

const clipsOn = (page: Page, trackId: string) =>
  page.locator(`[data-testid="timeline-track-${trackId}-dropzone"] [data-testid="timeline-clip"]`);

test.describe("Timeline editing", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("the ruler shows labelled time ticks and the sequence length", async ({ page }) => {
    const ruler = page.locator('[data-testid="timeline-ruler"]');
    await expect(ruler).toBeVisible();

    const ticks = ruler.locator('[data-testid="ruler-tick-major"]');
    await expect(ticks.first()).toBeVisible();
    // The first label always marks zero.
    await expect(ticks.first()).toContainText("0:00");
    // Subdivisions sit between the labels so trimming has a reference.
    await expect(ruler.locator('[data-testid="ruler-tick-minor"]').first()).toBeVisible();
  });

  test("tracks can be added and empty ones removed", async ({ page }) => {
    // The control lives in the corner of the ruler, not under the headers.
    const controls = page.locator('[data-testid="timeline-ruler"] [data-testid="add-track-controls"]');
    await expect(controls).toBeVisible();
    await expect(controls.locator('[data-testid="add-video-track"]')).toBeVisible();
    await expect(controls.locator('[data-testid="add-audio-track"]')).toBeVisible();

    // Adding a track must not scrub the playhead (the ruler handles clicks).
    const playhead = page.locator('[data-testid="timeline-ruler"] div.pointer-events-none').first();
    const before = await playhead.getAttribute("style");

    // A third video track and a second audio track, in the expected order.
    await page.locator('[data-testid="add-video-track"]').click();
    await expect(page.locator('[data-testid="track-header-v3"]')).toBeVisible();
    expect(await playhead.getAttribute("style")).toBe(before);
    await expect(page.locator('[data-testid="timeline-track-v3-dropzone"]')).toBeVisible();

    await page.locator('[data-testid="add-audio-track"]').click();
    await expect(page.locator('[data-testid="track-header-a2"]')).toBeVisible();

    // Empty tracks can be deleted again.
    await page.locator('[data-testid="track-remove-v3"]').click();
    await expect(page.locator('[data-testid="track-header-v3"]')).toHaveCount(0);
  });

  test("deleting a track takes its clips with it, and undo restores both", async ({ page }) => {
    await recordTake(page);
    await expect(clipsOn(page, "v1")).toHaveCount(1);

    const remove = page.locator('[data-testid="track-remove-v1"]');
    await expect(remove).toBeEnabled();
    // The tooltip says what will be lost, and that it can be undone.
    await expect(remove).toHaveAttribute("title", /and its 1 clip.*undo/i);

    await remove.click();
    await expect(page.locator('[data-testid="track-header-v1"]')).toHaveCount(0);
    await expect(clipsOn(page, "v1")).toHaveCount(0);

    // Undo puts the track back with the clip still on it.
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.locator('[data-testid="track-header-v1"]')).toBeVisible();
    await expect(clipsOn(page, "v1")).toHaveCount(1);
  });

  test("timeline audio has a single owner: the preview layers are silent", async ({ page }) => {
    await recordTake(page);

    // The AudioMixer plays timeline sound (with clip/track/master volume and
    // keyframes); the <video> layers must stay muted or the take is heard twice
    // and beats against itself.
    const layers = page.locator('[data-testid="preview-layer-video"]');
    await expect(layers.first()).toBeVisible();
    const muted = await layers.evaluateAll((elements) =>
      elements.map((element) => (element as HTMLVideoElement).muted),
    );
    expect(muted.length).toBeGreaterThan(0);
    expect(muted.every(Boolean)).toBe(true);
  });

  test("clips on video tracks show a waveform, not just audio tracks", async ({ page }) => {
    await recordTake(page);
    const clip = clipsOn(page, "v1").first();
    await expect(clip).toBeVisible();

    // A screen recording carries sound, so its video clip draws peaks too.
    await expect(clip.locator('[data-testid="clip-waveform"]')).toHaveCount(1);
  });

  test("clips slide onto another track of the same kind", async ({ page }) => {
    await recordTake(page);
    const source = clipsOn(page, "v1");
    await expect(source).toHaveCount(1);

    const clipBox = await source.first().boundingBox();
    const targetBox = await page
      .locator('[data-testid="timeline-track-v2-dropzone"]')
      .boundingBox();
    expect(clipBox && targetBox).toBeTruthy();
    if (!clipBox || !targetBox) return;

    // Drag the clip onto the second video track.
    await page.mouse.move(clipBox.x + clipBox.width / 2, clipBox.y + clipBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(clipBox.x + clipBox.width / 2, targetBox.y + targetBox.height / 2, {
      steps: 12,
    });
    await page.mouse.up();

    await expect(clipsOn(page, "v2")).toHaveCount(1);
    await expect(clipsOn(page, "v1")).toHaveCount(0);
  });

  test("panels can be resized by dragging the dividers", async ({ page }) => {
    const panel = page.locator('[data-testid="source-panel"]');
    const before = await panel.boundingBox();
    expect(before).toBeTruthy();
    if (!before) return;

    const splitter = page.locator('[data-testid="splitter-left"]');
    const splitterBox = await splitter.boundingBox();
    expect(splitterBox).toBeTruthy();
    if (!splitterBox) return;

    await page.mouse.move(splitterBox.x + splitterBox.width / 2, splitterBox.y + 40);
    await page.mouse.down();
    await page.mouse.move(splitterBox.x + 120, splitterBox.y + 40, { steps: 10 });
    await page.mouse.up();

    const after = await panel.boundingBox();
    expect(after?.width ?? 0).toBeGreaterThan(before.width + 60);

    // The timeline height is draggable too.
    const timeline = page.locator('[data-testid="timeline-area"]');
    const timelineBefore = await timeline.boundingBox();
    const horizontal = await page.locator('[data-testid="splitter-timeline"]').boundingBox();
    expect(timelineBefore && horizontal).toBeTruthy();
    if (!timelineBefore || !horizontal) return;

    await page.mouse.move(horizontal.x + 200, horizontal.y + 1);
    await page.mouse.down();
    await page.mouse.move(horizontal.x + 200, horizontal.y - 80, { steps: 10 });
    await page.mouse.up();

    const timelineAfter = await timeline.boundingBox();
    expect(timelineAfter?.height ?? 0).toBeGreaterThan(timelineBefore.height + 40);
  });
});
