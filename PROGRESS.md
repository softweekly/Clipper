> Last updated: after multi-track transitions, audio mixing, and LUT export
> Project: Clipper — a Filmora 15-inspired AI video editor (NLE)
> Stack: React + TypeScript + Tailwind CSS, Tauri, Rust, FFmpeg

---

## 🎯 Project Goal

Build a desktop non-linear video editor that closely resembles the look and workflow of Wondershare Filmora 15, with real media import/export, timeline playback, AI-assisted editing, and extensible tool integration via MCP.

---

## ✅ Completed Features

### UI / UX

- [x] Filmora 15-style layout
  - Global top bar with menu, resource tabs, AI Director toggle, settings, green Export button
  - Left **Project Media** panel with native import, search, thumbnail grid
  - Center preview area with Timeline/Source tabs, large video preview, transport controls
  - Full-width bottom timeline with icon toolbar, time ruler, red diamond playhead, track headers, filmstrip clips, trim handles
- [x] Dark theme using Tailwind CSS
- [x] Drag-and-drop clips between media bin and timeline tracks
- [x] Transport controls: play/pause, frame step forward/backward, loop toggle
- [x] Keyboard shortcuts: `Ctrl+Z` undo, `Ctrl+Y` redo, `Space` play/pause
- [x] Recent projects dropdown in the top bar

### Video Preview

- [x] Sync preview: playhead drives video seek and video time updates playhead
- [x] **Multi-layer compositing preview**: renders all active video-track clips as stacked layers with opacity, transform, blend mode, and filters
- [x] **Proxy-based preview quality switching** for large sources

### Timeline Editing

- [x] Multi-track timeline model (video, audio, caption tracks)
- [x] Add, move, and trim clips
- [x] Split clip at playhead
- [x] Delete clip under playhead
- [x] Clip effects applied in preview and export
- [x] Undo/redo history with bounded stack (max 50 states)
- [x] Timeline duration auto-recalculation on every edit

### Effects

- [x] Effects panel with 8 color/filter controls
  - blur, brightness, contrast, saturation, hue, grayscale, sepia, invert
- [x] CSS filter preview in `VideoPreview`
- [x] FFmpeg filter string translation during export
- [x] **Opacity, blend mode, transform controls** (X, Y, scale, rotation)
- [x] **LUT file path input** applied in FFmpeg export via `lut3d`

### Audio

- [x] Real audio waveform extraction via FFmpeg PCM decode
- [x] Canvas-based waveform rendering on audio tracks
- [x] Waveform caching service
- [x] **Real-time audio playback and mixing** using Web Audio API for all active audio/video clips
- [x] **Per-clip volume control** with UI slider

### Captions

- [x] AI caption generation via local Whisper CLI
- [x] Automatic `ggml-tiny.bin` model download with MD5 verification
- [x] Caption segments stored in project state
- [x] Caption track in timeline
- [x] Caption overlay in video preview
- [x] SRT burn-in during export via FFmpeg `subtitles` filter

### Transitions

- [x] Transition type model: `dissolve`, `fade_to_black`, `fade_from_black`, `wipe_right`
- [x] Timeline transition handles between adjacent clips
- [x] Transition-aware export segmentation
- [x] FFmpeg `xfade` + `acrossfade` rendering
- [x] **Multi-track transition compositing**: transitions on one video track are rendered as a layer within multi-track composited segments
- [x] **Advanced transitions UI**: 21 transition types, type/duration editor panel, per-transition duration slider clamped to adjacent clip lengths

### Export

- [x] **Export settings dialog** with output path picker, preset/codec/bitrate selection, render progress bar, and cancel button
- [x] **Background render queue**: exports are queued and processed sequentially without blocking the UI; live progress, cancel, and clear-completed in a side panel
- [x] Full timeline export to MP4
- [x] Per-segment rendering + concat demuxer
- [x] **Multi-track compositing**: interval-based layered rendering with opacity, transform, blend mode, and per-clip filters via FFmpeg `filter_complex`
- [x] Consistent resolution, frame rate, and pixel format
- [x] Hardware encoder auto-detection (NVENC / AMF / QuickSync) with libx264 fallback
- [x] SRT caption burn-in
- [x] Transition rendering
- [x] **3D LUT color grading export** via `lut3d`
- [x] **Cancelable export** via shared atomic flag and `cancel_export` command

### Recording

- [x] Screen recording via `ffmpeg -f gdigrab`
- [x] Optional microphone capture
- [x] Graceful stop via stdin `q`

### Project Management

- [x] Project save/load via Tauri dialog
- [x] `.clipper` project file format (JSON)
- [x] Recent projects list in localStorage
- [x] 60-second autosave when project has content

### AI / MCP

- [x] AI Director chat panel using local Ollama
- [x] Ollama system prompt with project-context tools
- [x] **Structured function calling**: Ollama responses conform to a JSON schema with `thought`, `response`, and `tool_calls`; the frontend executes tool calls and reports results
- [x] In-app `mcp_invoke_tool` Tauri command for `add_asset`, `add_clip`, `export_video`
- [x] Standalone stdio MCP server binary (`mcp_server`)
  - JSON-RPC transport
  - Implements `initialize`, `tools/list`, `tools/call`
  - Tools: `get_media_metadata`, `add_asset`, `add_clip`, `export_video`, `generate_captions`

### Proxy & Performance

- [x] Proxy media generation for high-res sources (540p edit proxies)
- [x] Hardware encoder detection and selection
- [x] **Preview quality selector** (Full / 1/2 / 1/4) that uses proxy files when available
- [x] **Hardware-accelerated preview hints**: `decode="async"`, `will-change`, and CSS compositing for multi-layer previews

### Testing

- [x] Jest + ts-jest + jsdom frontend test suite
- [x] Tests for timeline math, playhead state, undo/redo, clip splitting
- [x] **Rust E2E engine tests**: synthetic import-to-export pipeline verifying transitions and multi-track compositing
- [x] `cargo clippy` and `cargo test` passing
- [x] `npm run build` passing
- [x] Smoke test script for external dependencies

---

## 🚧 In Progress / Partially Complete

> **Advanced transitions** — 21 transition types with per-transition duration control is now complete.
> **ONNX / MediaPipe human segmentation** — real ONNX model download + per-frame alpha matte pipeline is implemented; chroma-key fallback remains if the model download or inference fails.
> **AI Director robustness** — Ollama tool parsing now uses structured JSON output with a typed `thought/response/tool_calls` schema, replacing fragile markdown code-block regex parsing.

- [ ] **Audio waveforms** — real extraction works, but PCM-based decode can be slow on long files; needs progress indication

---

## 📋 Backlog (Not Yet Started)

### Editing

- [ ] Multi-select and bulk operations on clips
- [ ] Ripple delete / insert edits
- [x] **Clip grouping**: Ctrl/Cmd+click and Shift+click multi-selection, group/ungroup toolbar buttons, grouped clips move together
- [ ] Keyframe animation for effects and transforms
- [x] **Speed ramping / time remapping**: per-clip speed control (0.125×–8×) with playback-rate preview and FFmpeg `setpts`/`atempo` export
- [x] **Magnetic snapping**: clips and trim edges snap to playhead, clip boundaries, and timeline zero with a visual indicator
- [ ] Track locking / solo / mute

### Effects & Compositing

- [ ] Full filter graph editor (node-based or stacked filters)
- [ ] Motion graphics / titles generator
- [ ] Sticker / overlay library
- [x] **Green-screen chroma-key UI**: color picker, similarity/blend sliders, enable toggle; real-time canvas preview; FFmpeg `chromakey` export
- [ ] Full AI segmentation preview (per-frame ONNX inference in preview)
- [ ] LUT / color grading wheels

### Audio

- [x] Per-clip volume slider
- [x] **Volume keyframes / automation** with linear/hold interpolation; preview via Web Audio `GainNode`; export via FFmpeg volume expression
- [x] **Audio effects**: loudness normalization (`loudnorm`) and noise reduction (`afftdn`)
- [ ] Volume keyframes editor with curve visualization
- [ ] EQ / audio filters beyond normalize/noise reduction
- [ ] Voiceover recording directly into timeline

### Export & Rendering

- [x] Export settings dialog (output path, codec, bitrate, resolution presets)
- [x] Render progress with cancel
- [x] **Render queue / background export**: queue multiple jobs, process sequentially, view progress and cancel from a dedicated panel
- [ ] Batch export presets
- [ ] True GPU-driven preview rendering (WebGL/Canvas frame-accurate decoder)

### Project & Assets

- [ ] Asset management: relink missing files, duplicate detection
- [ ] Project templates and intro/outro libraries
- [ ] Multi-project dashboard
- [ ] Cloud / backup integration

### MCP / AI

- [x] fal.ai video generation in AI Director — text-to-video and image-to-video generation, user-supplied API key stored in OS credential manager, prompt enhancement toggle, model/duration settings, and auto-import of generated clips to the timeline.
- [x] fal.ai image generation, generation progress events, cost confirmation before generation, and fal tools exposed through the MCP bridge/standalone server.
- [x] Image-to-video from the Media Bin — hover button on image assets generates a video via fal.ai using the preferred image-to-video model, prompts the user for an animation description, and imports the result into the media bin.
- [x] AI Director selected-clip awareness — `selectedClipId` is passed to `AiChat`, included in the Ollama context, and used by `adjust_selected_clip`/`add_keyframe` tools so commands like 'shorten this by one second', 'add a zoom here', or 'lower the volume' apply to the currently selected timeline clip.
- [x] Configurable AI provider in AI Director — Ollama (default) or any OpenAI-compatible endpoint (OpenAI, Groq, OpenRouter, local vLLM, etc.) with per-provider base URL, model, and secure API-key storage.
- [ ] Richer MCP tool set: search transcripts, suggest cuts, auto-color, smart B-roll
- [ ] MCP resource support for returning project state
- [ ] Streaming tool responses and progress
- [ ] Automatic project state synchronization between app and MCP server

### Quality & DevEx

- [x] E2E engine tests for import-to-export pipeline
- [x] AI Director structured response parsing tests
- [x] E2E UI tests with Playwright / Tauri driver — mock-mode Playwright suite covering app launch, media import, track controls, playhead, and export dialog; Tauri driver project configured for native app automation.
- [ ] Rust unit tests for media engine functions
- [x] CI pipeline for build, test, and clippy — GitHub Actions workflow with frontend build/test, Rust clippy/test, MCP server binary build, and E2E UI tests.
- [x] Code signing and installer packaging — Tauri bundle targets (NSIS/MSI), Windows PFX signing script, GitHub Actions release workflow, and `PACKAGING.md` documentation.

---

## 🐛 Known Issues / Limitations

1. **Whisper binary not bundled** — The app downloads the model but requires the user to install `whisper-cli` / `whisper-main` and add it to PATH. UI alerts on failure.
2. **Background removal fallback** — Uses green-screen chroma key unless a real ONNX MediaPipe model URL is configured.
3. **Export path is no longer hardcoded** — The export dialog lets users choose the output file, preset, codec, and bitrate.
4. **Audio playback duplication** — Audio mixing creates separate hidden media elements, duplicating decode for video clips. Acceptable for basic mixing but not optimal for 4K+ sources.
5. **MCP server state is isolated** — The standalone `mcp_server` maintains its own in-memory project state and does not sync with the running Tauri app.

---

## 📊 Test & Build Status

| Command | Status |
|---|---|
| `npm run build` | ✅ Passing |
| `npm test` | ✅ 11 tests passing |
| `cargo check` | ✅ Passing |
| `cargo clippy --all-targets --all-features` | ✅ Passing |
| `cargo test` | ✅ Passing |
| `cargo build --bin mcp_server` | ✅ Passing |

---

## 🗂️ Key Files

| Area | Path |
|---|---|
| UI entry | `src/App.tsx` |
| Timeline | `src/components/FilmoraTimeline.tsx` |
| Media bin | `src/components/MediaBin.tsx` |
| Preview | `src/components/VideoPreview.tsx` |
| Effects | `src/components/EffectsPanel.tsx` |
| Audio mixer | `src/components/AudioMixer.tsx` |
| Audio waveforms | `src/components/AudioWaveform.tsx`, `src/services/waveforms.ts` |
| Export dialog | `src/components/ExportDialog.tsx` |
| Render queue | `src/components/RenderQueuePanel.tsx`, `src/store/renderQueueStore.ts` |
| AI Director parsing | `src/utils/aiDirector.ts` |
| State store | `src/store/projectStore.ts` |
| API | `src/services/api.ts`, `src/services/projectService.ts` |
| Rust media engine | `src-tauri/src/media_engine.rs` |
| Rust AI engine | `src-tauri/src/ai_engine.rs` |
| Rust Ollama client | `src-tauri/src/ollama_client.rs` |
| Rust segmentation | `src-tauri/src/segmentation_engine.rs` |
| Rust MCP server | `src-tauri/src/bin/mcp_server.rs` |
| Tauri main | `src-tauri/src/main.rs` |
| Types | `src/types/project.ts` |
| Tests | `tests/projectStore.test.ts`, `tests/mediaEngine.test.ts` |
| Docs | `SUMMARY.md`, `TESTING.md`, `PROJECT_PLAN.md`, `PROGRESS.md` |

---

## 🏁 Next Recommended Milestones

1. [x] **Keyframe animation for effects and transforms** — generic `Keyframe` model, keyframe editor UI for opacity, transform, and color effects; real-time preview interpolation; per-interval FFmpeg export filters for opacity, transform, and effects.
2. [x] **CI pipeline** — GitHub Actions workflow for frontend build/test, Rust clippy, Rust tests, and MCP server binary build.
3. [x] **Batch export presets** — built-in presets (YouTube, Reel, Web, ProRes), custom preset save/delete, preset grid in ExportDialog.
4. [x] **Track locking / solo / mute** — per-track lock (prevents edits), solo/mute (audio preview), visible/hide (video preview).
