"""Procedural lightning bolt with branches and flicker.

This is the "one generator, many effects" case: ``seed``, ``branches``,
``thickness``, ``color``, ``flickers`` and ``wander`` are parameters, so each
drag into Clipper can look different without shipping more video files.

Three things this module learned the hard way:

* Blender's up axis is **+Y** and the harness camera looks down -Z, so the image
  plane is XY. Putting the bolt in Z renders a flat horizontal rod.
* ``film_transparent`` removes the *world*, not geometry. A surface with zero
  emission is still opaque **black**, so flicker is driven by ``hide_render``,
  never by emission strength.
* An emissive tube writes alpha=1 across its whole footprint, so stacked "glow"
  tubes composite into an opaque blob rather than a soft halo. Glow is left to
  the blend mode; ``glow`` stays 0 by default.

Each flash gets its **own** re-rolled bolt so consecutive strikes differ instead
of replaying one frozen shape.

Params (all optional):
    seed        int     random seed
    branches    int     side-branch count                (default 8)
    thickness   float   bolt radius in scene units       (default 0.011)
    color       [r,g,b] emission colour 0..1             (default cold white-blue)
    flickers    int     how many flashes                 (default 4)
    wander      float   horizontal zig-zag               (default 0.16)
    segments    int     points along the main bolt       (default 26)
    glow        int     0..3 halo layers (see note)      (default 0)
"""

from __future__ import annotations

import math
import random
from typing import Any

import bpy  # type: ignore[import-not-found]

from .params import (  # type: ignore[import-not-found]
    RGB,
    get_float,
    get_int,
    get_rgb,
    to_int,
)

# Visible frame half-height at the harness camera (50 mm lens, 6 units away).
FRAME_HALF_HEIGHT = 1.25


def _bolt_points(
    rng: random.Random,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    segments: int,
    jitter: float,
) -> list[tuple[float, float]]:
    """A jogged line from (x0,y0) to (x1,y1) in the image plane (XY).

    The displacement is scaled by sin(pi*t) so both endpoints stay anchored — a
    strike has to actually touch where it lands — and the offset alternates sides
    so the path zig-zags instead of drifting as a smooth curve.
    """
    points: list[tuple[float, float]] = []
    for index in range(segments + 1):
        t = index / segments
        y = y0 + (y1 - y0) * t
        base_x = x0 + (x1 - x0) * t
        envelope = math.sin(math.pi * t)
        side = 1.0 if index % 2 == 0 else -1.0
        jog = rng.uniform(0.35, 1.0) * jitter * envelope
        points.append((base_x + side * jog, y))
    return points


def _add_curve(
    scene: Any,
    name: str,
    points: list[tuple[float, float]],
    thickness: float,
    material: Any,
) -> Any:
    curve = bpy.data.curves.new(name, type="CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = thickness
    # Round tubes: low resolution plus flat caps gives faceted, cut-off looking
    # ends that read as rectangular artifacts in the render.
    curve.bevel_resolution = 4
    curve.use_fill_caps = False

    spline = curve.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for index, (x, y) in enumerate(points):
        spline.points[index].co = (x, y, 0.0, 1.0)

    curve.materials.append(material)
    obj = bpy.data.objects.new(name, curve)
    scene.collection.objects.link(obj)
    return obj


def _emission_material(name: str, color: RGB, strength: float) -> Any:
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    nodes.clear()

    output = nodes.new("ShaderNodeOutputMaterial")
    emission = nodes.new("ShaderNodeEmission")
    emission.inputs["Color"].default_value = (color[0], color[1], color[2], 1.0)
    emission.inputs["Strength"].default_value = strength

    material.node_tree.links.new(emission.outputs[0], output.inputs["Surface"])
    return material


def _set_hidden(scene: Any, objects: list[Any], frame: int, hidden: bool) -> None:
    scene.frame_set(frame)
    for obj in objects:
        obj.hide_render = hidden
        obj.keyframe_insert("hide_render", frame=frame)


def _build_strike(
    scene: Any,
    rng: random.Random,
    *,
    tag: str,
    thickness: float,
    color: RGB,
    branches: int,
    segments: int,
    wander: float,
    core_material: Any,
    branch_material: Any,
    glow_layers: int,
) -> list[Any]:
    """One complete bolt: jagged main channel, branches, optional halo layers."""
    objects: list[Any] = []

    top_y = FRAME_HALF_HEIGHT * 1.5
    main_points = _bolt_points(
        rng,
        rng.uniform(-0.35, 0.35),
        top_y,
        rng.uniform(-0.7, 0.7),
        -FRAME_HALF_HEIGHT * 1.5,
        segments,
        wander,
    )
    objects.append(
        _add_curve(scene, f"bolt_{tag}_main", main_points, thickness, core_material)
    )

    for layer, scale in enumerate((3.4, 7.5, 13.0)[:glow_layers]):
        halo_material = _emission_material(
            f"bolt_{tag}_halo_{layer}", color, 18.0 * (0.09 / (1.6**layer))
        )
        objects.append(
            _add_curve(
                scene,
                f"bolt_{tag}_halo_{layer}",
                main_points,
                thickness * scale,
                halo_material,
            )
        )

    for index in range(branches):
        anchor = rng.randint(2, max(3, len(main_points) - 4))
        start_x, start_y = main_points[anchor]
        length = rng.uniform(0.35, 0.9)
        direction = rng.choice((-1.0, 1.0))
        branch_points = _bolt_points(
            rng,
            start_x,
            start_y,
            start_x + direction * length,
            start_y - length * rng.uniform(0.6, 1.4),
            max(4, segments // 2),
            wander * 0.7,
        )
        objects.append(
            _add_curve(
                scene,
                f"bolt_{tag}_branch_{index}",
                branch_points,
                thickness * rng.uniform(0.45, 0.7),
                branch_material,
            )
        )
    return objects


def build(scene: Any, params: dict[str, Any]) -> dict[str, Any]:
    seed = get_int(params, "seed", 1)
    branches = get_int(params, "branches", 8, minimum=0, maximum=24)
    thickness = get_float(params, "thickness", 0.011, minimum=0.003, maximum=0.08)
    color: RGB = get_rgb(params, "color", (0.72, 0.84, 1.0))
    flickers = get_int(params, "flickers", 4, minimum=1, maximum=12)
    wander = get_float(params, "wander", 0.16, minimum=0.0, maximum=1.2)
    segments = get_int(params, "segments", 26, minimum=6, maximum=80)
    glow_layers = get_int(params, "glow", 0, minimum=0, maximum=3)

    frames: int = scene.frame_end or 30
    branch_color: RGB = (
        min(1.0, color[0] * 1.05),
        min(1.0, color[1] * 1.05),
        min(1.0, color[2] * 1.05),
    )
    core_material = _emission_material("bolt_core", color, 18.0)
    branch_material = _emission_material("bolt_branch", branch_color, 9.0)

    # Snap visibility changes instead of fading them.
    bpy.context.preferences.edit.keyframe_new_interpolation_type = "CONSTANT"

    # One re-rolled bolt per flash so successive strikes are not the same shape.
    strikes: list[list[Any]] = []
    for flash in range(flickers):
        strike_rng = random.Random(seed * 7919 + flash)
        strikes.append(
            _build_strike(
                scene,
                strike_rng,
                tag=f"f{flash}",
                thickness=thickness,
                color=color,
                branches=branches,
                segments=segments,
                wander=wander,
                core_material=core_material,
                branch_material=branch_material,
                glow_layers=glow_layers,
            )
        )

    # Everything starts hidden and ends hidden, so the clip is safe to trim.
    for group in strikes:
        _set_hidden(scene, group, 1, True)
        _set_hidden(scene, group, frames, True)

    usable = max(1, frames - 4)
    for flash, group in enumerate(strikes):
        start = 2 + to_int(usable * (flash / flickers) * 0.9, 0)
        start = min(max(2, start), max(2, frames - 2))
        _set_hidden(scene, group, start, False)
        _set_hidden(scene, group, start + 2, True)

    scene.frame_set(1)
    return {}
