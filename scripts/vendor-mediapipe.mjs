// Copies the MediaPipe vision runtime into `public/` so the app can load it
// offline. Only the SIMD build is vendored (WebView2/Chromium supports it);
// browsers without SIMD fall back to the post-record segmentation path.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const target = join(root, "public", "mediapipe");

const files = ["vision_wasm_internal.js", "vision_wasm_internal.wasm"];

if (!existsSync(source)) {
  console.warn("[mediapipe] runtime not installed yet — skipping vendor step");
  process.exit(0);
}

mkdirSync(target, { recursive: true });
for (const file of files) {
  const from = join(source, file);
  if (!existsSync(from)) {
    console.warn(`[mediapipe] missing ${file} — skipping`);
    continue;
  }
  copyFileSync(from, join(target, file));
}
console.log(`[mediapipe] vendored ${files.length} file(s) into public/mediapipe`);
