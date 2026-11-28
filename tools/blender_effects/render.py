"""Render a stock overlay effect to a transparent WebM.

Run with Blender's own interpreter, not the system Python:

    blender -b --factory-startup --python tools/blender_effects/render.py -- \
        --effect lightning --out stock/overlays/lightning --seconds 2

The output is VP9 WebM with a real alpha channel (`yuva420p`), so it composites
over footage in Clipper without a chroma key. Frames are written as RGBA PNGs
first, then encoded with ffmpeg.

Effects live in `tools/blender_effects/effects/<id>.py` and expose:

    def build(scene, params: dict) -> None

Anything they need to report back goes through `params` or the returned dict.
"""

from __future__ import annotations

import argparse
import importlib
import json
import random
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

# Provided by Blender's embedded interpreter; unavailable to static analysis.
import bpy  # type: ignore[import-not-found]

HERE = Path(__file__).resolve().parent
EFFECTS_DIR = HERE / "effects"


# ---------------------------------------------------------------------------
# Scene setup
# ---------------------------------------------------------------------------


def _coerce_int(
    value: object, fallback: int, minimum: int | None = None, label: str = "value"
) -> int:
    """Best-effort integer coercion that never raises."""
    try:
        number = int(round(float(value)))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        print(
            f"  ! {label}={value!r} is not numeric, using {fallback}", file=sys.stderr
        )
        number = fallback
    if minimum is not None:
        number = max(minimum, number)
    return number


def _coerce_float(value: object, fallback: float) -> float:
    """Best-effort float coercion that never raises."""
    try:
        return float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return fallback


def _clear_dir(path: Path) -> None:
    """Remove a scratch directory if present; never raises."""
    if not path.exists():
        return
    try:
        shutil.rmtree(path)
    except OSError as error:
        print(f"  ! could not clear {path}: {error}", file=sys.stderr)


def reset_scene() -> Any:
    """Start from an empty scene with no default cube/camera/light."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.curves):
        for item in list(block):
            if item.users == 0:
                block.remove(item)
    scene = bpy.context.scene
    return scene


def configure(
    scene: Any, width: int, height: int, fps: int, seconds: float, samples: int
) -> int:
    """Apply render settings shared by every effect. Returns the frame count."""
    frames = _coerce_int(seconds * fps, 1, minimum=1, label="frames")

    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.fps = fps
    scene.frame_start = 1
    scene.frame_end = frames

    # Real alpha: no film, no ambient world wash.
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.compression = 15

    scene.eevee.taa_render_samples = samples
    # Deterministic, flat output — overlays should not be tone-mapped.
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"

    scene.world = bpy.data.worlds.new("EffectWorld")
    scene.world.use_nodes = True

    # A camera is required for F12-style renders even in background mode.
    if scene.camera is None:
        camera_data = bpy.data.cameras.new("EffectCam")
        camera = bpy.data.objects.new("EffectCam", camera_data)
        scene.collection.objects.link(camera)
        camera.location = (0.0, 0.0, 6.0)
        camera_data.lens = 50
        scene.camera = camera

    return frames


def add_glow(scene: Any, size: int = 7, threshold: float = 0.85) -> None:
    """Best-effort compositor bloom.

    Blender 5.x moved the compositor from ``scene.node_tree`` to
    ``scene.compositing_node_group`` and replaced ``CompositorNodeComposite`` with
    ``NodeGroupOutput``, so this stays optional: effects that need glow build it
    from geometry instead of depending on a compositor API that keeps changing.
    """
    del size, threshold
    if not hasattr(scene, "compositing_node_group"):
        print(
            "  ! this Blender has no compositing_node_group; skipping bloom",
            file=sys.stderr,
        )
        return
    # Intentionally left as a no-op placeholder: see the docstring.
    scene.use_nodes = True


# ---------------------------------------------------------------------------
# Encoding
# ---------------------------------------------------------------------------


def encode(frames_dir: Path, output: Path, fps: int) -> None:
    """PNG sequence -> VP9 WebM with alpha."""
    if shutil.which("ffmpeg") is None:
        raise SystemExit("ffmpeg not found on PATH; cannot encode the overlay")

    output.parent.mkdir(parents=True, exist_ok=True)
    # VP9 stores alpha in a side channel: `-auto-alt-ref 0` is required (the
    # default alt-ref frames silently discard it) and `alpha_mode=1` tells
    # players the channel exists. Without both, the file comes out yuv420p.
    command = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-framerate",
        str(fps),
        "-i",
        str(frames_dir / "f_%04d.png"),
        # Force alpha through the filter chain. Without this ffmpeg flattens to
        # yuv420p before libvpx sees it and the alpha plane is silently dropped.
        "-vf",
        "format=yuva420p",
        "-c:v",
        "libvpx-vp9",
        "-pix_fmt",
        "yuva420p",
        "-auto-alt-ref",
        "0",
        "-metadata:s:v:0",
        "alpha_mode=1",
        "-b:v",
        "0",
        "-crf",
        "24",
        "-row-mt",
        "1",
        str(output),
    ]
    subprocess.run(command, check=True)

    # WebM/VP9 stores alpha in a side channel, and the auto-selected decoder
    # ignores it — decoding must name `libvpx-vp9` explicitly or every frame
    # reads back fully opaque.
    probe = subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-c:v",
            "libvpx-vp9",
            "-i",
            str(output),
            "-vf",
            "alphaextract",
            "-frames:v",
            "1",
            "-f",
            "null",
            "-",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    if probe.returncode != 0:
        detail = probe.stderr.strip().splitlines()[-1:] or ["no output"]
        raise SystemExit(
            "encoder produced a file without a decodable alpha channel: "
            + detail[0][:160]
        )
    print(f"  encoded {output.name} with alpha verified")


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Render a stock overlay effect")
    parser.add_argument("--effect", required=True, help="module name under effects/")
    parser.add_argument("--out", required=True, help="output .webm path")
    parser.add_argument("--seconds", type=float, default=2.0)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--width", type=int, default=1920)
    parser.add_argument("--height", type=int, default=1080)
    parser.add_argument("--samples", type=int, default=16)
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument(
        "--params",
        default="{}",
        help="JSON object forwarded to the effect's build()",
    )
    parser.add_argument("--keep-frames", action="store_true")
    # Blender passes everything after `--` through; split it off ourselves.
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    return parser.parse_args(argv)


def main() -> int:
    args = parse_args()

    sys.path.insert(0, str(EFFECTS_DIR.parent))
    module = importlib.import_module(f"effects.{args.effect}")

    try:
        params = json.loads(args.params)
    except json.JSONDecodeError as error:
        raise SystemExit(f"--params is not valid JSON: {error}") from error
    if not isinstance(params, dict):
        raise SystemExit("--params must be a JSON object")
    params.setdefault("width", args.width)
    params.setdefault("height", args.height)
    params.setdefault("seconds", args.seconds)
    params.setdefault("fps", args.fps)

    effect_seed = _coerce_int(params.get("seed", args.seed), args.seed, label="seed")

    random.seed(effect_seed)

    scene = reset_scene()
    frames = configure(
        scene, args.width, args.height, args.fps, args.seconds, args.samples
    )

    scene.name = f"effect_{args.effect}"
    scene["clipper_effect"] = args.effect
    scene["clipper_seed"] = effect_seed

    output = Path(args.out).resolve()
    frames_dir = output.parent / f".frames_{args.effect}"
    _clear_dir(frames_dir)
    frames_dir.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(frames_dir / "f_")

    started = time.time()
    result = module.build(scene, params) or {}
    glow = result.get("glow")
    if glow:
        glow_args = glow if isinstance(glow, dict) else {}
        add_glow(
            scene,
            size=_coerce_int(glow_args.get("size", 7), 7, label="glow.size"),
            threshold=_coerce_float(glow_args.get("threshold", 0.85), 0.85),
        )

    bpy.ops.render.render(animation=True)
    encode(frames_dir, output, args.fps)
    elapsed = time.time() - started

    if not args.keep_frames:
        _clear_dir(frames_dir)

    size_kb = output.stat().st_size / 1024 if output.exists() else 0
    print(
        f"EFFECT_OK id={args.effect} frames={frames} {args.width}x{args.height} "
        f"fps={args.fps} seed={effect_seed} seconds={elapsed:.1f} size={size_kb:.0f}KB "
        f"out={output}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
