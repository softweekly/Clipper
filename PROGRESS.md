> Last updated: timeline usability pass (time ruler, +V/+A in the ruler corner, cross-track drag,
> resizable panels, waveforms on every track), ElevenLabs v4, live Ollama model list, and recording
> hardening (finalize/remux, loopback audio, per-monitor capture).
> Project: Clipper — a Filmora 15-inspired AI video editor (NLE)
> Stack: React + TypeScript + Tailwind CSS, Tauri, Rust, FFmpeg

---

## 📍 Pick up here (session handoff)

**State at HEAD:** working tree clean. Verified locally: `npm run typecheck`, **258 Jest**
(17 suites), `npm run build`, **74 Playwright** (mock project), **102 Rust** (+1 ignored
real-render test), `cargo clippy --all-targets --all-features` = 0 warnings, and **48 MCP
tools** with a parity test that every tool has a handler (the standalone server asserts the
same count).

### What works end to end

- **Editing** — import (dialog + drag/drop), timeline playback, trim / move / **cross-track
  drag**, split, duplicate, delete, grouping, undo/redo (gesture-coalesced), keyframes,
  transitions, effects and filters, caption burn-in, export with the full audio mix, proxies,
  and cached thumbnails/waveforms.
- **Timeline UI** — adaptive **time ruler** (labels never collide at any zoom), **+V / +A** in
  the ruler corner, delete a track **with its clips** (undoable; the last track is protected),
  mute / hide / lock / solo, **resizable panels** via splitters, and **waveforms on every
  track** — video clips included, sliced to the trimmed range, dimmed when the track is muted.
- **Recording** — screen / webcam / mic, **per-monitor** capture, **system audio through a
  loopback device** (Stereo Mix, VB-Cable detected and offered first, auto-selected), capture
  written to Matroska then remuxed to MP4 after waiting for FFmpeg to close, `<name>-ffmpeg.log`
  kept for diagnosis, and a take with no video track is refused instead of imported blank.
- **AI** — Director chat with an auto-growing composer (Enter sends, Shift+Enter newlines),
  **Ollama models read from the server**, fal.ai with free-text model ids, ElevenLabs with
  voices by common name (tolerant `/voices` parsing), **v4 / v4 Turbo**, and **the per-voice
  settings saved on elevenlabs.io**, plus edit-by-text, the transcript panel, styled captions,
  motion-graphic templates and whole-composition rendering.
- **Graphics** — HyperFrames templates (lower third, title card, stat, grain, vignette) with
  vendored GSAP; `render_captions` for designed captions; `render_composition` for
  Director-authored intros/outros/promos (see `docs/promo-brief.md`, `PROMO_PROMPT.md`).

### Known gaps, in the order I would take them

1. **Waveform readability at the extremes** — the strip height is fixed, so clips under ~1 s
   read as a sliver and high zoom leaves the bars sparse. Scale bar width with zoom, or hide
   the strip below a pixel threshold.
2. **Surface Ollama fetch failures** — if `GET /api/tags` fails the picker silently falls back
   to the built-in list; say why instead.
3. **Show the account's voice settings** — `get_elevenlabs_voice_settings` exists and nothing
   calls it. Display the website's stability/similarity/style (read-only, or as slider seeds).
4. **v4 tag vocabulary** — the Director's guidance comes from the docs; a rejected tag form
   surfaces as an HTTP 400. Pin the accepted phrasing once one is seen.
5. **Long-take recording** — verified with a 3 s take only; a multi-minute take's
   finalize/remux has not been exercised here.
6. **Real composition render** — validation and asset staging are unit-tested, but an actual
   Director-authored promo through the CLI is not, and video *inside* a composition may show a
   frozen frame (the framework seeks the timeline, not the `<video>` element).
7. **Panel sizes are not persisted** between sessions.
8. **Chat composer fallback** — engines without `field-sizing` use the JS measuring path, which
   no test exercises.

### Needs your machine or accounts

- **System audio** requires **Stereo Mix** enabled (Windows: Sound settings → Recording →
  right-click → Show Disabled Devices) or a virtual cable such as VB-Cable. The app cannot
  enable it for you.
- **A longer recording** (a minute or more) should be tried once to confirm the finalize path.
- **Paid paths**: fal.ai generation and ElevenLabs synthesis cost money. Request shapes are
  tested; billed runs are not.

### Where things live

| Area | Files |
| --- | --- |
| Timeline UI | `src/components/FilmoraTimeline.tsx`, `TrackHeader.tsx`, `Splitter.tsx`, `AudioWaveform.tsx`, `src/lib/timelineRuler.ts`, `src/lib/waveformPeaks.ts` |
| Store | `src/store/projectStore.ts` (history, tracks, clips, captions, transitions) |
| Recorder | `src/components/RecordingPanel.tsx`, `src/lib/recordingSources.ts`, `src-tauri/src/media_engine.rs` |
| Voice | `src/components/VoiceoverPanel.tsx`, `src-tauri/src/elevenlabs_client.rs` |
| Graphics | `src-tauri/src/hyperframes.rs` (+ `src-tauri/vendor/gsap.min.js`), `src/components/TitlesLibrary.tsx` |
| Tool layer | `mcp/tools.json` (48 tools), `src/services/toolRegistry.ts`, `src-tauri/src/mcp_tools.rs` |
| Prompt docs | `PROMO_PROMPT.md`, `docs/promo-brief.md`, `docs/hyperframes-integration.md` |

### Fast verification

```bash
npm run typecheck && npm test && npm run build
npx playwright test --project=mock
cd src-tauri && cargo test --all-targets && cargo clippy --all-targets --all-features
cargo test --lib hyperframes -- --ignored --nocapture   # real render; needs Node + network
```

---

## 🎯 Project Goal

Build a desktop non-linear video editor that closely resembles the look and workflow of Wondershare Filmora 15, with real media import/export, timeline playback, AI-assisted editing, and extensible tool integration via MCP.

---

## ✅ Completed Features

### UI / UX

- [x] Filmora 15-style layout
  - Global top bar with menu, resource tabs, AI Director toggle, settings, green Export button
  - Left **Project Media** panel with native import, search, thumbnail grid
  - Center preview area with dual/single viewer mode, source and timeline previews, transport controls
  - Full-width bottom timeline with icon toolbar, time ruler, red diamond playhead, track headers, filmstrip clips, trim handles
- [x] Dark theme using Tailwind CSS
- [x] Drag-and-drop clips between media bin and timeline tracks
- [x] Transport controls: play/pause, frame step forward/backward, loop toggle
- [x] **Rebindable keyboard shortcuts** across playback, editing, timeline, project, and panel actions, with a searchable shortcut list (Help menu, keyboard icon, or `Ctrl+/`), per-row reset, conflict detection, and localStorage persistence
- [x] Shortcuts are ignored while typing in text fields, while a dialog is open, and for Space/Enter on a focused button (typing in the AI Director chat no longer toggles playback or undoes edits)
- [x] Recent projects dropdown in the top bar
- [x] **Consolidated Editor Toolbar** above the timeline — timeline actions (split, delete, undo/redo, group/ungroup) plus relocated per-asset AI actions (background removal, captions, proxy, generate video from image, remove background, image-to-video)
- [x] **Dual-viewer mode** — independent source and timeline previews, each with their own transport controls and a single/dual layout toggle
- [x] **Mixer toggle in the top header** for quick access to the audio mixer
- [x] **Voiceover tab**: ElevenLabs narration from a script, with a searchable voice picker that accepts common names ("Kevin") instead of voice ids
- [x] **AI Director chat controls**: a **New** button for a fresh conversation and a **microphone** button for dictation (Whisper locally, ElevenLabs Scribe as fallback)
- [x] **Library panels** for Effects, Transitions, Titles, Audio, Filters, Stickers, and Templates (previously placeholder tabs)
- [x] **Draggable playhead** — click or drag the ruler and track background to scrub smoothly through time

### Video Preview

- [x] Sync preview: playhead drives video seek and video time updates playhead
- [x] **Multi-layer compositing preview**: renders all active video-track clips as stacked layers with opacity, transform, blend mode, and filters
- [x] **Proxy-based preview quality switching** for large sources
- [x] **Dual-viewer preview** — source viewer for media-bin selection, timeline viewer for current sequence
- [x] **Text clip preview** — title cards render as CSS text overlays with position, color, font size, and background

### Timeline Editing

- [x] Multi-track timeline model (video, audio, caption tracks)
- [x] Add, move, and trim clips
- [x] Split clip at playhead
- [x] Delete clip under playhead
- [x] Clip effects applied in preview and export
- [x] Undo/redo history with bounded stack (max 50 states)
- [x] Timeline duration auto-recalculation on every edit
- [x] **Draggable playhead scrubbing** across the ruler and track background
- [x] **HTML5 drag-and-drop fallback** for dropping files directly into the media bin and dropping bin assets onto the timeline

### Effects & Libraries

- [x] Effects panel with 8 color/filter controls
  - blur, brightness, contrast, saturation, hue, grayscale, sepia, invert
- [x] CSS filter preview in `VideoPreview`
- [x] FFmpeg filter string translation during export
- [x] **Opacity, blend mode, transform controls** (X, Y, scale, rotation)
- [x] **LUT file path input** applied in FFmpeg export via `lut3d`
- [x] **Effects Library** — searchable/collapsible grid of effect categories that apply to the selected clip
- [x] **Filters Library** — one-click cinematic/B&W/vintage/stylized filter presets
- [x] **Audio Library** — audio tools (normalize, noise reduction, fade in/out) and placeholder sound effects
- [x] **Stickers Library with real assets** — 21 locally rasterised transparent-PNG shapes (star, heart, speech bubble, arrows, check/cross, burst, …), colour swatches, import of PNG/WebP/JPG/GIF, delete, and one-click placement on the overlay track
- [x] **Stickers render everywhere** — DOM preview (alpha), timeline thumbnails, and FFmpeg export with alpha-aware compositing
- [x] **Templates Library with real templates** — 9 multi-layer intro/lower-third/outro/social templates that create editable text clips at the playhead with fade/slide-up/zoom entrance keyframes

### Titles

- [x] **Titles Library** with title templates (Center Title, Lower Third, Top Banner, Neon Sign, Watermark)
- [x] Add a text clip to the timeline at the playhead with custom text
- [x] Text clip renders in preview with position, size, color, weight, and background
- [x] Text assets appear in the media bin with a text icon

### Transitions

- [x] Transition type model: `dissolve`, `fade_to_black`, `fade_from_black`, `wipe_right`
- [x] Timeline transition handles between adjacent clips
- [x] Transition-aware export segmentation
- [x] FFmpeg `xfade` + `acrossfade` rendering
- [x] **Multi-track transition compositing**: transitions on one video track are rendered as a layer within multi-track composited segments
- [x] **Advanced transitions UI**: 21 transition types, type/duration editor panel, per-transition duration slider clamped to adjacent clip lengths
- [x] **Transitions Library** — pick a transition preset to add between adjacent clips at the playhead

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

### Motion Graphics (HyperFrames)

- [x] **Motion-graphic factory**: three curated templates (`lower-third`, `title-card`, `stat-count-up`) generated as HyperFrames compositions, rendered to MP4 through the pinned CLI and imported as assets
- [x] Tools `list_motion_graphics` (read-only catalog) and `render_motion_graphic` (render → import → place on the overlay track), so the Director can add animated titles
- [x] Graphics render on green and import with the Chroma Key effect (or black + screen blend mode), keeping them editable in the timeline
- [x] Titles panel section with render status; template variables are validated and HTML-escaped, durations clamped to 0.5–15 s
- [x] **GSAP vendored** (`src-tauri/vendor/gsap.min.js`, inlined into every composition) — renders no longer depend on a CDN
- [x] **Overlay templates**: *Film Grain* (black backdrop, screen blend) and *Vignette* (white backdrop, multiply blend); templates carry their own `category`, `defaultBackground` and `blendMode`, and the importer composites accordingly instead of always keying green
- [x] Opt-in end-to-end render test (`cargo test --lib hyperframes -- --ignored`) proves a generated composition renders through the real CLI

### Timeline Usability

- [x] **Timeline audio had two owners**: the preview's `<video>` played a clip's sound while `AudioMixer` played it again through a Web Audio gain — two decoders, slightly different positions, so takes beat against themselves (and came out ~6 dB hot). The program preview layers are now always muted; the mixer is the only source of timeline sound, which is also where clip/track/master volume and keyframes are applied

- [x] **Time ruler**: adaptive ticks — the label interval is chosen from a ladder (0.5 s … 30 min) so labels never collide at any zoom, with minor subdivisions between them and a marker at the sequence end
- [x] **Track management**: `addTrack` / `removeTrack` (video tracks stack above the audio ones, ids stay sequential) with **+V** / **+A** buttons in the corner of the time ruler (clicks there no longer scrub the playhead); deleting a track takes its clips with it (the tooltip says how many) and is undoable, only the last remaining track is protected, and transitions that referenced the track are dropped. Mute/hide/lock/solo were already on the headers
- [x] **Resizable panels**: draggable dividers (pointer-captured) between the source panel and the preview, and above the timeline; sizes are clamped so a panel can never be dragged out of reach
- [x] **Clips slide across tracks**: dragging vertically onto another track of the same kind calls `moveClipToTrack`; locked tracks and cross-kind moves are refused
- [x] **Recordings no longer stack**: a take is appended after the last clip on its track instead of landing on the playhead, so three recordings sit side by side rather than on top of each other

### Screen Recording

- [x] **Silent failures made visible**: FFmpeg's stderr used to go to `Stdio::null()`, so nothing could be diagnosed. It is now written next to the take (`<name>-ffmpeg.log`) and the tail is quoted in any failure
- [x] **Takes are validated, not imported blind**: a capture with no video track (stopped before the first frame) or with no streams at all now errors with an explanation, instead of putting a blank clip on the timeline
- [x] **Absolute output paths**: the frontend asks for a bare file name, which used to land in the process working directory and import as a path nothing could read; relative names now resolve into the cache `recordings/` folder
- [x] Verified on the real machine: a 3 s screen take with Stereo Mix produced `["video","audio"]`, 2.1 MB, remuxed cleanly — the pipeline itself is sound, so the reported failures were edge cases of very short takes

- [x] **Saving no longer fails**: stopping used to sleep 800 ms and then kill FFmpeg, which left an MP4 without its index — the ffprobe error on save. It now waits for the encoder to close (up to 30 s) and only kills as a last resort
- [x] **Crash-safe capture**: FFmpeg records to `<name>-capture.mkv` and the take is remuxed (`-c copy`) into the requested MP4 on stop, so an interrupted capture is still playable
- [x] **Verified before import**: the result is probed; if the remux fails the Matroska capture is returned instead, and only a genuinely unusable file raises an error (with the bytes written)
- [x] **Pick which screen**: `list_displays` enumerates monitors via PowerShell, and `gdigrab` captures the chosen monitor's rectangle — no more fixed 1280×720 region
- [x] **System audio actually works**: DirectShow cannot list speakers, so `loopbackAudio` (Stereo Mix, VB-Cable, virtual-audio-capturer…) is detected separately, offered first for *System audio*, selected automatically, and, when absent, the panel explains how to enable one instead of silently recording a microphone

- [x] **Waveforms on every track**: video clips draw peaks as well as audio clips, inside the clip and under the filmstrip; the strip is dimmed when the track is muted so a silent track looks silent
- [x] **Trim-aware**: peaks are extracted for the whole source, so the strip is sliced by the clip's `offset`/`duration`/`speed` — a trimmed clip shows the seconds it actually uses (`slicePeaks`, unit-tested) instead of the head of the file
- [x] Peaks come from the **audio proxy** when one exists, so drawing a strip never re-decodes a 4K source
- [x] A missing or malformed waveform payload now draws a flat line instead of crashing the timeline

### Chat Composer

- [x] **The prompt box grows with the text**: it was a single-line `<input>`, so a multi-line brief was invisible while being written. It is a textarea now — one row until needed, capped at ~140 px, then scrolling
- [x] Sized with `field-sizing: content` where the engine supports it (immune to the panel's slide-in animation reflowing the measurement), with a JS measuring fallback for older engines
- [x] **Enter** sends, **Shift+Enter** inserts a newline

### Model & Voice Settings

- [x] **ElevenLabs v4 / v4 Turbo selectable**: ids confirmed against the account's `GET /v1/models` (`eleven_v4`, `eleven_v4_turbo`), listed alongside v3
- [x] **v4 has no Style slider**: `tts_body` omits `style` for any `eleven_v4*` model and keeps sending it for v3 and older (`supports_style_setting`), so the request matches what the model actually accepts
- [x] **The Director can direct a performance**: its tool description and system prompt now explain inline audio tags (`[whispers]`, `[laughs]`), writing one scene so context stitches, punctuation-driven pauses, v4 style-via-tags, and native multilingual output on cloned voices. The Voiceover panel states the same where the script is typed
- [x] Script text is passed through verbatim, so tags reach the model untouched (tested)

- [x] **Ollama models come from the server**: `list_ollama_models` reads `GET /api/tags`, so anything you pulled locally (a "V4") appears in the picker instead of only the curated names shipped in the build; the built-in list stays as a fallback when the server is unreachable
- [x] **ElevenLabs voice settings from your account**: `voice_settings` is now **omitted** from the TTS request when you leave the choice to elevenlabs.io, so the stability/similarity/style saved on the website win. A Settings toggle ("Use the voice settings from my ElevenLabs account", on by default) switches between that and the app's sliders, and `generate_voiceover` gained `use_voice_settings` for the Director
- [x] `get_elevenlabs_voice_settings` reads one voice's saved settings (`GET /voices/{id}/settings`), with a tolerant parser for the extra fields the API sends
- [x] The voiceover panel says which settings a generation will use

### Voice List Loading

- [x] **Tolerant `/voices` parsing**: one malformed entry used to fail the whole list ("missing field `voice_id` at line 1 column 4520"), so the picker could not load at all — entries without a usable id are now skipped, a nameless voice falls back to its id, and unknown fields are ignored
- [x] **Actionable failures**: a genuine parse error now echoes the start of the response, and a response where *no* entry had an id says so instead of handing back an empty picker
- [x] `parse_voices` factored out as a pure function so all of this is unit-tested without network access

### fal.ai Model Picking

- [x] **Suggestion list audited against fal** (2026-10-29, via each model page's `llms.txt`): `mochi-1` and `kling-video/v1/standard` were dead, `recraft-v3` was the wrong path (`recraft/v3/text-to-image`), and `flux-realism` is a private model — all corrected, and Kling 2.5 / Veo 3.1 / Hailuo 2.3 added
- [x] **Model ids are free text**: the three fal fields are text inputs with suggestions, not fixed dropdowns — any endpoint from fal.ai/models can be typed or pasted
- [x] Pasted model page URLs are reduced to the bare id (`https://fal.ai/models/fal-ai/flux/dev/api` → `fal-ai/flux/dev`), and a value that cannot be a fal id (`flux`, `fal-ai/`) is flagged before a request 404s
- [x] `src/lib/falModels.ts` owns the id helpers and the example list; the settings copy now says the list is a shortcut, not the catalogue (fal retires endpoints, so a hardcoded "catalogue" is always stale)

### Custom Compositions

- [x] **`render_composition`**: the Director can author a whole sequence (intro, outro, promo) as one self-contained HTML composition and render it
- [x] Validation before the CLI runs: `data-composition-id`, an inline `<script>`, a paused `window.__timelines`, and a size cap, with actionable errors
- [x] Referenced media is copied into `<project>/assets/` (name-sanitised, collision-suffixed, capped) so compositions can use real footage instead of only text
- [x] The vendored GSAP runtime is inlined into authored compositions (marker-tracked, so it is never injected twice) — no CDN, works offline
- [x] Results are imported into the media bin and left off the timeline unless `add_to_timeline` is set
- [x] `docs/promo-brief.md`: a tested-shape prompt for the 45s hero promo, plus variants and an iteration loop
- [x] `RenderedGraphic` reports the copied assets so callers know the exact `assets/<name>` paths

### Styled Captions

- [x] **HyperFrames caption overlays**: `render_captions` turns caption lines into a single composition (one clip per line, absolute timings, alternating tracks so neighbours never overlap) and renders it as a white-on-black overlay composited with **screen** blend
- [x] Configurable position (bottom/center/top) and font size that scales with the output frame; captions are HTML-escaped and short/empty lines dropped
- [x] Panel button in the Transcript tab plus a tool for the Director; project burn-in captions are cleared so exports do not contain both
- [x] `render_html` extracted so template graphics and captions share the CLI plumbing

### Audio & Folders

- [x] **Audio-only tracks are mixed into the export** — MP3/WAV/M4A clips on audio tracks (music beds, voiceovers, external audio) are summed into the rendered file with clip volume, track fader, mute/solo and volume keyframes; previously they played in the mixer but were missing from the output
- [x] Audio media only drops onto audio tracks (and video/images only onto video tracks), so the timeline can't end up with a music clip on V1
- [x] **Media pool + exports folders** (`…/Videos/Clipper/Media` and `…/Videos/Clipper/Exports`) created on first use, shown in Settings, exposed to the Director through `get_app_dirs` and `list_media_pool`
- [x] `export_timeline` defaults to the exports folder, named after the project

### Recording

- [x] Screen recording via `ffmpeg -f gdigrab` (full desktop or a chosen region)
- [x] **Webcam recording** (DirectShow) with camera picker, 720p/1080p/device-default sizing, and an optional microphone
- [x] **Microphone-only recording** (`.m4a`)
- [x] **System audio** capture through a loopback / “Stereo Mix” device, selectable per take
- [x] **Device enumeration** for cameras and microphones with a refresh button
- [x] **Live webcam preview** (released while recording so FFmpeg owns the camera)
- [x] **Webcam background removal**, three ways:
  - **live AI (virtual green screen)** — MediaPipe's selfie segmenter runs on camera frames in the webview (GPU delegate with CPU fallback), composited over green on a canvas that is both the preview and the MediaRecorder source, then keyed out by the Chroma Key effect;
  - physical green screen — the imported clip gets the **Chroma Key** effect automatically;
  - after recording — the segmentation engine runs on the finished take and the keyed version is imported, reporting whether neural segmentation or the fallback ran
- [x] Live matte reports measured frame rate, and falls back to post-record segmentation (with an explanation) when the runtime or model cannot start
- [x] **Temporal smoothing** (exponential moving average over the mask) and a spatial box blur, both tunable live with an "Edge smoothing" slider — removes the flicker and speckle the segmenter produces
- [x] **Low-light boost** applied before segmentation, tunable with a slider
- [x] A warning appears when the live matte drops below 8 fps
- [x] **Background removal is a per-take choice** — `Off` records a normal webcam take through FFmpeg; any other option uses the segmentation path. The UI states which one the start button will do, and live takes save automatically (the output field is disabled in that mode)
- [x] **Background style choice** for live mode: chroma green (keyed on import, tunable afterwards) or a **baked blurred background** (no keying needed, adjustable blur radius)
- [x] Live matte settings (smoothing, low-light, style, blur) persist in localStorage and apply to a running matte without restarting the model
- [x] Recordings are imported into the media bin and placed on the timeline automatically
- [x] Graceful stop via FFmpeg's `q` command, returning the finished file path

### Project Management

- [x] Project save/load via Tauri dialog
- [x] `.clipper` project file format (JSON)
- [x] Recent projects list in localStorage
- [x] 60-second autosave when project has content
- [x] `resetProject` action for clearing the current project

### AI / MCP

- [x] AI Director chat panel using local Ollama
- [x] Ollama system prompt with project-context tools
- [x] **Structured function calling**: Ollama responses conform to a JSON schema with `thought`, `response`, and `tool_calls`; the frontend executes tool calls and reports results
- [x] In-app `mcp_invoke_tool` Tauri command for `add_asset`, `add_clip`, `export_video`
- [x] Standalone stdio MCP server binary (`mcp_server`)
  - JSON-RPC transport plus `ping`, `resources/*`, `prompts/list`, and `logging/setLevel` probes
  - Proxies to the running app automatically, or serves the catalog standalone (all 48 tools; a parity test asserts it)
- [x] **Single shared tool manifest** (`mcp/tools.json`, version 1) compiled into the app *and* imported by the TypeScript registry, so Rust/TS can never drift
- [x] **Schema-driven argument validation** in both languages: required fields, types, enums, numeric bounds, integer checks, and defaults, with errors that name the offending argument
- [x] **Structured MCP results**: `content` + `structuredContent`, with `isError: true` for tool failures and JSON-RPC errors only for protocol problems
- [x] **Per-tool timeouts** (2 min default, 20 min for analysis/generation, 1 h for exports) instead of a flat 30 s limit that aborted long renders
- [x] **47-tool catalog** covering project state, analysis, editing, tracks, export, and generation:
  - Read/state: `get_project_state`, `get_timeline_summary`, `list_assets`, `get_media_metadata`, `get_environment_status`, `list_templates`, `list_stickers`
  - Analysis: `search_transcripts`, `get_transcript`, `generate_captions`, `suggest_cuts`, `analyze_color`, `auto_color`, `smart_broll`
  - Transcript editing: `build_cut_from_transcript`, `remove_transcript_segments`
  - Editing: `add_asset`, `add_clip`, `add_text_clip`, `add_sticker`, `apply_template`, `move_clip`, `trim_clip`, `split_clip`, `duplicate_clip`, `remove_clip`, `set_clip_properties`, `adjust_selected_clip`, `add_keyframe`, `remove_keyframe`, `add_transition`, `set_track_state`, `set_playhead`, `set_project_settings`, `save_project`, `export_timeline`, `undo`, `redo`
  - Generation: `generate_video_with_fal`, `generate_image_with_fal`, `generate_voiceover` (ElevenLabs, voice by name), `list_voices`
- [x] **One tool executor** shared by the AI Director chat and the MCP bridge (`src/services/toolRegistry.ts`), replacing two divergent switch statements
- [x] **Scene-change detection** (`ffmpeg scdet`) and **colour analysis** (frame luma/contrast/saturation with correction suggestions)
- [x] The AI Director system prompt is generated from the same manifest, so the chat advertises exactly what MCP clients see
- [x] **AI provider picker with model search**: Ollama, OpenAI, OpenRouter, Anthropic, and Custom providers; provider-specific base URL / API key prompts; searchable model dropdown; arbitrary custom model IDs via Enter key
- [x] **OpenAI-compatible provider routing fix**: any provider other than Ollama is sent through the OpenAI-compatible client
- [x] **AI settings persist in localStorage** and sync to the Tauri backend on every change
- [x] **Settings save no longer hangs** if backend storage commands are missing — falls back to localStorage

### Edit by Text

- [x] **Transcript matching engine** (`src/lib/transcriptSearch.ts`): whitespace/case/punctuation-insensitive matching with a token window that tolerates contraction variants (“it’s” / “its” / “it is”), word splits, and Whisper typos, reporting a similarity score
- [x] **`build_cut_from_transcript`**: turns every mention of a phrase into a clip with before/after handles, merging overlapping handles so footage is not duplicated, and laying the result out back to back (optionally replacing the track)
- [x] **`remove_transcript_segments`**: cuts spoken phrases out of the clips that use the asset — splitting as needed, deleting the ranges, and rippling the gaps closed
- [x] **`get_transcript`** tool for planning edits by text
- [x] **Transcript tab**: transcript generation, searchable timecoded lines, click-to-seek, handle inputs, and one-click Build cut / Remove
- [x] Both transcript operations are a single undo step

### Voiceovers & Dictation

- [x] **ElevenLabs integration** (`src-tauri/src/elevenlabs_client.rs`): API key in the OS credential manager, account voice list (cached 5 minutes), text-to-speech with model + stability/similarity/style settings
- [x] **Voices addressed by common name** — `"Kevin"` resolves to `"Kevin - Warm, Friendly"`; resolver handles exact ids, exact names, descriptor suffixes, prefixes, and partial matches, and lists available names when nothing matches
- [x] **Voiceover studio panel** with script editor, voice picker (datalist of account voices), model selector, and one-click placement on the audio track
- [x] **Voiceover settings** in the Settings dialog (enable, API key, default voice, model, sliders)
- [x] **AI Director dictation** — record with the mic button; transcribes via local Whisper or ElevenLabs Scribe, then sends the prompt automatically
- [x] **New chat** button clears the conversation (and stops any in-flight dictation)

### Proxy & Performance

- [x] Proxy media generation for high-res sources (540p edit proxies)
- [x] **Automatic proxies** — sources above 1080p get a 540p proxy generated in the background (sequential queue, 2 per pass) and the preview switches to it automatically
- [x] **Preview quality: Auto** — `Auto` (default) plays the proxy whenever one exists; `Full` always plays the original
- [x] **Audio-only proxies** — the mixer plays a 128 kbps AAC track instead of re-decoding 4K video for sound
- [x] **Thumbnail/filmstrip cache** — JPEGs are keyed by file identity and reused across sessions; filmstrips cap at 16 frames
- [x] **Waveform cache** — envelopes are stored as JSON next to the other derived media
- [x] **Debounced MCP state sync** — project JSON is coalesced (400 ms) instead of pushed on every edit
- [x] **Robust thumbnail extraction** — MJPEG-friendly pixel format plus retry at an earlier timestamp so end-of-clip frames do not fail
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
- [x] **Playwright E2E UI tests** covering app load, media import, drag-to-timeline, source preview, track controls, playhead scrubbing, timeline zoom, snap/grid toggles, AI settings provider/model/custom ID, export enablement, and draggable playhead

---

## 🚧 In Progress / Partially Complete

- [x] **Audio waveforms** — extraction is cached on disk by source identity, so long files are decoded once
- [ ] **Audio sound effects** — library UI exists, but generating/importing real SFX is not yet wired
- [ ] **ONNX / MediaPipe human segmentation** — real ONNX model download + per-frame alpha matte pipeline is implemented; chroma-key fallback remains if the model download or inference fails
- [x] **MCP state sync** — the standalone server proxies to the live app when it is running (see `mcp_bridge::start_server` + `mcp-port.txt`); the isolated in-memory project is now only a documented fallback

---

## 📋 Backlog (Not Yet Started)

### Editing

- [ ] Multi-select and bulk operations on clips
- [ ] Ripple delete / insert edits
- [x] **Clip grouping**: Ctrl/Cmd+click and Shift+click multi-selection, group/ungroup toolbar buttons, grouped clips move together
- [x] **Keyframe animation for effects and transforms**
- [x] **Speed ramping / time remapping**: per-clip speed control (0.125×–8×) with playback-rate preview and FFmpeg `setpts`/`atempo` export
- [x] **Magnetic snapping**: clips and trim edges snap to playhead, clip boundaries, and timeline zero with a visual indicator
- [x] **Track locking / solo / mute / visible**

### Effects & Compositing

- [ ] Full filter graph editor (node-based or stacked filters)
- [x] **Motion graphics / titles generator**: basic text-clip titles library
- [ ] Sticker / overlay library with real assets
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
- [x] **Batch export presets**: built-in presets (YouTube, Reel, Web, ProRes) and custom preset save/delete
- [ ] True GPU-driven preview rendering (WebGL/Canvas frame-accurate decoder)

### Project & Assets

- [ ] Asset management: relink missing files, duplicate detection
- [x] **Project templates and intro/outro libraries**: placeholders added
- [ ] Multi-project dashboard
- [ ] Cloud / backup integration

### MCP / AI

- [x] Robust MCP tool layer: shared manifest, schema validation, structured results, per-tool timeouts, analysis tools (`search_transcripts`, `suggest_cuts`, `analyze_color`, `auto_color`, `smart_broll`), and sticker/template tools
- [x] MCP bridge proxies to the live app; the standalone server serves the full catalog without the app (48 tools today)
- [x] fal.ai video generation in AI Director — text-to-video and image-to-video generation, user-supplied API key stored in OS credential manager, prompt enhancement toggle, model/duration settings, and auto-import of generated clips to the timeline.
- [x] fal.ai image generation, generation progress events, cost confirmation before generation, and fal tools exposed through the MCP bridge/standalone server.
- [x] Image-to-video from the Media Bin — hover button on image assets generates a video via fal.ai using the preferred image-to-video model, prompts the user for an animation description, and imports the result into the media bin.
- [x] AI Director selected-clip awareness — `selectedClipId` is passed to `AiChat`, included in the Ollama context, and used by `adjust_selected_clip`/`add_keyframe` tools so commands like 'shorten this by one second', 'add a zoom here', or 'lower the volume' apply to the currently selected timeline clip.
- [x] Configurable AI provider in AI Director — Ollama (default) or any OpenAI-compatible endpoint (OpenAI, Groq, OpenRouter, Anthropic, local vLLM, etc.) with per-provider base URL, model, secure API-key storage, and custom model IDs.
- [x] Richer MCP tool set: search transcripts, suggest cuts, auto-color, smart B-roll (plus stickers, templates, project/track management)
- [ ] MCP resource support for returning project state
- [ ] Streaming tool responses and progress
- [ ] Automatic project state synchronization between app and MCP server

### Quality & DevEx

- [x] E2E engine tests for import-to-export pipeline
- [x] AI Director structured response parsing tests
- [x] E2E UI tests with Playwright / Tauri driver — mock-mode Playwright suite covering app launch, media import, track controls, playhead, dual viewer, library panels, and export dialog; Tauri driver project configured for native app automation.
- [ ] Rust unit tests for media engine functions
- [x] CI pipeline for build, test, and clippy — GitHub Actions workflow with frontend build/test, Rust clippy/test, MCP server binary build, and E2E UI tests.
- [x] Code signing and installer packaging — Tauri bundle targets (NSIS/MSI), Windows PFX signing script, GitHub Actions release workflow, and `PACKAGING.md` documentation.

---

## 🐛 Fixed in this pass

### Recording fixes

- **The media bin ignored assets added from anywhere else.** `MediaBin` kept its own local list, so recordings, AI-generated clips, voiceovers, and stickers never appeared in *Project Media* (and the recording flow had nowhere to show its output). The bin now renders the project store's `mediaBin`, which is the single source of truth.
- **Background-removal output was an invalid container.** The segmentation engine copied AAC audio into a WebM (`-c:a copy`), and its chroma-key fallback encoded `yuva420p` with libx264 (no alpha support). Both paths now encode Opus in VP9, and the engine reports which method actually ran so the UI can say so.

### Voiceovers and chat

- **The chat could crash on a non-string model reply.** `parseDirectorResponse` assumed a JSON string; a provider (or a test double) returning an object made React render the object and blank the panel. The parser now accepts a string **or** a decoded object and always exposes a string `raw` for display.
- **App title** is now simply **Clipper** (window title and `index.html`), and the settings dialog is titled **Settings** since it covers AI, fal.ai, and voiceovers.

### Undo/redo and dead controls

- **Undo/redo appeared broken because history was per-mouse-move.** A 30-step clip drag created 30 undo entries, so one Undo click moved the clip by a few pixels and earlier edits were pushed out of the 50-entry history. History is now gesture-based: `pushHistory` takes a key, collapses consecutive updates of the same gesture within 600 ms, and timeline drags open an explicit `beginHistoryTransaction` / `endHistoryTransaction` span. One drag = one undo step, and no-op edits (a click that does not move a clip, a slider that lands on the same value) no longer touch history at all.
- **Four dead menu buttons** (File / Edit / Tools / View) now open real drop-down menus (`src/components/MenuBar.tsx`) with working commands and the current shortcut shown on each row: New/Open/Save/Export/Queue, Undo/Redo/Split/Delete, panel and viewer toggles, Settings, Keyboard Shortcuts, Record, About.
- **Dead icon buttons:** the audio-mixer header icon now closes the mixer, and the viewer's Fullscreen button really enters/exits fullscreen (and reflects the state).
- **Silent no-ops made visible:** Split and Delete are disabled unless the playhead is inside an (unlocked) clip or something is selected; the empty source viewer shows disabled transport controls instead of buttons that do nothing.
- **Collapsed AI panel** kept its chat mounted (so history survives) but is now `visibility: hidden` + `aria-hidden`, so its inputs are no longer reachable by keyboard when the panel is closed.

0. **Typing in the AI Director chat triggered global shortcuts** — the window-level handler ran for every keydown, so spaces toggled playback and `Ctrl+Z` undid timeline edits instead of editing text. All shortcuts now go through one hook that ignores editable targets and dialog scopes, and Space/Enter on a focused button is left to the button.

1. **Multi-track compositing dropped overlapping layers** — the composited export built `[v0]`/`[v1]` overlay inputs but never emitted the per-layer filter chains, so only the bottom layer reached the output. Now emitted, with tests asserting real pixel results.
2. **Transform/keyframe export generated invalid filters** — `scale`/`crop`/`pad` were emitted with `enable=` (unsupported) and a spurious `scale=iw*0`. Transforms now use expression-driven `scale` (`eval=frame`), `crop` panning, and `rotate`, and animated zooms are verified by a frame-difference test.
3. **Still images could not be exported** — image layers are now looped (`-loop 1`) and get a silent audio track so the concat demuxer keeps a consistent stream layout.
4. **Thumbnail scratch folders littered the repo** — relative scratch dirs are redirected to the OS cache directory and pruned after six hours.

## 🐛 Known Issues / Limitations

1. **Whisper binary not bundled** — The app downloads the model but requires the user to install `whisper-cli` / `whisper-main` and add it to PATH. UI alerts on failure.
2. **Background removal fallback** — Uses green-screen chroma key unless a real ONNX MediaPipe model URL is configured.
3. **Export path is no longer hardcoded** — The export dialog lets users choose the output file, preset, codec, and bitrate.
4. **Audio playback duplication** — Addressed: the mixer now uses a cached audio-only proxy for video clips, so mixing no longer forces a second full video decode.
5. **MCP server state** — Resolved: the standalone `mcp_server` proxies tool calls to the running app over the local bridge. Without the app it falls back to a small in-memory project and says so in every result.
6. **Sound-effect library is UI-only** — stickers and templates now create real assets, but the Audio library's sound effects are still placeholders.
7. **AI provider backend storage commands** — `store_ai_provider_api_key` and `set_ai_provider_config` exist in Rust; the frontend now gracefully handles their absence and falls back to localStorage.
8. **Sticker shapes are geometric** — built-in stickers are drawn from vector geometry (no font/emoji rasterising), so they ship as colourful shapes rather than emoji glyphs. Import your own artwork for anything else.

---

## 📊 Test & Build Status

| Command | Status |
| :--- | :--- |
| `npm run typecheck` | ✅ Passing (src + tests) |
| `npm run build` | ✅ Passing |
| `npm test` | ✅ 258 tests passing |
| `npx playwright test --project=mock` | ✅ 74 tests passing |
| `cargo check` | ✅ Passing |
| `cargo clippy --all-targets --all-features` | ✅ Passing |
| `cargo test --all-targets` | ✅ 102 tests passing |
| `cargo build --bin mcp_server` | ✅ Passing |

---

## 🗂️ Key Files

| Area | Path |
| :--- | :--- |
| UI entry | `src/App.tsx` |
| Timeline | `src/components/FilmoraTimeline.tsx` |
| Media bin | `src/components/MediaBin.tsx` |
| Dual viewer | `src/components/DualViewer.tsx` |
| Source/timeline preview | `src/components/VideoPreview.tsx` |
| Editor toolbar | `src/components/EditorToolbar.tsx` |
| Effects panel | `src/components/EffectsPanel.tsx` |
| Transitions panel | `src/components/TransitionsPanel.tsx` |
| Titles library | `src/components/TitlesLibrary.tsx` |
| Library panel shell | `src/components/LibraryPanel.tsx` |
| Effects catalog | `src/lib/effectsCatalog.ts` |
| Transitions catalog | `src/lib/transitionsCatalog.ts` |
| Titles catalog | `src/lib/titlesCatalog.ts` |
| Template catalog | `src/lib/templatesCatalog.ts` |
| Sticker assets (Rust) | `src-tauri/src/sticker_engine.rs` |
| Overlay placement | `src/lib/timelinePlacement.ts` |
| Template/sticker actions | `src/services/libraryActions.ts` |
| Media import helpers | `src/services/mediaImport.ts` |
| Proxy management | `src/services/proxies.ts` |
| Audio proxies | `src/services/audioProxies.ts` |
| Render segmentation | `src/lib/renderSegments.ts` |
| Shared MCP manifest | `mcp/tools.json` |
| Rust tool catalog + validator | `src-tauri/src/mcp_tools.rs` |
| Scene/colour analysis | `src-tauri/src/analysis_engine.rs` |
| Tool executor (TS) | `src/services/toolRegistry.ts` |
| Tool schema validator (TS) | `src/lib/toolSchema.ts` |
| MCP request handler | `src/services/mcpToolHandler.ts` |
| Shortcut definitions | `src/lib/hotkeys.ts` |
| Shortcut store | `src/store/hotkeyStore.ts` |
| Shortcut hook | `src/hooks/useGlobalHotkeys.ts` |
| Shortcut dialog | `src/components/HotkeysDialog.tsx` |
| Menu bar | `src/components/MenuBar.tsx` |
| Voiceover studio | `src/components/VoiceoverPanel.tsx` |
| Recorder panel | `src/components/RecordingPanel.tsx` |
| Live matte pipeline | `src/services/liveSegmentation.ts` |
| Matte maths | `src/lib/liveMatte.ts` |
| MediaPipe runtime vendoring | `scripts/vendor-mediapipe.mjs` |
| Recording commands | `src-tauri/src/media_engine.rs` (`RecordingRequest`, `build_recording_args`, `list_devices`) |
| Background removal | `src-tauri/src/segmentation_engine.rs` |
| Edit by text panel | `src/components/TranscriptPanel.tsx` |
| Transcript matching | `src/lib/transcriptSearch.ts` |
| ElevenLabs client (Rust) | `src-tauri/src/elevenlabs_client.rs` |
| Shared timeline commands | `src/lib/timelineActions.ts` |
| Audio mixer | `src/components/AudioMixer.tsx` |
| Audio waveforms | `src/components/AudioWaveform.tsx`, `src/services/waveforms.ts` |
| Export dialog | `src/components/ExportDialog.tsx` |
| Render queue | `src/components/RenderQueuePanel.tsx`, `src/store/renderQueueStore.ts` |
| AI Director parsing | `src/utils/aiDirector.ts` |
| AI provider config | `src/components/SettingsModal.tsx` |
| State store | `src/store/projectStore.ts` |
| API | `src/services/api.ts`, `src/services/projectService.ts` |
| Rust media engine | `src-tauri/src/media_engine.rs` |
| Rust AI engine | `src-tauri/src/ai_engine.rs` |
| Rust Ollama client | `src-tauri/src/ollama_client.rs` |
| Rust AI provider abstraction | `src-tauri/src/ai_provider.rs` |
| Rust segmentation | `src-tauri/src/segmentation_engine.rs` |
| Rust MCP server | `src-tauri/src/bin/mcp_server.rs` |
| Tauri main | `src-tauri/src/main.rs` |
| Types | `src/types/project.ts` |
| Tests | `tests/projectStore.test.ts`, `tests/libraryActions.test.ts`, `src-tauri/tests/export_golden.rs`, `e2e/app.spec.ts` |
| Docs | `SUMMARY.md`, `TESTING.md`, `PROJECT_PLAN.md`, `PROGRESS.md`, `INSTRUCTIONS.md`, `AGENT_DIRECTOR.md`, `PACKAGING.md`, `GETTING_STARTED.md` |

---

## 🏁 Next Recommended Milestones

1. [ ] **Audio sound-effect assets** — the only remaining placeholder library.
2. [ ] **True GPU-driven preview rendering** (WebGL/Canvas frame-accurate decoder) for 4K+ sources.
3. [ ] **Multi-project dashboard** and richer MCP resources (streaming progress, project-state resource).
