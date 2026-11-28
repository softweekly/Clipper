# Clipper User & Developer Instructions

Welcome to **Clipper**. This document provides everything you need to get the project running, use the editor, and integrate it with AI agents.

## 🆕 What changed recently

- **Audit Phases 1–3** — VFR-safe rendering, crash-recovery snapshots, ripple/roll/slip/slide
  trimming, LUFS presets, a keyframe curve editor with bezier handles, `.cube` LUTs (import +
  four bundled looks), live scopes, SRT/VTT import/export, eased speed ramps, per-sentence
  transcript deletion, auto-reframe (9:16/1:1/4:5 + subject track), one-click color match,
  local upscaling, and transcript translation/dubbing.

- **Timeline** — the time ruler labels itself at any zoom; **+V / +A** in its corner add tracks;
  deleting a track now deletes its clips too (undo restores both); clips drag onto other tracks of
  the same kind; the source panel and timeline sizes are draggable; **every track with sound shows
  a waveform**, trimmed clips included.
- **Recording** — pick which monitor to capture, record system audio through a detected loopback
  device, and get a real error (with FFmpeg's own words) instead of a blank clip when a take fails.
- **Voiceovers** — **v4 and v4 Turbo** are selectable; by default the settings saved for the voice
  on elevenlabs.io are used; the panel explains the inline script tags (`[whispers]`, `[laughs]`).
- **AI Director** — Ollama models are read from your server; the prompt box grows as you type
  (Enter sends, Shift+Enter adds a line); it knows how to direct a voiceover and how to author a
  whole composition.
- **fal.ai** — model ids are free text; paste the model page URL and it is reduced to the id.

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

## ✂️ Edit by Text

Cut the video by what is said, without scrubbing. This is the fastest way to pull
every take of a line, or to remove a phrase wherever it appears.

### 1. Get a transcript

Open the **Transcript** tab, pick an asset, and press **Generate transcript
(Whisper)**. The transcript is stored on the asset, so it is generated once.

### 2. Find what was said

Type a phrase into the search box. Matching ignores case and punctuation and
tolerates small transcription slips, so `it's bad` also finds “Its bad” and
“It is bad”. Matching lines are highlighted, and clicking a line jumps the
playhead to that moment.

### 3. Turn matches into edits

- **Before / After** — handles around each mention, in seconds.
- **Build cut** — for every mention, adds the surrounding source range as a clip
  on the video track, laid out back to back. With **Replace the target track**
  checked you get a clean string-out starting at the playhead.
- **Remove** — cuts the mentions out of the clips that use this asset (splitting
  them as needed) and closes the gaps.

Both actions are a single undo step.

### Custom compositions

Beyond the template catalog, the Director can render a **whole sequence it authors
itself** — an intro, an outro, or a promo hero segment — with `render_composition`.
The HTML you get back is one self-contained file:

- a root element with `data-composition-id` plus `data-start`/`data-duration`,
- an inline `<script>` that builds a **paused** timeline in
  `window.__timelines["<id>"]` (GSAP 3.15 is inlined for you — never load it from
  a CDN, and nothing may touch the network),
- media referenced as `assets/<file name>`, with those absolute paths listed in
  `assets` (the CLI serves the project over http, so `file://` is blocked).

Results land in the media bin, not on the timeline, unless you pass
`add_to_timeline`. Compositions are painted as-is: no green backdrop, no blend.

A ready-made brief for the 45s hero promo lives in `docs/promo-brief.md`.

> **Security note:** this runs HTML you (or the model) wrote inside a local
> Chromium instance. Only render markup you are willing to execute — don't paste
> compositions from untrusted sources.

### Styled captions

Plain captions are burned into the export as SRT text. For a designed look, the
Transcript tab has **Render styled captions**: it renders the spoken lines as a
white-on-black HyperFrames overlay (large type, drop shadow, quick fades) and puts
it on the overlay track, where it is composited with **screen** blend — no keying,
no double captions.

- Position can be **bottom** (default), **center** or **top**, and the type scales
  with the frame size.
- Rendering the whole set takes about 30–60 s per minute of captions.
- When the captions came from the project's own caption track, the burn-in
  captions are **cleared** afterwards so the export does not contain both.
- The AI Director can do it too: *"render the captions as a styled overlay."*

### From the AI Director

The same operations are exposed as tools, so you can just ask:

- *“Clip ten seconds before to ten seconds after every time Chad says ‘It’s bad.’”*
- *“Remove every time I say ‘um’.”*
- *“Show me the transcript, then cut the part about the price.”*

The Director resolves the phrase against the transcript, merges overlapping
handles so footage is never duplicated, and places the result on the timeline.

## 💬 Commanding the Director

The prompt box at the bottom of the **AI Director** panel grows as you type — one
row until you need more, up to about six lines, then it scrolls. **Enter** sends and
**Shift+Enter** starts a new line, so a multi-line brief stays readable while you
write it.

## 🎙️ Voiceovers (ElevenLabs)

Turn your script into narration with any voice on your ElevenLabs account, then
drop it straight onto the timeline. You refer to voices **by name — “Kevin”,
“Rachel” — not by voice id**.

### One-time setup

1. Create an API key at [elevenlabs.io](https://elevenlabs.io) → your profile → **API keys**.
2. In Clipper open **Settings → Voiceovers (ElevenLabs)** and switch it on.
3. Paste the key (it is stored in your operating system's credential manager).
4. Set the **default voice** by typing a name such as `Kevin`, or press **Load voices**
   to fetch the names on your account into the suggestion list.
5. Pick a model — **v4** for the most expressive read, **v4 Turbo** when latency
   matters, **v3** if you want the Style slider, **Multilingual v2** for plain
   quality — and adjust stability and similarity if you want.
   The models listed come from your account: v4 and v4 Turbo appear as soon as
   ElevenLabs enables them for you.

### Scripting for expressive models (v3 / v4)

v4 is a different kind of model: it reads **the whole passage**, not isolated
sentences, and it takes direction from the script itself. Three habits make the
difference:

1. **Direct the performance inline.** Put instructions in square brackets where they
   happen — `[whispers]`, `[laughs]`, `[sighs]` — and stack or sequence them:
   `[sighs] [quietly] I thought you knew.` Punctuation does the rest: the model
   infers pauses, breaths and emotional shifts from commas, ellipses and full stops.
2. **Write one scene, not lines.** Because context is stitched across the passage,
   tone and pacing carry over, and you can regenerate a single line later without
   it sounding pasted in. Multi-speaker exchanges also time themselves more
   naturally when both sides are in the same request.
3. **Style is the script on v4.** The Style slider was removed in v4 — it is not
   sent and the performance comes from your tags and context. Stability and
   similarity still apply. v3 keeps the slider; Multilingual v2 predates tags.

Cloned voices speak 90+ languages natively: give a cloned voice text in another
language and it uses that language's accent instead of carrying the original one.

The AI Director knows all of this — asking it to "narrate this scene, and make the
last line a whisper" produces tags in the script rather than a flat read.

### Generating a voiceover

1. Open the **Voiceover** tab in the top bar.
2. Type or paste your script.
3. Enter the voice name (for example `Kevin`). Matching is case-insensitive and
   ignores the description suffix, so `Kevin` finds `Kevin - Warm, Friendly`.
   A voice id also works.
4. Keep **Add to timeline** checked to drop the narration on the audio track at
   the playhead, then press **Generate voiceover**.

The generated MP3 is imported into the media bin (so you can reuse it) and added
as an audio clip. You can also ask the AI Director, for example:

- *“Generate a voiceover with Kevin: welcome back to the channel.”*
- *“Narrate this script with Rachel and put it at 12 seconds.”*

> ElevenLabs is a paid API — each generation consumes credits from your account.

### Cloning a voice from your own media

1. Open the **Voiceover** tab.
2. Expand **Clone a voice**.
3. Type a **name** — this is how you will refer to the voice later.
4. Click **Pick samples** and choose one or more clean audio files (MP3, WAV,
   M4A, OGG, FLAC or WebM). A minute of clear speech is a good starting point;
   more samples generally improve the likeness.
5. Optionally add a description, then click **Clone voice**.

The cloned voice is added to your ElevenLabs account and appears in the
**Cloned voices** list and the voice suggestion box immediately — no restart.
Use the trash button next to a cloned voice to delete it from the account.

> Voice cloning and speech-to-speech are paid ElevenLabs features. Your plan
> must allow instant voice cloning; Clipper shows the API's error message if it
> does not.

### Replacing a clip's voice

You can swap the speaker on a clip for a cloned voice without re-recording it.
ElevenLabs **speech-to-speech** converts the existing performance, so pauses,
emphasis and timing stay where they are.

1. Select a video or audio clip on the timeline that has audio.
2. In the **Voiceover** tab, make sure the voice field names the cloned voice
   you want (or pick it from the suggestions).
3. Click **Replace with voice**.

Clipper extracts the clip's audio, converts it to the chosen voice, fits the
result to the clip's exact duration, and places it on a dedicated
**voice-replacements** audio track. The original clip audio is muted, and the
new audio clip is grouped with the original so moving one moves both. Export
and preview use the replacement automatically.

- **Restore** brings back the original audio and removes the replacement clip.
- Splitting or deleting a voice-replaced clip removes its replacement audio
  clip as well.
- The replacement is a normal audio clip: you can trim it, adjust its volume in
  the mixer, or move it with its group.

> The first replacement can take a little longer because Clipper extracts and
> re-encodes the clip audio before calling ElevenLabs.

### Talking to the AI Director (dictation)

The microphone button in the AI Director chat records a short note, transcribes
it, and sends it as your prompt:

- **Speech-to-text** uses your local **Whisper** install when available; otherwise
  it falls back to ElevenLabs Scribe if an API key is configured.
- Click the mic to start, click it again to stop — transcription runs
  automatically and the message is sent when it finishes.
- Recordings are capped at two minutes and deleted after transcription.

The **New** button at the top of the chat starts a fresh conversation.

## 🎥 Recording

The **Record** tab captures the screen, a webcam, or just the microphone. Each
take is imported into **Project Media** and dropped on the timeline for you.

### Modes

- **Screen** — pick the **screen to record**: *All screens* or one specific
  monitor (each is listed with its resolution, and the primary is marked), so a
  two-monitor setup captures only the screen you choose. Sound is optional:
  **No audio**, **Microphone**, or **System audio**.

  **System audio** records what your speakers or headphones play. Windows does not
  offer speakers as a capture device, so this needs a *loopback* device — and the
  picker lists only those. If none appear, enable **Stereo Mix** (Sound settings →
  Recording tab → right-click → *Show Disabled Devices*) or install a virtual cable
  such as VB-Cable, then press Refresh. When a loopback device exists it is selected
  automatically.
- **Webcam** — pick a camera, a resolution (720p / 1080p / device default), and
  optionally a microphone. A live preview helps you frame the shot.
- **Mic** — microphone only, saved as `.m4a`.

Press the refresh button next to **Record** to re-scan cameras and microphones
after plugging something in.

Takes are captured into a Matroska working file and converted to MP4 when you
stop, so a long recording is never lost to a half-written container. Stopping
waits for the encoder to close the file properly before importing it.

**Give the capture a moment before stopping.** Sound starts instantly, the first
picture takes a fraction of a second — a take stopped too early can contain audio
and no video, and Clipper now says so instead of importing a blank clip. Every
take also keeps FFmpeg's own log next to it (`<name>-ffmpeg.log`), and a failed
save quotes the end of that log so the reason is visible.

### Removing the webcam background

Background removal is **optional** — it is a plain dropdown, and `Off` records the
camera exactly as it comes out of the device (normal webcam take):

1. Pick **Webcam** as the mode.
2. Leave **Background** on *Off — record the camera as-is* for a normal take, or
   pick one of the removal styles below.
3. The start button tells you which you are about to do: *START WEBCAM
   RECORDING* versus *START WITH BACKGROUND REMOVAL*.

Choose **Background** in webcam mode:

- **Off — record the camera as-is** — no processing, the quickest path (FFmpeg
  records the camera directly).
- **Live AI (virtual green screen)** — segmentation runs on the camera feed in
  real time (MediaPipe selfie segmenter, GPU when available). The preview *is*
  the recording: the person is composited over green and the clip is imported
  with the **Chroma Key** effect enabled, so it keys out in the preview and the
  export. The status line shows the measured frame rate. The model is a one-time
  ~250 KB download, and this mode needs a GPU or a modern CPU to keep up at
  camera frame rates. While it runs you can adjust, and the choices are
  remembered next time:
  - **Background style** — *Chroma green (keyable)* composites over green and
    keys it out on import, so you can still tune the Chroma Key effect later;
    *Blurred background (baked)* blurs the camera behind you and bakes it into the
    clip, so no keying is needed at all;
  - **Edge smoothing** — blends each frame's matte with the previous one, which
    stops the cut-out flickering on hair and shoulders;
  - **Low-light boost** — brightens dim footage before it is segmented;
  - **Blur strength** — how strong the blurred background is (blurred style only).

Live takes are saved automatically into the capture cache and imported into
Project Media, so the *Output file* field is disabled in that mode.

- **Green screen (physical)** — record in front of a real green screen; the same
  Chroma Key effect is added to the clip. Cheapest option, zero segmentation.
- **AI segmentation (after recording)** — record normally; when you stop, Clipper
  runs the segmentation model over the take frame by frame and imports the
  version with the background removed. Highest quality on difficult edges, but a
  long take can take a while.

> Like OBS's background-removal plugin, the live mode produces a *virtual green
> screen* rather than a transparent file. That keeps the recording in a
> predictable WebM format and lets you refine the key with the Chroma Key
> controls (colour, similarity, blend) after the fact.

**Note:** if the status line reports fewer than 8 fps, drop the camera
resolution (720p) or lower the low-light boost — both cost GPU time per frame.

**Note:** the camera preview is released as soon as a *physical* screen or webcam
record starts (Windows only lets one application hold a camera), and comes back
when you stop. The live mode keeps the camera open because it records from the
composited canvas.

## 🗂️ Menus

The top bar has real menus, each showing the shortcut for the action:

- **File** — New Project, Open Project…, Save Project, Export Video…, Render Queue.
- **Edit** — Undo, Redo, Split at Playhead, Delete Clip (disabled when they would do nothing).
- **View** — Show/hide the AI Director and audio mixer, toggle snapping, switch single/dual viewer.
- **Tools** — Settings…, Keyboard Shortcuts…, Voiceover Studio, Record.
- **Help** — Keyboard Shortcuts…, About Clipper.

### Undo behaves like a video editor

A whole drag, trim, or slider sweep counts as **one** undo step, not one per mouse
movement. Clicks that change nothing are not recorded, so Undo always moves you
back to a visible previous state.

## ⌨️ Keyboard Shortcuts

Every action is rebindable: open **Help** in the top bar (or the keyboard icon,
or press `Ctrl + /`) to see the full list and change any binding.

| Action | Default |
| :--- | :--- |
| Play / pause | `Space` |
| Step back one frame | `←` |
| Step forward one frame | `→` |
| Toggle loop | `Ctrl + L` |
| Split clip at playhead | `Ctrl + B` |
| Delete clip | `Del` / `Backspace` |
| Undo | `Ctrl + Z` |
| Redo | `Ctrl + Shift + Z` (or `Ctrl + Y`) |
| Zoom timeline in | `Ctrl + =` |
| Zoom timeline out | `Ctrl + -` |
| Toggle snapping | `Ctrl + G` |
| Save project | `Ctrl + S` |
| Export timeline | `Ctrl + E` |
| Toggle audio mixer | `Ctrl + M` |
| Toggle AI Director | `Ctrl + I` |
| Toggle single / dual viewer | `Ctrl + D` |
| Show this shortcut list | `Ctrl + /` |

On macOS `⌘` works anywhere `Ctrl` is listed.

### Rebinding

1. Open the shortcut list (**Help**, the keyboard icon, or `Ctrl + /`).
2. Click the combination you want to change — it switches to *Press keys…*.
3. Press the new combination. `Esc` cancels.
4. Use the reset icon on a row to restore its default, or **Reset all** to restore
   everything.

Bindings are saved in local storage and survive restarts. A combination that is
already in use is rejected with a message naming the action that owns it.

> Shortcuts are suspended while you type in a text field (the AI Director chat,
> the search boxes, the project name, …), while a dialog is open, and for
> `Space`/`Enter` on a focused button — so typing a prompt never starts playback
> or undoes an edit.

## 🎬 Using the Editor

### Importing Media

1. Make sure the **Media** tab is selected in the top-left panel.
2. Click **Import** in the Media Bin (or drag files from your OS directly into the bin).
3. The app will automatically extract the duration and resolution using `ffprobe`.

### Source Preview

- Click any asset in the **Media Bin** to preview it in the source viewer.
- Use the source viewer's transport controls to play, pause, and scrub the source independently of the timeline.

### Editing the Timeline

- **Adding Clips**: Drag an asset from the **Media Bin** and drop it onto a track (V1, V2, A1).
- **Waveforms**: every clip that carries sound draws its waveform — video tracks included — so you can cut on a beat or a breath rather than by guesswork. A muted track's waveform is dimmed. Trimmed clips show the part of the source they use.
- **Moving Clips**: Click and hold the center of a clip to slide it to a new
  timestamp — or **drag it up or down onto another track** of the same kind (a
  video clip onto V2, an audio clip onto A2).
- **Trimming**: Grab the **left or right edge** of a clip to adjust its start/end points.
- **Selection**: Click a clip to select it. Use **Ctrl/Cmd+click** for multi-selection or **Shift+click** for range selection.
- **Group/Ungroup**: Use the timeline toolbar buttons to group selected clips so they move together.
- **Navigation**: Click **or drag** anywhere on the **Time Ruler** or empty track background to jump/scrub the playhead. The ruler labels time at whatever spacing fits your zoom level, with subdivisions between the labels and a marker at the end of the sequence.
- **Track controls**: Lock a track, mute/solo audio tracks, or hide video tracks from the preview. **+V** and **+A** in the corner of the time ruler add a video or audio track; the bin icon on a header deletes the track **and the clips on it** — undo (Ctrl+Z) puts both back, so a mis-click is recoverable. The last remaining track is protected.
- **Resizing panels**: drag the divider between the source panel and the preview, or the one above the timeline, to give either more room.
- **Split**: Select a clip and click the split button in the toolbar to split it at the playhead.

### Effects, Filters, Transitions, and Titles

- **Effects** tab: choose a color filter, audio filter, blend mode, or chroma key from the library to apply to the selected clip, then adjust its parameters below.
- **Filters** tab: apply one-click cinematic/B&W/vintage presets to the selected clip.
- **Transitions** tab: move the playhead to the boundary of two adjacent clips, pick a transition preset, then edit its type and duration in the active list.
- **Titles** tab: choose a title template, enter your text, and a text clip is added to the timeline at the playhead.
- **Audio** tab: apply normalize, noise reduction, fade-in, or fade-out to the selected clip.
- **Stickers** tab: pick a colour, then click any built-in shape to place it above the video at the playhead. **Import Sticker** copies your own PNG/WebP/GIF/JPG into the library; imported stickers can be removed with the trash button on hover.
- **Templates** tab: choose an intro, lower third, outro, or social template. Clipper prompts for the text of each layer and creates editable text clips with entrance animations at the playhead.

### Motion graphics (HyperFrames)

The **Titles** panel has a *Motion Graphics (HyperFrames)* section with five
templates: **Lower Third**, **Title Card**, **Stat Count-Up**, **Film Grain** and
**Vignette**. They are
rendered from HTML by HyperFrames, so they have real motion (wipes, count-ups,
fades) rather than static text.

Click one, enter the main text, and it renders and lands on the overlay track:

- Rendering runs the pinned HyperFrames CLI through `npx`, so the **first run can
  take 30–60 s** and needs Node.js plus network access; later runs are cached.
- Titles render on **green** and import with the **Chroma Key** effect enabled, so
  they key over your footage and stay adjustable. The **overlays** work
  differently: *Film Grain* renders on black and imports with **screen** blend,
  *Vignette* renders on white and imports with **multiply** blend — both are
  already finished, so no keying is involved (and no prompt: they only have
  numeric settings).
- GSAP is **vendored into the composition** (no CDN), so a render needs no network
  once the HyperFrames CLI itself is cached.
- Output size defaults to the project's 1920×1080 and duration to the template's
  default (3.5–4 s); both are adjustable.

The AI Director can use the same thing:

- *“Add a lower third for Ada Lovelace, Analyst.”*
- *“Put a title card on screen for 3 seconds.”*
- *“Show a count-up of 45% faster exports.”*

It calls `list_motion_graphics` to see the templates and `render_motion_graphic`
to produce one.

### Audio tracks and music

MP3/WAV/M4A files import like any other media and live on **audio tracks** (A1):

1. Import the file, then drag it onto the **A1** track (audio media is only
   accepted by audio tracks, and video/images only by video tracks).
2. Trim, split and move it like any clip; the **Effects** tab has volume,
   fades and audio filters, and the **Audio Mixer** has per-track faders.
3. Audio tracks are **mixed into the export**: music beds, voiceovers and any
   external audio you bring in are summed with the video's own sound, honouring
   clip volume, track fader, mute/solo and volume keyframes.

### Folders (media pool and exports)

Clipper keeps two folders, shown in **Settings → Folders**:

- **Media pool** — `…/Videos/Clipper/Media`. Drop music, b-roll, logos or
  anything else here and the AI Director can find it with `list_media_pool`
  (and import it with `add_asset`).
- **Exports** — `…/Videos/Clipper/Exports`. The export dialog defaults to this
  folder, and the Director's `export_timeline` writes here when no path is given.

### Previewing and Exporting

- Use the **center preview** to see your edits in real-time. Toggle between **Single** and **Dual** viewer modes with the button above the preview.
- Choose a preview-quality preset: **Auto** (default) uses a generated proxy whenever one exists, **Full/1/2/1/4** force a specific source. Proxies are generated in the background for 1080p+ sources.
- Click **Export** to open the render queue dialog, pick a preset, and queue the project for background rendering.
- Continue editing while exports process in the background.

---

## 🤖 AI Director Setup

The **AI Director** is a chat panel that can edit your timeline, generate media, and run exports for you. It supports multiple AI providers.

### 1. Supported Providers

- **Ollama** (default, local) — `http://localhost:11434`
- **OpenAI-compatible** — OpenAI, Groq, OpenRouter, Anthropic, local vLLM/llama.cpp, etc.

### 2. Provider Configuration

1. Open **Settings**.
2. Select the provider:
   - **Ollama (local)**: enter your Ollama server URL and model name (e.g. `llama3.2`).
   - **OpenAI-compatible**: enter the base URL (e.g. `https://api.openai.com/v1` or `https://openrouter.ai/api/v1`), paste your API key, and enter the model name (e.g. `gpt-4o-mini`, `openai/gpt-4o-mini`, or any custom ID).
3. If the model you want is not in the dropdown, type the exact model ID and press **Enter**.
4. Click **Save Settings**.

Settings are saved to `localStorage` and also synced to the Tauri backend when the Rust commands are available.

### 3. Install Ollama (if using Ollama)

1. Download and install Ollama from [ollama.com](https://ollama.com).
2. Pull a capable model (Llama 3.x is recommended for tool use):

   ```bash
   ollama pull llama3.2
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
   - *"Clone a voice from C:/samples/host.wav and call it Host."*
   - *"Replace the voice on this clip with Host."*

The Director is built to take a brief all the way to a release-ready export. It can add tracks,
group clips, correct captions, balance the mix, clone a voice, replace a speaker on a clip, remove
backgrounds, and keep references consistent — then save and export. You can still adjust anything
by hand; the chat and the panels edit the same project.

### 5. MCP Integration (External Clients)

Clipper ships a stdio MCP server so external clients (Claude Desktop, IDE agents, scripts) can drive the editor:

```bash
cd src-tauri
cargo build --bin mcp_server
cargo run --bin mcp_server     # speaks JSON-RPC over stdin/stdout
```

- **Tool catalog**: `mcp/tools.json` — one manifest shared by the app, the bridge, and the standalone server (69 tools).
- **When Clipper is running**, the standalone server detects the app's bridge port (`mcp-port.txt` in the local app-data folder) and proxies every call to the live project, credentials, and media engine.
- **When Clipper is not running**, it serves the standalone subset (`get_media_metadata`, `get_environment_status`, `generate_captions`, `suggest_cuts`, `analyze_color`, `list_stickers`, `add_asset`, `add_clip`, `export_timeline`) against a small in-memory project, and returns a clear error for app-only tools.
- Every call is validated against the manifest first: wrong argument names, types, enum values, or out-of-range numbers produce an error naming the argument.

Example session:

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_project_state","arguments":{}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"suggest_cuts","arguments":{"asset_id":"asset-1","threshold":0.35,"apply":true}}}
```

### 6. How the AI Director Works

The Director receives your current project state (assets, clips, selected clip, resolution, settings) and returns a JSON object with `thought`, `response`, and `tool_calls`. The app executes the tools in order through the same registry the MCP server uses, so the chat and external clients have identical capabilities and identical argument validation. The tool list in the prompt is generated from `mcp/tools.json`.

---

## 🌐 fal.ai Generation (Optional)

To generate video clips or images directly inside the AI Director:

1. Create a fal.ai account at [fal.ai](https://fal.ai) and generate an API key.
2. Open **Settings**.
3. Enable **fal.ai Generation**, paste your API key, and set a default model for each service:
   - **Text-to-Video Model** — used for text-to-video.
   - **Text-to-Photo Model** — used for text-to-image.
   - **Image-to-Video Model** — used when animating an existing image.

   **The model list comes from your Ollama server.** Open the model picker and you
see whatever `ollama list` would show — a model you pulled yourself (a "V4") is
there even though this build never heard of it. If the server is unreachable the
built-in suggestions stay as a fallback.

**Model ids are free text.** (fal.ai) fal retires and renames endpoints constantly, so
   the built-in list is only a set of shortcuts. Open the model you want on
   [fal.ai/models](https://fal.ai/models), copy its endpoint id (for example
   `fal-ai/flux/dev`, or something like `fal-ai/kling-video/v2.5-turbo/pro/text-to-video`),
   and paste it in — the full URL works too, it gets reduced to the id on blur.
   The field warns when a value does not look like an endpoint id, because a wrong
   id returns a 404 from fal at generation time.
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
- **Type check**: `npm run typecheck` (`tsc --noEmit`, uses the root `tsconfig.json`)
- **Tests**: `npm test` (frontend), `cargo test --all-targets` (backend)
- **Build**: `npm run tauri build`
- **Sticker generation**: `src-tauri/src/sticker_engine.rs` (shapes are drawn with signed-distance geometry and supersampled; no fonts or network required)
- **MCP catalog**: `mcp/tools.json`; Rust side `src-tauri/src/mcp_tools.rs`, TypeScript side `src/lib/toolSchema.ts` + `src/services/toolRegistry.ts`
- **Source analysis**: `src-tauri/src/analysis_engine.rs` (scene detection, colour statistics)
- **Template definitions**: `src/lib/templatesCatalog.ts`; applied by `src/services/libraryActions.ts`
- **Key UI Components**:
  - `src/components/DualViewer.tsx`
  - `src/components/EditorToolbar.tsx`
  - `src/components/LibraryPanel.tsx`
  - `src/components/FilmoraTimeline.tsx`
