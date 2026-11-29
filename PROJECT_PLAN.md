# Clipper Project Plan

**Objective:** Build a professional-grade non-linear video editor (NLE) mimicking the capabilities of Wondershare Filmora using open-source technologies.

## 🏗️ Architecture Blueprint

### 1. The Stack

- **Frontend**: React + TypeScript + Tailwind CSS (Tauri framework).
- **Backend**: Rust (Tauri Core).
- **Media Engine**: FFmpeg CLI wrapper.
- **AI Intelligence**:
  - **Speech-to-Text**: OpenAI Whisper via a discoverable `whisper-cli` binary.
  - **Vision**: MediaPipe selfie-segmentation via ONNX Runtime, with a chroma-key fallback.
  - **Director LLM**: Pluggable provider (Ollama or OpenAI-compatible endpoint) with structured JSON tool calling.
- **Rendering**: DOM/CSS layered preview; FFmpeg for final export.

### 2. Core Modules

#### A. Media Management (`MediaBin`)

- Asset indexing, proxy generation (low-res versions for editing), metadata extraction, and thumbnail generation.
- Drag-and-drop import from the OS file system directly into the bin.
- Source selection for the source preview viewer.

#### B. The Timeline (`NLECore`)

- A state-driven model for layers, clips, transitions, keyframes, and markers.
- Format: `project.json` → `Timeline` → `Track` → `Clip`.
- Supports multi-selection, grouping, snapping, locked/solo/mute/visible tracks, and speed ramps.
- Draggable playhead scrubbing across the ruler and track background.

#### C. Processing Pipeline (`RenderEngine`)

- **Input**: Source media paths and per-clip offsets/durations/speeds.
- **Filter Graph**: FFmpeg `filter_complex` for compositing, opacity, transform, blend modes, color filters, chroma key, transitions, and audio mixing.
- **Output**: Hardware-accelerated encoding (NVENC/AMF/QuickSync) with libx264 fallback and SRT caption burn-in.

#### D. AI Features (`AiBridge`)

- **Auto-Captions**: Audio → Whisper → SRT → Timeline.
- **BG Removal**: Frame → MediaPipe ONNX → mask, or chroma-key fallback.
- **AI Director**: LLM provider abstraction → structured tool calls → project edits, media generation, and export.
- **fal.ai Generation**: Text/image-to-video and text-to-image inside the Director, with secure credential storage.

#### E. Library Panels (`LibraryPanel`)

- Shared searchable, collapsible grid for Effects, Transitions, Titles, Audio, Filters, Stickers, and Templates.
- One-click application of presets to the selected timeline clip or playhead position.

## 📅 Development Milestones

### Phase 1: Foundation ✅

- [x] Tauri + React project scaffolding.
- [x] FFmpeg integration for metadata, trimming, thumbnails, playback, and export.
- [x] Basic Timeline UI with drag-and-drop, trim, move, split, delete, and playhead scrub.

### Phase 2: Processing Engine ✅

- [x] Filter graph for color filters, transform, opacity, blend modes, and multi-track compositing.
- [x] Real-time preview synchronization.
- [x] Export/render pipeline with hardware encoder auto-detection and background render queue.

### Phase 3: AI Integration ✅

- [x] Whisper bridge for automatic captions.
- [x] MediaPipe/ONNX segmentation and chroma-key fallback.
- [x] AI Director with selectable LLM provider and structured tool calling.
- [x] Selected-clip awareness for natural-language per-clip edits.
- [x] fal.ai video/image generation integrated into the Director.
- [x] AI provider picker with model search, custom model IDs, and localStorage persistence.

### Phase 4: UI Rework, Libraries, MCP, & Distribution ✅ / In Progress

- [x] Hardware acceleration (NVENC/AMF/QuickSync) for export.
- [x] Proxy video system for high-res files.
- [x] Track controls (lock, solo, mute, visible) and keyframe animation.
- [x] Consolidated Editor Toolbar with timeline actions and relocated per-asset AI/proxy/caption/remove-background/img2vid actions.
- [x] Dual-viewer mode with independent source and timeline transports.
- [x] Mixer toggle in the top header.
- [x] Library panels for Effects, Transitions, Titles, Audio, Filters, Stickers, and Templates.
- [x] Draggable playhead across the ruler and track background.
- [x] MCP server binary with stdio JSON-RPC transport and tool proxying.
- [x] E2E engine tests and E2E UI tests with Playwright.
- [x] CI pipeline, code signing, installer packaging, and release workflow.
- [ ] Richer MCP tool set: search transcripts, suggest cuts, auto-color, smart B-roll.
- [ ] Performance optimizations for 4K+ sources.
- [ ] Multi-project dashboard and template library.
- [ ] Real sticker/template asset generation or import.
