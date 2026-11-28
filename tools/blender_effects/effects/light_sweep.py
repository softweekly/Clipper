"""Light sweep — a narrow bar of light travels across the frame.

The bar is a tall, narrow plane with a radial mask, which feathers into an
elliptical bar. A linear axis mask was tried first and did not clip reliably, so
this reuses the radial path that the other soft effects already prove out.

Distinct from `light_leak`: that is a wide wash, this is a defined bar.

Params (all optional):
    seed        int     random seed
    color       [r,g,b] bar colour 0..1        (default cool white)
    strength    float   emission strength      (default 4.0)
    width       float   bar width in frame widths (default 0.18)
    softness    0..0.7  mask feather            (default 0.45)
    speed       float   sweep distance         (default 1.0)
    count       int     parallel bars          (default 1)
"""

from __future__ import annotations

import random
from typing import Any

import bpy  # type: ignore[import-not-found]

from .params import (  # type: ignore[import-not-found]
    RGB,
    get_float,
    get_int,
    get_rgb,
)
from .shading import (  # type: ignore[import-not-found]
    RADIAL,
    add_plane,
    soft_emissive_material,
)

# Camera-visible half-extents at the harness camera (50 mm lens, 6 units away).
FRAME_HALF_WIDTH = 2.22
FRAME_HALF_HEIGHT = 1.25
FRAME_WIDTH = FRAME_HALF_WIDTH * 2.0


def build(scene: Any, params: dict[str, Any]) -> dict[str, Any]:
    rng = random.Random(get_int(params, "seed", 1))

    color: RGB = get_rgb(params, "color", (0.85, 0.92, 1.0))
    strength = get_float(params, "strength", 4.0, minimum=0.1, maximum=20.0)
    width = get_float(params, "width", 0.18, minimum=0.02, maximum=0.8)
    softness = get_float(params, "softness", 0.45, minimum=0.05, maximum=0.7)
    speed = get_float(params, "speed", 1.0, minimum=0.2, maximum=2.5)
    count = get_int(params, "count", 1, minimum=1, maximum=3)

    frames: int = scene.frame_end or 30
    bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"

    for index in range(count):
        # Tall and narrow: the radial mask feathers into a vertical bar.
        bar_width = FRAME_WIDTH * width * (1.0 + 0.25 * index)
        material = soft_emissive_material(
            f"sweep_{index}",
            color,
            strength * (1.0 - 0.35 * index),
            mask=RADIAL,
            softness=softness,
        )
        plane = add_plane(
            scene,
            f"sweep_{index}",
            location=(0.0, 0.0, 0.1 * index),
            width=bar_width,
            height=FRAME_HALF_HEIGHT * 2.6,
            material=material,
        )

        start_x = -FRAME_HALF_WIDTH * 1.6 * speed
        end_x = FRAME_HALF_WIDTH * 1.6 * speed
        drift = rng.uniform(-0.15, 0.15)
        plane_z = plane.location.z

        # Off-frame at both ends keeps the clip trim-safe.
        for frame, x in ((1, start_x), (frames, end_x)):
            scene.frame_set(frame)
            plane.location = (x, drift, plane_z)
            plane.keyframe_insert("location", frame=frame)

    scene.frame_set(1)
    return {}
