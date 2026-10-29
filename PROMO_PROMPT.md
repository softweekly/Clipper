# Promo prompt — copy-paste

The prompt for the 45s hero promo, exercising `render_composition` end to end.
Copy everything inside the block below into the Director chat as **one message**.
Background, variants and the iteration loop live in `docs/promo-brief.md`.

---

## 45s, 16:9 (the main run)

```text
Make the 45-second hero promo for Clipper itself, as ONE HyperFrames composition.
Work in this order and stop after the render.

1) CONTEXT
Call get_project_state and list_assets first. Note the resolution and pick up to
three short clips to feature (use their absolute `path`). If there is no usable
footage, say so in one line and design it typographic instead — do not stop, do not
ask.

2) THE FILM — 45.0s, five acts, hard cuts on the beat
- 0.0–3.0  HOOK. Near-black. Four words slam in one at a time, huge, tight tracking:
           "YOUR FOOTAGE" / "YOUR RULES". Fast scale-in from 1.08, 4px blur to 0.
- 3.0–12.0 STORY. Three stacked statements, each ~2.6s, each preceded by a thin
           accent rule drawing across (scaleX 0→1): "Edit by talking.", "Captions
           that look designed.", "Exports that mix everything."
- 12.0–24.0 MONTAGE. Three feature cards, 4.0s each, sliding up 40px with a 12px
           stagger, each with a big numeral (01/02/03), a label, and one line of
           benefit. If you have footage, one card uses a muted looping video filling
           the card with a slow push-in (scale 1.0→1.06) and a dark scrim.
- 24.0–36.0 PROOF. Three statistics count up (e.g. 48 tools, 4K export, 0 cloud
           round-trips), 2.2s each, with the unit smaller than the number.
- 36.0–45.0 CTA. Everything else fades; the wordmark "Clipper" resolves from 20px
           blur and 0.94 scale, holds 3s, then a tagline fades under it:
           "Cut at the speed of thought." End on the wordmark alone.

3) LOOK
Dark editorial, not "tech template": background #0B0B0D, text #F5F5F7, secondary
#8A8A93, one accent only — a cyan→violet gradient (#22D3EE → #A78BFA) used for
rules, numerals and the tagline underline. Type: system sans stack only
(-apple-system, "Segoe UI", Inter, system-ui). Generous margins (min 96px at
1920 wide). No stock-photo gradients, no glassmorphism panels, no emoji.

4) THE CONTRACT — non-negotiable, the render fails without it
- One root: <div id="root" data-composition-id="clipper-promo" data-start="0"
  data-duration="45" data-width="1920" data-height="1080">
- Every animated element is a direct child with class="clip" and
  data-start / data-duration / data-track-index. Clips sharing a track-index must
  never overlap in time.
- Exactly one script: const tl = gsap.timeline({ paused: true });
  window.__timelines["clipper-promo"] = tl;  then ONLY absolute-time tweens,
  e.g. tl.fromTo("#hook", {...}, {...}, 3.2).
- GSAP is already available as the global `gsap` — never add a <script src>, a
  <link href>, a web font, or any network request. Offline only.
- Deterministic: no Math.random(), no Date.now(), no CSS @keyframes, no setTimeout.
  Anything animated must be driven by that one timeline so a frame can be seeked.
- Media as assets/<file name>; list the same absolute paths in the `assets`
  argument. Still images: <img>; footage: <video muted playsinline>. No file:// URLs.
- Single self-contained file, under 150 KB.

5) THE CALL — exactly one, then report
Call render_composition with:
  html: <the composition>,
  assets: <the absolute paths you used, or omit>,
  duration: 45, width: 1920, height: 1080, quality: "draft"
Do NOT add_to_timeline. Do not edit the timeline. Do not render twice.

Before you emit the HTML, check: root has data-composition-id · clips carry all
three data attributes · one paused timeline registered in window.__timelines ·
every tween has an absolute time · no clip track overlaps · no network URLs ·
no randomness. Then reply with the output path, the copied asset names, and one
sentence on what you would change next time.
```

---

## Variants

**15s cutdown** — send the same message with this swapped in for step 2, and
`duration: 15` / `data-duration="15"`:

```text
2) THE FILM — 15.0s, hard cuts on the beat
- 0.0–1.5  HOOK. "YOUR FOOTAGE" / "YOUR RULES", slammed in, 0.4s apart.
- 1.5–7.0  STORY. Three statements, 2.0s each, accent rule drawing before each:
           "Edit by talking." / "Captions that look designed." / "Exports that mix everything."
- 7.0–10.0 PROOF. One statistic counting up, huge numeral, unit smaller beneath.
- 10.0–15.0 CTA. Wordmark "Clipper" resolves from 20px blur, holds, tagline fades
           under it: "Cut at the speed of thought."
```

**Vertical 9:16** — same as the main run, with `width: 1080, height: 1920`,
`data-width="1080"` / `data-height="1920"`, and this added to step 3:

```text
One idea per beat, type at 1.35× the visual weight, and keep the bottom 20% clear
for platform UI. Never place anything within 64px of an edge.
```

**Re-render at full quality** — send after the draft looks right:

```text
Re-render that exact same HTML at quality "high", duration 45, 1920x1080. Change nothing else.
```
