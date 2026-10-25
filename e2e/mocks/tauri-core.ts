// Mock implementation of @tauri-apps/api/core for Playwright E2E tests.

export function invoke<T = unknown>(cmd: string, _args?: Record<string, string | number | boolean | undefined>): Promise<T> {
  switch (cmd) {
    case "get_media_metadata":
      return Promise.resolve({
        duration: 10,
        width: 1920,
        height: 1080,
        fps: 30,
      } as T);
    case "extract_thumbnails":
      return Promise.resolve([] as T);
    case "extract_waveform":
      return Promise.resolve({ samples: Array.from({ length: 200 }, () => Math.random()) } as T);
    case "detect_hw_encoders":
      return Promise.resolve(["libx264"] as T);
    case "check_whisper_status":
      return Promise.resolve({ available: false, missing: ["whisper-cli"] } as T);
    case "chat_with_ai":
      return Promise.resolve({
        thought: "test",
        response: "Hello",
        tool_calls: [],
      } as T);
    case "save_project":
      return Promise.resolve(undefined as T);
    case "mcp_invoke_tool":
      return Promise.resolve({ success: true } as T);
    default:
      return Promise.resolve(undefined as T);
  }
}

export function convertFileSrc(path: string): string {
  // Return a stable fake object URL so the preview can load something.
  return `mock://local/${encodeURIComponent(path)}`;
}
