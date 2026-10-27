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
    case "get_cached_thumbnails":
      return Promise.resolve([] as T);
    case "ensure_audio_proxy":
      return Promise.resolve("C:/mock/audio/sample.m4a" as T);
    case "generate_proxy":
      return Promise.resolve(undefined as T);
    case "sync_mcp_state":
      return Promise.resolve(undefined as T);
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
    case "set_ai_provider_config":
      return Promise.resolve(undefined as T);
    case "list_stickers":
      return Promise.resolve([
        { id: "builtin-star", name: "Star", path: "C:/mock/stickers/star.png", kind: "builtin", shape: "star", color: "#ffd23f" },
        { id: "builtin-heart", name: "Heart", path: "C:/mock/stickers/heart.png", kind: "builtin", shape: "heart", color: "#ff6b6b" },
        { id: "builtin-check", name: "Check", path: "C:/mock/stickers/check.png", kind: "builtin", shape: "check", color: "#4dd4ac" },
      ] as T);
    case "generate_sticker":
      return Promise.resolve("C:/mock/stickers/generated.png" as T);
    case "import_sticker_file":
      return Promise.resolve("C:/mock/stickers/custom-import.png" as T);
    case "delete_sticker_file":
      return Promise.resolve(undefined as T);
    case "store_ai_provider_api_key":
      return Promise.resolve(undefined as T);
    case "get_ai_provider_api_key_command":
      return Promise.resolve(null as T);
    default:
      return Promise.resolve(undefined as T);
  }
}

export function convertFileSrc(path: string): string {
  // Return a stable fake object URL so the preview can load something.
  return `mock://local/${encodeURIComponent(path)}`;
}

export function isTauri(): boolean {
  return window.__nativeDropMock === true;
}

declare global {
  interface Window {
    __nativeDropMock?: boolean;
    __dispatchNativeDrop?: (
      paths: string[],
      position: { x: number; y: number },
    ) => void;
  }
}
