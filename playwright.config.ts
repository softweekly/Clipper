import { defineConfig, devices } from "@playwright/test";

const useTauriDriver = process.env.TAURI_DRIVER_URL !== undefined;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  // Generous: the first navigation can wait on Vite compiling the app.
  timeout: 90 * 1000,
  expect: { timeout: 10 * 1000 },
  reporter: "list",
  use: {
    trace: "on-first-retry",
    headless: process.env.CI ? true : false,
    ...(useTauriDriver
      ? {
          browserName: "chromium",
          channel: undefined,
        }
      : {
          baseURL: "http://localhost:5175",
        }),
  },
  projects: [
    {
      name: "mock",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "tauri-driver",
      use: {
        browserName: "chromium",
        launchOptions: {
          args: [`--remote-debugging-port=${process.env.TAURI_DRIVER_URL?.split(":").pop() ?? "4445"}`],
        },
      },
    },
  ],
  webServer: useTauriDriver
    ? undefined
    : {
        command: "npm run dev -- --port 5175",
        env: { E2E_MOCK: "true" },
        url: "http://localhost:5175",
        reuseExistingServer: !process.env.CI,
        timeout: 120 * 1000,
      },
});
