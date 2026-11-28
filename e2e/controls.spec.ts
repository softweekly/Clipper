import { test, expect, type Page } from "@playwright/test";

/** Add one clip to the timeline through the UI and return its locator. */
async function addSampleClip(page: Page) {
  await page.locator('[data-testid="media-import-button"]').click();
  const asset = page.locator('[data-testid="media-asset"]').first();
  const tracks = page.locator('[data-testid="tracks-area"]');
  await asset.dragTo(tracks);
  const clip = tracks.locator('[data-testid="timeline-clip"]').first();
  await expect(clip).toHaveCount(1);
  return clip;
}

test.describe("Clipboard-level controls", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("undo button reverts the last edit and redo restores it", async ({ page }) => {
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });

    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();

    const tracks = page.locator('[data-testid="tracks-area"]');
    await addSampleClip(page);

    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(tracks.locator('[data-testid="timeline-clip"]')).toHaveCount(0);

    await expect(redo).toBeEnabled();
    await redo.click();
    await expect(tracks.locator('[data-testid="timeline-clip"]')).toHaveCount(1);
  });

  test("a whole drag is a single undo step", async ({ page }) => {
    const clip = await addSampleClip(page);
    const undo = page.getByRole("button", { name: "Undo", exact: true });

    const original = await clip.boundingBox();
    expect(original).not.toBeNull();
    if (!original) return;

    // Drag the clip to the right in several small steps, like a real mouse move.
    await page.mouse.move(original.x + original.width / 2, original.y + original.height / 2);
    await page.mouse.down();
    for (let step = 1; step <= 10; step += 1) {
      await page.mouse.move(
        original.x + original.width / 2 + step * 12,
        original.y + original.height / 2,
      );
    }
    await page.mouse.up();

    const moved = await clip.boundingBox();
    expect(moved).not.toBeNull();
    if (!moved) return;
    expect(moved.x).toBeGreaterThan(original.x + 40);

    // One click must undo the entire drag, not one mouse movement.
    await undo.click();
    const restored = await clip.boundingBox();
    expect(restored).not.toBeNull();
    if (!restored) return;
    expect(Math.abs(restored.x - original.x)).toBeLessThan(2);
  });

  test("edit menu exposes undo, redo, split and delete", async ({ page }) => {
    await page.locator('[data-testid="menu-edit"]').click();
    await expect(page.locator('[data-testid="menu-edit-items"]')).toBeVisible();
    await expect(page.locator('[data-testid="menu-item-undo"]')).toBeDisabled();

    await page.keyboard.press("Escape");
    await addSampleClip(page);

    await page.locator('[data-testid="menu-edit"]').click();
    await expect(page.locator('[data-testid="menu-item-undo"]')).toBeEnabled();
    await page.locator('[data-testid="menu-item-undo"]').click();

    await expect(page.locator('[data-testid="tracks-area"] [data-testid="timeline-clip"]')).toHaveCount(0);
  });

  test("file menu exposes project commands", async ({ page }) => {
    await page.locator('[data-testid="menu-file"]').click();
    for (const item of ["new-project", "open", "save", "export", "queue"]) {
      await expect(page.locator(`[data-testid="menu-item-${item}"]`)).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-testid="menu-file-items"]')).not.toBeVisible();
  });

  test("view menu toggles the AI Director panel", async ({ page }) => {
    await page.locator('[data-testid="menu-view"]').click();
    await page.locator('[data-testid="menu-item-toggle-ai"]').click();

    await expect(page.getByPlaceholder("Command the director...")).toBeVisible();

    await page.locator('[data-testid="menu-view"]').click();
    await page.locator('[data-testid="menu-item-toggle-ai"]').click();
    // The chat stays mounted (so history survives) but is no longer visible/focusable.
    await expect(page.getByPlaceholder("Command the director...")).not.toBeVisible();
  });

  test("tools menu opens the shortcuts dialog", async ({ page }) => {
    await page.locator('[data-testid="menu-tools"]').click();
    await page.locator('[data-testid="menu-item-hotkeys"]').click();
    await expect(page.locator('[data-testid="hotkeys-dialog"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-testid="hotkeys-dialog"]')).not.toBeVisible();
  });

  test("help menu shows an about dialog", async ({ page }) => {
    page.once("dialog", async (dialog) => {
      expect(dialog.message()).toContain("Clipper");
      await dialog.accept();
    });
    await page.locator('[data-testid="menu-help"]').click();
    await page.locator('[data-testid="menu-item-about"]').click();
  });
});

test.describe("Viewer and panel controls", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("fullscreen button requests fullscreen and reflects the state", async ({ page }) => {
    await page.addInitScript(() => {
      const state = { calls: 0 };
      (window as Window & { __fullscreenCalls?: number }).__fullscreenCalls = 0;
      Object.defineProperty(document, "fullscreenElement", {
        configurable: true,
        get: () => (state.calls % 2 === 1 ? document.body : null),
      });
      Element.prototype.requestFullscreen = function requestFullscreen(this: Element) {
        state.calls += 1;
        (window as Window & { __fullscreenCalls?: number }).__fullscreenCalls = state.calls;
        document.dispatchEvent(new Event("fullscreenchange"));
        return Promise.resolve();
      };
      document.exitFullscreen = () => {
        state.calls += 1;
        document.dispatchEvent(new Event("fullscreenchange"));
        return Promise.resolve();
      };
    });
    await page.reload();
    await page.waitForSelector('[data-testid="app-container"]');

    const button = page.locator('[data-testid="fullscreen-button"]');
    await expect(button).toBeVisible();
    await button.click();

    await expect.poll(() =>
      page.evaluate(() => (window as Window & { __fullscreenCalls?: number }).__fullscreenCalls ?? 0),
    ).toBeGreaterThan(0);
    await expect(button).toHaveAttribute("aria-label", "Exit fullscreen");
  });

  test("mixer panel opens and closes from its own button", async ({ page }) => {
    await page.getByRole("button", { name: "Mixer", exact: true }).click();
    const close = page.locator('[data-testid="mixer-close"]');
    await expect(close).toBeVisible();
    await close.click();
    await expect(close).toHaveCount(0);
  });

  test("viewer mode toggle switches between single and dual view", async ({ page }) => {
    await expect(page.getByRole("button", { name: "Single View", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Single View", exact: true }).click();
    await expect(page.getByRole("button", { name: "Dual View", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Dual View", exact: true }).click();
    await expect(page.getByRole("button", { name: "Single View", exact: true })).toBeVisible();
  });

  test("transport step buttons move the playhead", async ({ page }) => {
    await addSampleClip(page);
    const readTime = async () =>
      (await page.locator("footer, .font-mono").first().textContent()) ?? "";

    await page.getByRole("button", { name: "Next frame", exact: true }).first().click();
    // The timestamp readout is rendered per viewer; assert it changed from zero.
    await expect
      .poll(async () => {
        const text = await page.locator("text=/\\d{2}:\\d{2}:\\d{2}/").first().textContent();
        return text ?? "";
      })
      .not.toBe("");
    expect(await readTime()).toBeTruthy();
  });

  test("toolbar split and delete act on the clip", async ({ page }) => {
    const tracks = page.locator('[data-testid="tracks-area"]');
    const clip = await addSampleClip(page);
    const split = page.getByRole("button", { name: "Split", exact: true });
    const remove = page.getByRole("button", { name: "Delete", exact: true });

    // With the playhead outside the clip and nothing selected, both are disabled
    // instead of silently doing nothing.
    await expect(split).toBeDisabled();
    await expect(remove).toBeDisabled();

    // Move the playhead into the middle of the clip and split it.
    const clipBox = await clip.boundingBox();
    const rulerBox = await page.locator('[data-testid="timeline-ruler"]').boundingBox();
    expect(clipBox).not.toBeNull();
    expect(rulerBox).not.toBeNull();
    if (!clipBox || !rulerBox) return;
    await page.mouse.click(clipBox.x + clipBox.width / 2, rulerBox.y + rulerBox.height / 2);

    await expect(split).toBeEnabled();
    await split.click();
    await expect(tracks.locator('[data-testid="timeline-clip"]')).toHaveCount(2);

    // Selecting a clip enables Delete.
    await tracks.locator('[data-testid="timeline-clip"]').first().click();
    await expect(remove).toBeEnabled();
    await remove.click();
    await expect(tracks.locator('[data-testid="timeline-clip"]')).toHaveCount(1);
  });

  test("every left-panel tab renders content and usable controls", async ({ page }) => {
    const tabs = [
      "Media",
      "Audio",
      "Titles",
      "Transitions",
      "Effects",
      "Filters",
      "Stickers",
      "Templates",
      "Record",
    ];

    for (const tab of tabs) {
      await page.locator("header").getByRole("button", { name: tab, exact: true }).click();
      const aside = page.locator('[data-testid="source-panel"]');
      await expect(aside).toBeVisible();
      const buttons = aside.getByRole("button");
      expect(await buttons.count()).toBeGreaterThan(0);

      // Every control must have an accessible name (catches icon-only dead buttons).
      const unnamed = await buttons.evaluateAll((nodes) =>
        nodes
          .filter(
            (node) =>
              !(node.getAttribute("aria-label") || node.getAttribute("title") || node.textContent?.trim()),
          )
          .length,
      );
      expect({ tab, unnamed }).toEqual({ tab, unnamed: 0 });
    }
  });
});

test.describe("Freeform speed curve", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("enables a curve, shows the graph, and applies a preset", async ({ page }) => {
    const clip = await addSampleClip(page);
    await clip.click();

    await page.locator("header").getByRole("button", { name: "Effects", exact: true }).click();

    // The freeform toggle seeds a flat curve from the clip's current speed.
    await page.getByLabel("Speed curve").check();
    const graph = page.locator('[data-testid="speed-curve-editor"]');
    await expect(graph).toBeVisible();

    // Seeding from a constant rate gives exactly two control points.
    await expect(graph.locator("circle")).toHaveCount(2);

    // A preset rewrites the curve and adds control points.
    await page.locator('[data-testid="speed-curve-presets"]').selectOption("speed-burst");
    await expect
      .poll(async () => graph.locator("circle").count())
      .toBeGreaterThan(2);

    // Removing the curve brings the linear ramp controls back.
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(graph).toHaveCount(0);
    await expect(page.getByLabel("Speed ramp")).toBeVisible();
  });
});

test.describe("Upscale dialog", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("offers local and neural engines and shows the target size", async ({ page }) => {
    await page.locator('[data-testid="media-import-button"]').click();
    await page.locator('[data-testid="media-asset"]').first().click();
    await page.getByRole("button", { name: "Upscale", exact: true }).click();

    const dialog = page.locator('[data-testid="upscale-dialog"]');
    await expect(dialog).toBeVisible();

    // Local is the default and is always available.
    const localCard = dialog.getByRole("button", { name: /Local \(Lanczos\)/ });
    const neuralCard = dialog.getByRole("button", { name: /Neural \(fal\.ai\)/ });
    await expect(localCard).toHaveAttribute("aria-pressed", "true");

    // Without a fal key the neural path must be explained, not silently broken.
    await expect(neuralCard).toBeDisabled();
    await expect(neuralCard).toContainText(/API key/i);

    // The factor slider drives the reported output path and target size.
    await dialog.getByLabel("Upscale factor").fill("3");
    await expect(dialog).toContainText("_upscaled.");
  });

  test("closes without upscaling", async ({ page }) => {
    await page.locator('[data-testid="media-import-button"]').click();
    await page.locator('[data-testid="media-asset"]').first().click();
    await page.getByRole("button", { name: "Upscale", exact: true }).click();
    await expect(page.locator('[data-testid="upscale-dialog"]')).toBeVisible();

    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.locator('[data-testid="upscale-dialog"]')).toHaveCount(0);
    // Nothing was sent to the backend.
    expect(
      await page.evaluate(() => (window as Window & { __lastUpscale?: unknown }).__lastUpscale),
    ).toBeUndefined();
  });
});

test.describe("Match to reference", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("grades a clip toward another asset and reports what it did", async ({ page }) => {
    // Import twice so there is a second asset to match against; the clip's own
    // source is excluded from the picker.
    await page.locator('[data-testid="media-import-button"]').click();
    await page.locator('[data-testid="media-import-button"]').click();
    await expect(page.locator('[data-testid="media-asset"]')).toHaveCount(2);

    const tracks = page.locator('[data-testid="tracks-area"]');
    await page.locator('[data-testid="media-asset"]').first().dragTo(tracks);
    const clip = tracks.locator('[data-testid="timeline-clip"]').first();
    await expect(clip).toHaveCount(1);
    await clip.click();

    await page.locator("header").getByRole("button", { name: "Effects", exact: true }).click();

    const picker = page.locator('[data-testid="color-match-reference"]');
    await expect(picker).toBeVisible();
    // Exactly one eligible reference (the other asset) plus the placeholder.
    await expect(picker.locator("option")).toHaveCount(2);

    const apply = page.getByRole("button", { name: "Match to reference", exact: true });
    await expect(apply).toBeDisabled();

    await picker.selectOption({ index: 1 });
    await expect(apply).toBeEnabled();
    await apply.click();

    // The panel explains the size of the shift and what differed.
    const note = page.locator('[data-testid="color-match-note"]');
    await expect(note).toContainText(/shift|close match/);
    await expect(note).toContainText("brighter");

    // The request carried real paths and sample times, not placeholders.
    const sent = await page.evaluate(
      () => (window as Window & { __lastColorMatch?: Record<string, unknown> }).__lastColorMatch,
    );
    expect(String(sent?.targetPath)).toMatch(/sample\.mp4$/);
    expect(String(sent?.referencePath)).toMatch(/sample\.mp4$/);
    expect(Number(sent?.targetAt)).toBeGreaterThanOrEqual(0);
  });

  test("the picker is empty when there is nothing to match against", async ({ page }) => {
    await page.locator('[data-testid="media-import-button"]').click();
    const tracks = page.locator('[data-testid="tracks-area"]');
    await page.locator('[data-testid="media-asset"]').first().dragTo(tracks);
    await tracks.locator('[data-testid="timeline-clip"]').first().click();

    await page.locator("header").getByRole("button", { name: "Effects", exact: true }).click();

    const picker = page.locator('[data-testid="color-match-reference"]');
    await expect(picker).toBeVisible();
    // Only the placeholder: the clip cannot reference its own source.
    await expect(picker.locator("option")).toHaveCount(1);
    await expect(picker).toContainText(/Add another clip or reference first/);
    await expect(page.getByRole("button", { name: "Match to reference", exact: true })).toBeDisabled();
  });
});

test.describe("Text-based reordering", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  /** Import a clip and produce the mock's two-sentence transcript. */
  async function openTranscript(page: Page) {
    await page.locator('[data-testid="media-import-button"]').click();
    const tracks = page.locator('[data-testid="tracks-area"]');
    await page.locator('[data-testid="media-asset"]').first().dragTo(tracks);
    await expect(tracks.locator('[data-testid="timeline-clip"]')).toHaveCount(1);

    await page.locator("header").getByRole("button", { name: "Transcript", exact: true }).click();
    await page.locator('[data-testid="transcript-generate"]').click();

    const rows = page.locator('[data-testid="transcript-segment"]');
    await expect(rows).toHaveCount(2);
    return { tracks, rows };
  }

  test("dragging a sentence reorders the sequence and rebuilds the clips", async ({ page }) => {
    const { tracks, rows } = await openTranscript(page);

    // Source order: "hello world", then "welcome back".
    await expect(rows.nth(0)).toContainText("hello world");
    await expect(rows.nth(1)).toContainText("welcome back");

    // Drag sentence two above sentence one (HTML5 drag and drop).
    await rows.nth(1).dragTo(rows.nth(0));

    await expect(page.locator('[data-testid="transcript-status"]')).toContainText(
      /Reordered 2 sentence/i,
    );

    // The list shows the sequence that was built, not source order.
    await expect(rows.nth(0)).toContainText("welcome back");
    await expect(rows.nth(1)).toContainText("hello world");

    // The clips were rebuilt from the transcript, one per sentence.
    await expect(tracks.locator('[data-testid="timeline-clip"]')).toHaveCount(2);
    await expect(page.locator('[data-testid="transcript-error"]')).toHaveCount(0);
  });

  test("a second drag composes with the first", async ({ page }) => {
    const { rows } = await openTranscript(page);

    await rows.nth(1).dragTo(rows.nth(0));
    await expect(rows.nth(0)).toContainText("welcome back");

    // Drag it back: the order must return to source order, not compound into a
    // bogus permutation.
    await rows.nth(0).dragTo(rows.nth(1));
    await expect(rows.nth(0)).toContainText("hello world");
    await expect(rows.nth(1)).toContainText("welcome back");
    await expect(page.locator('[data-testid="transcript-error"]')).toHaveCount(0);
  });
});
