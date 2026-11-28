# Blender MCP → Clipper effects

Research notes and setup state for driving Blender through MCP and landing the
result in a Clipper timeline.

Sources: <https://www.blender.org/lab/mcp-server/>,
<https://projects.blender.org/lab/blender_mcp/wiki/Setup>,
<https://projects.blender.org/lab/blender_mcp/wiki/Llama.cpp>, and the cloned
server at `C:\blender_mcp`.

## What it is

Blender 5.1+ ships no LLM integration. Three external pieces are required:

| Piece | Purpose |
|---|---|
| **Add-on** (`mcp-1.0.3.zip`) | Runs inside Blender, listens on `localhost:9876`, executes Python |
| **MCP server** (`blender_mcp/mcp`, entry `blender-mcp`) | Speaks MCP, forwards tool calls to the add-on socket |
| **LLM client** | Anything speaking MCP — llama.cpp, or **pi** (already installed here) |

## Read the security warning

Blender's own page states the server *"will execute LLM generated code in
Blender without any guards in place to protect your data from removal or being
sent to a remote location."* The add-on's `weak_sandbox.py` is candid about
itself: *"this isn't really a sandbox, more guidance that some things should not
be done… If the LLM (or its user) is motivated these can be worked around. This
is more of a slap on the wrist."*

Practical stance: run it against project `.blend` files you can regenerate, keep
API keys out of the Blender session, and prefer a VM if the machine holds
sensitive data. The tool can delete objects, overwrite files and issue network
requests.

## State on this machine

| Requirement | Status |
|---|---|
| Blender ≥ 5.1 | ✅ **5.2** at `C:\Program Files\Blender Foundation\Blender 5.2\blender.exe` |
| `uv` / `uvx` | ✅ `C:\Users\Soft\.local\bin\uv.exe` |
| llama.cpp ≥ build 8218 | ✅ build 10679 (not needed if pi is the client) |
| `git` | ✅ |
| MCP server source | ✅ cloned to `C:\blender_mcp` (server reports `blender-mcp` 1.30.0) |
| Add-on zip v1.0.3 | ✅ `C:\blender_mcp\releases\mcp-1.0.3.zip` |
| Add-on *installed in Blender* | ❌ needs the GUI steps below |
| pi MCP entry | ✅ added to `~/.pi/agent/mcp.json` (backup alongside) |

Server verified end-to-end: a raw `initialize` + `tools/list` handshake over
stdio returned **26 tools**.

## Remaining manual steps

1. **Install the add-on.** In Blender: *Edit → Preferences → Get Extensions →
   ⌄ → Install from Disk…* → `C:\blender_mcp\releases\mcp-1.0.3.zip`.
   (Dragging the zip onto the Blender window works too, but must be done
   **twice**: first adds the Blender Lab repository, then installs.)
2. **Start its server** from the add-on's panel so it listens on
   `localhost:9876`.
3. **Connect pi**: run `/mcp` in pi and start the `blender` server (it is
   registered with `lifecycle: "lazy"`, so it does not spawn until asked).
4. Leave Blender open with the scene you want to work on.

`~/.pi/agent/mcp.json` now contains:

```json
"blender": {
  "transport": "stdio",
  "command": "uv",
  "args": ["--directory", "C:\\blender_mcp\\mcp", "run", "blender-mcp"],
  "lifecycle": "lazy"
}
```

Prefer llama.cpp instead? Start `llama-server -m <model.gguf>` and
`uv --directory C:\blender_mcp\mcp run blender-mcp --transport http --port 9191`,
then add `http://127.0.0.1:9191/` under *MCP Servers* in the llama.cpp web UI.

## The 26 tools

Most effect work goes through one tool and a handful of helpers:

- `execute_blender_code` — run `bpy` Python in the **live** session.
- `execute_blender_code_for_cli` — run it in a **headless** Blender
  (`blender -b`). This is the one that matters for batch/automated rendering.
- `render_viewport_to_path`, `render_thumbnail_to_path` — render to a file.
- `get_screenshot_of_area_as_image`, `get_screenshot_of_window_as_image` — visual
  feedback so the model can check its own result.
- `get_objects_summary`, `get_object_detail_summary` — scene inspection.
- `get_python_api_docs`, `search_api_docs`, `search_manual_docs` — grounded API
  lookup instead of invented `bpy` calls.
- `get_blendfile_summary_*` — data-block counts, missing files, linked libraries.

## Clipper's render contract — the part that actually matters

Blender output only becomes a usable effect if it lands in the timeline cleanly.
Four constraints come from Clipper's own code:

1. **Preview is an HTML5 `<video>` in a webview.** It decodes H.264 MP4 and
   VP9/WebM. Clipper can *export* ProRes (`prores_ks`), but a ProRes file will
   **not preview**. Render effects as H.264 MP4 (`yuv420p`) or WebM.
2. **Match the project.** Same resolution (default 1920×1080) and frame rate,
   otherwise the clip drifts against the timeline.
3. **Green screen is the established path.** Clipper's own HyperFrames motion
   graphics render on `#00ff00` and are brought in with the `chroma-key` effect
   (`color #00ff00`, `similarity 0.3`, `blend 0.1`). Blender effects should use
   the same contract.
4. **Keep the effect clear of the key colour.** The key removes anything within
   `0.3` normalised RGB distance of the backdrop. A mid-green like `#22c55e`
   sits at `0.26` and gets erased — so avoid green fills, and keep green spill
   off the subject (flag reflections, foliage, green wardrobe).

Alpha instead of green: render a PNG sequence with *Film → Transparent* and
either encode it to WebM/VP9-alpha, or feed the frames to Clipper's
`render_sequence` command. Green screen remains the better-trodden path.

### Suggested render settings

```text
Resolution   1920 x 1080        Frame rate   match the Clipper project (30 or 60)
Container    MP4               Codec        H.264, yuv420p (not 4:4:4)
Background   #00ff00           Output       "FFmpeg Video"  (not image sequence)
Colour mgmt  Standard view transform for flat, predictable green
```

In Blender: set *Output Properties → Output* to an `.mp4` path with
*FFmpeg Video*, then render the animation. Keep motion blur modest — heavy blur
on the green edge produces fringe that survives the key.

## Recipe: render an effect headlessly

The pattern that works well with `execute_blender_code_for_cli` — build the scene,
then render it, from one script:

```python
import bpy

scene = bpy.context.scene
scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
scene.render.fps = 30
scene.frame_start, scene.frame_end = 1, 90          # 3 s

scene.render.image_settings.file_format = "FFMPEG"
scene.render.ffmpeg.format = "MPEG4"
scene.render.ffmpeg.codec = "H264"
scene.render.ffmpeg.constant_rate_factor = "HIGH"
scene.render.filepath = "C:/clipper_effects/name_reveal.mp4"

# Pure green backdrop so Clipper's chroma key removes it exactly.
world = scene.world or bpy.data.worlds.new("World")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.0, 1.0, 0.0, 1.0)   # #00ff00

bpy.ops.render.render(animation=True)
```

Then in Clipper: import the file (MCP `add_asset` with the absolute path, or the
media bin), place it on a track **above** the footage with `add_clip`, and add the
`chroma-key` effect.

## Effects worth building here

Ones Blender does better than a 2D compositor:

- 3D text / logo reveals with real depth, bevels and lighting
- Camera moves with true parallax (whip pans, dolly-ins)
- Particle and volumetric opens (dust burst, smoke wipe)
- Geometry-nodes motion graphics — instanced grids, procedural wipes
- Device / product mockups with tracked screens
- Simulation overlays (fire, fluid, cloth) as keyed elements
- Cube/plane 3D transitions between shots

## Where this stands

**Working, verified end to end (2026-11-14).** The add-on is installed as a
Blender 5.2 extension under
`%APPDATA%\Blender Foundation\Blender\5.2\extensions\user_default\mcp`, it
auto-starts 1 s after Blender opens, and it serves on `localhost:9876`. A real
request was sent over that socket and executed: cube + Principled material +
4 keyframes + camera/lights + rendered PNG, returned as `status: ok`.

### One blocker found and fixed

The add-on had been installed **twice** — the 5.x extension *and* a byte-identical
legacy copy in `scripts/addons/mcp` (dated Jul 18). Both register the CLI command
`blender_mcp`, so Blender aborted with
*"registered duplicate command … must be resolved, aborting!"* and the server
never started in any mode.

Fix applied: the redundant legacy copy was renamed to
`%APPDATA%\Blender Foundation\Blender\5.2\scripts\addons\mcp.duplicate-backup`
(reversible — rename it back to undo).

### Remaining steps

- **Interactive use**: open Blender. If the panel says *Server is stopped*, press
  Start; if it complains about online access, enable
  `Preferences → System → Network`.
- **Connect pi**: run `/mcp` and start the `blender` server (registered with
  `lifecycle: "lazy"`, so it stays idle until asked).
- **Headless**: `blender -b scene.blend --online-mode --command blender_mcp`
  (`--online-mode` is required, and deferred responses do not work in background
  mode).

Already done: the server is cloned to `C:\blender_mcp`, the add-on zip is
downloaded, `blender` is registered in `~/.pi/agent/mcp.json`, and a raw
`initialize` + `tools/list` handshake was verified against the real server
(**26 tools**).

For how to actually drive it — tool by tool, with the `bpy` recipes for objects
and animation and the gotchas that cost real time — see
**`docs/blender-mcp-playbook.md`**.

**The MCP server turned out not to be the right tool for building the stock
library.** Generating assets is a batch job, so it goes through headless Blender
(`blender -b --python tools/blender_effects/render.py`) with no add-on and no MCP
involved. See `docs/blender-effects.md`. Keep MCP for hand-authoring a single
complex effect with a model in the loop.

## Optional next step

A `render_stock_effect` MCP tool would let one agent drive Blender *and* Clipper
in a single run. It slots into the existing registry (`mcp/tools.json` →
`mcp_tools.rs` → `toolRegistry.ts` → a Tauri command), and the catalog plus cache
writer it needs already exist in `src-tauri/src/stock_effects.rs`.
