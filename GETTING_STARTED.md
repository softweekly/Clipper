> Last updated: sticker and template libraries, still-image export, and the typecheck gate.
> Project: Clipper — a Filmora 15-inspired AI video editor (NLE).

# Getting Started with Clipper

This guide walks you through installing Clipper, verifying that the required dependencies are available, and opening your first project.

---

## Table of Contents

1. [System Requirements](#system-requirements)
2. [Install from an Installer (Recommended)](#install-from-an-installer-recommended)
3. [Run from Source](#run-from-source)
4. [Required Dependencies](#required-dependencies)
   - [FFmpeg](#ffmpeg)
   - [Ollama (for AI Director)](#ollama-for-ai-director)
   - [Using the AI Director](#using-the-ai-director)
   - [fal.ai (for AI Director video, image, and image-to-video generation)](#falai-for-ai-director-video-image-and-image-to-video-generation)
   - [Whisper (for AI captions)](#whisper-for-ai-captions)
   - [Rust / Tauri](#rust--tauri)
5. [Verify Your Environment](#verify-your-environment)
6. [Open Clipper](#open-clipper)
7. [Create Your First Project](#create-your-first-project)
8. [Import Media](#import-media)
9. [Edit Your First Timeline](#edit-your-first-timeline)
10. [Build and Export](#build-and-export)
11. [Troubleshooting](#troubleshooting)

---

## System Requirements

| Component | Minimum | Recommended |
| :--- | :--- | :--- |
| OS | Windows 10/11, macOS 12+, or Linux (x86_64) | Windows 11, macOS 14+ |
| CPU | 64-bit dual-core | 6-core or better |
| RAM | 8 GB | 16 GB or more |
| GPU | Not required | NVIDIA/AMD/Intel with hardware encoding for faster export |
| Storage | 2 GB free | 20 GB free for media and exports |
| Display | 1280×720 | 1920×1080 or higher |

> **Note:** Some AI features run locally using your own hardware. Performance improves significantly with a modern CPU, discrete GPU, and NVMe storage.

---

## Install from an Installer (Recommended)

Prebuilt installers are available from the GitHub Releases page.

### Windows

1. Download the latest `clipper_*_x64-setup.exe` (NSIS installer) or `.msi` from [Releases](../../releases).
2. Run the installer and follow the prompts.
3. Launch **Clipper** from the Start menu or desktop shortcut.

> The Windows installer bundles the WebView2 runtime. If WebView2 is missing, the installer will prompt you to install it.

### macOS

1. Download the latest `.dmg` from [Releases](../../releases).
2. Open the DMG and drag **Clipper** into your **Applications** folder.
3. If macOS warns that the app is from an unidentified developer, right-click the app and choose **Open**.

### Linux

1. Download the latest `.AppImage` or `.deb` from [Releases](../../releases).
2. For the AppImage, make it executable and run it:

   ```bash
   chmod +x clipper_*.AppImage
   ./clipper_*.AppImage
   ```

3. For the Debian package:

   ```bash
   sudo dpkg -i clipper_*.deb
   sudo apt-get install -f
   ```

---

## Run from Source

If you prefer to run the latest development version or want to contribute, build from source.

### 1. Clone the repository

```bash
git clone https://github.com/your-org/clipper.git
cd clipper
```

### 2. Install Node.js dependencies

Clipper uses Node.js 22 and npm. Install the project dependencies:

```bash
npm install
```

### 3. Install Rust

Clipper's backend is written in Rust. Install Rust via [rustup](https://rustup.rs/):

```bash
# Windows
 winget install Rustlang.Rustup

# macOS/Linux
 curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
 source $HOME/.cargo/env
```

### 4. Install Playwright browsers (optional, for E2E tests)

```bash
npm run e2e:install
```

### 5. Run the development app

```bash
npm run tauri dev
```

This starts the Vite dev server and the Tauri app with hot reload enabled.

---

## Required Dependencies

### FFmpeg

Clipper uses **FFmpeg** and **ffprobe** for media import, thumbnail extraction, waveform generation, and export. They must be in your system `PATH`.

#### Windows

1. Download FFmpeg from [ffmpeg.org](https://ffmpeg.org/download.html) or use [gyan.dev](https://www.gyan.dev/ffmpeg/builds/).
2. Extract the archive and copy the `bin` folder (containing `ffmpeg.exe` and `ffprobe.exe`) to a stable location, e.g. `C:\Program Files\FFmpeg\bin`.
3. Add that path to your system `PATH` environment variable.
4. Open a new PowerShell or Command Prompt and verify:

   ```powershell
   ffmpeg -version
   ffprobe -version
   ```

#### macOS

```bash
brew install ffmpeg
ffmpeg -version
```

#### Linux

```bash
# Debian/Ubuntu
sudo apt-get update
sudo apt-get install ffmpeg

# Fedora
sudo dnf install ffmpeg

# Arch
sudo pacman -S ffmpeg

ffmpeg -version
```

### Ollama (for AI Director)

The AI Director chat panel uses a local **Ollama** server by default.

1. Install Ollama from [ollama.com](https://ollama.com/).
2. Start the server:

   ```bash
   ollama serve
   ```

3. Pull a model (the default in settings is `llama3.2`):

   ```bash
   ollama pull llama3.2
   ```

4. Verify the server is reachable:

   ```bash
   curl http://localhost:11434/api/tags
   ```

> The AI Director can still open and accept typed messages if Ollama is unavailable, but tool execution will not work.

### OpenAI-compatible providers (optional)

If you prefer to use OpenAI, Groq, OpenRouter, Anthropic, or any other OpenAI-compatible endpoint instead of Ollama:

1. Open Clipper and click **Settings**.
2. Change **AI Provider** to the desired option (OpenAI, OpenRouter, Anthropic, or Custom).
3. Enter the **Base URL** (e.g. `https://api.openai.com/v1`, `https://openrouter.ai/api/v1`, or your local vLLM/llama.cpp server).
4. Enter your **API key**. It is stored in your operating system's credential manager when the Rust commands are available, and otherwise persisted securely via localStorage fallback.
5. Enter the **Model** name (e.g. `gpt-4o-mini`, `openai/gpt-4o-mini`, `claude-3-5-sonnet-20241022`, `llama3.2`).
   - If the model is not in the dropdown, type the exact model ID and press **Enter**.
6. Save the settings.

The Director will use the selected provider for all chat and prompt-enhancement requests.

### Using the AI Director

The AI Director understands the currently selected timeline clip. Click any clip in the timeline, then type commands that refer to it:

- "Shorten this by one second at the beginning."
- "Add a zoom here."
- "Lower the volume."
- "Make this clip fade in."
- "Speed this up to 2x."
- "Move the playhead to the middle of this clip."

The Director uses the selected clip as the target for adjustments like trim, volume, opacity, transform, speed, keyframes, and effects.

### fal.ai (for AI Director video, image, and image-to-video generation)

Clipper can generate short video clips, still images, and image-to-video clips directly through **fal.ai**. This is optional and disabled by default.

1. Create a fal.ai account at [fal.ai](https://fal.ai) and generate an API key from your dashboard.
2. Open Clipper and click **Settings**.
3. Turn on **fal.ai Generation**, paste your API key, and choose preferred default models:
   - **Default Video Model** for text-to-video.
   - **Default Image Model** for text-to-image.
   - **Image-to-Video Model** for animating an existing image.
4. Set the default clip duration (2–10 seconds) and choose whether the AI should rewrite your prompts for better quality.

The API key is stored securely in your operating system’s credential manager.

Once enabled, you can ask the AI Director things like:

- "Generate a 5-second clip of a sunset over the ocean."
- "Animate the selected image into a 4-second video of a car driving down a road."
- "Create an image of a futuristic city skyline for the intro."
- "Create a short intro clip for this project."

You can also turn any imported image into a video from the Media Bin:

1. Import an image.
2. Hover over the image asset and click the **Generate video from image (fal.ai)** button.
3. Describe how the image should animate.
4. The generated video is added to the Media Bin.

Generated clips are automatically downloaded, imported into the media bin, and placed on the timeline. Generated images are imported into the media bin. While generation is running, the AI Director panel shows live status updates (Queued, generating, downloading). You will be asked to confirm before each generation because fal.ai is a paid API.

> **Note:** fal.ai is a paid API. Each generation consumes credits from your fal.ai account.

### ElevenLabs (for voiceovers)

Optional but recommended if you want narration with professional voices.

1. Create an account at [elevenlabs.io](https://elevenlabs.io) and copy an API key.
2. In Clipper open **Settings → Voiceovers (ElevenLabs)**, enable it, and paste the key.
3. Type a voice name such as `Kevin` (or press **Load voices** to see the names on
   your account) and pick a model.
4. Use the **Voiceover** tab, or ask the AI Director to narrate a script.

Voices are chosen by name, not by id. ElevenLabs is a paid API.

### Whisper (for AI captions)

AI captions use a local **Whisper** CLI binary.

1. Install `whisper.cpp` from [github.com/ggerganov/whisper.cpp](https://github.com/ggerganov/whisper.cpp) and build the `whisper-cli` (or `whisper-main`) binary.
2. Add the directory containing the binary to your `PATH`.
3. The first time you generate captions, Clipper will automatically download the `ggml-tiny.bin` model if it is not present.

Verify:

```bash
whisper-cli --help
```

### Rust / Tauri

When running from source, the Tauri CLI compiles the Rust backend. Rust 1.70 or newer is required. The `rust-toolchain` action in CI handles this automatically; locally, `rustup` will install the toolchain declared in the project.

---

## Verify Your Environment

Clipper includes a dependency smoke test script:

### Windows (PowerShell)

```powershell
& .\scripts\smoke_test.ps1
```

### Linux / macOS (Bash)

```bash
chmod +x scripts/smoke_test.sh
./scripts/smoke_test.sh
```

The script checks that FFmpeg, ffprobe, Ollama, and Rust/Cargo are available. Ollama is optional and will only produce a warning if it is not running.

---

## Open Clipper

### Installed build

Double-click the Clipper shortcut or run `clipper` from the command line.

### From source

```bash
npm run tauri dev
```

The app window should open with the Clipper workspace: a top bar, a left media panel, a center preview area, and a bottom timeline.

---

## Create Your First Project

1. Click **File** in the top bar (or use the **Save** button) and choose **Save Project**.
2. Pick a location and filename. Clipper uses the `.clipper` extension.
3. The project title in the top bar will update to the saved name.

Projects save the timeline, media references, effects, keyframes, captions, and transitions. Media files themselves are not embedded; keep them in stable locations or use the **File → Relink Missing Media** workflow when moving files.

---

## Import Media

1. Make sure the **Media** tab is selected in the top-left panel.
2. Click **Import** and browse for video, audio, or image files, or drag files directly into the Media Bin.
3. Imported clips appear in the **Project Media** grid.
4. Click an asset to preview it in the source viewer, or drag it onto a timeline track.

> Clipper imports files via native Tauri dialogs, so it receives real file paths that FFmpeg can use.

---

## Edit Your First Timeline

1. Drag a video clip onto the **V1** track.
2. Drag the playhead by clicking or dragging the **Time Ruler** or empty track background.
3. Click the clip to select it.
4. Open the **Effects** tab and click an effect preset (e.g., **Brightness**) to apply it.
5. Adjust the effect slider that appears below the library.
6. Split the clip at the playhead using the toolbar's split button.
7. Add a second clip adjacent to the first, then use the **Transitions** tab to add a dissolve.
8. Add a title with the **Titles** tab.
9. Preview the result in the timeline viewer. Toggle **Single/Dual** viewer mode to compare source and timeline.
10. To cut by what was said, open the **Transcript** tab, generate a transcript, and search for a phrase — **Build cut** keeps every mention (with handles), **Remove** cuts them out.

---

## Build and Export

1. Arrange clips on the timeline.
2. Trim, split, add effects, transitions, titles, or captions as needed.
3. Click the green **Export** button in the top-right corner.
4. Choose an output path, resolution preset, codec, and bitrate.
5. Click **Queue Export** to add the job to the background render queue.
6. The **Queue** panel shows progress. You can continue editing while the export runs.
7. Open the finished `.mp4` file from the location you selected.

---

## Troubleshooting

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `ffprobe failed` or import produces no metadata | FFmpeg not in `PATH` | Install FFmpeg and restart Clipper |
| Video preview is blank | Proxy not generated or WebView2 missing | Wait for proxy generation; on Windows, install WebView2 |
| AI Director says it cannot connect | Ollama not running | Run `ollama serve` and ensure the correct URL/model are in **Settings** |
| AI Director 404 on model | Wrong provider/model | Open **Settings** and verify the provider, base URL, and exact model name |
| Caption generation fails | `whisper-cli` not found | Build and add whisper.cpp to `PATH` |
| Export fails immediately | No clips on the timeline | Add at least one clip before exporting |
| Audio is choppy in preview | Too many overlapping video clips | Mute unused tracks or reduce preview quality in the preview header |
| Library tabs are empty / placeholder | Outdated build | All tabs now show library content; rebuild with `npm run build` or restart the app |
| Windows SmartScreen warning | Installer is unsigned or self-signed | If you built the installer yourself, this is expected until you purchase a code-signing certificate |

### Still stuck?

- Check `PROGRESS.md` for the current feature set and known limitations.
- Review `TESTING.md` for verification commands.
- See `PACKAGING.md` for advanced signing and installer configuration.
