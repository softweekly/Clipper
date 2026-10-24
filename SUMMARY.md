# Clipper - Project Summary

## 🌟 Overview

**Clipper** is an early-stage, open-source Non-Linear Editor (NLE) inspired by Wondershare Filmora. It combines a modern React/TypeScript/Tailwind frontend, a Tauri + Rust native backend, and FFmpeg-based media processing. AI-driven automation is planned via the Model Context Protocol (MCP) and a local Ollama server.

## 🛠️ Technical Architecture

### 1. The Frontend (UI/UX)

- **Framework**: React + TypeScript + Tailwind CSS.
- **Host**: Tauri (for native OS integration and performance).
- **State Management**: Zustand (centralized store for project state, timeline, and playhead).
- **Interface** (Filmora 15-inspired layout):
  - **Top bar**: menu, resource tabs, AI Director toggle, settings, green Export button.
  - **Media Bin**: native file dialog import, thumbnail grid, search, drag-and-drop.
  - **Timeline**: full-width multi-track workspace with filmstrip clips, time ruler, playhead, trim handles, and icon toolbar.
  - **Preview Player**: frame-accurate sync between timeline playhead and video playback.

### 2. The Backend (Engine)

- **Core**: Rust (Tauri commands).
- **Media Processing**: FFmpeg CLI for metadata, trimming, thumbnail extraction, export, proxy generation, and screen recording.
- **Export**: renders each timeline clip segment with the best available video encoder (NVENC/AMF/QuickSync fallback to libx264) and concatenates them; optional SRT caption burn-in.
- **AI Suite**:
  - **Speech-to-Text**: Whisper integration via a discoverable `whisper-cli` binary with automatic `ggml-tiny.bin` model download.
  - **Vision**: Segmentation engine with MediaPipe/ONNX model download path and a green-screen chroma-key fallback.

### 3. The AI Director (MCP Server)

- **In-app bridge**: Ollama chat with JSON tool-call parsing plus an exposed `mcp_invoke_tool` Tauri command for `add_asset`, `add_clip`, and `export_video`.
- **Standalone MCP server**: A stdio-based MCP server binary (`mcp_server`) exposes `tools/list` and `tools/call` for `get_media_metadata`, `add_asset`, `add_clip`, `export_video`, and `generate_captions`. It can be registered with MCP clients such as Claude Desktop.

## ✅ Key Features Implemented

- [x] Filmora-style UI with global tabs, left source panel, preview, and full-width timeline.
- [x] Native file dialog import with real absolute paths.
- [x] Interactive Timeline: drag-and-drop clips, move, trim start/end, playhead scrub, split, delete.
- [x] Sync-Preview: playhead drives video seek; video time updates playhead during playback.
- [x] Transport controls: play/pause, frame step, loop.
- [x] Export: renders all timeline clips to a single MP4 via FFmpeg with hardware encoder auto-detection and SRT caption burn-in.
- [x] Thumbnails: real frame extraction for MediaBin and timeline filmstrips.
- [x] Effects panel with 8 color/filter controls applied in preview and export.
- [x] Undo/redo history with keyboard shortcuts.
- [x] Project save/load with recent projects and 60-second autosave.
- [x] Screen recording via `ffmpeg gdigrab`.
- [x] Real Whisper captions with model download.
- [x] Segmentation / background removal infrastructure with chroma-key fallback.
- [x] Audio waveforms: real PCM peak extraction via FFmpeg and canvas rendering on audio tracks.
- [x] Transitions: dissolve, fade-to-black, fade-from-black, and wipe-right between adjacent clips, rendered with FFmpeg `xfade`/`acrossfade`.
- [x] Standalone MCP server binary with stdio JSON-RPC transport.
- [x] Jest unit tests for project store timeline math, playhead state, undo/redo, and split.

## 📋 Still in Progress / Planned

- [ ] Full ONNX MediaPipe segmentation model integration (URL + inference pipeline).
- [ ] Advanced transitions (motion/blur/direction wipes) and a visual transition editor.
- [ ] Multi-project management and template library.
- [ ] Hardware-accelerated preview rendering.

## 📦 Tech Stack Summary

- **Languages**: TypeScript, Rust.
- **Tooling**: Tauri, FFmpeg, Zustand, React, Tailwind CSS, Jest.
- **Protocol**: MCP (planned).
