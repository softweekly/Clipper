"""Light leak — a soft warm wash sweeping across the frame.

Use with the ``screen`` blend mode so it lifts the footage instead of covering
it. The planes travel from off-frame to off-frame, so the clip starts and ends
empty and can be trimmed anywhere.

Params (all optional):
    seed        int     random seed
    color       [r,g,b] leak colour 0..1        (default warm orange)
    strength    float   emission strength        (default 3.0)
    softness    float   0.05 tight .. 1 wide     (default 0.9)
    count       int     overlapping wash layers  (default 2)
    speed       float   sweep distance multiplier (default 1.0)
    angle       float   plane rotation, radians  (default 0.35)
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


def build(scene: Any, params: dict[str, Any]) -> dict[str, Any]:
    rng = random.Random(get_int(params, "seed", 1))

    color: RGB = get_rgb(params, "color", (1.0, 0.62, 0.28))
    strength = get_float(params, "strength", 1.6, minimum=0.1, maximum=20.0)
    softness = get_float(params, "softness", 0.45, minimum=0.05, maximum=0.7)
    count = get_int(params, "count", 2, minimum=1, maximum=4)
    speed = get_float(params, "speed", 1.0, minimum=0.1, maximum=3.0)
    angle = get_float(params, "angle", 0.35, minimum=-1.5, maximum=1.5)

    frames: int = scene.frame_end or 30
    # Constant speed reads as a physical pan; bezier easing would stall it.
    bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"

    for layer in range(count):
        # Each layer is a slightly different tint and trails the previous one.
        offset = layer * 0.35
        layer_color: RGB = (
            min(1.0, color[0]),
            min(1.0, max(0.0, color[1] - offset * 0.25)),
            min(1.0, max(0.0, color[2] - offset * 0.10)),
        )
        material = soft_emissive_material(
            f"leak_{layer}",
            layer_color,
            strength * (1.0 - 0.3 * layer),
            mask=RADIAL,
            softness=min(0.7, softness + layer * 0.05),
            rotation=angle + rng.uniform(-0.15, 0.15),
        )
        plane = add_plane(
            scene,
            f"leak_{layer}",
            location=(0.0, rng.uniform(-0.2, 0.2), 0.1 * layer),
            width=FRAME_HALF_WIDTH * 2.6,
            height=FRAME_HALF_HEIGHT * 2.4,
            material=material,
        )

        # Sweep fully off-frame on both ends so first/last frames are empty.
        start_x = -FRAME_HALF_WIDTH * 2.2 * speed
        end_x = FRAME_HALF_WIDTH * 2.2 * speed
        drift_y = rng.uniform(-0.25, 0.25)
        plane_z = plane.location.z

        for frame, x in ((1, start_x), (frames, end_x)):
            scene.frame_set(frame)
            plane.location = (x, drift_y, plane_z)
            plane.keyframe_insert("location", frame=frame)

    scene.frame_set(1)
    return {}
