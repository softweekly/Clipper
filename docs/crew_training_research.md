# Crew Training Research Report

## 1. Blender MCP Mastery

### Core Architecture

Blender is driven via an MCP server that bridges an AI client to a Blender add-on. There are two primary implementation paths:

- **`mcp-for-blender`**: The exploratory/fast path. A Blender add-on opens a socket server, and a separate process relays MCP.
- **`dcc-mcp-blender`**: The production path. The MCP server runs embedded in Blender, exposing 200+ typed tools over Streamable HTTP.

### Key Tools (`dcc-mcp-blender` Standard)

- **`blender-scene`**: `get_scene_info` (compact summary), `new_scene`, `save_scene`.
- **`blender-objects`**: `create_object`, `move_object`, `rotate_object`, `scale_object`, `get_object_info`.
- **`blender-mesh-ops`**: `create_primitive`, `extrude_faces`, `boolean_op`, `auto_uv`.
- **`blender-render`**: `render_scene`, `capture_viewport`, `get_render_output`.
- **`blender-animation`**: `set_keyframe`, `set_frame_range`, `bake_animation`.
- **`blender-lighting`**: `create_light`, `set_light_properties`, `create_hdri_world`.

### Scripting Best Practices (`bpy`)

- **Avoid Assumptions**: Always use `get_scene_info` or `list_objects` before modifying the scene.
- **Mode Awareness**: Many operators require a specific mode (Object, Edit, Sculpt). Verify or set the mode explicitly before calling an operator.
- **Active vs Selected**: Distinguish between the 'active' object and the 'selection'. Set both explicitly to avoid silent failures.
- **Data-block System**: Objects and Data (Mesh, Material) are separate. Modifying a shared Mesh affects all linked objects; make it single-user first if necessary.
- **Dependency Graph**: Update the dependency graph after changes before reading computed properties (like world matrices).
- **Bmesh API**: Use the `bmesh` API for edits in Edit Mode; always flush changes back to the mesh.
- **Coordinate Spaces**: Use the World Matrix for reliable global positions. Apply transforms (especially scale) before physics or boolean operations.

### Workflow Guides (`get_guide`)

Specialized guides are available to provide domain-specific craft knowledge:

- `bpy`: Version-proof scripting and API lookups.
- `scene`: Composition, scale, and lighting.
- `animation`: Keyframing, easing, and NLA.
- `rigging`: Armatures and skinning.
- `retopology`: Cleanup and UVs.
- `materials`: Node-based looks and PBR textures.

---

## 2. ElevenLabs V3 Emotive Speech

### Syntax

All tags are wrapped in square brackets `[]` and placed inline with the text.

### Core Tag Categories

- **Emotions**: `[curious]`, `[crying]`, `[mischievously]`, `[sad]`, `[angry]`, `[happily]`, `[sorrowful]`, `[excited]`, `[nervous]`, `[frustrated]`, `[calm]`.
- **Delivery/Pacing**: `[whispers]`, `[shouts]`, `[softly]`, `[rushed]`, `[drawn out]`, `[slowly]`, `[pause]`.
- **Human Reactions**: `[laughs]`, `[laughs harder]`, `[starts laughing]`, `[wheezing]`, `[sighs]`, `[exhales]`, `[clears throat]`, `[snorts]`, `[gulps]`, `[gasps]`.
- **Cognitive/Tone**: `[pauses]`, `[hesitates]`, `[stammers]`, `[resigned tone]`, `[cheerfully]`, `[flatly]`, `[deadpan]`, `[playfully]`.
- **Special/Experimental**: `[strong X accent]`, `[sings]`, `[woo]`.

### Punctuation & Emphasis

- **Ellipses (...)**: Create natural trailing pauses and hesitation.
- **Capitalization**: Increases emphasis/volume (e.g., "I want it RIGHT NOW").
- **Hyphens/Dashes**: Create short, abrupt pauses.

### Best Practices

- **Placement**: Place tags immediately before the segment they modify or immediately after.
- **Context**: Use "Context-aware performance"—combine tags with narrative cues (e.g., "[frustrated sigh] I can't believe this").
- **Voice Matching**: Match tags to the voice character; a professional voice may not respond well to playful tags like `[giggles]`.
- **V3 vs V4**: V4 is a net upgrade with more reliable tag following, but these tags work across both versions.
