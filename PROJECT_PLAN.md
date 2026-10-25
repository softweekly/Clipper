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

#### B. The Timeline (`NLECore`)

- A state-driven model for layers, clips, transitions, keyframes, and markers.
- Format: `project.json` → `Timeline` → `Track` → `Clip`.
- Supports multi-selection, grouping, snapping, locked/solo/mute/visible tracks, and speed ramps.

#### C. Processing Pipeline (`RenderEngine`)

- **Input**: Source media paths and per-clip offsets/durations/speeds.
- **Filter Graph**: FFmpeg `filter_complex` for compositing, opacity, transform, blend modes, color filters, chroma key, transitions, and audio mixing.
- **Output**: Hardware-accelerated encoding (NVENC/AMF/QuickSync) with libx264 fallback and SRT caption burn-in.

#### D. AI Features (`AiBridge`)

- **Auto-Captions**: Audio → Whisper → SRT → Timeline.
- **BG Removal**: Frame → MediaPipe ONNX → mask, or chroma-key fallback.
- **AI Director**: LLM provider abstraction → structured tool calls → project edits, media generation, and export.
- **fal.ai Generation**: Text/image-to-video and text-to-image inside the Director, with secure credential storage.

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

### Phase 4: Polish, MCP, & Distribution ✅ / In Progress

- [x] Hardware acceleration (NVENC/AMF/QuickSync) for export.
- [x] Proxy video system for high-res files.
- [x] Track controls (lock, solo, mute, visible) and keyframe animation.
- [x] MCP server binary with stdio JSON-RPC transport and tool proxying.
- [x] E2E engine tests and E2E UI tests with Playwright.
- [x] CI pipeline, code signing, installer packaging, and release workflow.
- [ ] Richer MCP tool set: search transcripts, suggest cuts, auto-color, smart B-roll.
- [ ] Performance optimizations for 4K+ sources.
- [ ] Multi-project dashboard and template library.
