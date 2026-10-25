# Clipper Testing & Verification Guide

This document outlines the testing strategy and verification procedures for **Clipper**. Because Clipper is a hybrid application involving a React frontend, a Rust backend, and external binaries (FFmpeg, Ollama), it requires a multi-layered testing approach.

## 🧪 Testing Layers

### 1. Environment Smoke Tests

**Goal:** Verify that the external dependencies required for the app to function are installed and accessible.

- **Tool**: `Clipper/scripts/smoke_test.sh`
- **What it checks**:
  - **FFmpeg**: Presence of `ffmpeg` and `ffprobe` in the system PATH.
  - **Ollama**: Connectivity to the Ollama API (`/api/tags`).
  - **Rust**: Availability of the `cargo` build tool.
- **How to run**:

  ```bash
  chmod +x Clipper/scripts/smoke_test.sh
  ./Clipper/scripts/smoke_test.sh
  ```

### 2. Frontend Unit Tests

**Goal:** Ensure the mathematical and structural integrity of the project state.

- **Tool**: Jest + ts-jest + jsdom
- **What it checks**:
  - **Timeline Math**: Verifies that adding/moving/trimming clips updates the project duration correctly.
  - **Split Logic**: Verifies that splitting a clip at the playhead creates two clips with correct durations and offsets.
  - **Boundary Checks**: Ensures clips cannot have negative start times or zero duration.
  - **Playhead State**: Confirms functional updates of the playhead position.
  - **History**: Confirms undo/redo and truncation of redo history on new actions.
- **How to run**:

  ```bash
  cd Clipper
  npm test
  ```

### 3. AI Director Response Parsing Tests

**Goal:** Ensure the AI Director's structured function-calling responses are parsed reliably.

- **Tool**: Jest + TypeScript
- **What it checks**:
  - Valid `thought/response/tool_calls` JSON is parsed correctly.
  - Empty `tool_calls` arrays are accepted.
  - Malformed JSON, missing `tool_calls`, and invalid tool-call entries are rejected gracefully.
- **How to run**:

  ```bash
  cd Clipper
  npm test
  ```

### 4. AI Integration & MCP Tests

**Goal:** Verify that the AI Director and standalone MCP server communicate with the media engine.

- **Mechanism**: Contract testing within `mcp_commands.rs`, `AiChat.tsx`, and `src/bin/mcp_server.rs`.
- **What it checks**:
  - **Structured function calling**: AI Director responses conform to a JSON schema with `thought`, `response`, and `tool_calls`.
  - **Error Recovery**: Verifies that the system handles "missing asset" or "invalid path" errors gracefully without crashing.
  - **Provider switching**: Settings save and load Ollama vs OpenAI-compatible provider configurations, including base URL, model, and secure API-key storage.
  - **Selected-clip awareness**: `selectedClipId` is included in the project context so the AI Director can resolve "this clip" / "here" requests into `adjust_selected_clip` tool calls.
  - **Adjust clip parsing**: `parseDirectorResponse` correctly parses `adjust_selected_clip` and `add_keyframe` tool calls.
  - **MCP Bridge**: Confirms that `mcp_invoke_tool` routes `add_asset`, `add_clip`, and `export_video` correctly.
  - **Standalone MCP Server**: Confirms the `mcp_server` binary builds and responds to `initialize`, `tools/list`, and `tools/call` JSON-RPC messages.
  - **MCP State Sync**: When the Tauri app is running, the standalone `mcp_server` proxies tool requests to the live app via a local TCP bridge.
  - **Whisper**: Confirms `check_whisper_status` and `download_model` commands are registered.
- **How to run MCP server**:

  ```bash
  cd Clipper/src-tauri
  cargo build --bin mcp_server
  cargo run --bin mcp_server
  # Then send JSON-RPC messages via stdin, e.g.:
  {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
  {"jsonrpc":"2.0","id":2,"method":"tools/list"}
  {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_media_metadata","arguments":{"path":"/path/to/video.mp4"}}}
  ```

### 5. fal.ai Video Generation Tests

**Goal:** Verify fal.ai integration components without requiring live API calls.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Default fal models | `cargo test --lib fal_client` | `default_fal_models()` returns non-empty id/name pairs |
| Image-to-data URL | `cargo test --lib fal_client` | `FalClient::image_to_data_url` encodes a PNG as a `data:image/png;base64,...` URI |
| API key storage | Run app + manual | Storing and retrieving the fal key via Settings reads/writes the OS credential manager |
| End-to-end video generation | Manual | With a valid fal key, asking the AI Director to generate a video clip produces a downloaded video asset placed on the timeline |
| End-to-end image generation | Manual | With a valid fal key, asking the AI Director to generate an image imports it into the media bin |
| Image-to-video from Media Bin | Manual | With a valid fal key, clicking the image-to-video button on an image asset produces a video asset in the media bin |
| Cost confirmation | Manual | Before any fal generation, a confirmation dialog warns that credits will be consumed |
| Progress events | Manual | While generation is running, status messages (Queued, Status, Downloading) appear in the AI Director chat |

### 6. End-to-End (E2E) Engine Tests

**Goal:** Validate the complete import-to-export pipeline using real FFmpeg invocations and synthetic test media.

- **Tool**: Rust integration tests in `src-tauri/tests/export_golden.rs`
- **What it checks**:
  - **Transition export**: Two synthetic videos are rendered with a dissolve transition via `MediaEngine::render_timeline`.
  - **Multi-track compositing**: Two synthetic videos are composited as layers with opacity, and the output is verified to exist and be non-empty.
- **How to run**:

  ```bash
  cd Clipper/src-tauri
  cargo test --test export_golden
  ```

### 7. Selection and Grouping Tests

**Goal:** Verify multi-selection and clip grouping behavior.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Group selected clips | `npm test -- tests/projectStore.test.ts` | `groupSelected` assigns the same `groupId` to selected clips |
| Move group | `npm test -- tests/projectStore.test.ts` | Moving one grouped clip moves all clips in the group by the same delta |
| Ungroup | `npm test -- tests/projectStore.test.ts` | `ungroup` removes `groupId` from all clips in the group |
| Split grouped clip | `npm test -- tests/projectStore.test.ts` | Splitting a grouped clip removes `groupId` from both resulting clips |

### 8. Speed / Time Remapping Tests

**Goal:** Verify per-clip speed control and split behavior.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Update clip speed | `npm test -- tests/projectStore.test.ts` | `updateClipSpeed` stores the new speed and clamps to [0.125, 8] |
| Speed affects split offset | `npm test -- tests/projectStore.test.ts` | Splitting a 2× sped clip advances the right clip's `offset` by twice the split distance |
| Speed export | `cargo test --test export_golden` + manual | FFmpeg `setpts`/`atempo` produce the expected output duration |

### 9. Volume Keyframes & Audio Effects Tests

**Goal:** Verify clip volume automation and audio filter state.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Volume keyframes state | `npm test -- tests/projectStore.test.ts` | `setClipKeyframe` / `removeClipKeyframe` add and remove volume automation points |
| Fade presets | `npm test -- tests/projectStore.test.ts` | `applyClipAudioPreset("fadeIn")` creates 0 → volume keyframes |
| Normalize filter | `npm test -- tests/projectStore.test.ts` | `applyClipAudioPreset("normalize")` adds an `audio-normalize` effect to the clip |

### 10. Export Presets Tests

**Goal:** Verify built-in and custom export presets.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Built-in presets | `npm test -- tests/exportPresetsStore.test.ts` | `getAllPresets()` includes YouTube, Reel, Web, and ProRes presets |
| Save custom preset | `npm test -- tests/exportPresetsStore.test.ts` | `addCustomPreset` returns the new preset id and it appears in `getAllPresets()` |
| Remove custom preset | `npm test -- tests/exportPresetsStore.test.ts` | `removeCustomPreset` removes the preset from the list |

### 11. Keyframe Animation Tests

**Goal:** Verify keyframe evaluation, preview, and export.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Keyframe interpolation | `npm test -- tests/keyframes.test.ts` | `evaluateKeyframes` clamps to first/last keyframe, linearly interpolates, and honors hold interpolation |
| Opacity keyframe export | `cargo test --all-targets` | `export_opacity_keyframes` renders a non-empty video with animated alpha |

### 12. Track Lock / Solo / Mute Tests

**Goal:** Verify per-track state controls.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Track state updates | `npm test -- tests/projectStore.test.ts` | `setTrackLocked`, `setTrackVisible`, `setTrackMuted`, `setTrackSolo` update the matching track flags |
| Defaults on load | `npm test -- tests/projectStore.test.ts` | `loadProject` applies default `visible/locked/muted/solo` to tracks that lack them |

### 13. E2E UI Tests (Playwright)

**Goal:** Exercise the full React UI in a real browser with mocked Tauri APIs.

- **Tool**: Playwright + Chromium
- **Mode**: Mock Tauri driver — the Vite dev server aliases `@tauri-apps/api/core`, `@tauri-apps/api/event`, and `@tauri-apps/plugin-dialog` to mock implementations so the app can run without the Rust backend.
- **Tauri driver mode**: Set `TAURI_DRIVER_URL` and run the `tauri-driver` project for full native app automation.
- **What it checks**:
  - App launches and renders main regions (media bin, timeline, tracks, ruler).
  - Media import adds an asset to the media bin.
  - Track lock/solo/visible buttons toggle their visual states.
  - Clicking the timeline ruler updates the playhead.
  - Export button opens the export dialog after a clip is added to the timeline.
- **How to run**:

  ```bash
  cd Clipper
  npm run e2e:install   # one-time browser install
  npm run e2e           # headless mock-mode suite
  npm run e2e:headed    # visible browser for debugging
  npm run e2e:tauri     # when running against tauri-driver
  ```

### 14. End-to-End (E2E) Manual Verification

**Goal:** Validate the complete user journey from import to export.

**The "Golden Path" Test Suite:**

| Step | Action | Expected Result |
| :--- | :--- | :--- |
| **1** | Import a video file | Duration and resolution appear in Media Bin |
| **2** | Drag clip to Timeline | Clip appears as a block at the correct X position |
| **3** | Drag clip near another clip boundary or playhead | Clip snaps and a green indicator line appears |
| **4** | Trim clip edge near a snap target | Edge snaps to the target time |
| **5** | Trim clip edge or click Split | Clip width changes; project duration updates |
| **6** | Move playhead | `VideoPreview` seeks to the correct frame |
| **7** | Change clip speed in EffectsPanel | Video/audio playback rate changes; export duration stays the same while source time is stretched/compressed |
| **8** | Prompt AI Director | AI executes a tool (e.g., `add_clip`) and project updates |
| **9** | Select a clip and ask the AI Director to 'shorten this by one second at the beginning' | The selected clip is trimmed from the start by 1 second |
| **10** | Select a clip and ask the AI Director to 'add a zoom here' | Scale keyframes are added to the selected clip |
| **11** | Select a clip and ask the AI Director to 'lower the volume' | The selected clip's volume is reduced |
| **12** | Enable fal.ai and ask the AI Director to generate a video clip | A generated video appears in the media bin and on the timeline |
| **13** | Ask the AI Director to generate a still image | A generated image is imported into the media bin |
| **14** | Click **Generate video from image** on an image asset in the Media Bin | A generated video is imported into the media bin |
| **15** | Confirm the cost dialog before fal generation | Generation proceeds only after user confirms |
| **16** | Watch generation progress | Status messages update in the AI Director panel while polling |
| **17** | Add effects / captions | Preview and export reflect the changes |
| **18** | Enable Chroma Key in EffectsPanel | Canvas preview masks the selected key color in real time |
| **19** | Adjust key color / similarity | Preview updates immediately; export uses FFmpeg `chromakey` |
| **20** | Add volume keyframes | `EffectsPanel` shows keyframes; audio playback follows automation |
| **21** | Enable noise reduction / normalize | Export applies the audio filters via FFmpeg |
| **22** | Select an export preset in ExportDialog | Resolution, codec, and bitrate update to match the preset |
| **23** | Save a custom export preset | Preset appears in the preset grid and persists across sessions |
| **24** | Lock a track | Lock icon highlights; clips on that track cannot be moved, trimmed, split, or deleted |
| **25** | Mute / solo a track | Audio mixer honors mute/solo state; soloing one track mutes all non-soloed audio tracks |
| **26** | Hide a video track | `VideoPreview` no longer renders clips from the hidden track |
| **27** | Add keyframes to opacity/transform/effects | `KeyframesEditor` records keyframes; `VideoPreview` interpolates them in real time |
| **28** | Render a clip with keyframes | Exported video reflects animated opacity, transform, and effects via FFmpeg |
| **29** | Open Export dialog and queue an export | Job appears in the Render Queue panel and processes in the background |
| **30** | Continue editing while rendering | UI stays responsive and queue shows live progress |
| **31** | Open exported file | A final `.mp4` is generated via FFmpeg with captions burned in |

## 🛠️ Troubleshooting Common Failures

| Failure | Cause | Fix |
| :--- | :--- | :--- |
| `ffprobe failed` | FFmpeg not in PATH | Install FFmpeg and add `/bin` to system environment variables. |
| `Ollama API error` | Server not running | Run `ollama serve` or check `OLLAMA_HOST` configuration. |
| `Whisper binary not found` | `whisper-cli` not in PATH | Install whisper.cpp CLI and add it to PATH, or copy it to the Clipper cache dir. |
| `Tauri panic` | Port conflict | Ensure no other process is using the Tauri dev port. |
| `Clip not found` | State mismatch | Restart the app to reset the `ProjectManager` state. |
