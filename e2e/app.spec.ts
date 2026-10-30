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

  test("dropping a file into the media bin imports it", async ({ page }) => {
    const dataTransfer = await page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(["video"], "dropped.mp4", { type: "video/mp4" }));
      return transfer;
    });

    await page.locator('[data-testid="media-bin"]').dispatchEvent("drop", {
      dataTransfer,
    });

    await expect(page.locator('[data-testid="media-bin"]')).toContainText("dropped.mp4");
  });

  test("native file drops are imported only when dropped over the media bin", async ({ page }) => {
    await page.addInitScript(() => Object.assign(window, { __nativeDropMock: true }));
    await page.reload();
    await expect(page.locator('[data-testid="media-bin"]')).toBeVisible();
    await expect.poll(() =>
      page.evaluate(() => typeof (window as Window & { __dispatchNativeDrop?: unknown }).__dispatchNativeDrop),
    ).toBe("function");

    const position = await page.locator('[data-testid="media-bin"]').evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      return {
        inside: {
          x: Math.round((bounds.left + bounds.width / 2) * scale),
          y: Math.round((bounds.top + bounds.height / 2) * scale),
        },
        outside: {
          x: Math.round((bounds.right + 100) * scale),
          y: Math.round((bounds.top + bounds.height / 2) * scale),
        },
      };
    });
    const dispatchDrop = (point: { x: number; y: number }) =>
      page.evaluate(({ x, y }) => {
        (window as Window & {
          __dispatchNativeDrop?: (paths: string[], position: { x: number; y: number }) => void;
        }).__dispatchNativeDrop?.(["C:\\Clipper\\media\\native-drop.mp4"], { x, y });
      }, point);

    await dispatchDrop(position.outside);
    await expect(page.locator('[data-testid="media-bin"]')).not.toContainText("native-drop.mp4");

    await dispatchDrop(position.inside);
    await expect(page.locator('[data-testid="media-bin"]')).toContainText("native-drop.mp4");
  });

  test("source preview exposes playable controls for a selected video", async ({ page }) => {
    await page.locator('[data-testid="media-import-button"]').click();
    await page.locator('[data-testid="media-bin"] .aspect-video').click();
    // Enable dual-view so the source viewer is visible.
    await page.getByRole("button", { name: "Single View", exact: true }).click();

    const video = page.locator('[data-testid="source-preview-video"]');
    await expect(video).toBeVisible();
    await expect(video).toHaveJSProperty("controls", true);
  });

  test("dragging media anywhere in the tracks container creates a clip", async ({ page }) => {
    await page.locator('[data-testid="media-import-button"]').click();
    const asset = page.locator('[data-testid="media-asset"]').first();
    const bounds = await page.locator('[data-testid="timeline-tracks-container"]').boundingBox();
    const assetBounds = await asset.boundingBox();
    expect(bounds).not.toBeNull();
    expect(assetBounds).not.toBeNull();
    if (!bounds || !assetBounds) return;

    await page.mouse.move(assetBounds.x + assetBounds.width / 2, assetBounds.y + assetBounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.up();

    await expect(page.locator('[data-testid="timeline-tracks-container"] [data-testid="timeline-clip"]')).toHaveCount(1);
  });

  test("source preview transport plays the selected video", async ({ page }) => {
    await page.addInitScript(() => {
      const media = HTMLMediaElement.prototype;
      media.play = () => {
        const w = window as Window & { __sourcePlayCalls?: number };
        w.__sourcePlayCalls = (w.__sourcePlayCalls ?? 0) + 1;
        return Promise.resolve();
      };
      media.pause = () => {};
    });
    await page.reload();
    await page.locator('[data-testid="media-import-button"]').click();
    await page.locator('[data-testid="media-bin"] .aspect-video').click();
    await page.getByRole("button", { name: "Single View", exact: true }).click();

    const video = page.locator('[data-testid="source-preview-video"]');
    await expect(video).toBeVisible();
    await page.getByRole("button", { name: "Play", exact: true }).first().click();
    await expect(page.getByRole("button", { name: "Pause", exact: true }).first()).toBeVisible();
    await expect.poll(() =>
      page.evaluate(() =>
        (window as Window & { __sourcePlayCalls?: number }).__sourcePlayCalls ?? 0,
      ),
    ).toBeGreaterThan(0);

    await video.dispatchEvent("error");
    await expect(page.getByRole("alert")).toContainText("Unable to play this video");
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

  test("dragging the ruler smoothly scrubs the playhead", async ({ page }) => {
    const ruler = page.locator('[data-testid="timeline-ruler"]');
    const box = await ruler.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;

    const startX = box.x + box.width * 0.25;
    const endX = box.x + box.width * 0.75;
    const y = box.y + box.height / 2;

    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(endX, y, { steps: 10 });
    await page.mouse.up();

    const time = page.locator("text=/\\d{2}:\\d{2}:\\d{2}/").first();
    await expect(time).toBeVisible();
  });

  test("timeline zoom buttons change the track width", async ({ page }) => {
    const tracks = page.locator('[data-testid="tracks-area"] > div');
    const initialWidth = await tracks.evaluate((el) => el.clientWidth);

    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await expect.poll(async () =>
      tracks.evaluate((el) => el.clientWidth),
    ).toBeGreaterThan(initialWidth);

    const zoomedWidth = await tracks.evaluate((el) => el.clientWidth);

    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
    await expect.poll(async () =>
      tracks.evaluate((el) => el.clientWidth),
    ).toBeLessThan(zoomedWidth);
  });

  test("snap and grid toggles are clickable", async ({ page }) => {
    const snap = page.getByRole("button", { name: "Snap", exact: true });
    const grid = page.getByRole("button", { name: "Grid", exact: true });
    await expect(snap).toBeVisible();
    await expect(grid).toBeVisible();
    await snap.click();
    await grid.click();
    await snap.click();
    await grid.click();
  });

  test("timeline zoom, snap and grid buttons are visible and clickable", async ({ page }) => {
    const buttons = ["Snap", "Grid", "Zoom in", "Zoom out"];
    for (const name of buttons) {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeVisible();
      await button.click();
    }
  });

  test("AI settings provider picker, searchable model dropdown, and custom model ID with Enter work", async ({ page }) => {
    const modal = page.locator('[data-testid="settings-modal"]');
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

    // Open provider picker and select OpenRouter.
    await modal.getByRole("button", { name: "Ollama (local)", exact: false }).click();
    await modal.getByText("OpenRouter").click();
    await expect(modal.getByRole("button", { name: "OpenRouter", exact: false })).toBeVisible();

    // Base URL should update to OpenRouter.
    await expect(modal.locator('input[type="text"]').first()).toHaveValue("https://openrouter.ai/api/v1");

    // Open model search and pick a curated model.
    await modal.getByRole("button", { name: "OpenAI: GPT-4o mini", exact: false }).click();
    const search = modal.locator('input[placeholder="Search models..."]').first();
    await search.fill("claude");
    await modal.getByText("Anthropic: Claude 3.5 Sonnet").click();
    await expect(modal.getByRole("button", { name: "Anthropic: Claude 3.5 Sonnet", exact: false })).toBeVisible();

    // Open model search again and use a custom model ID with Enter.
    await modal.getByRole("button", { name: "Anthropic: Claude 3.5 Sonnet", exact: false }).click();
    await search.fill("nvidia/llama-3.1-nemotron-nano-omni");
    await search.press("Enter");
    await expect(modal.getByRole("button", { name: "nvidia/llama-3.1-nemotron-nano-omni", exact: false })).toBeVisible();

    // Save should close modal.
    await modal.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).not.toBeVisible();
  });

  test("the Ollama model picker lists the models the server actually has", async ({ page }) => {
    const modal = page.locator('[data-testid="settings-modal"]');
    await page.getByRole("button", { name: "Settings", exact: true }).click();

    // Ollama is the default provider; open its model picker.
    await modal.getByRole("button", { name: /llama3\.2/i }).click();
    const search = modal.locator('input[placeholder="Search models..."]').first();

    // A locally pulled model that no built-in list would contain.
    await search.fill("deepseek");
    await expect(modal.getByText("deepseek-v4.1-flash:1017-cloud")).toBeVisible();
  });

  test("fal model ids are free text, accept a pasted URL, and survive a save", async ({ page }) => {
    const modal = page.locator('[data-testid="settings-modal"]');
    await page.getByRole("button", { name: "Settings", exact: true }).click();

    // The fal section starts collapsed, so switch it on first.
    await modal.locator('[data-testid="fal-enabled"]').click();

    const field = modal.locator('[data-testid="fal-t2v-model"]');
    await expect(field).toBeVisible();
    // It is a text field, not a fixed list: any endpoint id is allowed.
    await expect(field).toHaveAttribute("list", "fal-t2v-model-options");

    // Paste a model page URL — the field keeps the id and drops the rest.
    await field.fill("https://fal.ai/models/fal-ai/veo3/fast/api");
    await field.blur();
    await expect(field).toHaveValue("fal-ai/veo3/fast");

    await modal.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).not.toBeVisible();

    // Reopening shows the custom id rather than resetting to the default.
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(modal.locator('[data-testid="fal-t2v-model"]')).toHaveValue("fal-ai/veo3/fast");
  });

  test("stickers library lists built-in shapes and places one on the overlay track", async ({ page }) => {
    await page.getByRole("button", { name: "Stickers", exact: true }).click();
    const library = page.locator('[data-testid="stickers-library"]');
    await expect(library).toBeVisible();
    await expect(library.locator('[data-testid="sticker-item"]')).toHaveCount(3);

    await library.locator('[data-testid="sticker-item"]').first().click();
    await expect(library.locator('[data-testid="sticker-status"]')).toContainText("Added Star sticker");

    // The sticker lands on the overlay track (v2) as a real clip.
    const overlayTrack = page.locator('[data-testid="timeline-track-v2-dropzone"]');
    await expect(overlayTrack.locator('[data-testid="timeline-clip"]')).toHaveCount(1);
    await expect(overlayTrack).toContainText("Star Sticker");
  });

  test("sticker colour swatch is selectable", async ({ page }) => {
    await page.getByRole("button", { name: "Stickers", exact: true }).click();
    const swatch = page.locator('[data-testid="sticker-color-ff6b6b"]');
    await swatch.click();
    await expect(swatch).toHaveClass(/border-white/);
  });

  test("templates library applies a multi-layer template at the playhead", async ({ page }) => {
    // Each template layer prompts for its text; supply a value so the clip is created.
    page.on("dialog", async (dialog) => {
      await dialog.accept("Test Layer");
    });

    await page.getByRole("button", { name: "Templates", exact: true }).click();
    const library = page.locator('[data-testid="templates-library"]');
    await expect(library).toBeVisible();
    await expect(library.locator('[data-testid="template-item"]')).not.toHaveCount(0);

    await library.locator('[data-testid="template-item"][data-template-id="name-strap"]').click();
    await expect(library.locator('[data-testid="template-status"]')).toContainText("Applied");

    const overlayTrack = page.locator('[data-testid="timeline-track-v2-dropzone"]');
    await expect(overlayTrack.locator('[data-testid="timeline-clip"]')).toHaveCount(2);
  });

  test("typing in the AI Director chat does not trigger playback shortcuts", async ({ page }) => {
    await page.getByRole("button", { name: "AI Director", exact: true }).click();
    const field = page.getByPlaceholder("Command the director...");
    await expect(field).toBeVisible();

    await field.click();
    await field.type("hello world and more");

    // Spaces typed into the chat must not toggle playback.
    await expect(field).toHaveValue("hello world and more");
    await expect(page.getByRole("button", { name: "Play", exact: true }).first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toHaveCount(0);
  });

  test("Ctrl+Z inside a text field edits text instead of undoing the project", async ({ page }) => {
    // Add a clip first so an accidental undo would be visible.
    await page.locator('[data-testid="media-import-button"]').click();
    const asset = page.locator('[data-testid="media-asset"]').first();
    const tracks = page.locator('[data-testid="tracks-area"]');
    await asset.dragTo(tracks);
    await expect(tracks.locator('[data-testid="timeline-clip"]')).toHaveCount(1);

    await page.getByRole("button", { name: "AI Director", exact: true }).click();
    const field = page.getByPlaceholder("Command the director...");
    await field.click();
    await field.type("draft text");
    await field.press("Control+z");

    // The project history is untouched.
    await expect(tracks.locator('[data-testid="timeline-clip"]')).toHaveCount(1);
  });

  test("keyboard shortcuts dialog lists bindings and rebinds them", async ({ page }) => {
    await page.locator('[data-testid="hotkeys-button"]').click();
    const dialog = page.locator('[data-testid="hotkeys-dialog"]');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Keyboard Shortcuts");
    await expect(page.locator('[data-testid="hotkey-row-split"]')).toBeVisible();
    await expect(page.locator('[data-testid="hotkey-row-undo"]')).toBeVisible();

    // Rebind "Split clip at playhead" to Ctrl+Alt+B.
    await page.locator('[data-testid="hotkey-edit-split"]').click();
    await expect(page.locator('[data-testid="hotkey-edit-split"]')).toContainText("Press keys");
    await page.keyboard.press("Control+Alt+B");
    await expect(page.locator('[data-testid="hotkey-edit-split"]')).toContainText("B");
    await expect(page.locator('[data-testid="hotkey-row-split"]')).toContainText("custom");

    // The binding persists across a reload.
    await page.locator('[data-testid="hotkeys-close"]').click();
    await page.reload();
    await page.waitForSelector('[data-testid="app-container"]');
    await page.locator('[data-testid="hotkeys-button"]').click();
    await expect(page.locator('[data-testid="hotkey-edit-split"]')).toContainText("B");

    // Reset it back to the default so other tests are unaffected.
    await page.locator('[data-testid="hotkeys-reset-all"]').click();
    await page.locator('[data-testid="hotkeys-close"]').click();
    await expect(page.locator('[data-testid="hotkeys-dialog"]')).not.toBeVisible();
  });

  test("rebinding to a taken combination shows a conflict error", async ({ page }) => {
    await page.locator('[data-testid="hotkeys-button"]').click();
    await page.locator('[data-testid="hotkey-edit-split"]').click();
    await page.keyboard.press("Control+z");
    await expect(page.locator('[data-testid="hotkey-error"]')).toContainText("already used");
    await page.keyboard.press("Escape");
    await page.locator('[data-testid="hotkeys-close"]').click();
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
    await expect(tracks).toContainText("sample.mp4");

    await page.locator('[data-testid="export-button"]').click();
    await expect(page.locator('[data-testid="export-dialog"]')).toBeVisible();
    await page.locator('[data-testid="export-dialog-close"]').click();
    await expect(page.locator('[data-testid="export-dialog"]')).not.toBeVisible();
  });
});
