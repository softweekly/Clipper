# Clipper Testing & Verification Guide

This document outlines the testing strategy and verification procedures for **Clipper**. Because Clipper is a hybrid application involving a React frontend, a Rust backend, and external binaries (FFmpeg, Ollama), it requires a multi-layered testing approach.

## ✅ Current suite at HEAD

| Suite | Command | Result |
| :--- | :--- | :--- |
| TypeScript | `npm run typecheck` | clean |
| Unit | `npx jest` | **516 tests**, 35 suites |
| Build | `npm run build` | passing (~15 MB dist, includes MediaPipe wasm) |
| End-to-end | `npx playwright test --project=mock` | **88 tests** |
| Rust | `cargo test --all-targets` | **226 tests** (+3 ignored real-render) |
| API | `cd api && pytest -q --ignore=cli*render*` | **52 tests** (render/worker need FFmpeg/Celery) |
| Lint | `cargo clippy --all-targets --all-features` | 0 warnings |

The ignored Rust tests are opt-in and hit the outside world: the HyperFrames real-render check
(`cargo test --lib hyperframes -- --ignored`) needs Node and network, and the ElevenLabs probe was
removed. Nothing in the default run depends on a network, a GPU, or a paid key.

## 🧪 Testing Layers

### 1. Environment Smoke Tests

**Goal:** Verify that the external dependencies required for the app to function are installed and accessible.

- **Tool**: `Clipper/scripts/smoke_test.sh`
- **What it checks**:
  - **FFmpeg**: Presence of `ffmpeg` and `ffprobe` in the system PATH.
  - **Ollama**: Connectivity to the Ollama API (`/api/tags`).
  - **Rust**: Availability of the `cargo` build tool.
- **How to run**:

  ```bash
  chmod +x Clipper/scripts/smoke_test.sh
  ./Clipper/scripts/smoke_test.sh
  ```

### 1b. Type Checking

**Goal:** Catch type drift between the React components, the Zustand stores, and the Tauri bridge types.

- **Tool:** `tsc --noEmit` using the project `tsconfig.json`.
- **How to run:**

  ```bash
  npm run typecheck
  ```

### 2. Frontend Unit Tests

**Goal:** Ensure the mathematical and structural integrity of the project state.

- **Tool**: Jest + ts-jest + jsdom
- **What it checks**:
  - **Library actions**: Sticker/template placement, overlay track selection, entrance keyframes, and template catalog integrity (`tests/libraryActions.test.ts`).
  - **Export segmentation**: Single- and multi-track segmentation, transitions, keyframe windowing, and effect→FFmpeg filter mapping (`tests/renderSegments.test.ts`).
  - **Timeline Math**: Verifies that adding/moving/trimming clips updates the project duration correctly.
  - **Split Logic**: Verifies that splitting a clip at the playhead creates two clips with correct durations and offsets.
  - **Boundary Checks**: Ensures clips cannot have negative start times or zero duration.
  - **Playhead State**: Confirms functional updates of the playhead position.
  - **History**: Confirms undo/redo and truncation of redo history on new actions.
- **How to run**:

  ```bash
  cd Clipper
  npm test
  ```

### 3. AI Director Response Parsing Tests

**Goal:** Ensure the AI Director's structured function-calling responses are parsed reliably.

- **Tool**: Jest + TypeScript
- **What it checks**:
  - Valid `thought/response/tool_calls` JSON is parsed correctly.
  - Empty `tool_calls` arrays are accepted.
  - Malformed JSON, missing `tool_calls`, and invalid tool-call entries are rejected gracefully.
- **How to run**:

  ```bash
  cd Clipper
  npm test
  ```

### 4. AI Integration & MCP Tests

**Goal:** Verify that the AI Director and standalone MCP server communicate with the media engine.

- **Mechanism**: Contract testing within `mcp_commands.rs`, `AiChat.tsx`, and `src/bin/mcp_server.rs`.
- **What it checks**:
  - **Structured function calling**: AI Director responses conform to a JSON schema with `thought`, `response`, and `tool_calls`.
  - **Error Recovery**: Verifies that the system handles "missing asset" or "invalid path" errors gracefully without crashing.
  - **Provider switching**: Settings save and load Ollama vs OpenAI-compatible provider configurations, including base URL, model, and secure API-key storage. The UI gracefully handles missing Rust storage commands by falling back to localStorage.
  - **Custom model IDs**: The model search dropdown accepts arbitrary model IDs via Enter key or a "Use custom model ID" option.
  - **Backend sync**: `AiSettings` changes in the frontend are pushed to the Rust backend via `setAiProviderConfig`.
  - **Selected-clip awareness**: `selectedClipId` is included in the project context so the AI Director can resolve "this clip" / "here" requests into `adjust_selected_clip` tool calls.
  - **Adjust clip parsing**: `parseDirectorResponse` correctly parses `adjust_selected_clip` and `add_keyframe` tool calls.
  - **MCP Bridge**: Confirms that `mcp_invoke_tool` routes `add_asset`, `add_clip`, and `export_video` correctly.
  - **Standalone MCP Server**: Confirms the `mcp_server` binary builds and responds to `initialize`, `tools/list`, and `tools/call` JSON-RPC messages.
  - **MCP State Sync**: When the Tauri app is running, the standalone `mcp_server` proxies tool requests to the live app via a local TCP bridge.
  - **Whisper**: Confirms `check_whisper_status` and `download_model` commands are registered.
- **How to run MCP server**:

  ```bash
  cd Clipper/src-tauri
  cargo build --bin mcp_server
  cargo run --bin mcp_server
  # Then send JSON-RPC messages via stdin, e.g.:
  {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
  {"jsonrpc":"2.0","id":2,"method":"tools/list"}
  {"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_media_metadata","arguments":{"path":"/path/to/video.mp4"}}}
  ```

### 5. fal.ai Video Generation Tests

**Goal:** Verify fal.ai integration components without requiring live API calls.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Default fal models | `cargo test --lib fal_client` | `default_fal_models()` returns non-empty id/name pairs |
| Image-to-data URL | `cargo test --lib fal_client` | `FalClient::image_to_data_url` encodes a PNG as a `data:image/png;base64,...` URI |
| API key storage | Run app + manual | Storing and retrieving the fal key via Settings reads/writes the OS credential manager |
| End-to-end video generation | Manual | With a valid fal key, asking the AI Director to generate a video clip produces a downloaded video asset placed on the timeline |
| End-to-end image generation | Manual | With a valid fal key, asking the AI Director to generate an image imports it into the media bin |
| Image-to-video from Media Bin | Manual | With a valid fal key, clicking the image-to-video button on an image asset produces a video asset in the media bin |
| Cost confirmation | Manual | Before any fal generation, a confirmation dialog warns that credits will be consumed |
| Progress events | Manual | While generation is running, status messages (Queued, Status, Downloading) appear in the AI Director chat |

### 5b. Sticker Engine & Still-Image Export Tests

**Goal:** Verify that sticker assets are generated correctly and that still images (with alpha) survive the export pipeline.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Shape catalog renders | `cargo test --lib sticker_engine` | Every supported shape rasterises to a 64×64 PNG that decodes |
| Transparency | `cargo test --lib sticker_engine` | Corner pixels are fully transparent, centre pixels fully opaque |
| Unknown shape rejected | `cargo test --lib sticker_engine` | Error lists the supported shape names |
| Deterministic file names | `cargo test --lib sticker_engine` | Same spec → same cached PNG name; sizes clamp to 64–2048 |
| Catalog on disk | `cargo test --lib sticker_engine` | `list()` writes all built-in stickers and reports their paths |
| Still image segment export | `cargo test --test export_golden` | A PNG renders to a ~full-length MP4 (looped, not a single frame) |
| Sticker overlay export | `cargo test --test export_golden` | Centre pixel shows the sticker colour, transparent corners show the video beneath |
| Still → video transition | `cargo test --test export_golden` | `xfade` between a PNG and a video succeeds (frame-rate/timebase normalised) |
| Animated scale export | `cargo test --test export_golden` | Scale keyframes produce visually different first/last frames |
| Cache keys | `cargo test --test export_golden` | Same file + params → same key; different params → different key; keys are path-safe |
| Thumbnail cache reuse | `cargo test --test export_golden` | A second `cached_filmstrip` call returns the same files without re-extracting |
| Waveform cache | `cargo test --test export_golden` | Cached envelope matches a fresh extraction and is reused |
| Audio proxy | `cargo test --test export_golden` | Video sources produce a reusable `.m4a`; images are rejected |

### 5d. Keyboard Shortcut Tests

**Goal:** Verify that shortcuts fire only where they should, and that rebinding
is safe and persistent.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Combo normalization | `npx jest tests/hotkeys.test.tsx` | Space/letters/arrows normalize; Cmd maps to Ctrl; modifier-only presses are ignored |
| Editable-target detection | `npx jest tests/hotkeys.test.tsx` | input/textarea/select/contenteditable/`role=textbox` (and their children) are treated as text entry |
| Interactive-target detection | `npx jest tests/hotkeys.test.tsx` | button/link/`role=button` swallow Space instead of the app |
| Combo parsing | `npx jest tests/hotkeys.test.tsx` | Modifier-only combos ("Ctrl", "Ctrl+Shift") have no key and are rejected |
| Conflict detection | `npx jest tests/hotkeys.test.tsx` | Binding a taken combo reports the owning action; aliases (Ctrl+Y) count as taken |
| Unique defaults | `npx jest tests/hotkeys.test.tsx` | No two default bindings (including aliases) collide |
| Store round-trip | `npx jest tests/hotkeys.test.tsx` | Bind/reset persists to localStorage; a fresh store loads saved overrides |
| Hook behaviour | `npx jest tests/hotkeys.test.tsx` | Fires on plain targets, never in text fields, never for Space on a focused button, suspended behind `[data-hotkeys-disabled]`, honours rebound combos |
| Typing in chat | Playwright E2E | Typing spaces in the AI Director prompt does not toggle playback |
| Text-field undo | Playwright E2E | `Ctrl+Z` inside the chat input leaves the timeline history untouched |
| Shortcut dialog | Playwright E2E | Lists bindings, rebinds a row, shows the "custom" badge, persists across reload, resets |
| Conflict UI | Playwright E2E | Rebinding to a taken combo shows an "already used" error |

### 5c. MCP Tool Layer Tests

The MCP layer is validated at three levels: the shared manifest, the Rust
bridge/server, and the TypeScript executor. All three read the same
`mcp/tools.json`, so these suites catch drift in either direction.

#### Manifest + validator (Rust)

| Test | Command | Expected |
| :--- | :--- | :--- |
| Manifest integrity | `cargo test --lib mcp_tools` | 69 tools with unique names, every tool has an object schema and a real description, and every tool has a handler (parity test) |
| Read-only flags | `cargo test --lib mcp_tools` | `get_project_state`/`search_transcripts` marked read-only, `add_clip` not |
| Required arguments | `cargo test --lib mcp_tools` | Missing required argument names the argument |
| Defaults | `cargo test --lib mcp_tools` | Declared defaults are filled in |
| Types, enums, bounds | `cargo test --lib mcp_tools` | Wrong type/enum/range/integer rejected with an actionable message |
| Unknown tools | `cargo test --lib mcp_tools` | Error lists the known tool names |
| Free-form objects | `cargo test --lib mcp_tools` | `texts` maps pass through untouched |

#### Bridge + standalone server (Rust)

| Test | Command | Expected |
| :--- | :--- | :--- |
| Per-tool timeouts | `cargo test --lib mcp_bridge` | Exports/generation get long budgets; edits stay short |
| Structured results | `cargo test --lib mcp_bridge` | Success embeds `structuredContent`; failure sets `isError: true` |
| Initialize payload | `cargo test --lib mcp_bridge` | Advertises protocol version, server name, and instructions |
| Standalone catalog | `cargo test --bin mcp_server` | `tools/list` matches the shared manifest |
| Protocol probes | `cargo test --bin mcp_server` | `ping`, `resources/list`, and `prompts/list` answer without errors |
| App-only tools | `cargo test --bin mcp_server` | Without the app, `get_project_state` explains that Clipper must run and lists standalone tools |
| Argument rejection | `cargo test --bin mcp_server` | Invalid arguments produce JSON-RPC `-32602` before dispatch |

#### Executor + validator (TypeScript)

| Test | Command | Expected |
| :--- | :--- | :--- |
| Schema mirror | `npx jest tests/toolSchema.test.ts` | TS validation matches the Rust rules (defaults, enums, bounds, integer checks) |
| Handler parity | `npx jest tests/toolRegistry.test.ts` | Every manifest tool has a handler; no orphan handlers |
| Editing tools | `npx jest tests/toolRegistry.test.ts` | add/split/trim/move/transition/keyframe/property changes update the store |
| Analysis tools | `npx jest tests/toolRegistry.test.ts` | transcript search, caption storage, cut suggestions (+optional splits), auto-colour effects, B-roll ranking/insert |
| Library tools | `npx jest tests/toolRegistry.test.ts` | `add_sticker` and `apply_template` place overlay clips |
| Safety gates | `npx jest tests/toolRegistry.test.ts` | Paid generation is refused when fal.ai is disabled or the confirmation hook declines |

#### Source analysis (Rust)

| Test | Command | Expected |
| :--- | :--- | :--- |
| Scene detection | `cargo test --lib analysis_engine` | A red→blue cut is detected near the 1s boundary |
| Minimum scene length | `cargo test --lib analysis_engine` | Clustered cuts are thinned and never closer than the minimum |
| Colour analysis | `cargo test --lib analysis_engine` | Dark footage is brightened, saturated footage is not pushed further, overexposed frames are darkened |
| Missing source | `cargo test --lib analysis_engine` | Clear "source not found" error |

#### Manual MCP smoke test

```bash
cd src-tauri && cargo build --bin mcp_server
# with Clipper running, every tool proxies to the live project:
echo '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_timeline_summary","arguments":{}}}' | cargo run --bin mcp_server
```

### 5h. Live Matte Tests

| Test | Command | Expected |
| :--- | :--- | :--- |
| Person mask selection | `npx jest tests/liveMatte.test.ts` | One mask is used as-is, two uses the person channel, multiclass inverts background |
| Alpha ramp | `npx jest tests/liveMatte.test.ts` | Smooth threshold: transparent below the band, opaque above, half-transparent at the midpoint |
| Hard threshold | `npx jest tests/liveMatte.test.ts` | Zero softness flips at the threshold |
| Clamping | `npx jest tests/liveMatte.test.ts` | Out-of-range confidence clamps to 0/255 |
| Mask pixels | `npx jest tests/liveMatte.test.ts` | RGBA buffer has alpha populated and black colour |
| Virtual green | `npx jest tests/liveMatte.test.ts` | Backdrop matches the chroma-key default (`#00ff00`) |
| Spatial blur | `npx jest tests/liveMatte.test.ts` | Radius 0 is a no-op, a lone spike spreads to neighbours, opaque stays opaque |
| Temporal smoothing | `npx jest tests/liveMatte.test.ts` | Blends toward the new frame, honours keep 0, clamps, restarts on size change |
| Low-light filter | `npx jest tests/liveMatte.test.ts` | `none` at 0, brighter with strength, monotonic, clamped |
| Live controls | Playwright E2E | Edge-smoothing and low-light sliders exist in live mode and accept input |
| Backdrop choice | Playwright E2E | Blur strength appears only for the blurred style |
| Background off | Playwright E2E | Default is "none", the button reads START WEBCAM RECORDING, the take imports with no key applied |
| Preference normalisation | `npx jest tests/liveSettings.test.ts` | Missing/invalid values fall back to defaults, numbers clamp, unknown backdrops are rejected |
| Preference persistence | `npx jest tests/liveSettings.test.ts` | Round-trips through localStorage, normalises on write, survives corrupt JSON |
| Chroma-key decision | `npx jest tests/liveSettings.test.ts` | Green needs keying; blurred does not |
| Live mode offered | Playwright E2E | Webcam mode lists “Live AI (virtual green screen)” and the matte canvas exists |
| Graceful fallback | Playwright E2E | With an unusable model the recorder explains the failure and switches to post-record segmentation |

> Real inference needs a camera and GPU, so it is verified manually: record a
> short webcam take in “Live AI” mode and confirm the preview and the imported
> clip both have the background removed.

### 5i. Auto-Reframe Subject Tracking Verification

The reframe geometry and mask-centroid math are unit-tested in `tests/reframe.test.ts`.
What is harder to test headlessly is the full pipeline: load a 4K clip, apply a
9:16 reframe, run MediaPipe segmentation on real decoded frames, and confirm the
resulting `transform.x/y` keyframes track the subject instead of drifting.

A headless verification harness is provided in `scripts/verify_auto_reframe.py`:

| Step | What it does |
| :--- | :--- |
| Synthetic 4K clip | Generates `tests/fixtures/auto-reframe-subject-4k.mp4` (3840×2160, 5 s) with a white person-like silhouette moving left to right. |
| Real segmentation | Downloads the same ONNX MediaPipe selfie-segmentation model the Rust backend uses and runs it on sampled frames. |
| Reframe math | Computes `maxPanX`/`maxPanY` exactly like `src/lib/reframe.ts`. |
| Pan tracking | Maps each mask centroid to a `transform.x` pan and asserts the pan increases monotonically with the subject’s motion. |
| Report | Writes `tests/fixtures/auto-reframe-report.json` with per-sample centroids and pan values. |

Run it with:

```bash
python scripts/verify_auto_reframe.py
```

Expected output:

```text
PASS: pan tracks subject (start=-1166.67, end=1166.67, range=2333.33, maxPanX=1166.67)
```

> GUI smoke test: load a real 4K clip, add it to the timeline, choose **Reframe → 9:16**, select the clip, click **Track**, and inspect the keyframes in the Keyframes editor. The `transform.x` curve should move opposite to the subject’s direction (panning the crop to keep the subject centered).

### 5g. Recording Tests

Command shape is unit-tested (no camera or desktop required); the UI flow is
covered in the browser suite.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Device parsing | `cargo test --lib recording_tests` | Video/audio names extracted; "Alternative name" lines and duplicates ignored |
| Screen + mic | `cargo test --lib recording_tests` | `gdigrab desktop`, `audio=<mic>`, `libx264`, output path last |
| Screen, muted, cropped | `cargo test --lib recording_tests` | `-offset_x`/`-video_size` present and `-an` when no audio |
| System audio | `cargo test --lib recording_tests` | Selected loopback device is used as the audio input |
| Webcam + mic | `cargo test --lib recording_tests` | `video=<camera>`, requested size, audio stream present |
| Webcam without mic | `cargo test --lib recording_tests` | `-an`, no `audio=` input |
| Mic only | `cargo test --lib recording_tests` | `-vn`, AAC audio, no video encoder |
| Missing devices | `cargo test --lib recording_tests` | Errors name the camera / microphone / audio device |
| Unknown mode | `cargo test --lib recording_tests` | Falls back to screen capture |
| Modes in the UI | Playwright E2E | Screen/Webcam/Mic buttons; audio-source picker with loopback option |
| Record + import | Playwright E2E | Start → status shows recording → stop → clip added to the media bin and timeline |
| Webcam UI | Playwright E2E | Camera list, resolution picker, preview element, three background options |
| Green screen | Playwright E2E | Clip imported with the green-screen key enabled |
| AI background | Playwright E2E | Segmentation runs on stop and the status reports neural segmentation |
| Mic-only UI | Playwright E2E | No camera picker; output path ends in `.m4a` |

### 5f. Text-Based Editing Tests

| Test | Command | Expected |
| :--- | :--- | :--- |
| Normalisation | `npx jest tests/transcriptSearch.test.ts` | Case, punctuation, and apostrophes are ignored |
| Token timing | `npx jest tests/transcriptSearch.test.ts` | Word times stay inside their segment and increase |
| Exact phrase | `npx jest tests/transcriptSearch.test.ts` | `it's bad` finds every occurrence with score 1 |
| Contraction variants | `npx jest tests/transcriptSearch.test.ts` | `it's bad` also finds “it is bad” in the transcript |
| Whisper typos | `npx jest tests/transcriptSearch.test.ts` | `its bad` matches both punctuation forms |
| No false positives | `npx jest tests/transcriptSearch.test.ts` | A different phrase returns nothing |
| Overlap merging | `npx jest tests/transcriptSearch.test.ts` | Overlapping handles become one window; clamped to source length |
| Window math | `npx jest tests/transcriptSearch.test.ts` | Handles add before/after and clip to the clip's visible span (speed-aware) |
| Build cut | `npx jest tests/toolRegistry.test.ts` | Clips match the computed windows, laid out back to back, offsets correct |
| Build cut handles | `npx jest tests/toolRegistry.test.ts` | Overlapping handles yield fewer clips than mentions |
| Remove segments | `npx jest tests/toolRegistry.test.ts` | Matched ranges are gone, gaps closed |
| Remove without ripple | `npx jest tests/toolRegistry.test.ts` | Gaps remain when `ripple: false` |
| Single undo step | `npx jest tests/toolRegistry.test.ts` | One undo restores the untouched clip |
| Transcript tool | `npx jest tests/toolRegistry.test.ts` | Returns timecoded segments; error explains how to generate one |
| Panel flow | Playwright E2E | Generate transcript → search → Build cut adds a clip |
| Panel remove | Playwright E2E | Remove splits the clip and reports the removed segment |
| Click to seek | Playwright E2E | Clicking a transcript line moves the playhead |
| Fuzzy search in UI | Playwright E2E | A near-miss query (`welcome bak`) still matches |

### 5e. Voiceover & Dictation Tests

| Test | Command | Expected |
| :--- | :--- | :--- |
| Voice id lookup | `cargo test --lib elevenlabs` | An exact `voice_id` resolves |
| Common-name lookup | `cargo test --lib elevenlabs` | `"Kevin"` resolves `"Kevin - Warm, Friendly"` |
| Case/whitespace | `cargo test --lib elevenlabs` | `"  rAcHeL "` resolves `Rachel` |
| Exact base preferred | `cargo test --lib elevenlabs` | `kevin` picks `Kevin - …` over `Studio Kevin` |
| Partial names | `cargo test --lib elevenlabs` | `adam` resolves `Adam - Deep Narrator` |
| No match | `cargo test --lib elevenlabs` | Error lists the available voice names |
| Empty input/library | `cargo test --lib elevenlabs` | Both are rejected |
| Setting clamps | `cargo test --lib elevenlabs` | Stability/similarity/style clamp to 0–1 |
| Error text | `cargo test --lib elevenlabs` | 401 responses surface the API message |
| Manifest parity | `npx jest tests/toolRegistry.test.ts` | `list_voices` and `generate_voiceover` have handlers |
| Generate by name | `npx jest tests/toolRegistry.test.ts` | Voice name is echoed, audio asset created, clip lands on `a1` |
| Skip timeline | `npx jest tests/toolRegistry.test.ts` | `add_to_timeline: false` leaves the timeline untouched |
| Voice list naming | `npx jest tests/toolRegistry.test.ts` | `call_name` is the short name (`Kevin`) |
| Settings section | Playwright E2E | ElevenLabs toggle reveals key + voice fields; default voice is `Rachel` |
| Gated panel | Playwright E2E | Voiceover tab explains how to enable it and opens Settings |
| End-to-end generation | Playwright E2E | Generating with voice “Kevin” reports the resolved name and adds a clip to `a1` |
| New chat | Playwright E2E | Clears the conversation and disables itself when empty |
| Mic button | Playwright E2E | Present with the “Talk to the director” label |
| Window title | Playwright E2E | The page title is exactly `Clipper` |
| Reply shape robustness | `npx jest tests/aiDirector.test.ts` | Object replies parse; malformed payloads never yield a non-string `raw` |

### 5j. Motion Graphics Tests

| Test | Command | Expected |
| :--- | :--- | :--- |
| Catalog + markup | `cargo test --lib hyperframes` | Every template generates a composition with `data-composition-id`, a paused timeline, no leftover placeholders |
| Size/duration/background | `cargo test --lib hyperframes` | Requested width/height/duration/background appear in the markup; duration clamps to 0.5–15s |
| Escaping + colours | `cargo test --lib hyperframes` | Text is HTML-escaped; invalid colours fall back to the template default |
| Unknown template / bad numbers | `cargo test --lib hyperframes` | Rejected; non-numeric numbers fall back safely |
| GSAP vendored | `cargo test --lib hyperframes` | Compositions contain the inlined library and no `cdn.jsdelivr.net` reference |
| Overlay templates | `cargo test --lib hyperframes` | Grain = black/screen, vignette = white/multiply, titles stay green/normal |
| Overlay compositing | `npx jest tests/toolRegistry.test.ts` | Grain imports with `blend-mode: screen` and no chroma key; titles still key |
| Real render (opt-in) | `cargo test --lib hyperframes -- --ignored` | Renders through the actual CLI and produces a ~duration MP4 (needs Node + network) |
| Panel flow | Playwright E2E | Clicking a motion graphic renders it and places a clip on the overlay track |
| Panel coexistence | Playwright E2E | Static title cards and motion graphics are both listed |
| Ruler maths | `npx jest tests/timelineEditing.test.ts` | Label spacing stays ≥64 px at every zoom, the step walks the ladder, minor ticks never carry labels, hours format as `h:mm:ss`, tick 0 always exists |
| Track management | `npx jest tests/timelineEditing.test.ts` | Video tracks insert above audio, audio appends, ids stay sequential, new tracks are unmuted/visible at full volume, a track with clips is not deleted, transitions of a removed track are dropped |
| Timeline audio ownership | Playwright E2E | After recording, every program preview `<video>` reports `muted`, so the mixer is the only thing making sound |
| Timeline UI | `npx jest tests/timelineEditing.test.ts` + Playwright | Ruler labels render, the add-track buttons sit in the ruler corner and do not move the playhead, tracks can be added and empty ones removed, deleting a track removes its clip and undo restores it, clips drag onto another track, both dividers resize their panels |
| Recording validation | `cargo test --lib media_engine` | Audio-only takes are reported as "stopped before the first frame" (short) or "no video track" (long), empty takes as "no streams", valid takes and audio-only modes pass, relative names resolve into an absolute recordings folder |
| Recording finalize | `cargo test --lib media_engine` | Temp Matroska path derivation; loopback devices flagged and plain microphones not; monitor rectangles parsed (including negative origins and malformed lines) |
| Loopback + monitors | `npx jest tests/recordingSources.test.ts` | A monitor maps to its capture rect, a missing monitor falls back to the desktop, system audio picks a loopback (never a mic) and explains what to enable |
| Recorder UI | Playwright E2E | The screen picker offers both monitors plus "All screens"; system audio lists only loopback devices, auto-selects one and restores the full list for microphone mode |
| Waveform slicing | `npx jest tests/waveformPeaks.test.ts` | Full-window clips keep every peak, offsets start at the right place, trims show only their span, speed widens the window, overshoot clamps, unknown duration passes through, garbage input is safe |
| Waveforms on video | Playwright E2E | A recorded video clip renders a waveform strip on the video track, not only on audio tracks |
| Chat composer | Playwright E2E | One line measures short, four lines measures taller, Shift+Enter keeps writing and Enter clears the box |
| v4 request shape | `cargo test --lib elevenlabs` | `eleven_v4*` requests carry stability/similarity but no `style`; v3 and older still carry it; inline tags survive verbatim |
| v4 in the UI | Playwright E2E | v4 and v4 Turbo are selectable, and the voiceover panel explains inline tags plus the missing Style slider |
| Voice settings ownership | `cargo test --lib elevenlabs` | Omitting `voice_settings` produces a request without the key (account settings win) while explicit settings are still sent and clamped; `parse_voice_settings` tolerates extra fields and missing ones |
| Ollama model list | `cargo test --lib ollama` + Playwright E2E | `/api/tags` payloads parse into sorted unique names, and the picker shows a mocked locally-pulled model that is absent from the built-in list |
| Account voice settings | Playwright E2E | The Settings toggle defaults to on, and the voiceover panel states that elevenlabs.io settings are in use |
| Voice list parsing | `cargo test --lib elevenlabs` | Entries missing/blank/null `voice_id` are skipped (the reported bug), nameless voices fall back to the id, unknown fields are ignored, truncated JSON and all-unusable lists report why |
| fal model ids | `npx jest tests/falModels.test.ts` | Pasted URLs, quotes, query strings and `/api` are reduced to the bare id; empty input stays empty; obvious non-ids are rejected |
| fal suggestions | `npx jest tests/falModels.test.ts` | Every suggested id passes the field's own check, survives normalisation unchanged, is unique per list, and the corrected Recraft path is pinned |
| fal model field | Playwright E2E | A custom id that is not in the suggestion list can be typed, a pasted URL is normalised on blur, and the value persists after Save |
| Composition validation | `cargo test --lib hyperframes` | Empty/oversized HTML and markup missing `data-composition-id`, `<script>` or `window.__timelines` are rejected with actionable messages |
| Composition assets | `cargo test --lib hyperframes` | Files are copied into `assets/`, names sanitised, collisions suffixed, missing sources reported |
| Composition tool | `npx jest tests/toolRegistry.test.ts` | Imports the render without touching the timeline; places it on request; requires `html` |
| Caption composition | `cargo test --lib hyperframes` | One clip per line with absolute timing, escaped text, short/empty lines dropped, tracks alternate, font scales with the frame |
| Caption tool | `npx jest tests/toolRegistry.test.ts` | Project captions render with a screen blend and the burn-in is cleared; explicit cues leave the project untouched; empty input errors |
| Caption panel | Playwright E2E | "Render styled captions" in the Transcript tab places an overlay clip |

### 5i. Audio Mixing & Folders Tests

| Test | Command | Expected |
| :--- | :--- | :--- |
| Audio reaches the render | `cargo test --test export_golden export_mixes_audio` | A music bed makes the output audible (`volumedetect` above -40 dB) while the same export without it is silent, and the duration is unchanged |
| Clip collection | `npx jest tests/renderSegments.test.ts` | Audio-track clips carry path/start/duration/offset, clip volume × track fader, and keyframes; sorted by start |
| Mute / solo | `npx jest tests/renderSegments.test.ts` | Muted tracks and non-soloed tracks are excluded (video solo counts too) |
| Non-audio assets | `npx jest tests/renderSegments.test.ts` | Stills, titles and missing paths are skipped |
| Folder layout | `cargo test --lib app_dirs_tests` | Media/exports resolve under `Clipper`, and pool files classify as video/audio/image |

### 6. End-to-End (E2E) Engine Tests

**Goal:** Validate the complete import-to-export pipeline using real FFmpeg invocations and synthetic test media.

- **Tool**: Rust integration tests in `src-tauri/tests/export_golden.rs`
- **What it checks**:
  - **Transition export**: Two synthetic videos are rendered with a dissolve transition via `MediaEngine::render_timeline`.
  - **Multi-track compositing**: Overlapping layers are composited and verified by reading back decoded frames (this caught a bug where only the bottom layer was rendered).
  - **Multi-track compositing**: Two synthetic videos are composited as layers with opacity, and the output is verified to exist and be non-empty.
- **How to run**:

  ```bash
  cd Clipper/src-tauri
  cargo test --test export_golden
  ```

### 7. Selection and Grouping Tests

**Goal:** Verify multi-selection and clip grouping behavior.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Group selected clips | `npm test -- tests/projectStore.test.ts` | `groupSelected` assigns the same `groupId` to selected clips |
| Move group | `npm test -- tests/projectStore.test.ts` | Moving one grouped clip moves all clips in the group by the same delta |
| Ungroup | `npm test -- tests/projectStore.test.ts` | `ungroup` removes `groupId` from all clips in the group |
| Split grouped clip | `npm test -- tests/projectStore.test.ts` | Splitting a grouped clip removes `groupId` from both resulting clips |

### 8. Speed / Time Remapping Tests

**Goal:** Verify per-clip speed control and split behavior.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Update clip speed | `npm test -- tests/projectStore.test.ts` | `updateClipSpeed` stores the new speed and clamps to [0.125, 8] |
| Speed affects split offset | `npm test -- tests/projectStore.test.ts` | Splitting a 2× sped clip advances the right clip's `offset` by twice the split distance |
| Speed export | `cargo test --test export_golden` + manual | FFmpeg `setpts`/`atempo` produce the expected output duration |

### 9. Volume Keyframes & Audio Effects Tests

**Goal:** Verify clip volume automation and audio filter state.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Volume keyframes state | `npm test -- tests/projectStore.test.ts` | `setClipKeyframe` / `removeClipKeyframe` add and remove volume automation points |
| Fade presets | `npm test -- tests/projectStore.test.ts` | `applyClipAudioPreset("fadeIn")` creates 0 → volume keyframes |
| Normalize filter | `npm test -- tests/projectStore.test.ts` | `applyClipAudioPreset("normalize")` adds an `audio-normalize` effect to the clip |
| Audio Library UI | Playwright E2E | Audio Library tab renders tool categories and disabled state when no clip is selected |

### 10. Export Presets Tests

**Goal:** Verify built-in and custom export presets.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Built-in presets | `npm test -- tests/exportPresetsStore.test.ts` | `getAllPresets()` includes YouTube, Reel, Web, and ProRes presets |
| Save custom preset | `npm test -- tests/exportPresetsStore.test.ts` | `addCustomPreset` returns the new preset id and it appears in `getAllPresets()` |
| Remove custom preset | `npm test -- tests/exportPresetsStore.test.ts` | `removeCustomPreset` removes the preset from the list |

### 11. Keyframe Animation Tests

**Goal:** Verify keyframe evaluation, preview, and export.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Keyframe interpolation | `npm test -- tests/keyframes.test.ts` | `evaluateKeyframes` clamps to first/last keyframe, linearly interpolates, and honors hold interpolation |
| Opacity keyframe export | `cargo test --all-targets` | `export_opacity_keyframes` renders a non-empty video with animated alpha |

### 12. Track Lock / Solo / Mute Tests

**Goal:** Verify per-track state controls.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Track state updates | `npm test -- tests/projectStore.test.ts` | `setTrackLocked`, `setTrackVisible`, `setTrackMuted`, `setTrackSolo` update the matching track flags |
| Defaults on load | `npm test -- tests/projectStore.test.ts` | `loadProject` applies default `visible/locked/muted/solo` to tracks that lack them |

### 13. Library Panel Tests

**Goal:** Verify the new library-style left panels render and apply items correctly.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Effects Library renders | Playwright E2E | Clicking the **Effects** tab shows categorized effect buttons |
| Filters Library applies presets | Manual / E2E | Selecting a clip and clicking a filter preset updates the clip's effects |
| Transitions Library adds transitions | Manual / E2E | Selecting the left clip of an adjacent pair and picking a transition creates it |
| Titles Library adds text clips | Manual / E2E | Choosing a title template prompts for text and adds a text clip at the playhead |
| Text clip preview | Manual | Text overlay renders in the timeline viewer with correct style and position |

### 13b. History, Menu, and Control Tests

**Goal:** Prove the editing controls actually change the project, and that no
button is a silent no-op.

| Test | Command | Expected |
| :--- | :--- | :--- |
| Drag is one undo step | `npx jest tests/projectStore.test.ts` | 40 `moveClip` calls inside a transaction add **one** history entry; one undo restores the pre-drag time |
| Separate gestures stay separate | `npx jest tests/projectStore.test.ts` | Two drags = two undo steps |
| Slider sweep coalesces | `npx jest tests/projectStore.test.ts` | 20 opacity updates without a transaction = one undo step |
| No-op edits are ignored | `npx jest tests/projectStore.test.ts` | Re-applying the same value adds no history |
| Undo/redo buttons | Playwright E2E | Disabled with empty history; Undo removes the clip, Redo restores it |
| Drag undo | Playwright E2E | A multi-step drag returns to the original x with a single Undo click |
| Menus | Playwright E2E | File/Edit/View/Tools/Help open, expose the expected items, and run them (Edit → Undo removes the clip; View toggles the AI panel) |
| Fullscreen | Playwright E2E | Requests fullscreen and flips its label to "Exit fullscreen" |
| Mixer close | Playwright E2E | The mixer header button closes the panel |
| Disabled states | Playwright E2E | Split/Delete disabled with the playhead outside any clip; enabled once the playhead is inside or a clip is selected |
| Accessible names | Playwright E2E | Every control in every left-panel tab has a name (catches dead icon buttons) |

### 14. E2E UI Tests (Playwright)

**Goal:** Exercise the full React UI in a real browser with mocked Tauri APIs.

- **Tool**: Playwright + Chromium
- **Mode**: Mock Tauri driver — the Vite dev server aliases `@tauri-apps/api/core`, `@tauri-apps/api/event`, and `@tauri-apps/plugin-dialog` to mock implementations so the app can run without the Rust backend.
- **Tauri driver mode**: Set `TAURI_DRIVER_URL` and run the `tauri-driver` project for full native app automation.
- **What it checks**:
  - App launches and renders main regions (media bin, timeline, tracks, ruler, dual viewer).
  - Media import adds an asset to the media bin.
  - Drag-and-drop from the media bin to the timeline creates a clip.
  - Source preview exposes playable controls for a selected video.
  - Track lock/solo/visible buttons toggle their visual states.
  - Clicking or dragging the timeline ruler updates the playhead.
  - Timeline zoom, snap, and grid toggles work.
  - AI settings provider picker, searchable model dropdown, and custom model ID with Enter key work.
  - Export button opens the export dialog after a clip is added to the timeline.
  - Stickers library lists built-in shapes, colour swatches select, and clicking a sticker places a clip on the overlay track.
  - Templates library applies a multi-layer template, creating one clip per layer on the overlay track.
- **How to run**:

  ```bash
  cd Clipper
  npm run e2e:install   # one-time browser install
  npm run e2e           # headless mock-mode suite
  npm run e2e:headed    # visible browser for debugging
  npm run e2e:tauri     # when running against tauri-driver
  ```

### 15. End-to-End (E2E) Manual Verification

**Goal:** Validate the complete user journey from import to export.

**The "Golden Path" Test Suite:**

| Step | Action | Expected Result |
| :--- | :--- | :--- |
| **1** | Import a video file | Duration and resolution appear in Media Bin |
| **2** | Drag clip to Timeline | Clip appears as a block at the correct X position |
| **3** | Drag clip near another clip boundary or playhead | Clip snaps and a green indicator line appears |
| **4** | Trim clip edge near a snap target | Edge snaps to the target time |
| **5** | Trim clip edge or click Split | Clip width changes; project duration updates |
| **6** | Move playhead by dragging the ruler | `VideoPreview` seeks smoothly to the dragged time |
| **7** | Change clip speed in EffectsPanel | Video/audio playback rate changes; export duration stays the same while source time is stretched/compressed |
| **8** | Prompt AI Director | AI executes a tool (e.g., `add_clip`) and project updates |
| **9** | Select a clip and ask the AI Director to 'shorten this by one second at the beginning' | The selected clip is trimmed from the start by 1 second |
| **10** | Select a clip and ask the AI Director to 'add a zoom here' | Scale keyframes are added to the selected clip |
| **11** | Select a clip and ask the AI Director to 'lower the volume' | The selected clip's volume is reduced |
| **12** | Enable fal.ai and ask the AI Director to generate a video clip | A generated video appears in the media bin and on the timeline |
| **13** | Ask the AI Director to generate a still image | A generated image is imported into the media bin |
| **14** | Click **Generate video from image** on an image asset in the Media Bin | A generated video is imported into the media bin |
| **15** | Confirm the cost dialog before fal generation | Generation proceeds only after user confirms |
| **16** | Watch generation progress | Status messages update in the AI Director panel while polling |
| **17** | Add effects / captions | Preview and export reflect the changes |
| **18** | Enable Chroma Key in EffectsPanel | Canvas preview masks the selected key color in real time |
| **19** | Adjust key color / similarity | Preview updates immediately; export uses FFmpeg `chromakey` |
| **20** | Add volume keyframes | `EffectsPanel` shows keyframes; audio playback follows automation |
| **21** | Enable noise reduction / normalize | Export applies the audio filters via FFmpeg |
| **21b** | Import a 4K clip and wait a few seconds | A `*_proxy.mp4` is generated automatically and the preview switches to it (`Quality: Auto`) |
| **21c** | Play a project with a 4K clip | The mixer plays the cached `.m4a` audio proxy instead of decoding the video again |
| **21d** | Record the screen, then stop | The take appears in Project Media and on the timeline |
| **21e** | Record from the webcam with “AI segmentation” selected | The background is removed on stop and the clip is imported |
| **22** | Select an export preset in ExportDialog | Resolution, codec, and bitrate update to match the preset |
| **22b** | Click a built-in sticker with a colour selected | A transparent PNG sticker is placed above the video at the playhead; it previews and exports with alpha |
| **22c** | Import a PNG sticker, then click it | The image is copied into the sticker library and placed on the timeline |
| **22d** | Apply the "Name Strap" template | Two text clips appear at the playhead with staggered starts and a slide-up/fade entrance |
| **23** | Save a custom export preset | Preset appears in the preset grid and persists across sessions |
| **24** | Lock a track | Lock icon highlights; clips on that track cannot be moved, trimmed, split, or deleted |
| **25** | Mute / solo a track | Audio mixer honors mute/solo state; soloing one track mutes all non-soloed audio tracks |
| **26** | Hide a video track | `VideoPreview` no longer renders clips from the hidden track |
| **27** | Add keyframes to opacity/transform/effects | `KeyframesEditor` records keyframes; `VideoPreview` interpolates them in real time |
| **28** | Render a clip with keyframes | Exported video reflects animated opacity, transform, and effects via FFmpeg |
| **29** | Open Export dialog and queue an export | Job appears in the Render Queue panel and processes in the background |
| **30** | Continue editing while rendering | UI stays responsive and queue shows live progress |
| **31** | Open exported file | A final `.mp4` is generated via FFmpeg with captions burned in |
| **31b** | Type a prompt containing spaces in the AI Director chat | The text appears normally and playback does not toggle |
| **31c** | Press `Ctrl+Z` while the chat input is focused | The text is undone, not the timeline |
| **31d** | Open Help → Keyboard Shortcuts, rebind "Split clip at playhead", reload | The new binding is shown with a "custom" badge and still works |
| **32** | Switch AI provider in Settings | Provider, base URL, model, and API key persist and the Director connects to the new provider |
| **32b** | Ask the Director to "find where I talk about pricing" | `search_transcripts` returns matching caption segments with time ranges |
| **32c** | Ask the Director to "suggest cuts and apply them" | `suggest_cuts` returns scene-change times and splits the clip |
| **32d** | Ask the Director to "fix the colour on this clip" | `auto_color` analyses the source and applies brightness/contrast/saturation effects |
| **32e** | Ask the Director to "add B-roll about the city" | `smart_broll` ranks bin footage and (when asked) places the best match on the overlay track |
| **32f** | Call a tool with a bad argument via an MCP client | The error names the argument and lists valid values; the app keeps running |
| **33** | Use a custom model ID | Typing an arbitrary model ID and pressing Enter stores it and uses it for chat |

## 🛠️ Troubleshooting Common Failures

| Failure | Cause | Fix |
| :--- | :--- | :--- |
| `ffprobe failed` | FFmpeg not in PATH | Install FFmpeg and add `/bin` to system environment variables. |
| `Ollama API error` | Server not running | Run `ollama serve` or check `OLLAMA_HOST` configuration. |
| `Whisper binary not found` | `whisper-cli` not in PATH | Install whisper.cpp CLI and add it to PATH, or copy it to the Clipper cache dir. |
| `Tauri panic` | Port conflict | Ensure no other process is using the Tauri dev port. |
| `Clip not found` | State mismatch | Restart the app to reset the `ProjectManager` state. |
| `AI settings save does nothing` | Rust storage commands missing | Fixed — the UI now saves to localStorage and syncs to the backend when available. |
| `Ollama 404 on custom model` | Provider routing mismatch | Fixed — non-Ollama providers use the OpenAI-compatible client; verify base URL and model. |
| `Library tabs are empty` | Placeholder panels replaced | All tabs now show library content; some are UI-only placeholders pending asset wiring. |
