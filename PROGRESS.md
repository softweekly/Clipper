# Project Progress

> Last updated: Phase 3 · P2 — cuts snap to the beat.
> Project: Clipper — a Filmora 15-inspired AI video editor (NLE)
> Stack: React + TypeScript + Tailwind CSS, Tauri, Rust, FFmpeg

---

## 📍 Pick up here (session handoff)

**State at HEAD:** verified locally — `npm run typecheck`, **516 Jest** (35 suites),
**208 Rust** unit (+3 ignored real-render tests) plus 18 integration,
`cargo clippy --all-targets -D warnings` = 0, Playwright mock suite **88/88**.
Plan of record: `docs/upgrade-plan-round-2.md` (Sprints A–D and Phase 3 · P2 shipped;
remaining: P3 SFX orchestrator, then the two XL features P1 and P4).

### What shipped this session

#### Phase 3 · P2 — beat matching

- **`src/lib/beatMatch.ts`** (pure, 15 Jest tests) — `solveBeatGrid()` is a DP over
  (cut boundary × beat) with a **strict monotone** constraint (two cuts never share a beat) and
  an unmatched state costing 0.5, so a boundary far from every hit is reported instead of
  dragged. Cost is squared distance minus a 0.002·strength bonus, so strong beats break ties
  without pulling a cut off its mark. `planBeatMatch()` turns matches into per-clip actions by
  walking a cursor, which keeps the track gap-free: `aligned` (within a frame), `trim_end`
  (always safe), `extend_end` (only when unused source remains at the tail), `manual` (with the
  exact seconds missing). Every action carries `targetStart`/`targetDuration`, so applying it
  never fights the cursor.
- **`beat_match` tool** — detects the grid with the existing `detect_beats`, derives a tolerance
  per cut from the clip length (`min(max_shift, max(0.05, duration × 0.2))`), and returns a
  proposal table (clip, cut at, lands at, shift, action) plus BPM/beat counts. `apply=true`
  trims and re-positions the track inside one history transaction; blocked clips are reported,
  never forced. Prompt guidance: run it on a music-driven montage instead of hand-nudging.
- 5 handler tests (proposal leaves the timeline untouched, apply lands the cut on the beat and
  closes the gap, one undo restores, single-clip refusal, empty beat grid).

#### Round 2 · Sprint D — taste learning from reversals

- **`src-tauri/src/reversal_analyzer.rs`** — reads the edit log, keeps only *user undos of
  Director edits* (resolved through `reverted.eventId`), classifies the reverted call into a
  taste pattern (trim direction, speed direction, transitions, splits, colour, audio presets,
  graphics, removals, moves) and proposes a candidate once the **same** pattern has been
  reverted at least `min_count` times (default 3). One undo counts once; unknown tools and
  redos are ignored; evidence ids are capped at 5 while the count keeps growing.
  `analyze_reversal_lessons` command wraps it over `read_edit_events`.
- **Candidates are proposals, never writes.** `src/lib/memoryCandidates.ts` keeps dismissals
  (stable per pattern id, so they survive new evidence) and the **"Learn from my edits"** opt-out
  in localStorage — with no stored value, a corrupt value, or unavailable storage the default is
  *on* rather than silently off.
- **UI**: `DirectorMemoryDialog` gained a "Learned from your edits" section — the sentence that
  would be stored, its evidence line, confidence and tools, with **Keep** (saves through the
  existing `save_director_memory_entry` with `source: "reversal"`) and **Dismiss**. With learning
  off, nothing is even read from the log.
- 8 Rust tests (threshold, own-edit filtering, trim direction, de-duplication, ordering/evidence,
  capping, unknown tools, director-undo/redo) and 8 Jest tests for the dismissal + toggle logic.

#### Follow-ups closed after Sprint D

- **Reviews that see (D2 polish)** — `critique_cut` with `include_frames=true` now captures its
  own evidence when no frames are named: one contact sheet per sampled clip (head / middle /
  tail, 4 cells each at 320 px) via `captureReviewFrames()`, unreadable media skipped, and the
  stills are attached to the result so the user sees exactly what the reviewer saw.
- **Pacing in the rubric (D3 follow-up)** — `buildCritiqueContext()` now ships the *measured*
  curve (downsampled to ≤40 points via `downsampleCurve`) and `pacing_deviation` (the largest
  planned-vs-measured mismatches, |delta| ≥ 0.25, capped at 8, via `pacingDeviations`/`compareToPlan`).
  The critique prompt gained a pacing rubric line: at most one finding, quoting both numbers,
  nothing to report inside 0.25. 3 Jest tests cover frames-on/text-only sampling, the 3-clip
  head/middle/tail pick, and the measured curve reaching the context.

#### Round 2 · Sprint C — review, telemetry, and pacing

- **Edit telemetry (E4)** — `src-tauri/src/edit_history.rs` (per-project JSONL, capped at 500
  events, sanitised project ids, append/prune/read + 5 tests) and `src/services/editTelemetry.ts`
  (actor scope, batching, best-effort flush). `executeTool` now snapshots clips around every
  mutating call and records `{actor, tool, args, affectedClipIds, gestureId}` only when the diff is
  non-empty; `ToolContext.actor` is `director` for chat, blueprint and MCP calls, `user`
  otherwise. `projectStore.undo/redo` note the reversal, so "user undid a Director edit" is a
  recorded fact (`reverted: {eventId, tool}`) rather than an inference.
- **Self-review (D1)** — `src-tauri/src/critique.rs` (rubric prompt over the release checklist,
  tolerant JSON extraction, score clamp, area/severity normalisation, 8-finding cap, 6 tests) and
  the `critique_cut` command/tool. Findings carry executable `suggestedToolCalls`, rendered as a
  **review card** (`chat-review`): score, summary, per-finding Apply/Dismiss and Apply all —
  Apply runs plain registry calls, so fixes are undoable and need no extra model turn.
  `buildCritiqueContext()` ships a compact clip/caption/transition snapshot to the reviewer.
- **Pacing plans (D3)** — `src/types/pacing.ts` + `src/lib/pacing.ts` measure intensity
  **deterministically** from cut density, shot length and transition density (so a curve never
  depends on a model guess), and `compareToPlan()` pairs a planned curve with the measured one.
  `src-tauri/src/pacing.rs` holds the plan generator (arc + curve + scenes, clamped/ordered/capped)
  behind the `generate_pacing_plan` command/tool, which stores the plan on the project
  (`setPacingPlan`). `get_timeline_map` returns both curves and the chat draws a ribbon under the
  band chart (solid = measured, dashed = planned). `critique_cut` now receives `pacing_plan`, so a
  review can say whether the cut landed the arc.
- Also fixed on the way: `loadProject` silently dropped `transitions` and `masterVolume`
  (a saved mix or transition list disappeared on reopen); it now carries both plus the plan.
- Prompt: `critique_cut` is now step 5b of the Director workflow ("self-review, apply
  high-severity findings, then preview"), with a "Self-review" section in `AGENT_DIRECTOR.md`.

#### Round 2 · Sprint B — eyes and a map

- **Frame capture (E2)** — `src-tauri/src/frame_probe.rs`: `capture_frame` (single still,
  cached by file identity + time + width) and `contact_sheet` (numbered 3×N grid sampled
  across a range, composed in Rust with the `image` crate and a hand-rolled 3×5 digit font —
  no font files, no `drawtext` build dependency). Cache lives in `cache/clipper/frames`.
  Three tools (`capture_frame`, `contact_sheet`, `probe_clip_frames`) return image artifacts;
  `probe_clip_frames` maps a clip's trimmed range through its speed curve.
- **Vision plumbing** — `message` parts already supported images, so this added the missing
  pieces: `chat_with_ai` takes `image_paths` (capped at 4 per turn), `model_supports_vision()`
  is a curated id check exposed as the `model_capabilities` command, and `AiChat` runs **one
  bounded follow-up turn** after a frame-producing tool call so a vision model can actually
  react (frame tools are filtered out of the follow-up to prevent a capture loop).
- **Timeline map (U2)** — `get_timeline_map` returns per-track clip blocks plus transitions
  and a `timeline-map` artifact; the chat (Sprint A renderer) draws it with click-to-seek.
- Prompt + docs: `server.instructions` and `AGENT_DIRECTOR.md` gained a "Seeing the cut"
  section and the rule "never assert visual content without a captured frame".

#### Round 2 · Sprint A — see it, edit it as text

Three enablers landed together because they share one substrate: a tool result can now
carry rich artifacts, and the Director can show the cut instead of describing it.

- **Chat artifacts (E1)** — `src/types/chat.ts`, `src/lib/chatArtifacts.ts`,
  `src/components/ChatArtifact.tsx`. Tool results may include `artifacts: [...]`
  (`image`, `video`, `table`, `svg`, `timeline-map`); the chat renders them inline, images
  open in a lightbox, timeline-map blocks seek the playhead, and raw SVG is sanitized
  before injection. Artifacts survive re-renders and are attached from every execution
  path (chat turn, blueprint, workflow, refinement).
- **Draft previews (E3)** — `src/lib/preview.ts` + `render_preview` in the shared manifest.
  Range-scoped, proxy-friendly draft rendered through the *real* export pipeline
  (`buildRenderSegments` / `buildAudioMixClips`), scaled to `max_width` (default 640),
  cached by an FNV hash of the render payload, and emitted as a playable video artifact.
  Clip slicing reuses `trimClipHead` / `sliceClipSpeed`, so a draft of a ramped clip plays
  at the same rate as the export. `timelineSignature()` powers the chat's **Stale** badge.
  `AppDirs` gained a managed `Previews/` folder (created on first use).
- **Text-as-timeline (U1)** — `apply_transcript_edit` rebuilds an asset's clips from a
  segment-index order: omitted indices are cut, repeated indices are duplicated, and the
  whole edit is one undo step (one `layoutSourceWindows` pass). The Transcript panel gained
  a **Document** mode that stages cut / move / duplicate locally with a live change count
  and duration estimate, then applies with one button. Search mode is unchanged.
- Prompt + bridge: `server.instructions` and `AGENT_DIRECTOR.md` now tell the Director to
  preview before asking for feedback and to prefer `apply_transcript_edit` for textual
  edits; `render_preview` got a 30-minute bridge timeout.

#### Auto-reframe subject tracking runtime verification

The auto-reframe math was already unit-tested, but the full segmentation +
decoded-frame pipeline had never been exercised on real(istic) footage.

- Added `scripts/verify_auto_reframe.py`:
  - Generates a synthetic 4K clip (`tests/fixtures/auto-reframe-subject-4k.mp4`, 3840×2160, 5 s) with a white person-like silhouette moving left to right.
  - Downloads the same ONNX MediaPipe selfie-segmentation model the Rust backend uses (`segmentation_engine.rs`).
  - Extracts sampled frames with FFmpeg.
  - Runs real segmentation inference on each sample.
  - Computes mask centroids and maps them to `transform.x`/`transform.y` pan values using the same math as `src/lib/reframe.ts`.
  - Asserts pan tracks the subject (start negative, end positive, monotonic increase, meaningful range relative to `maxPanX`).
  - Writes a detailed JSON report to `tests/fixtures/auto-reframe-report.json`.
- Ran the harness successfully:
  - `PASS: pan tracks subject (start=-1166.67, end=1166.67, range=2333.33, maxPanX=1166.67)`
- Also cleaned up recently introduced Rust test unwrap/expect warnings in `src-tauri/src/cloud_sync.rs` and `src-tauri/src/director_memory.rs` by introducing a test-only `must()` helper.
- Updated `TESTING.md` with the new auto-reframe verification section.

### Progress against the autonomous Director vision

- [x] Step 1: Scene understanding & browser panel.
- [x] Step 2: "Generate edit from source" command.
- [x] Step 3: Follow-up refinement loop.
- [x] Step 4: Automated finishing pass.
- [x] Idea 3: Cloud sync / remote project storage for the project dashboard.
- [x] Auto-reframe tracking runtime verification.
- [ ] Long-term local AI: deferred; kept in memory.

### Bugs worth remembering

No new gotchas introduced this session. The opengrpe/scanner duplicate-code warning
between the two test `must()` helpers is intentional shared test utility code; it is
not a functional issue.

---

## 📍 Pick up here (previous session handoff)

**State at HEAD:** verified locally — `npm run typecheck`, **430 Jest** (30 suites),
**175 Rust** (+3 ignored real-render tests), `cargo clippy --all-targets -D warnings` = 0.
and the new `e2e/stock-overlays.spec.ts` **2/2** against the mock project. The full Playwright
suite was **not** re-run this session; only the stock-overlay spec and `motion-graphics.spec.ts`
were exercised.

### What shipped this session

#### Stock overlay effects (Blender → Clipper)

A generator pipeline rather than a folder of clips. One parameterised script per effect,
rendered headlessly, shipped as **VP9 WebM with a real alpha channel**, embedded in the binary
and materialised into the cache on first use.

- **5 overlays shipped**, each with 3 presets in `stock/overlays/manifest.json`:
  *Lightning Strike* (Energy), *Light Leak* (Light), *Dust Motes* (Particles),
  *Lens Flare* (Optics), *Film Burn* (Film). All visually verified frame by frame.
- **`light_sweep` is deliberately not shipped.** Two renders read as a broad moving spotlight
  rather than a narrow bar. The module exists at
  `tools/blender_effects/effects/light_sweep.py` but is excluded from the Rust catalog, the
  manifest and the bundle. Do not re-add it without a different mask approach.
- Harness `tools/blender_effects/render.py` sets up the scene, renders RGBA PNGs with
  `film_transparent`, encodes with ffmpeg, and **fails loudly if the alpha plane cannot be
  decoded** — see the gotchas below.
- Wired into the UI: `list_stock_overlays` / `ensure_stock_overlay` Tauri commands →
  `src/services/stockOverlays.ts` → a *Stock — Energy / Light / Particles / Optics / Film*
  section in the Titles library. Clicking imports the clip onto the overlay track with its
  blend mode already applied.
- Full write-ups: `docs/blender-effects.md` (pipeline, ~40 effect recipes with cost tiers) and
  `docs/blender-mcp.md` (the MCP server setup, for interactive authoring).

#### DaVinci Resolve template import

`scripts/ingest_resolve_templates.py` parses Fusion `.setting` files and turns them into
HyperFrames compositions.

- **149 templates** across 18 categories, zero parse failures, from the "Starter Pack 2.0"
  `.drfx` bundle. 79 non-title elements (gradients, icons, pointers, arrows, backgrounds) are
  recorded in `src/lib/resolveSkipped.json` with a reason instead of being silently dropped.
- **Easing is derived from the source spline.** An audit of 3,061 segments established that
  Fusion handle coordinates are *absolute*; curves are normalised to 0..1 and evaluated by an
  injected `__makeEase` function (no GSAP plugin needed). 80 templates carry a curve.
- **Fonts are bundled**: 14 weighted faces from the pack, embedded with `include_bytes!` and
  wired with `@font-face`, so renders do not depend on installed fonts.
- **149 preview thumbnails** copied to `public/resolve-previews/` and shown in the picker.
- `MotionGraphicDialog` replaces the old single `window.prompt`: one control per template
  variable (text / colour / number, with the accent bar as a toggle).
- Plan and remaining gaps: `RESOLVE_IMPORT_PLAN.md`.

#### Preview crash fix (chroma-key canvas)

Using a lower-third could blank the whole UI on play. `VideoPreview` was creating a fresh
`<canvas>` **per layer per animation frame** for chroma keying — an allocation storm that could
freeze or crash the renderer. Canvases are now memoised per clip, recreated only when the video
dimensions change, with `willReadFrequently` on the 2D context.

### Bugs worth remembering

Each of these cost real time and is easy to reintroduce:

1. **VP9 alpha needs `-auto-alt-ref 0`** — otherwise the alpha plane is silently dropped to
   `yuv420p`.
2. **Alpha must be verified with `-c:v libvpx-vp9` explicitly.** The auto-selected decoder
   ignores the VP9 alpha side channel, so every frame reads back fully opaque and a naive check
   passes on broken output.
3. **Zero emission is not transparent.** `film_transparent` removes the *world*, not geometry: a
   tube at emission strength 0 is still opaque **black**. Flicker must drive `object.hide_render`.
4. **Blender's up axis is +Y**, and the harness camera looks down −Z. Placing a "vertical" bolt
   in Z renders a horizontal rod.
5. **A soft mask must reach zero before the plane edge.** Generated coords run 0..1, so the
   nearest edge is 0.5 from centre; `shading.py` caps its fade at 0.45 or a faint rectangle shows.
6. **`VectorMath` only exposes a scalar `Value` output for `LENGTH`** — `MULTIPLY` has none, which
   is why the axis masks use `SeparateXYZ` + `Math(ABSOLUTE)`.
7. **Soft alpha needs high samples.** EEVEE's stochastic transparency at 12 samples added grain
   that both looked bad and *doubled* the file size; 48 samples is cleaner and smaller.
8. **Check the embedded copy.** Assets live twice (`stock/overlays/` and
   `src-tauri/assets/overlays/`). A stale copy silently ships the previous render — compare
   sizes / `cmp` after every render.

### TODO — in the order I would take them

1. **Launch the app and confirm the overlays preview with alpha.** Everything is unit- and
   e2e-tested against a *mocked* bridge; nothing yet proves the webview decodes VP9 alpha.
   `npm run tauri dev`, add a Lightning Strike, check the background is transparent (not black).
2. **Shrink `film_burn.webm` (4.2 MB) and `light_leak.webm` (2.9 MB).** Both are large because of
   EEVEE grain on big soft areas. Denoising or more samples should reduce size *and* sharpen
   them. The three biggest overlays total ~7 MB embedded.
3. **Fix or drop `light_sweep`.** Needs a genuinely different mask (gradient-node band or a
   shader-only approach), not parameter tuning.
4. **Populate the thin catalogs.** `src/lib/effectsCatalog.ts` still has only **one** entry under
   *Blur & Distort* and two under *Audio*. Cheap catalog work with no render cost — the fastest
   visible win remaining.
5. **Resolve import leftovers** (see `RESOLVE_IMPORT_PLAN.md`): pixel-diff renders against the
   pack previews, model the shape-only elements, surface the fuller `controls` list.
6. **Auto-reframe tracking runtime** (carried over) — MediaPipe path typechecks but needs a GUI
   run with real footage.
7. **Built-in LUT look tuning** (carried over) — grade the four bundled looks by eye.

### Fast verification

```bash
npm run typecheck && npx jest && npm run build
cd src-tauri && cargo test --all-targets && cargo clippy --all-targets -- -D warnings
npx playwright test --project=mock                                 # full E2E suite
npx playwright test --project=mock e2e/stock-overlays.spec.ts     # just the new spec
```

Asset sync check — run after any re-render:

```bash
for f in stock/overlays/*.webm; do b=$(basename "$f"); \
  cmp -s "$f" "src-tauri/assets/overlays/$b" && echo "MATCH $b" || echo "STALE $b"; done
```

Re-render one effect:

```bash
"/c/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b --factory-startup \
  --python tools/blender_effects/render.py -- --effect film_burn \
  --out stock/overlays/film_burn.webm --seconds 1.2 --fps 30 \
  --width 1280 --height 720 --samples 48
```

Render cost on this machine: **~110–180 s** for a 1.2 s 720p clip at 48 samples. Treat library
builds as a batch job.

### Where things live (new this session)

| Area | Files |
| --- | --- |
| Effect harness | `tools/blender_effects/render.py` (scene, render, encode, alpha self-check) |
| Effect primitives | `tools/blender_effects/effects/params.py` (guarded readers), `effects/shading.py` (soft-mask materials, planes) |
| Effect modules | `tools/blender_effects/effects/{lightning,light_leak,dust_motes,lens_flare,film_burn}.py` (plus unshipped `light_sweep.py`) |
| Shipped assets | `stock/overlays/*.webm` + `manifest.json` (params, presets, render settings), mirrored in `src-tauri/assets/overlays/` |
| Overlay backend | `src-tauri/src/stock_effects.rs` (catalog, `include_bytes!`, cache materialisation, 3 tests); commands in `src-tauri/src/main.rs` |
| Overlay frontend | `src/services/stockOverlays.ts` (`buildStockOverlayClip`, `placeStockOverlay`), `src/components/useLibrarySources.ts`, `src/components/TitlesLibrary.tsx` |
| Blender docs | `docs/blender-effects.md`, `docs/blender-mcp.md` |
| Resolve import | `scripts/ingest_resolve_templates.py`, `src/lib/resolveCatalog.json`, `src/lib/resolveSkipped.json`, `src-tauri/src/resolve_catalog.rs`, `src/components/MotionGraphicDialog.tsx`, `src-tauri/assets/fonts/`, `public/resolve-previews/` |
| Preview chroma key | `src/components/VideoPreview.tsx` (memoised offscreen canvases) |
| Overlay E2E | `e2e/stock-overlays.spec.ts`, `e2e/mocks/tauri-core.ts` |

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

### Stock Overlay Effects (Blender)

- [x] **Generator harness, not a clip library**: `tools/blender_effects/render.py` builds a scene, renders RGBA PNGs with `film_transparent`, encodes VP9 WebM with alpha, and refuses to finish unless the alpha plane decodes
- [x] **5 shipped overlays** — *Lightning Strike*, *Light Leak*, *Dust Motes*, *Lens Flare*, *Film Burn* — each parameterised (seed/colour/intensity) with 3 presets in `stock/overlays/manifest.json`
- [x] Overlays embedded with `include_bytes!`, materialised into the cache by `ensure_stock_overlay`, and listed in the Titles library as *Stock — <category>*; clicking imports and places them on the overlay track with their blend mode applied
- [x] Shareable shader primitives (`effects/params.py`, `effects/shading.py`) so a new effect is one small module, plus a documented ~40-effect recipe list with cost tiers (`docs/blender-effects.md`)
- [x] `light_sweep` built but **not shipped** — read as a moving spotlight rather than a bar
- [ ] Not proven in the real app: that the webview decodes VP9 alpha (E2E runs against a mocked bridge)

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
  - Proxies to the running app automatically, or serves the catalog standalone (all 69 tools; a parity test asserts it)
- [x] **Single shared tool manifest** (`mcp/tools.json`, version 1) compiled into the app *and* imported by the TypeScript registry, so Rust/TS can never drift
- [x] **Schema-driven argument validation** in both languages: required fields, types, enums, numeric bounds, integer checks, and defaults, with errors that name the offending argument
- [x] **Structured MCP results**: `content` + `structuredContent`, with `isError: true` for tool failures and JSON-RPC errors only for protocol problems
- [x] **Per-tool timeouts** (2 min default, 20 min for analysis/generation, 1 h for exports) instead of a flat 30 s limit that aborted long renders
- [x] **69-tool catalog** covering project state, analysis, editing, tracks, export, and generation:
  - Read/state: `get_project_state`, `get_timeline_summary`, `list_assets`, `get_media_metadata`, `get_environment_status`, `list_templates`, `list_stickers`
  - Analysis: `search_transcripts`, `get_transcript`, `generate_captions`, `suggest_cuts`, `analyze_color`, `auto_color`, `smart_broll`
  - Transcript editing: `build_cut_from_transcript`, `remove_transcript_segments`, `delete_transcript_range`, `dub_transcript`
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
- [x] **Freeform speed curves**: keyframed playback rate with a draggable logarithmic graph, per-point linear/hold/ease/ease-in/ease-out/bezier easing, five presets, curve-aware segment splitting, warp-aware waveforms, and exact curve integration shared by preview/mixer/export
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
- [x] MCP bridge proxies to the live app; the standalone server serves the full catalog without the app (69 tools today)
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
| `npm test` | ✅ 430 tests passing (30 suites) |
| `npx playwright test --project=mock` | ✅ 84 tests (81 last full run + 2 new overlay specs; only the overlay spec re-run this session) |
| `cargo check` | ✅ Passing |
| `cargo clippy --all-targets --all-features` | ✅ Passing |
| `cargo test --lib` | ✅ 146 tests passing (+3 ignored real-render) |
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
| Upscale | `src-tauri/src/media_engine.rs` (`UpscaleEngine`), `src-tauri/src/fal_client.rs`, `src/components/UpscaleDialog.tsx` |
| Render segmentation | `src/lib/renderSegments.ts` |
| Speed curve math | `src/lib/speedCurve.ts` |
| Speed curve editor | `src/components/SpeedCurveEditor.tsx` |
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
| Draft preview plan / slicing | `src/lib/preview.ts` |
| Frame capture + contact sheets (Rust) | `src-tauri/src/frame_probe.rs` |
| Edit telemetry (TS + Rust) | `src/services/editTelemetry.ts`, `src-tauri/src/edit_history.rs` |
| Self-review rubric (Rust) | `src-tauri/src/critique.rs` |
| Pacing curve (TS) + plan generator (Rust) | `src/lib/pacing.ts`, `src-tauri/src/pacing.rs` |
| Reversal learning (Rust) + dismissal state (TS) | `src-tauri/src/reversal_analyzer.rs`, `src/lib/memoryCandidates.ts` |
| Beat matching (solver + plan) | `src/lib/beatMatch.ts` |
| Review card | `src/components/ChatArtifact.tsx` |
| Chat artifact types + parser | `src/types/chat.ts`, `src/lib/chatArtifacts.ts` |
| Chat artifact rendering | `src/components/ChatArtifact.tsx` |
| Document transcript mode | `src/components/TranscriptPanel.tsx` |
| Round 2 plan of record | `docs/upgrade-plan-round-2.md` |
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

1. [ ] **Phase 3 · P3 SFX orchestrator**: cue detection from transcript + scene changes against the audio library (dedupe within 1s, lead-ins, missing-SFX suggestions).
2. [ ] **Phase 3 · P1 Viralizer**: hook scoring → 9:16 variants with captions, as separate projects.
3. [ ] **Phase 3 · P4 A/B variants**: duplicated projects, variant metadata, compare view.
4. [ ] **Auto-reframe tracking runtime** — run the MediaPipe path on real footage and fix what breaks.
5. [ ] **Audio sound-effect assets** — the only remaining placeholder library.
6. [ ] **True GPU-driven preview rendering** (WebGL/Canvas frame-accurate decoder) for 4K+ sources.
7. [ ] **Preview cache pruning** — in-session cache is bounded; files in `Previews/` and `cache/clipper/frames` are not yet swept.
