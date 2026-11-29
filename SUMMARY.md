# Clipper - Project Summary

## 🌟 Overview

**Clipper** is an open-source Non-Linear Editor (NLE) inspired by Wondershare Filmora. It combines a modern React/TypeScript/Tailwind frontend, a Tauri + Rust native backend, and FFmpeg-based media processing. AI-driven automation is available through the in-app AI Director chat and the Model Context Protocol (MCP) server.

## 🆕 Recently added

- **Phase 3 · P2** — **beat matching**: `beat_match` detects a music track's grid, matches every
  cut to a beat (monotone DP, bounded movement, stronger beats break ties) and returns a
  proposal table; `apply` trims and re-closes the track as one undoable change, reporting the
  cuts it cannot reach instead of forcing them.
- **Round 2 · Sprint D (follow-ups)** — `critique_cut` can now **see** its own review (auto
  contact sheets for the head/middle/tail clips, attached to the findings) and the rubric scores
  **pacing** against the plan using the measured curve and the biggest planned-vs-measured deltas.
- **Round 2 · Sprint D** — **taste learning**: the edit log's "user undid a Director edit"
  records are clustered into repeated patterns (trim direction, speed, transitions, splits,
  colour, graphics…) and proposed as memory candidates with evidence and confidence, accepted or
  dismissed in the Director Memory dialog (with a "Learn from my edits" opt-out).
- **Round 2 · Sprint C** — **pacing plans**: `generate_pacing_plan` stores an intensity arc on
  the project, `computeIntensity` measures the real curve from cut density / shot length /
  transitions, and the timeline map draws both (solid measured, dashed planned).
- **Round 2 · Sprint C** — the Director now **reviews its own cut**: `critique_cut` returns a
  readiness score and findings (story, picture, audio, captions, consistency) with evidence and
  *executable* fix steps, rendered as a review card with per-finding Apply/Dismiss. Under it sits
  **edit telemetry**: every mutating action is logged with actor (user/director), tool, affected
  clips and gesture, and undo records which edit it reversed — the substrate for taste learning.
- **Round 2 · Sprint B** — the Director can now **look at the footage**: `capture_frame`,
  `contact_sheet` (numbered grid, composed in Rust) and `probe_clip_frames` (a clip's trimmed
  source range) return image artifacts, and one bounded follow-up model turn lets a
  vision-capable model react to what it captured. `get_timeline_map` renders the cut as a
  clickable band chart in the chat. Model capability is detected from the model id.
- **Round 2 · Sprint A** — a playable **draft preview** (`render_preview`) rendered through the
  export pipeline at draft quality and cached by render signature; a **document-style transcript
  editor** (`apply_transcript_edit`, one call / one undo) with a staged-cut-move-duplicate UI; and a
  **chat artifact layer** (image / video / table / SVG / timeline-map) so tool results render as
  media instead of text.

- **Audit Phases 1–3** — VFR conformity, crash-recovery snapshots, ripple/roll/slip/slide
  trimming, LUFS presets, a keyframe curve editor with exact bezier export, `.cube` LUTs with
  four bundled looks, live scopes, SRT/VTT captions, eased speed ramps, per-sentence transcript
  deletion, auto-reframe with subject tracking, one-click color match, local upscaling, and
  transcript translation/dubbing.
- **Tool catalog** — 83 MCP tools (added `beat_match`).

- **Timeline usability** — adaptive time ruler, **+V / +A** track creation in the ruler corner,
  delete a track *with its clips* (undoable), drag clips across same-kind tracks, resizable
  panels, and **waveforms on every track** (video included, sliced to the trimmed range).
- **Recording hardening** — per-monitor capture, system audio through a detected loopback device,
  crash-safe Matroska capture remuxed to MP4, FFmpeg's log kept, and no more silently imported
  blank takes.
- **ElevenLabs v4 / v4 Turbo** — verified model ids, `style` correctly omitted on v4 (style comes
  from inline tags), and **the per-voice settings saved on elevenlabs.io** used by default.
- **Director script direction** — the tool description and prompt teach inline audio tags, writing
  one scene, and multilingual output.
- **Live Ollama models** — the picker reads `GET /api/tags`, so a locally pulled model is selectable.
- **fal.ai** — model ids are free text (paste a model-page URL and it is reduced to the id) and the
  suggested list was audited against fal (two dead ids, one wrong path and one private model removed).
- **Graphics** — styled caption overlays, motion-graphic templates with vendored GSAP, and
  `render_composition` for Director-authored intros/outros/promos.
- **Chat composer** — grows with the text (Enter sends, Shift+Enter newlines).

## 🛠️ Technical Architecture

### 1. The Frontend (UI/UX)

- **Framework**: React + TypeScript + Tailwind CSS.
- **Host**: Tauri (for native OS integration and performance).
- **State Management**: Zustand (centralized store for project state, timeline, selection, and playhead).
- **Interface** (Filmora 15-inspired layout):
  - **Top bar**: working File / Edit / View / Tools / Help menus (with shortcut hints), resource tabs, AI Director toggle, mixer toggle, shortcuts, settings, and the green Export button.
  - **Left panel tabs**: Media Bin, Audio Library, Titles Library, Transitions Library, Effects Library, Filters Library, Stickers Library, Templates Library, and Record.
  - **Center**: dual/single viewer preview with independent source and timeline transports.
  - **Timeline**: full-width multi-track workspace with filmstrip clips, draggable playhead, time ruler, trim handles, selection, grouping, snapping, and a consolidated icon toolbar.
  - **Shortcuts**: a rebindable shortcut list (Help → Keyboard Shortcuts, or `Ctrl+/`) covering playback, editing, timeline, project, and panel actions.

### 2. The Backend (Engine)

- **Core**: Rust Tauri commands.
- **Media Processing**: FFmpeg CLI for metadata, trimming, thumbnail extraction, export, proxy generation, screen/webcam/microphone capture, background segmentation, and audio waveform extraction.
- **Export**: renders each timeline clip segment with the best available video encoder (NVENC/AMF/QuickSync fallback to libx264), composites overlapping layers with `filter_complex`, and concatenates them; optional SRT caption burn-in.
- **Voiceover Suite**: ElevenLabs text-to-speech with name-based voice resolution, per-account voice list caching, and model/voice-setting controls.
- **AI Suite**:
  - **Speech-to-Text**: Whisper integration via a discoverable `whisper-cli` binary with automatic `ggml-tiny.bin` model download.
  - **Vision**: Segmentation engine with MediaPipe/ONNX model download path and a green-screen chroma-key fallback.
  - **AI Director**: Pluggable LLM provider (Ollama or OpenAI-compatible) that parses structured tool-call responses to operate the editor, including selected-clip awareness and per-clip editing tools.

### 3. The AI Director

- **In-app bridge**: Chat panel sends project state to a configured LLM provider, parses the JSON tool-call response, and executes tools in the frontend.
- **Standalone MCP server**: A stdio-based MCP server binary (`mcp_server`) exposes `tools/list` and `tools/call` and transparently proxies to the running app (falling back to a documented in-memory project when it is not running). It can be registered with MCP clients such as Claude Desktop.
- **One tool catalog, two languages**: `mcp/tools.json` (69 tools) is compiled into the Rust app and imported by the TypeScript executor, so discovery, schemas, validation, defaults, and error messages are identical everywhere. Long-running tools get per-tool timeouts, and failures come back as `isError` results with actionable messages.
- **fal.ai integration**: Text-to-video, image-to-video, and text-to-image generation with secure API-key storage, prompt enhancement, progress events, cost confirmation, preferred model selection for each service, and automatic import of generated media. Image-to-video can be triggered directly from an image asset in the Media Bin.
- **Selected-clip awareness**: The Director knows which timeline clip is selected and can apply commands like "shorten this", "add a zoom here", or "lower the volume" directly to it.
- **Provider picker**: A searchable model dropdown supports Ollama, OpenAI, OpenRouter, Anthropic, and arbitrary custom model IDs, with provider-specific base URL and API key prompts. Settings persist in localStorage and sync to the Tauri backend.

## ✅ Key Features Implemented

- [x] Filmora-style UI with global tabs, left source panel, dual/single viewer, and full-width timeline.
- [x] Native file dialog import with real absolute paths.
- [x] Interactive Timeline: drag-and-drop, move, trim start/end, playhead scrub, split, delete, multi-selection, grouping, and magnetic snapping.
- [x] Track controls: lock, solo, mute, and visibility toggles.
- [x] Sync-Preview: playhead drives video seek; video time updates playhead during playback.
- [x] Transport controls: play/pause, frame step, loop.
- [x] Dual-viewer mode with independent source and timeline transports.
- [x] Consolidated toolbar with timeline actions and relocated per-asset AI/proxy/caption/remove-background/img2vid actions.
- [x] Library panels: Effects, Transitions, Titles, Audio, Filters, Stickers, and Templates.
- [x] **Stickers library with real assets**: 21 geometric sticker shapes rasterised locally to transparent PNGs (no network, no fonts), colour swatches, import of your own PNG/WebP/GIF stickers, delete, and one-click placement above the video.
- [x] **Templates library with real templates**: 9 multi-layer intro/lower-third/outro/social templates that materialise editable text clips with entrance animations (fade, slide-up, zoom) as keyframes.
- [x] Still-image clips (stickers, images, titles) render in the preview and export as looped video with alpha-aware compositing.
- [x] Text clip titles with preview and timeline placement.
- [x] Export with presets, background render queue, progress, and cancel support.
- [x] Hardware encoder auto-detection (NVENC/AMF/QuickSync → libx264 fallback).
- [x] Multi-track compositing with opacity, transform, blend modes, and per-clip filters (overlapping layers were previously dropped on export — fixed and covered by tests).
- [x] Real audio waveforms and Web Audio API playback/mixing with volume automation.
- [x] **Audio tracks in the final mix** — music beds, voiceovers and external MP3/WAV/M4A files on audio tracks are summed into the export (volume, fader, mute/solo and keyframes honoured).
- [x] **Motion graphics (HyperFrames)** — animated lower thirds, title cards, stat count-ups, film grain and vignette overlays rendered from generated HTML compositions (GSAP vendored — no CDN), imported as keyable or blend-composited clips; available to the Director as tools.
- [x] **Custom compositions** — `render_composition` renders a whole self-contained composition the Director authored (intro/outro/promo), validating the markup and copying referenced media into `assets/` first; results land in the media bin.
- [x] **Styled captions** — caption lines rendered as a designed HyperFrames overlay (position/size configurable, screen-blended) instead of a plain subtitle burn, from the Transcript tab or the Director.
- [x] **Managed folders** — a media pool for the Director to read from and an exports folder that export paths default to.
- [x] Thumbnails, filmstrips, and proxy generation for high-res sources.
- [x] Automatic 540p proxies for 1080p+ sources with an `Auto` preview quality mode.
- [x] Audio-only proxies so mixing never re-decodes 4K video.
- [x] On-disk caches for waveforms and filmstrip thumbnails (keyed by file identity, pruned automatically).
- [x] Effects panel: color filters, opacity, transform, chroma key, audio effects, volume keyframes, and speed control.
- [x] Effects and Filters libraries with one-click presets for the selected clip.
- [x] Transitions: 21 transition types between adjacent clips via FFmpeg `xfade`/`acrossfade`, plus a transitions preset library.
- [x] Keyframe animation for opacity, transform, and effects in preview and export.
- [x] Undo/redo with **gesture-granular history** — a whole drag or slider sweep is one undo step; no-op edits are not recorded.
- [x] Project save/load, recent projects, and autosave.
- [x] **Recorder** with three modes: screen (full desktop or region, optional microphone or system-audio loopback), webcam (camera + resolution + optional mic, with a live preview), and microphone-only.
- [x] **Live webcam background removal** — MediaPipe segmentation runs on the camera feed in real time (GPU delegate, CPU fallback) and composites the person over green; the canvas is both the preview and the recording source, and the clip is imported with the Chroma Key effect applied (the OBS “virtual green screen” approach).
- [x] **Live matte tuning** — temporal smoothing (EMA) + spatial blur to stop flicker, a low-light boost applied before segmentation, a baked **blurred-background** style as an alternative to chroma green, persisted settings, and an fps warning when the model cannot keep up.
- [x] **Alternative background paths** — physical green-screen keying, or neural segmentation run on the finished take for the best edges.
- [x] Device discovery for cameras and microphones, automatic import of every take into the media bin and timeline.
- [x] Real Whisper captions with model download and SRT burn-in.
- [x] Segmentation / background removal infrastructure with chroma-key fallback.
- [x] AI Director with configurable provider (Ollama, OpenAI, OpenRouter, Anthropic, or any custom OpenAI-compatible endpoint).
- [x] **Edit by text** — search a Whisper transcript for a phrase and either build a cut around every mention (with before/after handles, overlapping handles merged) or cut the mentions out and ripple the gaps closed. Available as tools for the AI Director and as a Transcript panel.
- [x] **Voiceovers with ElevenLabs** — generate narration from a script using any voice on your account, addressed by common name ("Kevin") rather than voice id; the audio is imported and placed on the audio track.
- [x] **Voice dictation in the AI Director** — the mic button records a note, transcribes it with local Whisper (or ElevenLabs Scribe as a fallback), and sends it.
- [x] **New chat** button resets the Director conversation.
- [x] AI settings persist in localStorage and sync to the Rust backend; the save button no longer hangs if backend commands are absent.
- [x] fal.ai video, image, and image-to-video generation integrated into the AI Director and Media Bin.
- [x] Standalone MCP server binary with stdio JSON-RPC transport (proxies to the live app).
- [x] 42-tool MCP catalog with a shared manifest, schema validation, and structured results (including ElevenLabs voiceovers).
- [x] Analysis tools: transcript search, scene-change cut suggestions, colour analysis/auto-colour, and smart B-roll ranking.
- [x] Jest unit tests and Playwright E2E UI tests.
- [x] CI pipeline, code signing, installer packaging, and release workflow.

## 📋 Still in Progress / Planned

- [ ] Further performance work: true GPU-driven preview rendering.
- [ ] Multi-project dashboard.
- [ ] Real sound-effect assets (the Audio library still lists placeholders).

## 📦 Tech Stack Summary

- **Languages**: TypeScript, Rust.
- **Tooling**: Tauri, FFmpeg, Zustand, React, Tailwind CSS, Jest, Playwright.
- **Protocols**: MCP, JSON-RPC tool calling.
