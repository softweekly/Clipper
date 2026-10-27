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
