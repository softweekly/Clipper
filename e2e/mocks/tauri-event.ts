// Mock implementation of @tauri-apps/api/event for Playwright E2E tests.

export type UnlistenFn = () => void;

export function listen<T = unknown>(
  _event: string,
  _handler: (event: { event: string; payload: T }) => void,
): Promise<UnlistenFn> {
  return Promise.resolve(() => undefined);
}
