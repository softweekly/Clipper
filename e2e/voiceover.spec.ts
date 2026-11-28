import { test, expect } from "@playwright/test";

test.describe("Voiceovers and chat controls", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector('[data-testid="app-container"]');
  });

  test("the window title is just Clipper", async ({ page }) => {
    await expect(page).toHaveTitle("Clipper");
  });

  test("settings exposes the ElevenLabs voiceover section", async ({ page }) => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const modal = page.locator('[data-testid="settings-modal"]');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText("Voiceovers (ElevenLabs)");

    // The key field only appears once voiceovers are switched on.
    await expect(page.locator('[data-testid="elevenlabs-key-input"]')).toHaveCount(0);
    await page.locator('[data-testid="elevenlabs-toggle"]').click();
    await expect(page.locator('[data-testid="elevenlabs-key-input"]')).toBeVisible();
    await expect(page.locator('[data-testid="elevenlabs-voice-input"]')).toHaveValue("Rachel");

    // Voice names are explained, not just ids.
    await expect(modal).toContainText("Kevin");
  });

  test("voiceover panel is gated until ElevenLabs is enabled", async ({ page }) => {
    await page.locator("header").getByRole("button", { name: "Voiceover", exact: true }).click();
    const panel = page.locator('[data-testid="voiceover-panel"]');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("Enable it in Settings");

    // The call-to-action opens Settings.
    await page.locator('[data-testid="voiceover-open-settings"]').click();
    await expect(page.locator('[data-testid="settings-modal"]')).toBeVisible();
  });

  test("v4 is selectable and the panel explains inline direction tags", async ({ page }) => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const modal = page.locator('[data-testid="settings-modal"]');
    await page.locator('[data-testid="elevenlabs-toggle"]').click();

    // The account's v4 models are offered, marked for what they change.
    const modelSelect = modal.locator('select:has(option[value="eleven_v4"])');
    await expect(modelSelect.locator('option[value="eleven_v4_turbo"]')).toHaveCount(1);
    await modelSelect.selectOption("eleven_v4");
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(modal).not.toBeVisible();

    // Script direction is how style is expressed on v4, so say so where the script is typed.
    await page.locator("header").getByRole("button", { name: "Voiceover", exact: true }).click();
    const hint = page.locator('[data-testid="voiceover-direction-hint"]');
    await expect(hint).toContainText("[whispers]");
    await expect(hint).toContainText("no Style slider");
  });

  test("voice settings can come from the ElevenLabs account", async ({ page }) => {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator('[data-testid="elevenlabs-toggle"]').click();

    // The choice is explicit, and on by default (the website holds the truth).
    const toggle = page.locator('[data-testid="elevenlabs-use-account-settings-toggle"]');
    await expect(page.locator('[data-testid="elevenlabs-use-account-settings"]')).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.locator('[data-testid="settings-modal"]')).not.toBeVisible();

    // The panel says which settings a generation will use.
    await page.locator("header").getByRole("button", { name: "Voiceover", exact: true }).click();
    await expect(page.locator('[data-testid="voiceover-settings-source"]')).toContainText(
      "elevenlabs.io",
    );
  });

  test("generates a voiceover with a voice addressed by name", async ({ page }) => {
    // Enable ElevenLabs in Settings and save.
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator('[data-testid="elevenlabs-toggle"]').click();
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.locator('[data-testid="settings-modal"]')).not.toBeVisible();

    await page.locator("header").getByRole("button", { name: "Voiceover", exact: true }).click();
    const panel = page.locator('[data-testid="voiceover-panel"]');

    // Address the voice by common name, not a voice id.
    await panel.locator('[data-testid="voiceover-voice"]').fill("Kevin");
    await panel.locator('[data-testid="voiceover-script"]').fill("Welcome back to the channel.");

    const generate = panel.locator('[data-testid="voiceover-generate"]');
    await expect(generate).toBeEnabled();
    await generate.click();

    await expect(panel.locator('[data-testid="voiceover-status"]')).toContainText("Kevin");
    await expect(page.locator('[data-testid="voiceover-status"]')).toContainText("audio track");

    // The narration lands on the audio track as a real clip.
    const audioTrack = page.locator('[data-testid="timeline-track-a1-dropzone"]');
    await expect(audioTrack.locator('[data-testid="timeline-clip"]')).toHaveCount(1);
  });

  test("the prompt box grows with the text and Enter sends", async ({ page }) => {
    const input = page.locator('[data-testid="chat-input"]');
    // The chat is a docked panel and earlier tests may have left it open, in which
    // case clicking the toggle would close it.
    if (!(await input.isVisible())) {
      await page.getByRole("button", { name: "AI Director", exact: true }).click();
    }
    await expect(input).toBeVisible();

    const height = async () => (await input.boundingBox())?.height ?? 0;

    /**
     * Height after the box has stopped changing.
     *
     * Asserting `height > 0` is not enough: the box already has a height before
     * `fill` re-renders, so a naive read captures the *previous* value (and once
     * that was the ~140px cap, which made the growth assertion impossible).
     */
    const settledHeight = async (): Promise<number> => {
      let last = -1;
      await expect
        .poll(
          async () => {
            const current = await height();
            const settled = current > 0 && Math.abs(current - last) < 0.5;
            last = current;
            return settled;
          },
          { timeout: 5000 },
        )
        .toBe(true);
      return last;
    };

    // Baseline: an empty prompt is a single row.
    await input.fill("");
    await expect(input).toHaveValue("");
    const empty = await settledHeight();
    expect(empty).toBeGreaterThan(0);

    // A multi-line prompt is readable while writing it, not hidden in one row.
    await input.fill("Write a cold open for this clip\nsecond line\nthird line\nfourth line");
    await expect(input).toHaveValue(/fourth line/);
    expect(await settledHeight()).toBeGreaterThan(empty + 20);

    // Shift+Enter keeps writing; Enter sends and the box collapses again.
    await input.press("Shift+Enter");
    await input.pressSequentially("more text");
    await expect(input).toHaveValue(/more text/);
    await input.press("Enter");
    await expect(input).toHaveValue("");
  });

  test("chat has a New button that clears the conversation", async ({ page }) => {
    await page.getByRole("button", { name: "AI Director", exact: true }).click();
    const field = page.getByPlaceholder("Command the director...");
    await field.fill("hello there");
    await field.press("Enter");

    await expect(page.getByText("Hello", { exact: true })).toBeVisible();

    const newChat = page.locator('[data-testid="ai-new-chat"]');
    await expect(newChat).toBeEnabled();
    await newChat.click();

    await expect(page.getByText("Hello", { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Ready to direct/)).toBeVisible();
    await expect(newChat).toBeDisabled();
  });

  test("chat exposes a microphone button for dictation", async ({ page }) => {
    await page.getByRole("button", { name: "AI Director", exact: true }).click();
    const mic = page.locator('[data-testid="ai-mic"]');
    await expect(mic).toBeVisible();
    await expect(mic).toHaveAttribute("aria-label", "Talk to the director");
  });
});
