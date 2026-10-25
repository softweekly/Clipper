# Clipper - Project Summary

## 🌟 Overview

**Clipper** is an open-source Non-Linear Editor (NLE) inspired by Wondershare Filmora. It combines a modern React/TypeScript/Tailwind frontend, a Tauri + Rust native backend, and FFmpeg-based media processing. AI-driven automation is available through the in-app AI Director chat and the Model Context Protocol (MCP) server.

## 🛠️ Technical Architecture

### 1. The Frontend (UI/UX)

- **Framework**: React + TypeScript + Tailwind CSS.
- **Host**: Tauri (for native OS integration and performance).
- **State Management**: Zustand (centralized store for project state, timeline, selection, and playhead).
- **Interface** (Filmora 15-inspired layout):
  - **Top bar**: menu, resource tabs, AI Director toggle, settings, green Export button.
  - **Media Bin**: native file dialog import, thumbnail grid, search, drag-and-drop.
  - **Timeline**: full-width multi-track workspace with filmstrip clips, time ruler, playhead, trim handles, selection, grouping, snapping, and icon toolbar.
  - **Preview Player**: frame-accurate sync between timeline playhead and video playback.

### 2. The Backend (Engine)

- **Core**: Rust Tauri commands.
- **Media Processing**: FFmpeg CLI for metadata, trimming, thumbnail extraction, export, proxy generation, screen recording, and audio waveform extraction.
- **Export**: renders each timeline clip segment with the best available video encoder (NVENC/AMF/QuickSync fallback to libx264), composites overlapping layers with `filter_complex`, and concatenates them; optional SRT caption burn-in.
- **AI Suite**:
  - **Speech-to-Text**: Whisper integration via a discoverable `whisper-cli` binary with automatic `ggml-tiny.bin` model download.
  - **Vision**: Segmentation engine with MediaPipe/ONNX model download path and a green-screen chroma-key fallback.
  - **AI Director**: Pluggable LLM provider (Ollama or OpenAI-compatible) that parses structured tool-call responses to operate the editor, including selected-clip awareness and per-clip editing tools.

### 3. The AI Director

- **In-app bridge**: Chat panel sends project state to a configured LLM provider, parses the JSON tool-call response, and executes tools in the frontend.
- **Standalone MCP server**: A stdio-based MCP server binary (`mcp_server`) exposes `tools/list` and `tools/call` for metadata, asset/clip management, export, captions, and fal generation. It can be registered with MCP clients such as Claude Desktop.
- **fal.ai integration**: Text-to-video, image-to-video, and text-to-image generation with secure API-key storage, prompt enhancement, progress events, cost confirmation, preferred model selection for each service, and automatic import of generated media. Image-to-video can be triggered directly from an image asset in the Media Bin.
- **Selected-clip awareness**: The Director knows which timeline clip is selected and can apply commands like "shorten this", "add a zoom here", or "lower the volume" directly to it.

## ✅ Key Features Implemented

- [x] Filmora-style UI with global tabs, left source panel, preview, and full-width timeline.
- [x] Native file dialog import with real absolute paths.
- [x] Interactive Timeline: drag-and-drop, move, trim start/end, playhead scrub, split, delete, multi-selection, grouping, and magnetic snapping.
- [x] Track controls: lock, solo, mute, and visibility toggles.
- [x] Sync-Preview: playhead drives video seek; video time updates playhead during playback.
- [x] Transport controls: play/pause, frame step, loop.
- [x] Export with presets, background render queue, progress, and cancel support.
- [x] Hardware encoder auto-detection (NVENC/AMF/QuickSync → libx264 fallback).
- [x] Multi-track compositing with opacity, transform, blend modes, and per-clip filters.
- [x] Real audio waveforms and Web Audio API playback/mixing with volume automation.
- [x] Thumbnails, filmstrips, and proxy generation for high-res sources.
- [x] Effects panel: color filters, opacity, transform, chroma key, audio effects, volume keyframes, and speed control.
- [x] Transitions: 21 transition types between adjacent clips via FFmpeg `xfade`/`acrossfade`.
- [x] Keyframe animation for opacity, transform, and effects in preview and export.
- [x] Undo/redo history with keyboard shortcuts.
- [x] Project save/load, recent projects, and autosave.
- [x] Screen recording via `ffmpeg gdigrab`.
- [x] Real Whisper captions with model download and SRT burn-in.
- [x] Segmentation / background removal infrastructure with chroma-key fallback.
- [x] AI Director with configurable provider (Ollama or OpenAI-compatible).
- [x] fal.ai video, image, and image-to-video generation integrated into the AI Director and Media Bin.
- [x] Standalone MCP server binary with stdio JSON-RPC transport.
- [x] Jest unit tests and Playwright E2E UI tests.
- [x] CI pipeline, code signing, installer packaging, and release workflow.

## 📋 Still in Progress / Planned

- [ ] Richer MCP tool set: search transcripts, suggest cuts, auto-color, smart B-roll.
- [ ] Performance optimizations for 4K+ sources.
- [ ] Multi-project dashboard and template library.

## 📦 Tech Stack Summary

- **Languages**: TypeScript, Rust.
- **Tooling**: Tauri, FFmpeg, Zustand, React, Tailwind CSS, Jest, Playwright.
- **Protocols**: MCP, JSON-RPC tool calling.
