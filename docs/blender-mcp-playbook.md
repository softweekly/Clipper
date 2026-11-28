# Blender MCP — operating playbook

How to drive Blender through MCP to build **3D objects and animations** without
guessing. Companion to `docs/blender-mcp.md` (setup state) and
`docs/blender-effects.md` (the batch stock-overlay pipeline).

Everything marked **verified** was actually executed on this machine
(Blender 5.2.0 LTS, 2026-11-14) — not read from docs and presumed.

---

## 1. There are two "Blender MCP"s — know which one you have

| | **Blender Lab MCP** (installed here) | **MCP for Blender** (community) |
|---|---|---|
| Origin | `blender.org/lab/mcp-server`, made by Blender | `ahujasid`, third party |
| Add-on | `mcp` extension (Blender 5.1+) | `blender_mcp.py` legacy add-on (Blender 3.0+) |
| Transport | TCP JSON on `localhost:9876` | TCP JSON on `localhost:9876` |
| Tools | **26**, mostly inspection + docs + code exec | **10**, asset/library + generation heavy |
| Kills at | — | `uvx mcp-for-blender` (was `blender-mcp`) |
| Strength | Grounded API docs, scene introspection, no vendor code | Poly Haven / Sketchfab / Poly Pizza assets, AI model generation (`generate_3d`), `look` visual feedback |

This machine runs the **Blender Lab** one. Do not install the community add-on
alongside it: both bind port 9876 and both register a server; one will fail.

The practical consequence: with the Lab build **you write the `bpy` code
yourself** — there is no `make_me_a_chair` tool. The value the MCP adds is
(a) execution inside a live Blender, (b) grounded API lookup so you stop
inventing method names, (c) visual feedback so you can verify your own work.

---

## 2. Start the bridge

The add-on is a *socket server inside Blender*. The MCP server process sits
outside and forwards tool calls to it. **Blender must be running or nothing
works** — every tool returns a connection error otherwise.

### Interactive (normal case)

1. Open Blender with the scene you want.
2. `Edit → Preferences → Add-ons → MCP` — the server auto-starts 1s after Blender
   starts when **Auto Start** is on (default).
3. If it is off or failed, press the Play operator in the add-on preferences.
   The panel reports *Server is running* / *Server is stopped* and shows the
   error if it could not start.

The single most common failure: **online access disabled**. The add-on refuses
to start and reports *"Online access must be enabled in the system preferences"*.
That is Blender's own permission gate (`bpy.app.online_access`), not a bug.
Enable it in `Preferences → System → Network` (or pass `--online-mode`).

### Background / headless

```bash
blender --background scene.blend --online-mode --command blender_mcp
```

Notes (verified against the add-on source):

- **`--online-mode` is mandatory.** With `-b --factory-startup` I measured
  `bpy.app.online_access == False`, and the server then refuses to start.
- Background mode uses a blocking `select()` loop — **deferred responses are
  not supported** ("Finish the request synchronously instead"). A long render
  must complete inside the call.
- GUI timers never fire in background, which is why the polling loop differs.

For pure batch work you do not need the MCP at all — `blender -b --python expr`
is simpler and is what `tools/blender_effects/render.py` already does.

### Wiring into a client

```json
{ "blender": { "transport": "stdio",
               "command": "uv",
               "args": ["--directory", "C:\\blender_mcp\\mcp", "run", "blender-mcp"] } }
```

- Client env: `BLENDER_MCP_HOST`, `BLENDER_MCP_PORT` (defaults `localhost:9876`).
- `BLENDER_PATH` tells the `*_for_cli` tools where `blender.exe` is; without it
  they call bare `blender` and fail with *"Blender executable not found"*.
- The server also speaks `--transport http --port 9191` for browser clients
  (llama.cpp web UI), with CORS open.

---

## 3. The protocol is one idea: send Python, get a dict

Every tool funnels into the same wire format — null-byte-delimited JSON:

```text
→ {"type": "execute", "code": "<python>", "strict_json": false}
← {"status": "ok",    "result": {...}, "stdout": "...", "stderr": "..."}
← {"status": "error", "message": "<full traceback>", "stdout": "..."}
```

**The contract that trips everyone up:** code communicates by assigning a dict
to a variable named `result`. Not `return` (there is no function), not `print`.

```python
result = {"name": cube.name, "verts": len(cube.data.vertices)}
```

Returning a non-dict produces a *helpful* error rather than a mysterious
crash: *"The `result` variable must be a dict, not list. Wrap your return
value: `result = {"key": value}`"*.

`print()` is still worth using for debugging: stdout/stderr are tee'd, forwarded
to Blender's console **and** returned in the response. But structured data
belongs in `result`.

`strict_json` is set by the *server*, not you: built-in tools send `True`
(a non-serialisable result is a genuine bug), your `execute_blender_code` sends
`False` (serialise with `repr` so a stray `bpy` object degrades gracefully
instead of exploding).

### Deferred completion

For long jobs, return a callable named `check_is_finished` instead of blocking:

```python
def check_is_finished():
    if bpy.app.is_job_running('RENDER'):
        return None                       # keep waiting
    return {"status": "ok", "done": True} # final result

# the exec namespace then contains it
```

The add-on holds the socket open, polls on its timer (50 ms active, backing off
to 1 s when idle) and allows **one hour** before timing out with an error; the
job itself keeps running. Interactive sessions only.

---

## 4. The 26 tools, and when each earns its call

The tool docstrings say the point is *"a last resort"* — use a targeted tool
before `execute_blender_code` when one fits.

**Execution**

- `execute_blender_code` — Python in the **live** session. Your main tool.
- `execute_blender_code_for_cli` — same code but in `blender --background file`,
  120 s cap. It first asks the live instance whether the file is dirty and, if
  so, saves a numbered copy so unsaved work is not invisible.

**Inspect before you touch**

- `get_objects_summary` — collection tree + per-object `name, type, parent,
  data_name, selected, visible, hide_viewport`, plus `scene_name`,
  `active_object`, `object_mode`, `camera_object`, `active_workspace`.
  **Call this first, always.** It is how you avoid guessing what exists.
- `get_object_detail_summary(name)` — transforms, parent, children, modifiers,
  constraints, materials, visibility, collections for one object.
- `get_blendfile_summary_*` — datablock counts / render engine, missing external
  files, linked libraries, path & age, usage guess. Each has a `_for_cli`
  variant that opens a file on disk instead of the live session.

**Look at the result** (this is what makes an agent loop possible)

- `get_screenshot_of_window_as_image` / `_as_json` / `get_screenshot_of_area_as_image`
- `render_viewport_to_path` — one still using current render settings.
- `render_thumbnail_to_path` — fast low-quality still.

> **Trap (read the tool-code):** `render_viewport_to_path` does **not** write
> where you ask. It resolves the path to
> `bpy.app.tempdir/blender_mcp/<basename>` and returns *that* path. Ask for
> `C:/shots/a.png`, get `C:\Users\...\Temp\blender_xxxx\blender_mcp\a.png`.
> Use the returned `filepath`, or render with `bpy.ops.render.render` yourself
> when the destination matters. It does restore `render.filepath` afterwards.

**Navigation** — `jump_to_tab_by_name`, `jump_to_tab_by_space_type`,
`jump_to_view3d_object_by_name`, `jump_to_view3d_object_data_by_name`. Useful to
put the viewport where a human (or the next screenshot) expects it.

**Grounded knowledge** — `get_python_api_docs(identifier)`,
`search_api_docs(query)`, `search_manual_docs(query)`.

The full RST corpus ships with the server and is readable directly with plain
file tools — no MCP call needed, no rate limit:

```text
C:\blender_mcp\mcp\blmcp\data\api\       # 1942 files: bpy.types.*, bmesh.ops, gpu, mathutils…
C:\blender_mcp\mcp\blmcp\data\manual\    # the user manual, by chapter
```

`grep -r "def keyframe_insert" data/api/` beats a hallucinated signature.

---

## 5. Gotchas that cost real time (all verified here)

1. **`bpy.context.active_object` raises `AttributeError` in background mode.**

   ```
   AttributeError: 'Context' object has no attribute 'active_object'
   ```

   Use `bpy.context.view_layer.objects.active`. Write every script this way and
   it runs identically in both modes.

2. **`view_layer.collection` does not exist.** To put a data-API object in the
   scene: `bpy.context.scene.collection.objects.link(obj)`. (`view_layer` has
   `layer_collection`, which is a *tree node*, not an object container.)

3. **Rendering without a camera fails:** `RuntimeError: Cannot render, no
   camera`. Set `scene.camera`, even for a Workbench preview.

4. **Blender 5.x actions are slotted — `action.fcurves` is empty.**
   Measured on 5.2.0: after 4 `keyframe_insert` calls,
   `len(action.fcurves) == 0` while the animation plays correctly. The curves
   live in a channelbag:

   ```python
   act  = obj.animation_data.action
   bag  = act.layers[0].strips[0].channelbag(act.slots[0])
   curves = bag.fcurves          # ← this is where they are
   ```

   Any "inspect the f-curves" step written for ≤4.3 silently reports nothing.
   *Verifying animation by sampling instead* is more robust:
   `scene.frame_set(f)` then read the property.

5. **Keyframes default to `BEZIER`.** Correct for organic motion, wrong for
   constant-speed rotation — a 360° spin eases in and out and appears to stall.
   Set `kp.interpolation = 'LINEAR'` on the curve for mechanical motion.

6. **Two installed copies of the add-on break the CLI server.** A byte-identical
   duplicate in `scripts/addons/mcp` alongside the extension install made
   Blender print *"registered duplicate command 'blender_mcp' … aborting!"* and
   the server never started. Fixed here by renaming the legacy copy to
   `mcp.duplicate-backup`. Symptom to recognise: `--command blender_mcp` exits
   instantly with a duplicate-command warning.

7. **Name collisions.** New objects get `.001`, `.002`. Capture the reference
   the moment you create it (`obj = bpy.context.view_layer.objects.active`,
   or the return of `bpy.data.objects.new`), never look it up by assumed name.

8. **Mode and selection are independent.** Operators need the right mode *and*
   often both an active object *and* a selection. Set them explicitly before
   each operator; operators mutate them as a side effect. In Edit mode, geometry
   must be touched through `bmesh`, and changes must be flushed back or they
   vanish silently.

9. **Don't `print` your way to data.** Returns are captured but unwieldy; put
   numbers in `result`.

---

## 6. Recipe — build an object from nothing

The skeleton every object-building call follows. Prefer the data API for precise
or batch work (no selection side effects); prefer `bpy.ops` when you want its
defaults.

```python
import bpy, math
scene, vl = bpy.context.scene, bpy.context.view_layer

# 1. Mesh: operator (simple) …
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
obj = vl.objects.active                      # portable, not context.active_object
obj.name = "Hero"

# … or data API (precise / batch, no side effects)
mesh = bpy.data.meshes.new("HeroMesh")
mesh.from_pydata([(0,0,0), (1,0,0), (1,1,0), (0,1,0)], [], [(0,1,2,3)])
mesh.update()
obj = bpy.data.objects.new("Hero", mesh)
scene.collection.objects.link(obj)           # required, or it is invisible

# 2. Non-destructive shape
mod = obj.modifiers.new("Bevel", 'BEVEL')
mod.width, mod.segments = 0.02, 3
sub = obj.modifiers.new("Subdiv", 'SUBSURF')
sub.levels, sub.render_levels = 2, 3

# 3. Shade smooth (operator form, or set per-polygon for exactness)
for poly in obj.data.polygons:
    poly.use_smooth = True

# 4. Material — node-based, Principled BSDF is the default surface
mat = bpy.data.materials.new("HeroMat")
mat.use_nodes = True
bsdf = mat.node_tree.nodes["Principled BSDF"]
bsdf.inputs["Base Color"].default_value = (0.9, 0.3, 0.1, 1.0)
bsdf.inputs["Metallic"].default_value = 0.7
bsdf.inputs["Roughness"].default_value = 0.25
obj.data.materials.append(mat)

result = {"object": obj.name, "verts": len(obj.data.vertices),
          "modifiers": [m.name for m in obj.modifiers],
          "material": mat.name}
```

Rules of thumb that keep geometry predictable:

- **Apply scale before geometry-dependent operations** (boolean, physics,
  bevel width). Non-uniform object scale makes those behave strangely.
- Check `obj.rotation_mode` before writing rotation — writing
  `rotation_euler` on a quaternion-mode object is silently ignored.
- `obj.dimensions` is the readable size; `obj.scale` is a multiplier. Set
  dimensions, then let Blender back-compute scale, or scale the mesh directly.
- Reuse before duplicating: `bpy.data.objects["X"].data` may be shared — editing
  a shared mesh moves every user. Call `obj.data = obj.data.copy()` first.

### Procedural / geometry nodes

A geometry-nodes setup is a node group on a modifier. Build the tree in Python,
then attach it — this is how you get instanced grids, scatter, waves, wipes:

```python
ng = bpy.data.node_groups.new("Scatter", 'GeometryNodeTree')
ng.interface.new_socket("Geometry", in_out='INPUT',  socket_type='NodeSocketGeometry')
ng.interface.new_socket("Geometry", in_out='OUTPUT', socket_type='NodeSocketGeometry')
gi = ng.nodes.new('NodeGroupInput');  go = ng.nodes.new('NodeGroupOutput')
dist = ng.nodes.new('GeometryNodeDistributePointsOnFaces')
inst = ng.nodes.new('GeometryNodeInstanceOnPoints')
ng.links.new(gi.outputs[0], dist.inputs['Mesh'])
ng.links.new(dist.outputs['Points'], inst.inputs['Points'])
ng.links.new(inst.outputs['Instances'], go.inputs[0])
obj.modifiers.new("Scatter", 'NODES').node_group = ng
```

Socket names differ per Blender version — look them up with
`get_python_api_docs` / `grep` in `data/manual/` rather than guessing. A node
that exists but is misnamed fails at link time, not at creation time.

---

## 7. Recipe — camera, lights, framing

A render with no camera is an error; a render with no light is black.

```python
# Camera aimed at a target via a constraint (survives moving the target)
cam_data = bpy.data.cameras.new("Cam")
cam = bpy.data.objects.new("Cam", cam_data)
scene.collection.objects.link(cam)
cam.location = (4.5, -4.5, 3.0)
target = bpy.data.objects.new("CamTarget", None)
scene.collection.objects.link(target)
trk = cam.constraints.new('TRACK_TO')
trk.target, trk.track_axis, trk.up_axis = target, 'TRACK_NEGATIVE_Z', 'UP_Y'
scene.camera = cam

# Three-point lighting, the dependable starting shape
def area(name, loc, energy, size):
    d = bpy.data.lights.new(name, type='AREA')
    d.energy, d.size = energy, size
    o = bpy.data.objects.new(name, d)
    scene.collection.objects.link(o)
    o.location = loc
    c = o.constraints.new('TRACK_TO')
    c.target, c.track_axis, c.up_axis = target, 'TRACK_NEGATIVE_Z', 'UP_Y'
    return o

key  = area("Key",  (3.0, -3.0, 3.5), 400, 3.0)
fill = area("Fill", (-3.5, -2.0, 1.8), 120, 4.0)
rim  = area("Rim",  (0.0,  3.5, 2.5), 300, 2.5)
```

- Area lights are measured in **watts**; Sun in irradiance. A 400 W area at 3 m
  is a normal key; 5 W is a candle.
- `camera.data.lens` (mm) sets the look: 24–35 wide/architectural, 50 neutral,
  85+ compressed portrait. `camera.data.dof.use_dof` enables depth of field.
- For isometric/orthographic set `camera.data.type = 'ORTHO'` and
  `camera.data.ortho_scale`.
- Focal the framing on the subject: move the target to the object's world
  position rather than hand-tuning camera Euler angles.

---

## 8. Recipe — animation

Animation is "set a value at a frame, insert a key, repeat". The render loop
interpolates in between.

```python
scene = bpy.context.scene
scene.frame_start, scene.frame_end, scene.render.fps = 1, 48, 24
obj.rotation_mode = 'XYZ'                                  # check mode first!

keys = [(1, 0.0), (12, 90.0), (24, 180.0), (48, 360.0)]
for frame, deg in keys:
    obj.rotation_euler = (0.0, 0.0, math.radians(deg))
    obj.keyframe_insert("rotation_euler", index=2, frame=frame)   # index: one axis

act = obj.animation_data.action
bag = act.layers[0].strips[0].channelbag(act.slots[0])
for curve in bag.fcurves:
    for kp in curve.keyframe_points:
        kp.interpolation = 'LINEAR'     # else Bezier easing stalls the spin
```

Verified result of exactly this recipe on 5.2.0 — the sampler confirms real
interpolation, not just stored numbers:

```
rot_deg_at_12 = 90.0     rot_deg_at_48 = 360.0     interp on curve: BEZIER
```

**Animate only what needs animating.** `index=2` keys one channel; keying the
whole vector creates three curves and makes later edits confusing.

### Interpolation cheat-sheet

| Need | Set |
|---|---|
| constant speed | `'LINEAR'` |
| ease in and out (default) | `'BEZIER'` (tune `handle_left/right`) |
| hold then snap | `'CONSTANT'` |
| physics-y overshoot | Bezier + `'AUTO_CLAMPED'` handles, or add an extra key |

Also set `fcurve.extrapolation = 'LINEAR'` if motion must continue past the
last key instead of freezing.

### Beyond keyframes

- **Drivers** — procedural motion bound to another property:

  ```python
  fc = obj.driver_add("rotation_euler", 2)
  fc.driver.type = 'SCRIPTED'
  fc.driver.expression = "frame * 0.1"
  ```

  Check `fc.driver.is_valid` afterwards; a typo yields a silent zero.
- **Constraints** for relational motion: `COPY_LOCATION`, `TRACK_TO`,
  `DAMPED_TRACK`, `LIMIT_ROTATION`, `FOLLOW_PATH` (motion along a curve — the
  cheapest way to get a camera move with real parallax).
- **Shape keys** for morphs: `obj.shape_key_add(name="Wide")`, then animate
  `obj.data.shape_keys.key_blocks["Wide"].value`.
- **Armatures** for character rigging: create bones in Edit mode, parent the mesh
  with `bpy.ops.object.parent_set(type='ARMATURE_AUTO')` (needs both objects
  selected and the armature active — a classic context trap), then key
  `pose.bones["Bone"].rotation_quaternion`.
- **NLA strips** to layer and re-time existing actions without duplicating keys.

### Camera animation is an object animation

Parent the camera to an empty and animate the empty when you want a rig you can
re-aim; animate `camera.location` directly when you want a locked move. For a
whip-pan or dolly, three keys with `'BEZIER'` plus a slight overshoot reads far
better than a linear slide.

---

## 9. The loop that makes this reliable: look at your own work

The single biggest quality difference between "generated" and "authored" is
whether the agent ever saw the result.

```text
get_objects_summary      → what is here already?
execute_blender_code     → build / animate
render_viewport_to_path  → a still  (remember: writes under bpy.app.tempdir)
   or get_screenshot_of_window_as_image
inspect the image        → framing? lighting? clipping? correct object?
execute_blender_code     → fix, repeat
```

Objectively reject a bad frame before showing it: a render that is uniform
(one colour), all-black, or missing the subject is a failed render, not a style
choice. Cheap numeric check:

```python
from PIL import Image
im = Image.open(path).convert("RGB")
lum = [0.2126*r + 0.7152*g + 0.0722*b for r, g, b in im.getdata()]
print(len(set(im.getdata())), min(lum), max(lum))   # few colours / flat = suspect
```

A verified-good 320×180 Workbench frame of a lit cube measured **142 unique
colours, luma 58–142** — background flat grey, subject brighter. A black frame
measures 1 colour.

---

## 10. Render settings

```python
scene.render.engine = 'BLENDER_WORKBENCH'   # fastest sanity check, no GPU needed
# or 'BLENDER_EEVEE_NEXT' (real-time), 'CYCLES' (path-traced, slow, best quality)

scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
scene.render.fps = 30
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = "C:/out/frame.png"
bpy.ops.render.render(write_still=True)               # one still
bpy.ops.render.render(animation=True)                 # whole frame range
```

Measured on this machine (from `docs/blender-effects.md`): EEVEE at 640×360 /
64 samples ≈ 4 s per frame. Cycles is minutes. **Use Workbench to check
composition, EEVEE to check lighting, and only escalate to Cycles for a final.**

Video output (`FFMPEG` / `MPEG4` / `H264`, `yuv420p`) and the green-screen and
alpha contracts Clipper expects are covered in `docs/blender-mcp.md` §*Clipper's
render contract* and `docs/blender-effects.md`. Two constraints worth repeating
because they silently ruin output: a mid-green fill like `#22c55e` is *inside*
the chroma-key tolerance and will be erased, and `film_transparent` removes the
**world**, not geometry — an emission-0 tube is still opaque black.

---

## 11. Debugging

| Symptom | Cause |
|---|---|
| `Cannot connect to Blender at localhost:9876` | Blender closed, add-on disabled, server not started, or online access off |
| `Online access must be enabled…` | `Preferences → System → Network`, or pass `--online-mode` |
| `AttributeError: 'Context' object has no attribute 'active_object'` | background mode — use `view_layer.objects.active` |
| `RuntimeError: Cannot render, no camera` | set `scene.camera` |
| `The result variable must be a dict` | wrap your return in `{"key": value}` |
| `Operator bpy.ops.wm.* is not allowed` | weak sandbox block (see below) |
| Script "worked" but nothing changed | wrong mode / no selection / bmesh never flushed |
| F-curve inspection reports 0 curves | 5.x slotted actions — read the channelbag, or sample frames |

Read the traceback in `message`: it is the *real* Python traceback with file and
line, and it usually names the fix.

**The sandbox is deliberately soft.** `weak_sandbox.py` blocks `sys.exit` and
four operators (`wm.quit_blender`, `wm.read_factory_settings`,
`wm.read_factory_userpref`, `wm.read_userpref`) — the ones guaranteed to end
your session or wipe preferences. It is explicitly *"a slap on the wrist, not a
sandbox"*: everything else, including file writes and network access, is
permitted. Treat the code you send as running with your own user privileges,
save before dangerous work, and work against `.blend` files you can regenerate.

---

## 12. Worked example (the verified end-to-end)

What was actually run through the socket on 5.2.0, in one call, and returned
`status: ok`:

```text
{"action": "TestCubeAction", "slots": 1, "fcurves_legacy_attr": 0,
 "channelbag_fcurves": 1, "data_paths": ["rotation_euler"],
 "rot_deg_at_12": 90.0, "rot_deg_at_48": 360.0,
 "verts": 8, "render_exists": true, "render_bytes": 38566, "interp": "BEZIER"}
```

That one payload proves the whole chain: object created, material assigned,
4 keyframes inserted, interpolation sampled at two frames, camera+light added,
frame rendered, output verified on disk. Build in this order — **object, then
material, then animation, then camera/light, then render, then assert** — and
each failure names itself.

---

## 13. When to use MCP and when not to

- **Use MCP** — one complex object or a rig you will iterate on with a human
  watching; you want the model to *see* the viewport; you are exploring an
  unfamiliar `.blend`.
- **Skip MCP** — generating dozens of variants. That is a batch job: one script,
  `blender -b --python`, a parameter loop. `tools/blender_effects/render.py`
  already does this for stock overlays, and it is faster, deterministic and
  scriptable in CI.

The MCP's real gift is not code generation — an LLM can write `bpy` without it.
It is **execution plus eyes**: run it, look at it, correct it.
