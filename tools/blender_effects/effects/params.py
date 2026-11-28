"""Guarded readers for effect parameters.

Effect modules receive a plain ``dict`` built from JSON, so every value must be
treated as untrusted: wrong types, missing keys and out-of-range numbers all fall
back to a sane default instead of raising mid-render.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

RGB = tuple[float, float, float]


def _as_float(value: Any, fallback: float) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return fallback


def _as_int(value: Any, fallback: int) -> int:
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return fallback


def to_int(value: object, fallback: int = 0) -> int:
    """Public guarded int conversion for effect code."""
    return _as_int(value, fallback)


def get_int(
    params: Mapping[str, Any],
    key: str,
    default: int,
    minimum: int | None = None,
    maximum: int | None = None,
) -> int:
    value = _as_int(params.get(key, default), default)
    if minimum is not None:
        value = max(minimum, value)
    if maximum is not None:
        value = min(maximum, value)
    return value


def get_float(
    params: Mapping[str, Any],
    key: str,
    default: float,
    minimum: float | None = None,
    maximum: float | None = None,
) -> float:
    value = _as_float(params.get(key, default), default)
    if minimum is not None:
        value = max(minimum, value)
    if maximum is not None:
        value = min(maximum, value)
    return value


def get_rgb(params: Mapping[str, Any], key: str, default: RGB) -> RGB:
    """Read a 3-element colour, clamped to 0..1."""
    raw = params.get(key)
    if not isinstance(raw, (list, tuple)) or len(raw) < 3:
        return default
    channels = [_as_float(channel, 0.0) for channel in raw[:3]]
    return (
        min(1.0, max(0.0, channels[0])),
        min(1.0, max(0.0, channels[1])),
        min(1.0, max(0.0, channels[2])),
    )
