# Promo brief: the 45s hero composition

A copy-paste prompt for the AI Director that exercises `render_composition`
end-to-end. It is written to survive the two ways this usually goes wrong: the
model writes markup HyperFrames cannot drive, or it writes a good design that is
unrenderable (network fonts, relative media paths, random values).

---

## The prompt (45s, 16:9)

Paste this into the Director chat as a single message:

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

## Shorter variants

**15s cutdown** — same prompt, replace step 2 with: hook 0–1.5, three statements
1.5–7.0 (2s each), one stat 7.0–10.0, wordmark 10.0–15.0. Pass `duration: 15` and
`data-duration="15"`.

**Vertical 9:16** — pass `width: 1080, height: 1920`, set the root's data-width/
data-height to match, and instruct: "one idea per beat, type at 1.35× the visual
weight, bottom 20% kept clear for platform UI". Clips still stack vertically —
never assume the viewer sees the edges.

---

## Iterating on the result

Send these as follow-ups once the first render lands (each is one `render_composition`
call with the previous HTML edited):

- *"Same file, but act 2 is too wordy: cut to two statements, one line each, and let the accent rule carry the rest."*
- *"The montage cards feel templated. Rebuild them as a single full-bleed frame that the three numerals cross, one after another."*
- *"Re-render the exact same HTML at quality 'high'."*
- *"Tighten: nothing may hold longer than 2.5s except the final wordmark."*

## What to check in the output

| Symptom | Cause |
| --- | --- |
| `missing data-composition-id` / `window.__timelines` / `<script` | The model ignored the contract; the error names the missing piece, so reply "fix: add X" |
| Static first frame, no motion | Tweens were chained relatively (`tl.to(...)` without a position) instead of absolute |
| Text renders but the video card is black | Footage referenced by path instead of `assets/<name>`, or missing from `assets` |
| Everything is one frame late/early | A clip's `data-start` disagrees with its tween time |
| Looks correct but slightly soft | `quality: "draft"` — re-render at `"high"` |

Known-untested: video playback *inside* a composition. The contract seeks the
timeline, not the `<video>` element, so if the card shows a frozen first frame,
switch that card to a still frame (`<img>`) and keep footage for the timeline
itself. Report it if you hit it — it would need framework-side media seeking.
