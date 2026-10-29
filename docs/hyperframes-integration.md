# HyperFrames × Clipper: integration research

**Date:** 2026-11-01
**Question:** can the HyperFrames skills we have add anything to Clipper's AI Director and MCP tool set?

## TL;DR

Yes — the strongest fit is **rendering motion-graphic *assets* for the Director to
place**, not replacing the timeline. HyperFrames turns HTML/CSS/GSAP into a
deterministic MP4 with one CLI call, and its registry already contains the exact
things our editor is weakest at: animated lower thirds, title cards, logo stings,
charts, and styled captions.

Recommendation: add an **opt-in "motion graphic factory"** (`list_motion_graphics`

+ `render_motion_graphic` MCP tools) that renders a parametrised composition into
the media bin. Keep Clipper as the assembly tool.

## What HyperFrames actually is

+ A composition is an **HTML file** whose timing is declared with `data-*`
  attributes (`data-composition-id`, `data-duration`, `data-track-index`,
  `data-start`), animated by a single **paused GSAP timeline** registered at
  `window.__timelines["<id>"]`.
+ The CLI (`npx hyperframes …`) validates (`lint`, `check`), previews, and
  **renders to MP4** by screenshot-capturing a browser at a fixed frame rate.
+ Output is deterministic by contract: no render-time clocks, no unseeded
  randomness, no network at runtime — which is exactly what an asset factory
  needs.
+ Requires **Node 22+** and FFmpeg (we have Node 24 and FFmpeg already).

## Feasibility check (measured here)

| Step | Result |
| :--- | :--- |
| `npx hyperframes@latest --version` | `0.8.214` (fetched on demand) |
| `npx hyperframes init hfpoc --non-interactive --example blank` | ✅ scaffolded a project (`index.html`, `hyperframes.json`, scripts pinned to `0.8.214`) |
| `npx hyperframes render --quality draft --output poc.mp4` | ✅ **1920×1080 h264, 10.0 s, rendered in 23.8 s** (setup 5.0 s + capture 15.8 s) |
| Output size | 22 KB for a static title card |

Two caveats surfaced:

1. **CDN dependency in the scaffold** — the generated `index.html` loads GSAP from
   `cdn.jsdelivr.net`. For an offline desktop feature we must **vendor GSAP** and
   pin it, or accept a network requirement.
2. **Render cost ≈ 1.6× realtime at draft quality** (10 s clip → 23.8 s). Fine for
   short graphics (3–8 s), wrong for rendering a whole 45 s edit.

## The registry is the real prize

`init --example <name>` lists ~350 ready-made examples, and the block registry
(`hyperframes add <name>`) installs reusable sub-compositions. Ones that map
directly onto Clipper features:

| Category | Examples | Clipper today |
| :--- | :--- | :--- |
| Lower thirds | `lt-bold-block`, `lt-clean-bar`, `lt-mask-reveal`, `yt-lower-third`, `lower-third-bild` | static text clip (size/colour/position only) |
| Title cards / stings | `titlecard-lockup`, `titlecard-calm`, `logo-sting`, `logo-outro`, `yt-logo-intro` | static text, or our 9 simple templates |
| Data / stats | `data-chart`, `animated-bar-chart`, `count-up`, `mk-progress-stat`, `chart-story` | nothing |
| Captions | `caption-highlight`, `caption-pill-karaoke`, `caption-neon-glow`, `caption-editorial-emphasis` | plain SRT burn-in |
| Overlays / texture | `grain-overlay`, `vignette`, `light-leak`, `shimmer-sweep`, `motion-blur` | nothing (could be a V2 clip + blend mode) |
| Transitions | `transitions-*`, `whip-pan`, `glitch`, `match-cut` | 21 `xfade` types |

## Integration options, ranked

### A. Motion-graphic asset factory — **recommended**

New MCP tools:

```text
list_motion_graphics()                      → templates + their variables (read-only)
render_motion_graphic(template_id, vars, duration?, size?, quality?)
                                            → renders, imports into the media bin, returns asset_id
```

+ Templates are *our* curated set (3–6 to start): `lower-third`, `title-card`,
  `stat-count-up`, each a small HTML generator with `{{name}}`, `{{role}}`,
  `{{accent}}` variables rather than a freeform LLM-written composition.
+ Rendering happens in `<cache>/clipper/hyperframes/<uuid>/`, output lands next
  to other derived media, then `add_asset` + `add_clip` put it on V2.
+ The Director prompt gains: *"for animated titles, lower thirds, stats or logo
  stings use `render_motion_graphic` instead of `add_text_clip`."*
+ Why this shape: it keeps the deterministic renderer for what it is good at
  (short, motion-driven assets) and keeps the edit in our NLE where the user can
  still trim, retime and re-blend.

### B. Whole-sequence renderer (intros / the 45 s promo)

```text
render_composition(project_dir | html, output_path, quality)
```

The Director authors a full composition that references our media
(`<video data-…>` per the core contract), renders it, and imports the result as a
single clip. Highest ceiling, lowest flexibility: once rendered it is one opaque
clip, so it suits **intros/outros or a "hero" segment**, not the whole edit.
Worth doing only after A.

### C. Registry overlays as cheap polish

`hyperframes add grain-overlay` / `vignette` / `light-leak` rendered as a
full-length overlay, placed on V2 with `blend_mode: screen` or `overlay` — our
compositor already supports blend modes, so this is a few lines of tooling for a
noticeable quality jump.

### D. Styled captions

Replace the plain `subtitles=` burn with a `caption-*` block driven by our
transcript. More work (per-word timing, karaoke), high perceived quality.

### E. `media-use` overlaps worth stealing

+ `beats` (beat detection for music-driven edits) — we have no beat detection at
  all, and our music work is currently manual.
+ `resolve` catalog for **BGM/SFX/logos/icons** — solves the "Director can't find
  music" gap we identified. External dependency (HeyGen account/free-usage path),
  so it must be optional.

## Risks and what they mean for the build

| Risk | Mitigation |
| :--- | :--- |
| `npx` at runtime = network + supply-chain surface | pin an exact CLI version, run `check` before `render`, fail closed with a clear message when offline |
| Browser dependency (~150–300 MB) | treat as optional; surface availability in `get_environment_status`, disable the tools when missing |
| Render ≈ 1.6× realtime | restrict to assets ≤ 15 s; show progress; keep quality `draft` for previews and `high` only for export |
| GSAP via CDN in scaffolds | **Done** — `src-tauri/vendor/gsap.min.js` is inlined into every composition |
| Two sources of truth (HTML timeline vs our JSON timeline) | assets only; never let a composition own the edit |
| Long-term maintenance | keep templates in-repo and versioned, not fetched from a registry at runtime |

## Suggested phasing

1. **Done (this spike):** CLI + render verified on this machine; numbers above.
2. **Gate it:** `Settings → Motion graphics` toggle, pinned version, availability
   in `get_environment_status`; no tools exposed when unavailable.
3. **Shipped:** 3 templates (`lower-third`, `title-card`, `stat-count-up`),
   `list_motion_graphics` + `render_motion_graphic`, and a "Motion graphics"
   section in the Titles panel. Graphics render on green and import keyed.
4. **Shipped:** grain + vignette overlays (screen/multiply blends).
5. **Then B** (whole-sequence) for intros/outros and the "make me a 45 s promo"
   scenario, where the Director composes and renders a hero segment.

## Verdict

Task A is a natural extension of the tool registry we already have (a tool that
produces an asset and places it — exactly like `generate_voiceover`), and the POC
proves the render path works here. The blocker list is short and mostly about
being explicit that this is an **optional external renderer**, not a replacement
for the timeline.

## Custom compositions (shipped)

The template catalog covers overlays. Whole sequences (intros, outros, a promo
hero segment) are rendered with `render_composition` instead:

| Concern | Handling |
| --- | --- |
| Markup contract | Requires `data-composition-id`, an inline `<script>` and a paused `window.__timelines[...]`; capped at 400 KB |
| Media | Absolute paths in `assets` are copied to `<project>/assets/` (sanitised names, collision suffixes, max 40) because the CLI serves the project over http and blocks `file://` |
| GSAP | Inlined from `src-tauri/vendor/gsap.min.js`, never from a CDN |
| Result | Imported into the media bin; placed on the timeline only when `add_to_timeline` is set |
| Compositing | Painted as-is — no green backdrop and no blend effect |

**Security:** the composition HTML runs in a local Chromium instance. Treat it as
code: only render markup that is trusted.
