"""Minimal type surface for Blender's bundled ``bpy`` module.

Blender's Python interpreter provides ``bpy`` at runtime; editors and linters do
not have it. This stub exists only so imports resolve and attribute access type
checks. It is deliberately permissive (``Any``) — it is not a reimplementation of
the Blender API.

Keep it in sync with what ``render.py`` and ``effects/*.py`` actually touch.
"""

from typing import Any

# Sub-modules we use.
app: Any
context: Any
data: Any
ops: Any
props: Any
types: Any
utils: Any
path: Any

__version__: str
