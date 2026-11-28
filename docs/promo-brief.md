# Promo brief: the 45s hero composition

A copy-paste prompt for the AI Director that exercises `render_composition`
end-to-end. It is written to survive the two ways this usually goes wrong: the
model writes markup HyperFrames cannot drive, or it writes a good design that is
unrenderable (network fonts, relative media paths, random values).

---

## The prompt

The copy-paste prompt is kept as a local working note (`PROMO_PROMPT.md`, not
committed) together with the 15s, vertical 9:16 and high-quality re-render
variants, so there is no second copy to drift. The notes below capture the shape
it needs and why.

Why it is shaped that way:

- **Context first, one line of fallback** — `get_project_state` + `list_assets`
  give the model real paths and the real resolution; the "no footage → go
  typographic" clause stops it from halting to ask a question.
- **Acts with absolute seconds** — a model given only "45 seconds" produces a
  vague storyboard. Times per beat also make the tweens land on absolute positions.
- **A named look block** — dark editorial, one accent gradient, system fonts. Without
  it you get purple glassmorphism, every time.
- **The contract restated, not implied** — the tool description carries it, but
  restating it in the user turn is what actually keeps the markup renderable.
- **"Exactly one render"** — a draft is ~30–90s per 10s of video; without this the
  model re-renders to "check", which is minutes of waiting per attempt.
- **The pre-emit checklist** — the cheapest possible catch for the three mistakes
  that break a render (missing timeline, overlapping clips, relative tweens).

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
