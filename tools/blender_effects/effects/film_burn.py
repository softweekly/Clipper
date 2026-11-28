"""Film burn — a white-hot core blooming outward through warm layers.

Layers run white -> yellow -> orange -> deep red, growing outward, with a couple
of off-centre lobes so the bloom is irregular rather than a perfect circle.
Starts and ends at zero scale, so the clip is trim-safe.

Params (all optional):
    seed        int     random seed
    strength    float   emission strength    (default 9.0)
    lobes       int     off-centre blobs     (default 2)
    expand      float   peak scale multiplier (default 1.6)
"""

from __future__ import annotations

import random
from typing import Any

import bpy  # type: ignore[import-not-found]

from .params import (  # type: ignore[import-not-found]
        get_float,
        get_int,
)
from .shading import (  # type: ignore[import-not-found]
        RADIAL,
        add_plane,
        soft_emissive_material,
)

# Hot core outward: each layer is bigger, dimmer and cooler.
LAYERS: list[tuple[tuple[float, float, float], float, float]] = [
        ((1.0, 1.0, 1.0), 1.00, 1.0),  # white hot centre
        ((1.0, 0.90, 0.55), 0.70, 1.7),  # yellow
        ((1.0, 0.50, 0.15), 0.45, 2.6),  # orange
        ((0.55, 0.10, 0.04), 0.25, 3.6),  # deep red halo
]


def build(scene: Any, params: dict[str, Any]) -> dict[str, Any]:
        rng = random.Random(get_int(params, "seed", 1))

        strength = get_float(params, "strength", 3.0, minimum=0.1, maximum=30.0)
        lobes = get_int(params, "lobes", 2, minimum=0, maximum=6)
        expand = get_float(params, "expand", 1.15, minimum=1.0, maximum=2.0)

        frames: int = scene.frame_end or 30
        midpoint = max(2, frames // 2)

        bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"

        planes: list[tuple[Any, float]] = []
        for index, (color, strength_factor, size) in enumerate(LAYERS):
                material = soft_emissive_material(
                        f"burn_{index}",
                        color,
                        strength * strength_factor,
                        mask=RADIAL,
                        softness=0.55,
                )
                plane = add_plane(
                        scene,
                        f"burn_{index}",
                        location=(0.0, 0.0, -0.05 * index),
                        width=size,
                        height=size,
                        material=material,
                )
                planes.append((plane, size))

        # Off-centre lobes break the circle up so the burn reads as organic.
        for index in range(lobes):
                lobe_size = 1.1 + 0.5 * index
                material = soft_emissive_material(
                        f"burn_lobe_{index}",
                        LAYERS[2][0],
                        strength * 0.35,
                        mask=RADIAL,
                        softness=0.5,
                )
                plane = add_plane(
                        scene,
                        f"burn_lobe_{index}",
                        location=(
                                rng.uniform(-0.25, 0.25),
                                rng.uniform(-0.2, 0.2),
                                -0.4,
                        ),
                        width=lobe_size,
                        height=lobe_size,
                        material=material,
                )
                planes.append((plane, lobe_size))

        # Bloom: grow from nothing, peak mid-clip, shrink back to nothing. Scaling to
        # zero is the trim-safe equivalent of a fade.
        for plane, base in planes:
                for frame, factor in ((1, 0.02), (midpoint, expand), (frames, 0.02)):
                        scene.frame_set(frame)
                        scale = base * factor
                        plane.scale = (scale, scale, 1.0)
                        plane.keyframe_insert("scale", frame=frame)

        scene.frame_set(1)
        return {}
