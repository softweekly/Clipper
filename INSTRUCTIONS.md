# Clipper User & Developer Instructions

Welcome to **Clipper**. This document provides everything you need to get the project running, use the editor, and integrate it with AI agents.

## ⚙️ Installation & Setup

### 1. Prerequisites

Ensure you have the following installed on your system:

- **Node.js** (v20+ recommended)
- **Rust** (latest stable)
- **FFmpeg** (Must be installed and added to your system `PATH`)
- **Tauri CLI**: `npm install -g @tauri-apps/cli`

### 2. Getting Started

```bash
# Clone the repository
git clone <repository-url>
cd Clipper

# Install frontend dependencies
npm install

# Run the application in development mode
npm run tauri dev
```

---

## 🎬 Using the Editor

### Importing Media

1. Click the **"Import Media"** button in the Media Bin.
2. Select your video, audio, or image files.
3. The app will automatically extract the duration and resolution using `ffprobe`.

### Editing the Timeline

- **Adding Clips**: Drag an asset from the **Media Bin** and drop it onto a track (V1, V2, A1).
- **Moving Clips**: Click and hold the center of a clip to slide it to a new timestamp.
- **Trimming**: Grab the **left or right edge** of a clip to adjust its start/end points.
- **Selection**: Click a clip to select it. Use **Ctrl/Cmd+click** for multi-selection or **Shift+click** for range selection.
- **Group/Ungroup**: Use the timeline toolbar buttons to group selected clips so they move together.
- **Navigation**: Click anywhere on the **Time Ruler** to jump the playhead to that position.
- **Track controls**: Lock a track, mute/solo audio tracks, or hide video tracks from the preview.

### Effects, Transitions, and Keyframes

- Open the **Effects** panel to change clip opacity, transform, volume, speed, color filters, chroma key, and audio normalization/noise reduction.
- Add **keyframes** to animate opacity, transform, and effects over time.
- Select two adjacent clips and use the **Transitions** panel to add a dissolve, wipe, slide, zoom, or other transition.

### Previewing and Exporting

- Use the **Preview Player** to see your edits in real-time.
- Choose a preview-quality preset (full/half/quarter) for better performance on high-res sources.
- Click **Export** to open the render queue dialog, pick a preset, and queue the project for background rendering.

---

## 🤖 AI Director Setup

The **AI Director** is a chat panel that can edit your timeline, generate media, and run exports for you. It supports multiple AI providers.

### 1. Supported Providers

- **Ollama** (default, local) — `http://localhost:11434`
- **OpenAI-compatible** — OpenAI, Groq, OpenRouter, local vLLM/llama.cpp, etc.

### 2. Provider Configuration

1. Open **Settings** → **AI Director Settings**.
2. Select the provider:
   - **Ollama (local)**: enter your Ollama server URL and model name (e.g. `llama3`).
   - **OpenAI-compatible**: enter the base URL (e.g. `https://api.openai.com/v1`), paste your API key, and enter the model name (e.g. `gpt-4o-mini`).
3. Click **Save Settings**.

API keys are stored in your operating system's credential manager.

### 3. Install Ollama (if using Ollama)

1. Download and install Ollama from [ollama.com](https://ollama.com).
2. Pull a capable model (Llama-3 is recommended for tool use):

   ```bash
   ollama pull llama3
   ```

3. Verify the server is reachable:

   ```bash
   curl http://localhost:11434/api/tags
   ```

### 4. Using the AI Director

1. Open the **AI Director** panel on the right side of the editor.
2. Type requests in natural language.
3. **Examples**:
   - *"Import the video at 'C:/assets/intro.mp4' and place it at the start of the timeline."*
   - *"Shorten this by one second at the beginning."* (works on the selected clip)
   - *"Add a zoom here."* (works on the selected clip)
   - *"Lower the volume."* (works on the selected clip)
   - *"Generate a 5-second clip of a sunset over the ocean."* (requires fal.ai)
   - *"Generate captions for the current clip."*
   - *"Export the project."*

### 5. How the AI Director Works

The Director receives your current project state (assets, clips, selected clip, resolution, settings) and returns a JSON object with `thought`, `response`, and `tool_calls`. The app executes the tools in order. Tools include `add_asset`, `add_clip`, `adjust_selected_clip`, `add_keyframe`, `set_playhead`, `export_timeline`, `save_project`, `generate_video_with_fal`, and more.

---

## 🌐 fal.ai Generation (Optional)

To generate video clips or images directly inside the AI Director:

1. Create a fal.ai account at [fal.ai](https://fal.ai) and generate an API key.
2. Open **Settings** → **AI Director Settings**.
3. Enable **fal.ai Generation**, paste your API key, and pick preferred default models for each service:
   - **Default Video Model** — used for text-to-video.
   - **Default Image Model** — used for text-to-image.
   - **Image-to-Video Model** — used when animating an existing image.
4. Set the default duration and choose whether prompts should be AI-rewritten.
5. In the chat, ask the Director to generate a clip or image, or animate a selected image asset.

### Image-to-Video from the Media Bin

You can also turn any imported image into a video without typing in the chat:

1. Import an image into the Media Bin.
2. Make sure **fal.ai Generation** is enabled in Settings.
3. Hover over the image and click the **Generate video from image (fal.ai)** button (film icon).
4. Describe how the image should animate.
5. The generated video is added to the Media Bin and can be dragged to the timeline.

> **Note:** fal.ai is a paid API. Each generation consumes credits from your account. A confirmation dialog appears before each generation.

---

## 🛠️ Developer Notes

- **State Management**: `src/store/projectStore.ts`
- **Media Logic**: `src-tauri/src/media_engine.rs` and `src-tauri/src/ai_engine.rs`
- **AI Provider Abstraction**: `src-tauri/src/ai_provider.rs`
- **MCP Server**: `src-tauri/src/bin/mcp_server.rs`
- **Tests**: `npm test` (frontend), `cargo test --all-targets` (backend)
- **Build**: `npm run tauri build`
