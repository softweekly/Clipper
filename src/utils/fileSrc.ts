import { convertFileSrc } from "@tauri-apps/api/core";

/**
 * Resolve a local file path to a URL the WebView can load.
 *
 * Falls back to the raw path when the Tauri asset protocol is unavailable (for
 * example in the mocked browser environment used by the E2E suite).
 */
export function fileSrc(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  try {
    return convertFileSrc(path);
  } catch {
    return path;
  }
}
