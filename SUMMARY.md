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
- **Media Processing**: FFmpeg CLI for metadata, trimming, thumbnail extraction, and export.
- **Export**: renders each timeline clip segment and concatenates them with consistent resolution/fps.
- **AI Suite** (planned):
  - **Speech-to-Text**: OpenAI Whisper integration for automatic captioning.
  - **Vision**: Mediapipe/ONNX integration for human subject segmentation.

### 3. The AI Director (MCP Server)

- **Current**: Ollama chat with JSON tool-call parsing for metadata, trim, render, and recording commands.
- **Planned**: true MCP server exposing `add_asset`, `add_clip`, `generate_captions`, and `export_video`.

## ✅ Key Features Implemented

- [x] Filmora-style UI with global tabs, left source panel, preview, and full-width timeline.
- [x] Native file dialog import with real absolute paths.
- [x] Interactive Timeline: drag-and-drop clips, move, trim start/end, playhead scrub.
- [x] Sync-Preview: playhead drives video seek; video time updates playhead during playback.
- [x] Transport controls: play/pause, frame step, loop.
- [x] Export: renders all timeline clips to a single MP4 via FFmpeg.
- [x] Jest unit tests for project store timeline math and playhead state.

## 📋 Still in Progress / Planned

- [ ] Real clip thumbnails via FFmpeg frame extraction.
- [ ] Real audio waveforms.
- [ ] Effects/filter graph.
- [ ] Whisper transcription and auto-captions.
- [ ] MediaPipe/ONNX background removal.
- [ ] Project save/load and undo/redo.
- [ ] Proxy media and hardware-accelerated encoding.
- [ ] Screen/audio recording implementation.
- [ ] Full MCP server registration.

## 📦 Tech Stack Summary

- **Languages**: TypeScript, Rust.
- **Tooling**: Tauri, FFmpeg, Zustand, React, Tailwind CSS, Jest.
- **Protocol**: MCP (planned).
