#!/usr/bin/env python3
"""Ingest DaVinci Resolve Fusion `.setting` templates into a Clipper catalog.

A `.setting` file is a Lua-like table describing a Fusion node graph. Resolve's
"Edit" templates wrap one or more operators in a `GroupOperator` macro that
exposes a curated `InstanceInput` list to the user.

This script does not try to execute Fusion. It extracts the anatomy that Clipper
can actually reproduce with HyperFrames (HTML/CSS/GSAP):

* the text node (font, style, size, default copy, justification)
* the animation curve (`LUTBezier` control points) and its mapping (`Scale`/`Offset`)
* the exposed user controls, so a generated template can offer the same knobs
* the category the template lives under

The output is `src/lib/resolveCatalog.json`, consumed by the HyperFrames layer.

Run:  python scripts/ingest_resolve_templates.py "Starter Pack 2.0 (VES)/extracted"
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


class ParseError(Exception):
    """Raised when a `.setting` file is not the Lua-table dialect we expect."""


# ---------------------------------------------------------------------------
# Tokenizer
# ---------------------------------------------------------------------------

_TOKEN_RE = re.compile(
    r"""
      (?P<ws>\s+)
    | (?P<comment>--\[\[.*?\]\]|--[^\n]*|//[^\n]*)
    | (?P<number>-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)
    | (?P<string>"(?:[^"\\]|\\.)*")
    | (?P<op>[{}\[\]=,()])
    | (?P<name>[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)
    """,
    re.VERBOSE | re.DOTALL,
)


@dataclass
class Token:
    kind: str
    value: str


def _to_float(value: Any, fallback: float = 0.0) -> float:
    """Best-effort numeric conversion; never raises."""
    if isinstance(value, bool):
        return fallback
    try:
        return float(value)
    except (TypeError, ValueError):
        return fallback


def _to_int(value: Any, fallback: int = 0) -> int:
    """Best-effort integer conversion; never raises."""
    if isinstance(value, bool):
        return fallback
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return fallback


def tokenize(text: str) -> list[Token]:
    tokens: list[Token] = []
    pos = 0
    length = len(text)
    while pos < length:
        match = _TOKEN_RE.match(text, pos)
        if not match:
            raise ParseError(
                f"unexpected character at offset {pos}: {text[pos : pos + 40]!r}"
            )
        pos = match.end()
        kind = match.lastgroup or ""
        if kind in ("ws", "comment"):
            continue
        tokens.append(Token(kind, match.group()))
    return tokens


# ---------------------------------------------------------------------------
# Parser
# ---------------------------------------------------------------------------

# Values are plain Python: numbers, strings, bools, dicts (string keys), lists.
# A table with a constructor name is represented as a dict with a "__type" key.


class Parser:
    def __init__(self, tokens: list[Token]):
        self.tokens = tokens
        self.index = 0

    def peek(self) -> Token | None:
        return self.tokens[self.index] if self.index < len(self.tokens) else None

    def take(self) -> Token:
        token = self.peek()
        if token is None:
            raise ParseError("unexpected end of input")
        self.index += 1
        return token

    def expect(self, value: str) -> Token:
        token = self.take()
        if token.value != value:
            raise ParseError(f"expected {value!r}, got {token.value!r}")
        return token

    def at(self, value: str) -> bool:
        token = self.peek()
        return token is not None and token.value == value

    def parse_value(self, allow_list: bool = True) -> Any:
        token = self.peek()
        if token is None:
            raise ParseError("unexpected end of input while parsing a value")

        if token.kind == "number":
            self.take()
            number = _to_float(token.value, 0.0)
            if "." not in token.value and "e" not in token.value.lower():
                return _to_int(number, 0)
            return number

        if token.kind == "string":
            self.take()
            return _unquote(token.value)

        if token.kind == "name":
            # `true` / `false`, a constructor table (`Input { ... }`), or a
            # bare identifier we keep as a string (e.g. an enum value).
            lowered = token.value.lower()
            if lowered in ("true", "false"):
                self.take()
                return lowered == "true"
            # Look ahead: `Name {` or `Name( ... ) {`.
            if self.index + 1 < len(self.tokens):
                following = self.tokens[self.index + 1]
                if following.value == "{":
                    self.take()
                    self.take()
                    table = self.parse_table_body()
                    table["__type"] = token.value
                    return table
                if following.value == "(":
                    # e.g. `ordered()` followed by `{`.
                    self.take()
                    self.take()
                    while not self.at(")"):
                        self.take()
                    self.expect(")")
                    if self.at("{"):
                        self.take()
                        table = self.parse_table_body()
                        table["__type"] = token.value + "()"
                        return table
                    return {"__type": token.value + "()"}
            self.take()
            return token.value

        if token.value == "{":
            self.take()
            return self.parse_table_body()

        raise ParseError(f"unexpected token while parsing a value: {token.value!r}")

    def parse_table_body(self) -> dict[str, Any]:
        """Parse the inside of `{ ... }` (the opening brace is already consumed)."""
        table: dict[str, Any] = {}
        anonymous: list[Any] = []

        while True:
            if self.at("}"):
                self.take()
                break
            token = self.peek()
            if token is None:
                raise ParseError("unterminated table")

            # `["key"] = value` or `[0] = value`
            if token.value == "[":
                self.take()
                key = self.parse_value()
                self.expect("]")
                self.expect("=")
                table[str(key)] = self.parse_value()
                if self.at(",") or self.at(";"):
                    self.take()
                continue

            # `key = value`
            if token.kind == "name" and self.index + 1 < len(self.tokens):
                following = self.tokens[self.index + 1]
                if following.value == "=":
                    self.take()
                    self.take()
                    table[token.value] = self.parse_value()
                    if self.at(",") or self.at(";"):
                        self.take()
                    continue

            # Positional entry (array style).
            anonymous.append(self.parse_value())
            if self.at(",") or self.at(";"):
                self.take()

        if anonymous:
            # Mixed arrays/tables do not occur here; keep the array as `__items`.
            table.setdefault("__items", anonymous)
        return table


def _unquote(raw: str) -> str:
    body = raw[1:-1]
    return (
        body.replace("\\\\", "\\")
        .replace('\\"', '"')
        .replace("\\n", "\n")
        .replace("\\t", "\t")
    )


def parse_setting(text: str) -> dict[str, Any]:
    """Parse a `.setting` file.

    Most files are a bare table literal (`{ Tools = ... }`). Some write the root
    operator's name before the brace (`Transform1{ Tools = ... }`); drop that
    name, since the body still carries `Tools`.
    """
    parser = Parser(tokenize(text))
    root_name: str | None = None
    if parser.at("{"):
        parser.take()
    else:
        token = parser.peek()
        following = (
            parser.tokens[parser.index + 1]
            if parser.index + 1 < len(parser.tokens)
            else None
        )
        if (
            token is not None
            and token.kind == "name"
            and following is not None
            and following.value == "{"
        ):
            root_name = token.value
            parser.take()
            parser.take()
        else:
            raise ParseError("the file does not start with a table literal")
    root = parser.parse_table_body()
    if root_name is not None:
        root["__root"] = root_name
    return root


# ---------------------------------------------------------------------------
# Extraction
# ---------------------------------------------------------------------------


@dataclass
class Curve:
    """A `LUTBezier` animation curve.

    `segments` are cubic beziers in the curve's own coordinate space (four
    `[x, y]` points each: start, two controls, end). Fusion stores handles as
    *absolute* coordinates, which an audit of 3061 segments confirmed.
    """

    points: list[list[float]] = field(default_factory=list)
    segments: list[list[list[float]]] = field(default_factory=list)

    def normalized_segments(self) -> list[list[list[float]]]:
        """Rescale to a 0..1 easing curve usable as a GSAP ease function.

        X (time) and Y (progress) are each mapped onto 0..1 so scale/offset on
        the source lookup cancel out. A flat curve carries no easing, so it is
        dropped and the caller keeps its per-animation default.
        """
        if len(self.segments) < 1 or len(self.points) < 2:
            return []
        xs = [point[0] for point in self.points]
        ys = [point[1] for point in self.points]
        x_min, x_max = min(xs), max(xs)
        y_min, y_max = min(ys), max(ys)
        x_span = x_max - x_min
        y_span = y_max - y_min
        if x_span < 1e-9 or abs(y_span) < 1e-9:
            return []

        normalized: list[list[list[float]]] = []
        for segment in self.segments:
            rescaled: list[list[float]] = []
            for point in segment:
                rescaled.append(
                    [
                        round((point[0] - x_min) / x_span, 4),
                        round((point[1] - y_min) / y_span, 4),
                    ]
                )
            normalized.append(rescaled)
        return normalized


def walk(node: Any) -> list[dict[str, Any]]:
    """Return every dict in the tree (depth-first, iterative)."""
    found: list[dict[str, Any]] = []
    stack: list[Any] = [node]
    while stack:
        current = stack.pop()
        if isinstance(current, dict):
            found.append(current)
            stack.extend(current.values())
        elif isinstance(current, list):
            stack.extend(current)
    return found


def find_operator(root: dict[str, Any], op_type: str) -> dict[str, Any] | None:
    """Find the first `Name = <op_type> { ... }` node."""
    for node in walk(root):
        if node.get("__type") == op_type:
            return node
    return None


def find_all_operators(root: dict[str, Any], op_type: str) -> list[dict[str, Any]]:
    return [node for node in walk(root) if node.get("__type") == op_type]


def _as_string(value: Any, fallback: str) -> str:
    """Coerce a parsed value to a string, unwrapping nested `Value` tables.

    Fusion sometimes nests a typed table inside `Value` (for example
    `StyledText = Input { Value = StyledText { Value = "…" } }`).
    """
    depth = 0
    current = value
    while isinstance(current, dict) and depth < 6:
        if "Value" not in current:
            break
        current = current["Value"]
        depth += 1
    if isinstance(current, str):
        return current
    if isinstance(current, (int, float)) and not isinstance(current, bool):
        return str(current)
    return fallback


def input_value(operator: dict[str, Any] | None, name: str) -> Any:
    """Read `Inputs.<name>` — either a literal `Value` or a link."""
    if not operator:
        return None
    inputs = operator.get("Inputs")
    if not isinstance(inputs, dict):
        return None
    entry = inputs.get(name)
    if not isinstance(entry, dict):
        return None
    if "Value" in entry:
        return entry["Value"]
    return None


def input_link(operator: dict[str, Any] | None, name: str) -> tuple[str, str] | None:
    """Read a `SourceOp`/`Source` link from `Inputs.<name>`."""
    if not operator:
        return None
    inputs = operator.get("Inputs")
    if not isinstance(inputs, dict):
        return None
    entry = inputs.get(name)
    if not isinstance(entry, dict):
        return None
    source_op = entry.get("SourceOp")
    source = entry.get("Source")
    if isinstance(source_op, str) and isinstance(source, str):
        return source_op, source
    return None


_JUSTIFY = {0: "left", 1: "center", 2: "right", 3: "center", 4: "right"}

# Fusion `Style` names -> CSS font weights.
_STYLE_WEIGHT = {
    "thin": 100,
    "extralight": 200,
    "extra light": 200,
    "light": 300,
    "regular": 400,
    "normal": 400,
    "book": 400,
    "medium": 500,
    "semibold": 600,
    "semi bold": 600,
    "demibold": 600,
    "bold": 700,
    "extrabold": 800,
    "extra bold": 800,
    "black": 900,
    "heavy": 900,
}

# Trailing marketing text in the shipped filenames.
_NAME_SUFFIXES = (
    " [ Free Starter Pack ]",
    " [Free Starter Pack]",
    " [ Free Starter Pack]",
    " [Free Starter Pack ]",
)


def clean_label(filename: str) -> str:
    stem = Path(filename).stem
    for suffix in _NAME_SUFFIXES:
        if stem.endswith(suffix):
            stem = stem[: -len(suffix)]
            break
    return stem.strip() or "Untitled"


def category_prefix(category: str) -> str:
    """`"04. Lower Thirds"` -> `"04"`; empty when the folder has no number."""
    head = category.split(".", 1)[0].strip()
    return head if head.isdigit() else ""


def slugify(value: str) -> str:
    lowered = value.lower()
    slug = "".join(ch if ch.isalnum() else "-" for ch in lowered)
    while "--" in slug:
        slug = slug.replace("--", "-")
    return slug.strip("-") or "template"


def style_weight(style: str) -> int:
    key = style.strip().lower()
    if key in _STYLE_WEIGHT:
        return _STYLE_WEIGHT[key]
    for name, weight in _STYLE_WEIGHT.items():
        if name in key:
            return weight
    return 400


def classify_animation(label: str) -> str:
    """Infer the motion intent from the template name.

    Fusion wiring differs per template, so the name is the most reliable signal
    for *which* motion to reproduce; the extracted curve refines the timing.
    """
    name = label.lower()
    if "typewriter" in name or "type writer" in name or "letter by letter" in name:
        return "typewriter"
    if "letter spin" in name:
        return "letter_spin"
    if "letter stretch" in name or "letter fill" in name:
        return "letter_stretch"
    if "bounce" in name or "backin" in name or "back in" in name:
        return "overshoot"
    if "flip" in name:
        return "flip"
    if "rotation" in name or "rotate" in name:
        return "rotate"
    if "wiggle" in name:
        return "wiggle"
    if "flicker" in name:
        return "flicker"
    if "focus" in name:
        return "focus"
    if "zoom" in name or "scale" in name:
        return "zoom"
    if "roll in" in name:
        return "roll"
    if "off screen" in name or "offscreen" in name:
        return "slide_offscreen"
    if "reveal" in name:
        return "reveal"
    if "fade" in name or "slide" in name:
        if "down" in name:
            return "fade_down"
        if "up" in name:
            return "fade_up"
        if "left" in name:
            return "fade_left"
        if "right" in name:
            return "fade_right"
        return "fade"
    return "fade"


def children(table: Any) -> list[Any]:
    """Ordered values of a table, whether it used `__items` or numeric keys."""
    if not isinstance(table, dict):
        return []
    items = list(table.get("__items") or [])
    numbered = [
        (key, value)
        for key, value in table.items()
        if key not in ("__items", "__type") and key.lstrip("-").isdigit()
    ]
    if numbered:
        numbered.sort(key=lambda pair: _to_float(pair[0], 0.0))
        items.extend(value for _, value in numbered)
    return items


def operator_index(root: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Map operator name -> node, for `SourceOp` lookups."""
    index: dict[str, dict[str, Any]] = {}
    stack: list[Any] = [root]
    while stack:
        current = stack.pop()
        if isinstance(current, dict):
            for key, value in current.items():
                if isinstance(value, dict):
                    if key not in index and "__type" in value:
                        index[key] = value
                    stack.append(value)
        elif isinstance(current, list):
            stack.extend(current)
    return index


def resolve_bezier(root: dict[str, Any], name: str) -> Curve | None:
    """Follow `SourceOp` links from an operator to a `LUTBezier` and read it."""
    index = operator_index(root)
    node = index.get(name)
    for _ in range(4):
        if not isinstance(node, dict):
            return None
        if node.get("__type") == "LUTBezier":
            return read_bezier(node)
        link = input_link(node, "Lookup") or input_link(node, "Value")
        if link is None:
            return None
        node = index.get(link[0])
    return None


def _handle(entry: Any, name: str) -> tuple[float, float] | None:
    """Read a spline handle (`LH`/`RH`) as absolute (x, y)."""
    if not isinstance(entry, dict):
        return None
    handle = entry.get(name)
    if not isinstance(handle, dict):
        return None
    values = children(handle)
    if len(values) >= 2 and all(
        isinstance(value, (int, float)) for value in values[:2]
    ):
        return _to_float(values[0], 0.0), _to_float(values[1], 0.0)
    return None


def _is_linear(entry: Any) -> bool:
    if not isinstance(entry, dict):
        return False
    flags = entry.get("Flags")
    return isinstance(flags, dict) and bool(flags.get("Linear"))


def _segment_is_monotonic(segment: list[list[float]], samples: int = 24) -> bool:
    """True when x(t) never decreases, so a bisection on x is well defined."""
    (x0, _), (c1x, _), (c2x, _), (x3, _) = segment
    previous = x0
    for step in range(1, samples + 1):
        t = step / samples
        mt = 1.0 - t
        x = (
            mt * mt * mt * x0
            + 3 * mt * mt * t * c1x
            + 3 * mt * t * t * c2x
            + t * t * t * x3
        )
        if x + 1e-9 < previous:
            return False
        previous = x
    return True


def _linear_segment(x0: float, y0: float, x1: float, y1: float) -> list[list[float]]:
    width = x1 - x0
    return [
        [x0, y0],
        [x0 + width / 3.0, y0],
        [x0 + 2.0 * width / 3.0, y1],
        [x1, y1],
    ]


def _build_segments(keys: list[tuple[float, float, Any]]) -> list[list[list[float]]]:
    """Turn spline keys into cubic segments, falling back to straight lines.

    A handle whose x falls outside its own segment is Fusion's "auto" sentinel
    (typically `-0.01010101`), so it is treated as linear. This also keeps x
    monotonic, which the easing evaluator relies on for its bisection.
    """
    segments: list[list[list[float]]] = []
    for index in range(len(keys) - 1):
        x0, y0, start = keys[index]
        x1, y1, end = keys[index + 1]
        width = x1 - x0
        if width <= 0:
            continue

        right = None if _is_linear(start) else _handle(start, "RH")
        left = None if _is_linear(end) else _handle(end, "LH")

        if right is None or not (x0 - 1e-6 <= right[0] <= x1 + 1e-6):
            control1 = (x0 + width / 3.0, y0)
        else:
            control1 = right
        if left is None or not (x0 - 1e-6 <= left[0] <= x1 + 1e-6):
            control2 = (x0 + 2.0 * width / 3.0, y1)
        else:
            control2 = left

        segment = [
            [x0, y0],
            [control1[0], control1[1]],
            [control2[0], control2[1]],
            [x1, y1],
        ]
        # Guarantee x(t) is non-decreasing; the easing evaluator bisects on x.
        if not _segment_is_monotonic(segment):
            segment = _linear_segment(x0, y0, x1, y1)
        segments.append(segment)
    return segments


def read_bezier(node: dict[str, Any]) -> Curve | None:
    for channel in children(node.get("KeyColorSplines")):
        keys: list[tuple[float, float, Any]] = []
        for key, entry in _numeric_entries(channel):
            values = children(entry)
            if values and isinstance(values[0], (int, float)):
                keys.append((_to_float(key, 0.0), _to_float(values[0], 0.0), entry))
        if len(keys) < 2:
            continue
        keys.sort(key=lambda key: key[0])
        points = [[x, y] for x, y, _ in keys]
        return Curve(points=points, segments=_build_segments(keys))
    return None


def best_effort_curve(root: dict[str, Any]) -> Curve | None:
    """Probe the usual animation wiring points for a resolvable curve."""
    probes: list[tuple[str, str]] = [
        ("XYPath", "Y"),
        ("XYPath", "X"),
        ("BrightnessContrast", "Gain"),
        ("Transform", "Size"),
        ("Transform", "Center"),
        ("LUTLookup", "Lookup"),
    ]

    index = operator_index(root)
    for op_type, input_name in probes:
        for node in find_all_operators(root, op_type):
            link = input_link(node, input_name)
            if link is None:
                continue
            curve = resolve_bezier(root, link[0])
            if curve is not None:
                return curve
            target = index.get(link[0])
            if isinstance(target, dict) and target.get("__type") == "LUTBezier":
                curve = read_bezier(target)
                if curve is not None:
                    return curve
    return None


def _numeric_entries(table: Any) -> list[tuple[str, Any]]:
    if not isinstance(table, dict):
        return []
    entries = [
        (key, value)
        for key, value in table.items()
        if key not in ("__items", "__type")
        and key.lstrip("-").replace(".", "", 1).isdigit()
    ]
    entries.sort(key=lambda pair: _to_float(pair[0], 0.0))
    return entries


def collect_controls(root: dict[str, Any]) -> list[dict[str, str]]:
    """The `InstanceInput` list is the template's public API in Resolve."""
    controls: list[dict[str, str]] = []
    for node in walk(root):
        if node.get("__type") != "InstanceInput":
            continue
        label = node.get("Name") or node.get("LINKS_Name")
        source = node.get("Source")
        if not isinstance(label, str) or not isinstance(source, str):
            continue
        controls.append({"label": label, "source": source})
    return controls


# Fusion operators that carry styled text. `sText` is the newer variant and
# exposes the same Font/Style/Size/StyledText fields as `TextPlus`.
TEXT_NODE_TYPES = ("TextPlus", "sText")


def find_text_node(root: dict[str, Any]) -> dict[str, Any] | None:
    """Return the first text-carrying operator, `TextPlus` or `sText`."""
    for op_type in TEXT_NODE_TYPES:
        nodes = find_all_operators(root, op_type)
        if nodes:
            return nodes[0]
    return None


def _channel(node: dict[str, Any], name: str) -> float | None:
    value = input_value(node, name)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return _to_float(value, 0.0)


def text_colour(node: dict[str, Any]) -> str | None:
    """Read a text node's fill colour when it exposes separate RGB channels."""
    red = _channel(node, "Red1")
    green = _channel(node, "Green1")
    blue = _channel(node, "Blue1")
    if red is None or green is None or blue is None:
        return None

    def to_byte(channel: float) -> int:
        return max(0, min(255, round(channel * 255)))

    return f"#{to_byte(red):02x}{to_byte(green):02x}{to_byte(blue):02x}"


def classify_skip(root: dict[str, Any] | None, category: str) -> str:
    """Explain why a pack item is not a title template.

    These are graphic *elements* — icons, arrows, pointers, gradients and
    backgrounds — not text motion graphics, so they are recorded rather than
    silently dropped.
    """
    if root is None:
        return "unparseable"
    lowered = category.lower()
    if "gradient" in lowered:
        return "gradient-preset"
    if "icon" in lowered:
        return "icon-pack"
    if "pointer" in lowered:
        return "pointer-graphic"
    if "arrow" in lowered:
        return "arrow-graphic"
    if "background" in lowered:
        return "background"
    if find_text_node(root) is not None:
        return "text-node-unsupported"
    return "no-text-node"


def extract_template(path: Path) -> dict[str, Any] | None:
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        text = path.read_text(encoding="latin-1")

    try:
        root = parse_setting(text)
    except ParseError as error:
        print(f"  ! {path.name}: {error}", file=sys.stderr)
        return None

    primary = find_text_node(root)
    if primary is None:
        # Icons, arrows, pointers, gradients and backgrounds carry no text; the
        # caller records the reason instead of emitting an empty template.
        return None

    font = _as_string(input_value(primary, "Font"), "Poppins")
    style = _as_string(input_value(primary, "Style"), "Regular")
    size = input_value(primary, "Size") or 0.06
    copy = _as_string(input_value(primary, "StyledText"), "Your text here")
    justify = input_value(primary, "HorizontalJustificationNew") or 3
    colour = text_colour(primary)

    transforms = find_all_operators(root, "Transform")
    position = input_value(transforms[0], "Center") if transforms else None
    scale = input_value(transforms[0], "Size") if transforms else 1

    curve = best_effort_curve(root)

    has_background = bool(find_all_operators(root, "Background"))
    has_shadow = bool(
        [n for n in walk(root) if str(n.get("__type", "")).endswith("DropShadow")]
    )
    has_glow = bool(find_all_operators(root, "SoftGlow"))

    label = clean_label(path.name)
    relative = size / 0.01 if isinstance(size, (int, float)) else 6.0
    size_pt = round(_to_float(size, 0.06) * 1080.0, 1)

    preview = path.with_suffix(".png")
    preview_name = preview.name if preview.is_file() else None

    return {
        "id": slugify(f"{category_prefix(path.parent.name)} {label}".strip()),
        "label": label,
        "source": path.name,
        "category": path.parent.name,
        "animation": classify_animation(label),
        "copy": copy,
        "font": font,
        "style": style,
        "weight": style_weight(style),
        "size": round(_to_float(size, 0.06), 5),
        "sizePt": size_pt,
        "relativeSize": round(_to_float(relative, 6.0), 2),
        "justify": _JUSTIFY.get(_to_int(justify, 3), "center"),
        "color": colour,
        "position": position if isinstance(position, dict) else None,
        "scale": _to_float(scale, 1.0),
        "curvePoints": curve.points if curve else [],
        "easeSegments": curve.normalized_segments() if curve else [],
        "features": {
            "background": has_background,
            "shadow": has_shadow,
            "glow": has_glow,
        },
        "preview": preview_name,
        "controls": collect_controls(root),
    }


# ---------------------------------------------------------------------------
# Fonts
# ---------------------------------------------------------------------------

# Style token -> weight, longest/most specific first.
_FONT_WEIGHT_TOKENS = (
    ("black", 900),
    ("heavy", 900),
    ("extrabold", 800),
    ("extrabold", 800),
    ("ultrabold", 800),
    ("semibold", 600),
    ("demibold", 600),
    ("extralight", 200),
    ("ultralight", 200),
    ("bold", 700),
    ("medium", 500),
    ("regular", 400),
    ("normal", 400),
    ("book", 400),
    ("light", 300),
    ("thin", 100),
)

_FONT_SKIP = ("italic", "oblique")

# Constant, pre-compiled patterns: font filenames are user-supplied, so nothing
# here is built from data at call time.
_FONT_WEIGHT_PATTERNS = tuple(
    (re.compile(re.escape(token), re.IGNORECASE), weight)
    for token, weight in _FONT_WEIGHT_TOKENS
)
_FONT_STRIP_PATTERNS = tuple(
    re.compile(re.escape(token), re.IGNORECASE) for token, _ in _FONT_WEIGHT_TOKENS
) + tuple(re.compile(re.escape(token), re.IGNORECASE) for token in _FONT_SKIP)
_FONT_VARIANT_PATTERN = re.compile(r"(v\d+(?:\.\d+)*|VariableFont|wght)", re.IGNORECASE)
_FONT_SEPARATOR_PATTERN = re.compile(r"[_\-]+")
_FONT_WHITESPACE_PATTERN = re.compile(r"\s+")


def _font_family_and_weight(stem: str) -> tuple[str, int]:
    """Split a font filename stem into (family, weight)."""
    lowered = stem.replace(" ", "").replace("-", "").replace("_", "").lower()

    weight = 400
    for pattern, value in _FONT_WEIGHT_PATTERNS:
        if pattern.search(lowered):
            weight = value
            break

    family = stem
    for pattern in _FONT_STRIP_PATTERNS:
        family = pattern.sub("", family)
    family = _FONT_VARIANT_PATTERN.sub("", family)
    family = _FONT_SEPARATOR_PATTERN.sub(" ", family).strip()
    family = _FONT_WHITESPACE_PATTERN.sub(" ", family).strip()

    # Recover the marketed family name (e.g. `BasementGrotesque` -> spaced form).
    known = {
        "poppins": "Poppins",
        "lato": "Lato",
        "roboto": "Roboto",
        "robotocondensed": "Roboto Condensed",
        "robotoslab": "Roboto Slab",
        "montserrat": "Montserrat",
        "montserratalternates": "Montserrat Alternates",
        "monoton": "Monoton",
        "chivomono": "Chivo Mono",
        "basementgrotesque": "Basement Grotesque",
    }
    key = family.replace(" ", "").lower()
    if key in known:
        family = known[key]
    return family or stem, weight


def install_fonts(
    fonts_source: Path,
    dest: Path,
    wanted: dict[str, set[int]],
) -> dict[str, dict[str, str]]:
    """Copy one file per (family, weight) and return a manifest."""
    available: dict[str, dict[int, Path]] = {}
    for entry in sorted(fonts_source.iterdir()):
        if entry.suffix.lower() not in (".ttf", ".otf"):
            continue
        if any(token in entry.stem.lower() for token in _FONT_SKIP):
            continue
        family, weight = _font_family_and_weight(entry.stem)
        available.setdefault(family, {}).setdefault(weight, entry)

    dest.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, dict[str, str]] = {}

    for family, weights in wanted.items():
        files = available.get(family)
        if not files:
            print(
                f"  ! font family '{family}' not found in {fonts_source}",
                file=sys.stderr,
            )
            continue
        picked: dict[str, str] = {}
        resolved: dict[int, str] = {}
        for weight in sorted(weights):
            source = files.get(weight)
            if source is None:
                # Nearest available weight keeps the look close.
                nearest = min(files, key=lambda candidate: abs(candidate - weight))
                source = files[nearest]
            name = f"{family.replace(' ', '')}-{weight}{source.suffix.lower()}"
            if name not in picked.values():
                shutil.copyfile(source, dest / name)
            picked[str(weight)] = name
            resolved[weight] = name
        manifest[family] = picked
        # The family default is its regular weight, else the closest to 400.
        default_weight = (
            400
            if 400 in resolved
            else min(resolved, key=lambda candidate: abs(candidate - 400))
        )
        manifest[family]["default"] = picked[str(default_weight)]

    (dest / "manifest.json").write_text(
        json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return manifest


def install_previews(
    templates: list[dict[str, Any]],
    extracted_root: Path,
    dest: Path,
) -> tuple[int, list[str]]:
    """Copy each template's preview PNG to `dest/<id>.png` for the UI picker.

    The picker is served by Vite from `public/`, so the files land at a stable
    `/resolve-previews/<id>.png` URL. Returns (copied, missing ids).
    """
    # One walk, indexed by (category folder, file name); `rglob` on the raw
    # filename would treat `[ … ]` as a glob character class.
    index: dict[tuple[str, str], Path] = {}
    for image in extracted_root.rglob("*.png"):
        index.setdefault((image.parent.name, image.name), image)

    dest.mkdir(parents=True, exist_ok=True)
    copied = 0
    missing: list[str] = []
    for template in templates:
        preview = template.get("preview")
        if not isinstance(preview, str) or not preview:
            missing.append(template["id"])
            continue
        source = index.get((template["category"], preview))
        if source is None:
            missing.append(template["id"])
            continue
        shutil.copyfile(source, dest / f"{template['id']}.png")
        copied += 1
    return copied, missing


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "root",
        nargs="?",
        default="Starter Pack 2.0 (VES)/extracted",
        help="Directory containing the extracted .setting files",
    )
    parser.add_argument(
        "--out",
        default="src/lib/resolveCatalog.json",
        help="Where to write the catalog JSON",
    )
    parser.add_argument(
        "--fonts-dir",
        default="Starter Pack 2.0 (VES)/Starter Pack 2.0 (VES)/Fonts",
        help="Directory of .ttf/.otf files shipped with the pack",
    )
    parser.add_argument(
        "--fonts-dest",
        default="src-tauri/assets/fonts",
        help="Where to copy the weighted font subset and its manifest",
    )
    parser.add_argument(
        "--no-fonts",
        action="store_true",
        help="Skip font installation",
    )
    parser.add_argument(
        "--previews-dest",
        default="public/resolve-previews",
        help="Where to copy preview thumbnails for the picker",
    )
    parser.add_argument(
        "--no-previews",
        action="store_true",
        help="Skip preview thumbnail installation",
    )
    args = parser.parse_args()

    root = Path(args.root)
    if not root.is_dir():
        print(f"not a directory: {root}", file=sys.stderr)
        return 2

    settings = sorted(root.rglob("*.setting"))
    if not settings:
        print(f"no .setting files under {root}", file=sys.stderr)
        return 2

    templates: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    for path in settings:
        extracted = extract_template(path)
        if extracted is None:
            # Record why, so the pack's non-title elements (icons, arrows,
            # pointers, gradients, backgrounds) are accounted for, not dropped.
            try:
                tree = parse_setting(path.read_text(encoding="utf-8", errors="replace"))
            except ParseError:
                tree = None
            skipped.append(
                {
                    "source": path.name,
                    "category": path.parent.name,
                    "reason": classify_skip(tree, path.parent.name),
                }
            )
            continue
        templates.append(extracted)

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(templates, indent=2) + "\n", encoding="utf-8")

    if skipped:
        skipped_path = out.parent / "resolveSkipped.json"
        skipped_path.write_text(json.dumps(skipped, indent=2) + "\n", encoding="utf-8")

    categories = sorted({t["category"] for t in templates})
    print(
        f"parsed {len(templates)} templates ({len(skipped)} skipped) from {len(settings)} files"
    )
    if skipped:
        reasons: dict[str, int] = {}
        for entry in skipped:
            reasons[entry["reason"]] = reasons.get(entry["reason"], 0) + 1
        summary = ", ".join(
            f"{name}={count}"
            for name, count in sorted(reasons.items(), key=lambda p: -p[1])
        )
        print(f"skipped reasons: {summary}")
    print(f"categories: {', '.join(categories)}")
    print(f"wrote {out}")

    if not args.no_fonts:
        fonts_source = Path(args.fonts_dir)
        if not fonts_source.is_dir():
            print(f"  ! fonts directory not found: {fonts_source}", file=sys.stderr)
        else:
            wanted: dict[str, set[int]] = {}
            for template in templates:
                family = str(template.get("font") or "")
                wanted.setdefault(family, set()).add(
                    _to_int(template.get("weight"), 400)
                )
            manifest = install_fonts(fonts_source, Path(args.fonts_dest), wanted)
            print(
                f"fonts: {sum(len(v) - 1 for v in manifest.values())} files for {len(manifest)} families"
            )
            print(f"wrote {Path(args.fonts_dest) / 'manifest.json'}")

    if not args.no_previews:
        copied, missing = install_previews(templates, root, Path(args.previews_dest))
        print(f"previews: {copied} thumbnails -> {args.previews_dest}")
        if missing:
            print(
                f"  ! {len(missing)} template(s) had no preview image",
                file=sys.stderr,
            )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
