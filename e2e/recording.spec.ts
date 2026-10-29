import { test, expect, type Page } from "@playwright/test";

async function openRecorder(page: Page) {
  await page.locator("header").getByRole("button", { name: "Record", exact: true }).click();
  const panel = page.locator('[data-testid="recording-panel"]');
  await expect(panel).toBeVisible();
  return panel;
}

test.describe("Recorder", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("offers screen, webcam and microphone modes with device pickers", async ({ page }) => {
    const panel = await openRecorder(page);

    await expect(panel.locator('[data-testid="record-mode-screen"]')).toHaveClass(/border-\[#3a7a9a\]/);
    await expect(panel.locator('[data-testid="record-mode-screen"]')).toBeVisible();
    await expect(panel.locator('[data-testid="record-mode-webcam"]')).toBeVisible();
    await expect(panel.locator('[data-testid="record-mode-audio"]')).toBeVisible();

    // Screen mode exposes an audio source picker with a loopback option.
    const source = panel.locator('[data-testid="record-audio-source"]');
    await expect(source).toBeVisible();
    await expect(source.locator("option")).toHaveCount(3);
    await expect(panel.locator('[data-testid="record-audio-device"]')).toBeVisible();
  });

  test("lets you pick which monitor to record", async ({ page }) => {
    const panel = await openRecorder(page);

    const displays = panel.locator('[data-testid="record-display"]');
    await expect(displays).toBeVisible();
    // Both monitors are offered, plus the whole desktop.
    await expect(displays.locator("option")).toHaveCount(3);
    await expect(displays).toContainText("All screens");
    await expect(displays).toContainText("Screen 1 — 1920×1080 (primary)");
    await expect(displays).toContainText("Screen 2 — 1440×900");

    await displays.selectOption("DISPLAY2");
    await expect(displays).toHaveValue("DISPLAY2");
  });

  test("system audio lists loopback devices, not just microphones", async ({ page }) => {
    const panel = await openRecorder(page);

    await panel.locator('[data-testid="record-audio-source"]').selectOption("system");

    // Only devices that carry the system output are offered...
    const device = panel.locator('[data-testid="record-audio-device"]');
    await expect(device.locator("option")).toHaveCount(2);
    await expect(device).toContainText("Stereo Mix (Realtek(R) Audio)");
    await expect(device).toContainText("CABLE Output (VB-Audio Virtual Cable)");
    // ...and one is selected automatically, so recording cannot fail on it.
    await expect(device).not.toHaveValue("");
    await expect(panel).toContainText("everything you hear is recorded");

    // Switching back to the microphone restores the full device list.
    await panel.locator('[data-testid="record-audio-source"]').selectOption("mic");
    await expect(device.locator("option")).toHaveCount(3);
  });

  test("records the screen and imports the capture onto the timeline", async ({ page }) => {
    const panel = await openRecorder(page);

    await panel.locator('[data-testid="record-start-stop"]').click();
    await expect(panel.locator('[data-testid="record-status"]')).toContainText("Screen recording");

    await panel.locator('[data-testid="record-start-stop"]').click();
    await expect(panel.locator('[data-testid="record-status"]')).toContainText("Added");

    // The capture is imported and placed on the video track.
    await page.locator("header").getByRole("button", { name: "Media", exact: true }).click();
    await expect(page.locator('[data-testid="media-bin"]')).toContainText(
      "clipper-recording.mp4",
    );
    await expect(
      page.locator('[data-testid="tracks-area"] [data-testid="timeline-clip"]'),
    ).toHaveCount(1);
  });

  test("webcam mode lists cameras and background removal choices", async ({ page }) => {
    const panel = await openRecorder(page);
    await panel.locator('[data-testid="record-mode-webcam"]').click();

    const camera = panel.locator('[data-testid="record-video-device"]');
    await expect(camera).toBeVisible();
    await expect(camera.locator("option")).toHaveCount(2);
    await expect(camera).toHaveValue("Integrated Camera");
    await expect(panel.locator('[data-testid="webcam-preview"]')).toBeAttached();

    const background = panel.locator('[data-testid="record-background"]');
    await expect(background.locator("option")).toHaveCount(4);
    await expect(background).toContainText("Live AI");
    await expect(background).toContainText("Green screen");
    await expect(background).toContainText("AI segmentation");
    await expect(panel.locator('[data-testid="record-resolution"]')).toBeVisible();
  });

  test("green-screen webcam recording keys the imported clip", async ({ page }) => {
    const panel = await openRecorder(page);
    await panel.locator('[data-testid="record-mode-webcam"]').click();
    await panel.locator('[data-testid="record-background"]').selectOption("green_screen");

    await panel.locator('[data-testid="record-start-stop"]').click();
    await expect(panel.locator('[data-testid="record-status"]')).toContainText("Webcam recording");

    await panel.locator('[data-testid="record-start-stop"]').click();
    await expect(panel.locator('[data-testid="record-status"]')).toContainText("green-screen key");
  });

  test("AI background removal runs after a webcam take", async ({ page }) => {
    const panel = await openRecorder(page);
    await panel.locator('[data-testid="record-mode-webcam"]').click();
    await panel.locator('[data-testid="record-background"]').selectOption("ai");

    await panel.locator('[data-testid="record-start-stop"]').click();
    await panel.locator('[data-testid="record-start-stop"]').click();

    await expect(panel.locator('[data-testid="record-status"]')).toContainText(
      "neural segmentation",
    );
  });

  test("microphone-only mode records audio without a video stream", async ({ page }) => {
    const panel = await openRecorder(page);
    await panel.locator('[data-testid="record-mode-audio"]').click();

    await expect(panel.locator('[data-testid="record-audio-device"]')).toBeVisible();
    await expect(panel.locator('[data-testid="record-video-device"]')).toHaveCount(0);
    await expect(panel.locator('[data-testid="record-output-path"]')).toHaveValue(/\.m4a$/);
  });

  test("live AI background removal reports status and falls back safely", async ({ page }) => {
    // Give the page a camera so the preview/matte pipeline can start.
    await page.addInitScript(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 240;
      const stream = canvas.captureStream(30);
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => stream,
          enumerateDevices: async () => [],
        },
      });
    });
    await page.reload();
    await page.waitForSelector('[data-testid="app-container"]');

    const panel = await openRecorder(page);
    await panel.locator('[data-testid="record-mode-webcam"]').click();
    await panel.locator('[data-testid="record-background"]').selectOption("live");

    // The matte canvas is the preview/recording surface for this mode.
    await expect(panel.locator('[data-testid="webcam-matte-canvas"]')).toBeAttached();

    // Live-only tuning controls.
    await expect(panel.locator('[data-testid="record-smoothing"]')).toBeVisible();
    await expect(panel.locator('[data-testid="record-lowlight"]')).toBeVisible();
    await panel.locator('[data-testid="record-smoothing"]').evaluate((input: HTMLInputElement) => {
      input.value = "60";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(panel.locator('[data-testid="record-smoothing"]')).toHaveValue("60");

    // Switching to the baked blurred background reveals its strength control.
    const backdrop = panel.locator('[data-testid="record-live-backdrop"]');
    await expect(backdrop).toHaveValue("green");
    await expect(panel.locator('[data-testid="record-blur-strength"]')).toHaveCount(0);
    await backdrop.selectOption("blur");
    await expect(panel.locator('[data-testid="record-blur-strength"]')).toBeVisible();
    await backdrop.selectOption("green");

    // The mocked model is invalid, so the app must say so and fall back rather
    // than leaving the user with a broken recorder.
    await expect(panel.locator('[data-testid="record-error"]')).toContainText(
      "Live background removal is unavailable",
    );
    await expect(panel.locator('[data-testid="record-background"]')).toHaveValue("ai");
  });

  test("records a plain webcam take when background removal is off", async ({ page }) => {
    const panel = await openRecorder(page);
    await panel.locator('[data-testid="record-mode-webcam"]').click();

    // Off is the default: the button says so and the background select is "none".
    await expect(panel.locator('[data-testid="record-background"]')).toHaveValue("none");
    const startStop = panel.locator('[data-testid="record-start-stop"]');
    await expect(startStop).toContainText("START WEBCAM RECORDING");

    // The live mode advertises itself differently, proving they are separate paths.
    await panel.locator('[data-testid="record-background"]').selectOption("live");
    await expect(startStop).toContainText("START WITH BACKGROUND REMOVAL");
    await panel.locator('[data-testid="record-background"]').selectOption("none");

    // Record: the normal webcam path (FFmpeg), with no keying applied on import.
    await startStop.click();
    await expect(panel.locator('[data-testid="record-status"]')).toContainText("Webcam recording");
    await startStop.click();

    const status = panel.locator('[data-testid="record-status"]');
    await expect(status).toContainText("Added");
    await expect(status).not.toContainText("green-screen key");
    await expect(status).not.toContainText("background removed");
    await expect(status).not.toContainText("live background removal");

    // The take still lands in the project.
    await page.locator("header").getByRole("button", { name: "Media", exact: true }).click();
    await expect(page.locator('[data-testid="media-bin"]')).toContainText("clipper-recording.mp4");
  });
});
