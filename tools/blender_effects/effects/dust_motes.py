"""Dust motes — small glowing particles drifting upward through the frame.

Cheap ambience: individual spheres, no particle system and no simulation, so the
render stays fast and fully deterministic for a given seed.

Use with the ``screen`` blend mode so they add light rather than dots of matte.

Params (all optional):
    seed        int     random seed
    count       int     mote count                (default 90)
    size        float   base radius in scene units (default 0.006)
    drift       float   upward travel over the clip (default 0.9)
    sway        float   horizontal sine amplitude   (default 0.12)
    color       [r,g,b] mote colour 0..1            (default warm white)
    strength    float   emission strength           (default 5.0)
"""

from __future__ import annotations

import math
import random
from typing import Any

import bpy  # type: ignore[import-not-found]

from .params import RGB, get_float, get_int, get_rgb  # type: ignore[import-not-found]
from .shading import emission_material  # type: ignore[import-not-found]

# Camera-visible half-extents at the harness camera (50 mm lens, 6 units away).
FRAME_HALF_WIDTH = 2.22
FRAME_HALF_HEIGHT = 1.25


def build(scene: Any, params: dict[str, Any]) -> dict[str, Any]:
    rng = random.Random(get_int(params, "seed", 1))

    count = get_int(params, "count", 90, minimum=1, maximum=400)
    size = get_float(params, "size", 0.006, minimum=0.001, maximum=0.05)
    drift = get_float(params, "drift", 0.9, minimum=-3.0, maximum=3.0)
    sway = get_float(params, "sway", 0.12, minimum=0.0, maximum=1.0)
    color: RGB = get_rgb(params, "color", (1.0, 0.94, 0.82))
    strength = get_float(params, "strength", 5.0, minimum=0.1, maximum=30.0)

    frames: int = scene.frame_end or 30
    midpoint = max(2, frames // 2)

    # Linear so the drift looks like still air, not a bounce.
    bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"

    # One shared material: motes differ in size and position, not surface.
    material = emission_material("motes", color, strength)

    for index in range(count):
        radius = size * rng.uniform(0.6, 1.8)
        start_x = rng.uniform(-FRAME_HALF_WIDTH, FRAME_HALF_WIDTH)
        start_y = rng.uniform(-FRAME_HALF_HEIGHT, FRAME_HALF_HEIGHT)
        depth = rng.uniform(-0.6, 0.6)
        phase = rng.uniform(0.0, math.tau)
        amplitude = sway * rng.uniform(0.3, 1.0)

        bpy.ops.mesh.primitive_ico_sphere_add(
            subdivisions=1,
            radius=radius,
            location=(start_x, start_y, depth),
        )
        mote = bpy.context.object
        mote.name = f"mote_{index}"
        mote.data.materials.append(material)

        # Drift up over the clip, sway once across it.
        for frame, progress in ((1, 0.0), (midpoint, 0.5), (frames, 1.0)):
            scene.frame_set(frame)
            mote.location = (
                start_x + math.sin(phase + progress * math.tau) * amplitude,
                start_y + drift * progress,
                depth,
            )
            mote.keyframe_insert("location", frame=frame)

    scene.frame_set(1)
    return {}
