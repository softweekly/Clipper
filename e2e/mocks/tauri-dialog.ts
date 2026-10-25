// Mock implementation of @tauri-apps/plugin-dialog for Playwright E2E tests.

interface OpenOptions {
  multiple?: boolean;
  directory?: boolean;
  filters?: Array<{ name: string; extensions: string[] }>;
  defaultPath?: string;
}

interface SaveOptions {
  filters?: Array<{ name: string; extensions: string[] }>;
  defaultPath?: string;
}

export async function open(options?: OpenOptions): Promise<
  string | string[] | null
> {
  if (options?.directory) {
    return "C:\\\\Clipper\\\\Projects";
  }
  if (options?.multiple) {
    return ["C:\\\\Clipper\\\\media\\\\sample.mp4"];
  }
  return "C:\\\\Clipper\\\\media\\\\sample.mp4";
}

export async function save(options?: SaveOptions): Promise<string | null> {
  return options?.defaultPath ?? "C:\\\\Clipper\\\\export.mp4";
}
