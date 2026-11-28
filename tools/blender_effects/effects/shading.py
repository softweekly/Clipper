"""Reusable shader helpers for overlay effects.

The trap these exist to avoid: with ``film_transparent`` a plane carrying an
Emission shader writes ``alpha = 1`` across its **entire** footprint, so a "soft"
light leak renders as a hard rectangle. Alpha has to come from a mix against a
Transparent BSDF, with the mask driving the mix factor.
"""

from __future__ import annotations

from typing import Any

import bpy  # type: ignore[import-not-found]

from .params import RGB

# Mask kinds understood by `soft_emissive_material`.
RADIAL = "SPHERICAL"  # soft disc
LINEAR = "LINEAR"  # vertical bar: falls off left/right
LINEAR_Y = "LINEAR_Y"  # horizontal bar: falls off top/bottom (anamorphic streak)


def soft_emissive_material(
    name: str,
    color: RGB,
    strength: float,
    *,
    mask: str = RADIAL,
    softness: float = 0.55,
    rotation: float = 0.0,
) -> Any:
    """Emissive material whose alpha fades out by a mask.

    The mask is computed explicitly from the generated coordinates rather than
    via the Gradient Texture node: that node's falloff direction varies by type
    and an inverted ramp silently produces an opaque card with a hard rectangle
    edge, which is exactly the artifact this avoids.

    ``softness`` is the normalised distance that reaches full transparency, in
    0..0.7 of the plane; above ~0.7 the mask stays opaque right to the plane edge
    and you get the hard rectangle this function exists to prevent.
    """
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()

    output = nodes.new("ShaderNodeOutputMaterial")
    transparent = nodes.new("ShaderNodeBsdfTransparent")
    emission = nodes.new("ShaderNodeEmission")
    emission.inputs["Color"].default_value = (color[0], color[1], color[2], 1.0)
    emission.inputs["Strength"].default_value = strength

    coordinates = nodes.new("ShaderNodeTexCoord")
    # Centre the coordinate space so distance is measured from the middle.
    centred = nodes.new("ShaderNodeVectorMath")
    centred.operation = "SUBTRACT"
    centred.inputs[1].default_value = (0.5, 0.5, 0.5)

    # Drop Z before measuring: a flat plane still carries a generated Z of ~0.5,
    # and including it floors the distance at 0.5 so the mask can never reach 0.
    flatten = nodes.new("ShaderNodeVectorMath")
    flatten.operation = "MULTIPLY"
    flatten.inputs[1].default_value = (1.0, 1.0, 0.0)

    # Scalar mask value. VectorMath only exposes a scalar "Value" output for
    # LENGTH; the axis masks need an explicit component pick instead.
    if mask in (LINEAR, LINEAR_Y):
        separate = nodes.new("ShaderNodeSeparateXYZ")
        absolute = nodes.new("ShaderNodeMath")
        absolute.operation = "ABSOLUTE"
        links.new(flatten.outputs["Vector"], separate.inputs[0])
        links.new(separate.outputs["X" if mask == LINEAR else "Y"], absolute.inputs[0])
        mask_socket = absolute.outputs[0]
    else:
        length = nodes.new("ShaderNodeVectorMath")
        length.operation = "LENGTH"
        links.new(flatten.outputs["Vector"], length.inputs[0])
        mask_socket = length.outputs["Value"]

    # Generated coords run 0..1, so the closest a pixel gets to the plane edge is
    # 0.5 and the corner is 0.707. If `fade` is not well below 0.5 the mask is
    # still partly opaque at the boundary and a faint rectangle shows up in the
    # render — so cap it at 0.45.
    fade = max(0.05, min(0.45, softness))
    ramp = nodes.new("ShaderNodeMapRange")
    ramp.clamp = True
    ramp.inputs["From Min"].default_value = 0.0
    ramp.inputs["From Max"].default_value = fade
    ramp.inputs["To Min"].default_value = 1.0
    ramp.inputs["To Max"].default_value = 0.0

    mix = nodes.new("ShaderNodeMixShader")

    links.new(coordinates.outputs["Generated"], centred.inputs[0])
    links.new(centred.outputs["Vector"], flatten.inputs[0])
    links.new(mask_socket, ramp.inputs["Value"])
    links.new(ramp.outputs["Result"], mix.inputs[0])
    links.new(transparent.outputs[0], mix.inputs[1])
    links.new(emission.outputs[0], mix.inputs[2])
    links.new(mix.outputs[0], output.inputs["Surface"])

    # `rotation` no longer affects the mask (distance is orientation free); it is
    # kept in the signature so effect modules can pass it without branching.
    _ = rotation
    return material


def emission_material(name: str, color: RGB, strength: float) -> Any:
    """Plain opaque emission — for tiny particles that do not need feathering."""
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


def add_plane(
    scene: Any,
    name: str,
    *,
    location: tuple[float, float, float],
    width: float,
    height: float,
    material: Any,
) -> Any:
    """A camera-facing quad in the XY image plane."""
    mesh = bpy.data.meshes.new(name)
    half_w, half_h = width / 2.0, height / 2.0
    mesh.from_pydata(
        [
            (-half_w, -half_h, 0.0),
            (half_w, -half_h, 0.0),
            (half_w, half_h, 0.0),
            (-half_w, half_h, 0.0),
        ],
        [],
        [(0, 1, 2, 3)],
    )
    mesh.update()
    mesh.materials.append(material)

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    scene.collection.objects.link(obj)
    return obj
