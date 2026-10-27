import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

const e2eMock = process.env.E2E_MOCK === 'true';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: false,
  },
  resolve: {
    alias: e2eMock
      ? {
          '@tauri-apps/api/core': path.resolve(__dirname, 'e2e/mocks/tauri-core.ts'),
          '@tauri-apps/api/event': path.resolve(__dirname, 'e2e/mocks/tauri-event.ts'),
          '@tauri-apps/plugin-dialog': path.resolve(__dirname, 'e2e/mocks/tauri-dialog.ts'),
          '@tauri-apps/api/webview': path.resolve(__dirname, 'e2e\\mocks\\tauri-webview.ts'),
        }
      : undefined,
  },
});
