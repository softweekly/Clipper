"""Stock overlay effects rendered by Blender.

Each module exposes::

    def build(scene, params: dict) -> dict | None

and returns optional render hints, e.g. ``{"glow": {"size": 7, "threshold": 0.9}}``
which asks the harness to add a compositor bloom pass.

Effects must be deterministic for a given ``params["seed"]``.
"""
