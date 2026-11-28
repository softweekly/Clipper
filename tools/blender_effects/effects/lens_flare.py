"""Lens flare — a hot core, ghost discs and one anamorphic streak.

A flare does not travel: it sits where the light source is, so this overlay is
constant (loopable) rather than trim-safe. Position it where the highlight is.

Params (all optional):
    seed        int     random seed
    color       [r,g,b] flare tint 0..1        (default cool white)
    strength    float   core strength          (default 6.0)
    ghosts      int     ghost disc count       (default 4)
    spread      float   ghost distance          (default 0.55)
    streak      float   anamorphic streak width (default 0.9, 0 disables)
"""

from __future__ import annotations

import random
from typing import Any

from .params import (  # type: ignore[import-not-found]
    RGB,
    get_float,
    get_int,
    get_rgb,
)
from .shading import (  # type: ignore[import-not-found]
    LINEAR_Y,
    RADIAL,
    add_plane,
    soft_emissive_material,
)


def _disc(
    scene: Any,
    name: str,
    *,
    x: float,
    y: float,
    size: float,
    color: RGB,
    strength: float,
    depth: float,
) -> Any:
    material = soft_emissive_material(
        f"{name}_mat", color, strength, mask=RADIAL, softness=0.45
    )
    return add_plane(
        scene,
        name,
        location=(x, y, depth),
        width=size,
        height=size,
        material=material,
    )


def build(scene: Any, params: dict[str, Any]) -> dict[str, Any]:
    rng = random.Random(get_int(params, "seed", 1))

    color: RGB = get_rgb(params, "color", (0.9, 0.95, 1.0))
    strength = get_float(params, "strength", 6.0, minimum=0.1, maximum=30.0)
    ghosts = get_int(params, "ghosts", 4, minimum=0, maximum=10)
    spread = get_float(params, "spread", 0.55, minimum=0.0, maximum=2.0)
    streak = get_float(params, "streak", 0.9, minimum=0.0, maximum=2.0)

    # Ghost hues drift warm-to-cool, which is what real coatings do.
    tints: list[RGB] = [
        (1.0, 0.85, 0.6),
        (0.6, 0.9, 1.0),
        (1.0, 0.7, 0.85),
        (0.8, 1.0, 0.85),
    ]

    # Hot core slightly above centre so the flare has a direction.
    core = _disc(
        scene,
        "flare_core",
        x=0.0,
        y=0.15,
        size=0.9,
        color=color,
        strength=strength,
        depth=0.0,
    )

    for index in range(ghosts):
        # Ghosts march away from the core along one axis, mirrored through centre.
        step = (index + 1) / max(1, ghosts)
        tint = tints[index % len(tints)]
        _disc(
            scene,
            f"flare_ghost_{index}",
            x=rng.uniform(-0.15, 0.15) + step * spread * (1 if index % 2 == 0 else -1),
            y=0.15 - step * spread * 0.6,
            size=0.10 + step * 0.45,
            color=tint,
            strength=strength * (0.22 / (1.0 + index)),
            depth=-0.05 * (index + 1),
        )

    if streak > 0.0:
        streak_material = soft_emissive_material(
            "flare_streak_mat",
            color,
            strength * 0.5,
            mask=LINEAR_Y,
            softness=min(0.7, 0.05 * streak + 0.03),
        )
        add_plane(
            scene,
            "flare_streak",
            location=(0.0, 0.15, 0.05),
            width=4.4,
            height=0.35,
            material=streak_material,
        )

    # Subtle breathing so the flare is not a dead still frame.
    frames: int = scene.frame_end or 30
    for frame, scale in ((1, 0.97), (max(2, frames // 2), 1.03), (frames, 0.97)):
        scene.frame_set(frame)
        core.scale = (scale, scale, 1.0)
        core.keyframe_insert("scale", frame=frame)

    scene.frame_set(1)
    return {}
