# Blender effects for Clipper

How to generate stock overlay effects with Blender and land them in a Clipper
timeline. Companion to `docs/blender-mcp.md` (which covers the MCP server).

## The architecture decision

The right instinct from your earlier conversation: **ship generators, not video
files.** One parameterised script plus a seed replaces a folder of clips. In this
repo that looks like:

```
tools/blender_effects/
├── render.py             # harness: scene setup, render, encode, verify
├── effects/
│   ├── params.py         # guarded parameter readers
│   └── lightning.py      # one effect = one module
stock/overlays/
├── manifest.json         # what exists, its params, its presets
└── *.webm                # rendered output (regenerable)
```

Adding an effect is one module and one manifest entry. Re-rendering every preset
is a loop over the manifest, not a content-authoring job.

## The pipeline that actually works

```
blender -b --factory-startup --python tools/blender_effects/render.py -- \
    --effect lightning --out stock/overlays/lightning_core.webm \
    --seconds 1.2 --fps 30 --width 1280 --height 720 --samples 12
```

Blender renders **RGBA PNG frames** with `film_transparent`, then ffmpeg encodes
**VP9 WebM with `yuva420p`**. Alpha beats green screen for overlays: no keying,
so no spill and no green fringe on fine edges.

### Three gotchas that cost real time

1. **VP9 alpha needs `-auto-alt-ref 0`.** With the default alternate reference
   frames the alpha plane is dropped and you silently get `yuv420p`.
2. **You must decode with `-c:v libvpx-vp9`.** The auto-selected decoder ignores
   the alpha side channel, so `ffprobe` reports `yuv420p` and every frame reads
   back fully opaque. Any verification step is wrong without it. The harness now
   asserts decodability itself.
3. **Zero emission is not transparent.** `film_transparent` removes the *world*,
   not geometry. A tube with emission strength 0 is still opaque **black**, so
   flickering the brightness paints dark blobs instead of hiding the bolt. Drive
   `object.hide_render` (or shader alpha) instead. This one produced a "glowing
   cloud with hard rectangular edges" before it was caught.

Also: Blender 5.x moved the compositor from `scene.node_tree` to
`scene.compositing_node_group` and replaced `CompositorNodeComposite` with
`NodeGroupOutput`. The harness does not depend on it.

### Cost, measured on this machine

| Setup | Per frame |
|---|---|
| 640×360 EEVEE, 64 samples | ~4 s |
| 1920×1080 EEVEE, 16 samples | ~3–5 s (first frame +20 s shader compile) |

So a 2 s / 30 fps 1080p clip is roughly 3–5 minutes. Overlays are a **batch job**,
not an interactive render. Prefer 720p for draft passes.

## Effect list and how to build each

Difficulty is against Blender's Python API, not artistic skill.
`Cheap` ≈ under a minute to render at 720p, `Mid` ≈ several minutes,
`Heavy` = simulation bake, 10 min+.

### Energy

| Effect | Technique | Parameters | Cost |
|---|---|---|---|
| Lightning strike | Jogged poly-curve, bevel tube, emission; flicker via `hide_render` | seed, branches, thickness, wander, flickers, colour | Cheap |
| Electric arc | Same, short span between two points, high jitter, 8–12 flickers | endpoints, jitter, rate | Cheap |
| Plasma stream | 3–5 curves with noise-displaced points, additive blend | strands, noise scale | Cheap |
| Energy ball | Emissive sphere + displacement noise | radius, noise, colour | Mid |

### Particles

| Effect | Technique | Parameters | Cost |
|---|---|---|---|
| Dust motes | Instanced emissive icospheres, drift + sine sway | count, size, drift, warmth | Cheap |
| Embers / sparks | Particle system, gravity, short life, emission | count, velocity, life, size | Mid |
| Snow | Particle system, gravity + turbulence | count, fall speed, sway, size | Mid |
| Rain | Particle system, high count, stretched instances | count, speed, length | Mid |
| Ash | Slow drift + per-particle spin | count, drift, tumble | Mid |

### Light and optics

| Effect | Technique | Parameters | Cost |
|---|---|---|---|
| Light leak | Emissive plane, animated gradient × noise | colour, sweep direction, softness | Cheap |
| Lens flare | Emissive discs along a screen vector + streaks | flares, tint, streak length | Cheap |
| Anamorphic streak | Horizontal emissive bars, additive | width, tint, count | Cheap |
| Light sweep | Gradient plane sliding across frame | angle, speed, width | Cheap |
| Film burn | Noise-masked emissive plane, hot core | intensity, spread, speed | Cheap |
| Vignette wipe | Radial gradient plane, multiply blend | strength, feather | Cheap |

### Volumetrics and simulation

| Effect | Technique | Parameters | Cost |
|---|---|---|---|
| Fog / haze layer | Volumetric domain, no bake | density, colour, drift | Mid |
| God rays | Volumetrics + occluder geometry | angle, density | Mid |
| Smoke plume | Mantaflow smoke, baked | density, turbulence, wind | Heavy |
| Fire | Smoke sim + blackbody colour ramp | temperature, turbulence | Heavy |
| Explosion | Smoke + fire + shockwave | scale, timing | Heavy |
| Water splash | Fluid sim, baked | volume, viscosity | Heavy |
| Flying debris | Rigid body sim, baked | count, force | Heavy |

### 3D transitions

| Effect | Technique | Parameters | Cost |
|---|---|---|---|
| Cube spin | Two screens on a cube, camera pivot | direction, spin | Mid |
| Card flip | Plane rotation with motion blur | axis, timing | Cheap |
| Whip pan | Camera sweep + motion blur | speed, direction | Cheap |
| Zoom-through | Camera dolly through a hole/mask | depth, ease | Mid |

### Titles (where Blender genuinely beats 2D)

| Effect | Technique | Parameters | Cost |
|---|---|---|---|
| Extruded 3D text | Text object, extrude + bevel, 3-point light | depth, bevel, material | Mid |
| Chrome / gold text | Metallic PBR + HDRI reflections | metal, roughness, HDRI | Mid |
| Text shatter | Cell fracture on converted text + rigid bodies | shards, force | Heavy |
| Liquid text | Metaballs or soft body | viscosity, droop | Heavy |

### Magic

| Effect | Technique | Parameters | Cost |
|---|---|---|---|
| Magic circle / runes | Emissive curve rings + rotating texture | rings, spin, colour | Cheap |
| Portal | Noise-displaced disc, additive | radius, swirl | Mid |
| Spell projectile | Emissive sphere + trail particles | speed, colour, trail | Mid |

## What *not* to build in Blender

Colour grades, blur, grain, glitch, chromatic aberration, sharpen, cartoon and
sketch are **image-processing effects**. They belong in Clipper's existing CSS
filters, LUT engine and FFmpeg filter graph — they are instant, parameterised and
free of render cost. Blender is for things a 2D compositor cannot do: real depth,
parallax, lighting and simulation.

## Clipper integration contract

- **Format:** VP9 WebM, `yuva420p`, no audio track.
- **Match the project:** 1920×1080 (or the sequence size) and the project frame
  rate, or the clip drifts.
- **Blend:** light-emitting effects want `screen`; darkening effects want
  `multiply`; everything else `normal`.
- **Don't rely on the alpha channel for glow.** A soft halo is impossible in a
  binary-ish alpha footprint; get glow from the blend mode, or bake real falloff
  (volumetrics) rather than stacking thick tubes.
- **Cut-ready:** keep the first and last frames empty so the clip can be trimmed
  anywhere without a pop.

## Status

- Harness: **working** — renders, encodes, and self-verifies the alpha channel.
- Shipped generators (5): `lightning`, `light_leak`, `dust_motes`, `lens_flare`,
  `film_burn` — 3 presets each in `stock/overlays/manifest.json`.
- `light_sweep` is **not shipped**. The module exists, but two renders read as a
  broad moving spotlight rather than a narrow bar; the axis-mask path in
  `shading.py` needs to be reworked before it is worth including.
- Wired into Clipper: embedded with `include_bytes!`, materialised into the cache
  by `ensure_stock_overlay`, and listed in the Titles library under
  *Stock — Energy / Light / Particles / Optics / Film*. They drop onto the overlay track with
  their blend mode already applied.
- The rest of the tables above: recipe documented, module not yet written.

## Pick up here

Status is current as of the commit that shipped five overlays. What remains, in
the order I would take it:

1. **Prove alpha in the real app.** Every test runs against a mocked Tauri bridge
   or a PNG decode; nothing has confirmed the webview renders VP9 alpha. Launch
   with `npm run tauri dev`, drop a Lightning Strike on the overlay track, and
   check the background is transparent rather than black. This is the only
   unverified link in a otherwise finished chain.
2. **Shrink the two big assets.** `film_burn.webm` is 4.2 MB and
   `light_leak.webm` 2.9 MB. Both cost that much because EEVEE's stochastic
   transparency leaves grain on large soft areas. Try denoising, or raise
   `--samples` past 48 — more samples made the light leak both cleaner *and*
   smaller, so this should be a win twice over. Re-check with the asset-sync
   command in `PROGRESS.md` after re-rendering.
3. **Re-attempt `light_sweep` with a different mask.** The plane-plus-mask
   approach renders a moving spotlight, not a bar. A gradient-node band (Linear
   gradient on object coordinates, no plane bounds) or a shader-only band is the
   likely fix. The module is parked at `effects/light_sweep.py` and is excluded
   from the catalog, the manifest and the bundle.
4. **Add the remaining cheap effects.** All of these are one module each on top
   of `shading.py`, and under a minute at 720p: light sweep (above), anamorphic
   streak variants, film grain overlay, vignette wipe, dust burst.
5. **Then the particle and title family.** Rain, snow, embers and ash are particle
   systems; 3D text (extruded/chrome) is where Blender beats a 2D compositor
   outright. Budget several minutes per clip.
6. **Expose a `render_stock_effect` MCP tool** so an agent can regenerate an
   overlay from a manifest preset mid-session instead of shelling out by hand.
   The catalog and cache writer already exist in `src-tauri/src/stock_effects.rs`.

## Gotchas, restated for anyone editing the effects

- Render RGBA with `film_transparent`; encode VP9 with `-auto-alt-ref 0`.
- Verify alpha by *decoding* with `-c:v libvpx-vp9` — the default decoder hides
  the alpha side channel and everything reads back opaque.
- Flicker with `object.hide_render`, never with emission strength (zero emission
  is opaque black, not transparent).
- Blender's up axis is +Y and the harness camera looks down −Z; the image plane
  is XY.
- Keep the mask fade at or below 0.45 or a faint rectangle appears at the plane
  edge.
- Soft alpha needs high sample counts; low samples grain *and* inflate the file.
