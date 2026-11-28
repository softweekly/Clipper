"""Runtime verification harness for Clipper's auto-reframe subject tracking.

Generates a synthetic 4K clip (3840x2160) with a person-like white silhouette
moving from left to right, then runs the same MediaPipe selfie segmentation
model the backend uses to extract a foreground mask per frame. It computes the
centroid of the mask, maps it to `transform.x` pan values using the same math
as `src/lib/reframe.ts`, and asserts the pan tracks the subject rather than
drifting.

This is the headless/automated counterpart to the GUI smoke test: load a real
4K clip, apply a 9:16 reframe, click Track Subject, and inspect the keyframes.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterable
from pathlib import Path

import cv2
import numpy as np
import requests

# Same defaults as src/lib/reframe.ts: REFRAME_ASPECTS["9:16"]
TARGET_9_16 = {"width": 1080, "height": 1920}

# Same model the Rust backend downloads for `segment_human`.
MODEL_URL = (
    "https://huggingface.co/onnx-community/mediapipe_selfie_segmentation/"
    "resolve/main/onnx/model.onnx"
)
MODEL_INPUT_SIZE = (256, 256)  # width, height


def _to_int(value: float | int | str, name: str) -> int:
    """Convert a value to int with a clear error message."""
    try:
        return int(value)
    except (ValueError, TypeError) as exc:
        raise ValueError(f"Invalid integer for {name}: {value!r}") from exc


def _download_url(url: str, destination: Path) -> None:
    """Download a file from an http(s) URL to a local path."""
    parsed_url = __import__("urllib").parse.urlparse(url)
    allowed_schemes = {"https", "http"}
    if parsed_url.scheme not in allowed_schemes:
        raise ValueError(
            f"Unsupported URL scheme for model download: {parsed_url.scheme}"
        )
    try:
        with requests.get(url, stream=True, timeout=300) as response:
            response.raise_for_status()
            with destination.open("wb") as out_file:
                shutil.copyfileobj(response.raw, out_file)
    except requests.RequestException as exc:
        raise RuntimeError(f"Failed to download model from {url}: {exc}") from exc


def reframe_geometry(
    source: dict[str, int], target: dict[str, int]
) -> dict[str, float] | None:
    """Mirror of src/lib/reframe.ts::reframeGeometry."""
    sw, sh = source["width"], source["height"]
    tw, th = target["width"], target["height"]
    if not (sw and sh and tw and th):
        return None
    fit_scale = min(tw / sw, th / sh)
    fitted_width = sw * fit_scale
    fitted_height = sh * fit_scale
    scale = max(tw / fitted_width, th / fitted_height)
    content_width = fitted_width * scale
    content_height = fitted_height * scale
    return {
        "scale": scale,
        "maxPanX": max(0.0, (content_width - tw) / 2.0),
        "maxPanY": max(0.0, (content_height - th) / 2.0),
        "contentWidth": content_width,
        "contentHeight": content_height,
    }


def centroid_to_pan(centroid: float, content_size: float, max_pan: float) -> float:
    """Mirror of src/lib/reframe.ts::centroidToPan."""
    if max_pan <= 0 or content_size <= 0:
        return 0.0
    clamped = max(0.0, min(1.0, centroid))
    return max(-max_pan, min(max_pan, content_size * (clamped - 0.5)))


def generate_synthetic_4k_clip(
    output_path: Path, duration: float = 5.0, fps: int = 30
) -> Path:
    """Render a 4K black clip with a white person-like shape moving left->right."""
    width, height = 3840, 2160
    total_frames = _to_int(duration * fps, "total_frames")
    fourcc = cv2.VideoWriter.fourcc(*"mp4v")
    writer = cv2.VideoWriter(
        str(output_path), fourcc, fps, (width, height), isColor=False
    )
    if not writer.isOpened():
        raise RuntimeError(f"Could not open video writer for {output_path}")

    # Shape dimensions.
    head_rx, head_ry = 160, 200
    torso_w, torso_h = 300, 900
    start_x = 500
    end_x = width - 500

    for frame_index in range(total_frames):
        t = frame_index / max(1, total_frames - 1)
        cx = _to_int(start_x + (end_x - start_x) * t, "shape_center_x")
        frame = np.zeros((height, width), dtype=np.uint8)
        # Head ellipse.
        cv2.ellipse(frame, (cx, 550), (head_rx, head_ry), 0, 0, 360, 255, -1)
        # Torso rectangle, centered under the head.
        x1 = cx - torso_w // 2
        y1 = 550 + head_ry
        x2 = x1 + torso_w
        y2 = y1 + torso_h
        cv2.rectangle(frame, (x1, y1), (x2, y2), 255, -1)
        writer.write(frame)

    writer.release()
    return output_path


def ensure_onnx_model(cache_dir: Path) -> Path:
    """Download the ONNX MediaPipe selfie segmentation model once."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    model_path = cache_dir / "mediapipe_selfie_segmentation.onnx"
    if model_path.exists():
        return model_path
    print(f"Downloading segmentation model to {model_path} ...")
    _download_url(MODEL_URL, model_path)
    return model_path


def extract_frames(video_path: Path, out_dir: Path, fps: int = 30) -> Iterable[Path]:
    """Extract frames as PNG using FFmpeg."""
    out_dir.mkdir(parents=True, exist_ok=True)
    pattern = out_dir / "frame_%06d.png"
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(video_path),
        "-vf",
        f"fps={fps}",
        "-pix_fmt",
        "rgb24",
        str(pattern),
    ]
    subprocess.run(cmd, check=True, capture_output=True)
    for i in range(1, 10000):
        p = out_dir / f"frame_{i:06d}.png"
        if not p.exists():
            break
        yield p


def load_segmentation_session(model_path: Path):
    """Load an ONNX Runtime inference session."""
    import onnxruntime as ort  # type: ignore

    return ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])


def segment_frame(session, frame_bgr: np.ndarray) -> np.ndarray:
    """Return a HxW float32 foreground confidence mask in [0, 1]."""
    # MediaPipe selfie segmentation expects RGB, 256x256.
    resized = cv2.resize(frame_bgr, MODEL_INPUT_SIZE, interpolation=cv2.INTER_LINEAR)
    rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB)
    float_img = rgb.astype(np.float32) / 255.0
    # NCHW layout.
    input_tensor = np.transpose(float_img, (2, 0, 1))[np.newaxis, ...]

    outputs = session.run(None, {"pixel_values": input_tensor})
    # Output is [batch_size, 1, 256, 256] under name "alphas".
    seg = outputs[0]
    if seg.ndim == 4:
        seg = seg[0, 0]
    elif seg.ndim == 3:
        seg = seg[0]

    h, w = frame_bgr.shape[:2]
    confidence = cv2.resize(
        seg.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR
    )
    # Normalize to 0..1 if needed.
    if confidence.max() > 1.0:
        confidence = confidence / 255.0
    return np.clip(confidence, 0.0, 1.0)


def mask_centroid(
    confidence: np.ndarray, threshold: float = 0.5
) -> tuple[float, float] | None:
    """Mirror of src/lib/reframe.ts::maskCentroid."""
    h, w = confidence.shape
    ys, xs = np.mgrid[0:h, 0:w]
    weights = np.where(confidence > threshold, confidence, 0.0)
    total = weights.sum()
    if total <= 0:
        return None
    cx = (weights * (xs + 0.5)).sum() / total / w
    cy = (weights * (ys + 0.5)).sum() / total / h
    return (cx, cy)


def verify_tracking(video_path: Path, sample_count: int = 24) -> dict:
    """Run segmentation + reframe tracking and return per-sample keyframes."""
    model_path = ensure_onnx_model(Path.home() / ".cache" / "clipper" / "models")
    session = load_segmentation_session(model_path)

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"Could not open {video_path}")
    try:
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        total_frames = _to_int(cap.get(cv2.CAP_PROP_FRAME_COUNT), "total_frames")
        duration = total_frames / fps
        width = _to_int(cap.get(cv2.CAP_PROP_FRAME_WIDTH), "frame_width")
        height = _to_int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT), "frame_height")
    finally:
        cap.release()

    geometry = reframe_geometry(
        {"width": width, "height": height},
        TARGET_9_16,
    )
    if geometry is None:
        raise RuntimeError("Could not compute reframe geometry")

    # Extract frames to a temp dir so sample times line up cleanly.
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        frames = list(extract_frames(video_path, tmp_path, fps=_to_int(fps, "fps")))
        if not frames:
            raise RuntimeError("No frames extracted")

        samples = []
        for i in range(sample_count):
            local_time = (i / max(1, sample_count - 1)) * duration
            frame_index = min(_to_int(local_time * fps, "frame_index"), len(frames) - 1)
            frame_bgr = cv2.imread(str(frames[frame_index]))
            if frame_bgr is None:
                raise RuntimeError(f"Could not read frame {frame_index}")
            confidence = segment_frame(session, frame_bgr)
            centroid = mask_centroid(confidence, threshold=0.5)
            if centroid is None:
                pan_x = pan_y = None
            else:
                pan_x = centroid_to_pan(
                    centroid[0], geometry["contentWidth"], geometry["maxPanX"]
                )
                pan_y = centroid_to_pan(
                    centroid[1], geometry["contentHeight"], geometry["maxPanY"]
                )
            samples.append(
                {
                    "time": local_time,
                    "frame": frame_index,
                    "centroid": centroid,
                    "panX": pan_x,
                    "panY": pan_y,
                }
            )

    return {
        "source": {"width": width, "height": height, "fps": fps, "duration": duration},
        "target": TARGET_9_16,
        "geometry": geometry,
        "samples": samples,
    }


def assert_pan_tracks_subject(result: dict) -> None:
    """Fail if transform.x keyframes do not follow the left->right motion."""
    pans = [s["panX"] for s in result["samples"] if s["panX"] is not None]
    if len(pans) < 4:
        raise AssertionError(f"Too few valid pan samples: {len(pans)}")

    first_third = pans[: len(pans) // 3]
    last_third = pans[-(len(pans) // 3) :]
    try:
        median_start = float(np.median(first_third))
        median_end = float(np.median(last_third))
    except (ValueError, TypeError) as exc:
        raise AssertionError(f"Could not compute median pan values: {exc}") from exc

    # The subject moves right, so the crop must pan left (negative) early and
    # right (positive) late.
    if not (median_start < median_end):
        raise AssertionError(
            f"Pan did not increase with subject motion: start={median_start:.2f}, "
            f"end={median_end:.2f}"
        )

    # The overall range should be a meaningful fraction of maxPanX; otherwise
    # the tracker is barely moving.
    max_pan = result["geometry"]["maxPanX"]
    pan_range = abs(pans[-1] - pans[0])
    if pan_range < max_pan * 0.25:
        raise AssertionError(
            f"Pan range {pan_range:.2f} is too small relative to maxPanX {max_pan:.2f}"
        )

    print(
        f"PASS: pan tracks subject (start={median_start:.2f}, end={median_end:.2f}, "
        f"range={pan_range:.2f}, maxPanX={max_pan:.2f})"
    )


def main() -> int:
    repo_root = Path(__file__).resolve().parents[1]
    fixture_dir = repo_root / "tests" / "fixtures"
    fixture_dir.mkdir(parents=True, exist_ok=True)
    video_path = fixture_dir / "auto-reframe-subject-4k.mp4"

    if not video_path.exists():
        print(f"Generating synthetic 4K clip at {video_path} ...")
        generate_synthetic_4k_clip(video_path)
    else:
        print(f"Using existing synthetic clip at {video_path}")

    print("Running segmentation + reframe tracking ...")
    result = verify_tracking(video_path)

    report_path = repo_root / "tests" / "fixtures" / "auto-reframe-report.json"
    report_path.write_text(json.dumps(result, indent=2))
    print(f"Wrote detailed report to {report_path}")

    assert_pan_tracks_subject(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
