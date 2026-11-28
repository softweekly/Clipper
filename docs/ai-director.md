# 🤖 The AI Director: Your Expert Video Assistant

The **AI Director** is a smart assistant built directly into Clipper. Instead of you manually dragging clips and trimming frames, you can simply tell the Director what you want in plain English, and it will handle the technical work for you.

## ✨ What the AI Director Can Do

The Director isn't just a chatbot; it has "hands" that allow it to control the editor.

### 🛠️ Timeline & Editing

- **Manage Clips**: It can import videos, place them at specific timestamps, and organize them across different tracks.
- **Precision Trimming**: You can say *"Shorten the start of this clip by 2 seconds"* or *"Cut out the middle section from 5s to 8s"*, and it happens instantly.
- **Project Organization**: It understands your entire project state, meaning it knows which clip is currently selected and where your assets are located.

### 🎨 Creative Generation

- **AI Video & Images**: Integrated with **fal.ai**, the Director can generate cinematic B-roll or stunning thumbnails from your text descriptions.
- **Motion Graphics**: It can create professional animated titles, lower-thirds, and data charts using the **HyperFrames** engine.
- **Voiceovers**: It can synthesize high-quality AI voices via **ElevenLabs** and place them perfectly in your edit.
- **Voice Cloning & Replacement**: Clone a voice from your own recordings, then use speech-to-speech to replace a speaker on existing footage while keeping the original timing.

### 👁️ Visual Intelligence (Vision)

The Director can now **"see"** your footage. By capturing frames from your timeline, it can analyze the visual content to make decisions that were previously impossible for AI.

- *Example:* *"Cut the clip exactly when the car enters the frame"* or *"Find the shot where the subject is smiling and make that the intro."*

### 🧠 Continuous Learning (Memory)

The Director has a **built-in memory**. When it makes a mistake—or when you tell it that something isn't quite right—it doesn't just apologize; it **learns**.

- **Self-Correction**: It analyzes its failures to create "Lessons."
- **Preference Learning**: If you repeatedly ask it to "make cuts faster," it remembers this as a general rule for your project.
- **No More Repeat Errors**: Once a lesson is learned, the Director applies that rule to all future commands to avoid making the same mistake twice.

You can also open the **Director Memory** panel from the AI Director header and add persistent facts or preferences manually, such as:

- **Brand color**: "#E04E39" — used for titles and graphics.
- **Preferred voice**: "Kevin" — used for narration by default.
- **Pacing preference**: "fast cuts" — influences clip durations and transitions.
- **Common export format**: "YouTube 1080p" — pre-selected in export dialogs.

These entries are saved across projects and are included in every chat and blueprint prompt so the Director respects them automatically.

### 🥁 Music-Driven Editing (Beat Detection)

When you want an edit to feel locked to the music, the Director can **detect beats** in any audio asset. It runs a lightweight energy-based onset detector on the audio and returns a list of beat timestamps plus an estimated BPM.

- **Cut to the beat**: Ask the Director to *"detect beats in the music track and align the clip cuts to them"*.
- **Pacing guidance**: The BPM estimate helps the Director choose transition and title durations that match the tempo.
- **Tool name**: `detect_beats` — the Director can call it directly or you can trigger analysis manually through the timeline.

The detector is designed to work without extra ML models: it uses FFmpeg (already bundled with Clipper) to extract audio samples and finds transients in the loudness envelope. For complex rhythmic patterns it gives a starting grid; fine-tuning can be done manually on the timeline afterwards.

### 🎭 Multi-Agent Workflows

For complex requests the Director can run a **multi-agent workflow** instead of a single chat turn. The orchestrator splits your request into specialised agents and runs them in order:

- **Producer**: creative direction, scenes, references, generated media.
- **Editor**: timeline assembly, cuts, transitions, clip timing.
- **Post Production**: colour, audio mix, graphics, captions, voiceover.
- **QA**: review against the release-ready checklist and flag gaps.

Switch the AI Director panel from **Chat** or **Blueprint** to **Workflow**, type your brief, and the Director returns a structured plan with each agent's contribution and tool calls. Click **Run Workflow** to execute the tool calls, or review them first and edit manually.

The workflow foundation lives in `src-tauri/src/director_agents.rs` and is exposed through the `run_director_workflow` Tauri command.

### 🎬 Scene Browser

Before the Director builds an edit, you can break source footage into discrete scenes in the **Scenes** tab.

- Select a video asset and click **Detect Scenes** to run FFmpeg scene-change detection.
- Each detected scene shows a midpoint thumbnail, source-time range, and duration.
- Tag scenes as **A-roll**, **B-roll**, **Cutaway**, **Title**, **Music**, or **Unknown**.
- Click **A-roll** to add the scene to the main video track, or **B-roll** to place it on an overlay layer.

Scene metadata is saved on the asset, so the Director can use it when building blueprints and auto-edits. The scene browser is backed by `src-tauri/src/analysis_engine.rs` (`analyze_scenes`) and surfaced in `src/components/SceneBrowser.tsx`.

### 🚀 Auto Edit from Source

The **Auto** mode in the AI Director panel is the fastest path from raw footage to a first draft:

1. Load your source clips into the media bin.
2. Switch the Director to **Auto**, type a brief (e.g. *"Make a 60-second highlight reel with fast cuts and upbeat music"*), and send.
3. The Director scans every video asset, detects its scenes, and produces a full `ProjectBlueprint` with scenes mapped to tracks.
4. Click **Execute Auto Edit** to assemble the timeline automatically.

You can then refine the result manually, or continue the conversation to ask for changes. Auto Edit is exposed through the `generate_edit_from_source` Tauri command.

### 🔄 Refinement Loop

After the Director executes a blueprint or auto-edit, the chat enters a **refinement loop**. Instead of starting over, you can give follow-up feedback and the Director will either ask clarifying questions or propose concrete edits.

- **Give feedback**: *"Make the intro shorter"*, *"Add a title card"*, or *"Use the B-roll clip of the beach at 0:15"*.
- **Clarifying questions**: If your feedback is vague, the Director asks 1–3 focused questions before acting.
- **Proposed edits**: When the intent is clear, the Director returns a list of tool calls (move, trim, add clip, add text, etc.) that you can review and apply with one click.
- **Memory**: Genuine long-term preferences discovered during refinement (pacing, brand color, default voice, etc.) can be saved to Director memory automatically.
- **Done**: Say *"done"* to close the refinement loop and keep the final edit.

The refinement loop is backed by `src-tauri/src/refinement.rs` (`generate_refinement_plan`) and surfaced in `AiChat.tsx`.

### ✨ Automated Finishing Pass

When you're happy with the rough cut, type **"finish"** in the refinement loop to run an automated finishing pass.

The Director will suggest and can apply:

- **Music/SFX**: add a music bed from your local audio library, or SFX tied to specific moments.
- **Auto-color**: apply color correction to the main video clips/assets.
- **Captions**: generate captions from dialogue/narration assets.
- **Audio levels**: fade music in/out and normalize dialogue/narration clips.
- **Export**: place a final export step at the end.

You review the proposed actions, click **Apply Finishing**, and the Director executes each one through the tool registry. You can still tweak anything by hand afterwards.

The finishing pass is backed by `src-tauri/src/finishing.rs` (`suggest_finishing_pass`) and surfaced in `AiChat.tsx`.

### ☁️ Cloud Sync (Project Dashboard)

The **Project Dashboard** (`File → Project Dashboard…`) now has a **Cloud Sync** tab that lets you keep projects backed up to a remote folder.

- **Local-disk provider**: pick any folder on your machine or a network drive. Each project becomes a `\u003ccloud-id\u003e.clipper` file plus a small `\u003ccloud-id\u003e.meta.json` with display metadata.
- **Sync current project**: one-click upload of the open project.
- **Sync recent projects**: upload any project from the recent list without reopening it.
- **Download cloud projects**: pull a cloud copy down as a new local `.clipper` file and open it.
- **Provider-shaped backend**: `src-tauri/src/cloud_sync.rs` defines a `CloudStorage` trait, so S3 / Dropbox / WebDAV can be added later without touching the dashboard.

Cloud sync is backed by `src-tauri/src/cloud_sync.rs` and surfaced in `src/components/ProjectDashboard.tsx`.

### 📐 Project Blueprints (Producer Mode)

For larger productions, the Director can switch into **Producer Mode** and create a **Project Blueprint**. Instead of editing one clip at a time, it will plan the entire video for you: breaking it into timed scenes, assigning consistent reference assets, and listing the exact steps needed to build it.

- **Plan First**: Review the blueprint before anything is changed.
- **Timed Scenes**: Each scene has a start and end time, making it perfect for music videos or scripted content.
- **Reference Bank**: Keep characters, locations, and props consistent across every scene.
- **One-Click Execution**: Approve the blueprint and the Director runs all the generation and editing steps for you.

Learn more in the [Project Blueprints guide](./blueprint.md).

### 🎬 Release-Ready Video, End to End

The Director is designed to take a brief all the way to a finished, release-ready export — while every manual control stays available if you want to step in. From chat it can:

- **Plan the story** into timed scenes (Producer Mode / Project Blueprints).
- **Assemble the cut** on as many video and audio tracks as the story needs.
- **Polish the picture** with color correction, B-roll suggestions, transitions, keyframes, and background removal.
- **Keep visual consistency** with the reference bank and reference-driven fal.ai generation.
- **Handle the voice** with narration, instant voice cloning from your own samples, and speech-to-speech replacement of a speaker on existing footage.
- **Finish the audio** with per-track levels, fades, normalization, and a master volume.
- **Add or correct captions** directly, then export at the target resolution and frame rate.

A typical “make me a release-ready video” request is handled as:

`inventory → blueprint → assemble → cut → graphics/color → voice/audio → captions → review → save → export`.

You can still open any panel and adjust what the Director did; it works on the same project state as the manual controls.

### 🎙️ Voice Cloning & Replacement

- **Clone a voice** from one or more recordings in the Voiceover panel under **Clone a voice**. The cloned voice is immediately available for narration.
- **Replace a clip's voice** with speech-to-speech: the Director (or the Voiceover panel) converts the existing performance to the cloned voice while keeping the original timing, then groups the replacement audio with the clip and mutes the original.
- Use **Restore** in the panel to bring back the original audio.

This is ideal for fixing a bad take, changing a narrator, or matching a host's voice in pickups.

---

## 🖥️ Headless Director API (New in Phase 2)

By default the AI Director runs inside the Clipper desktop app. You can also route Director conversations through a separate **Python FastAPI service**. This is useful if you want to:

- Run the Director on a more powerful remote machine.
- Experiment with the same API that will power future Clipper Cloud features.
- Keep your local app lightweight while the heavy LLM work happens elsewhere.

When headless mode is enabled, the app still executes all editing tools locally, so your timeline and files stay on your machine. Only the planning and conversation step moves to the service.

To try it:

1. Start the service from the `api/` folder (`python -m clipper_api.main`).
2. Open Clipper Settings and enable **Headless Director API**.
3. Enter the service URL (default: `http://127.0.0.1:8000`).

See [Headless Backend](./headless-backend.md) for full setup and API details.

---

## ⚙️ How it Works (The Simple Version)

You might wonder how a chat box can actually edit a video. Here is the simplified process:

1. **The Request**: You type: *"Add a 5-second cinematic sunset clip at the start."*
2. **The Thought Process**: The Director doesn't just act; it **thinks**. It looks at your current timeline and decides: *"I need to generate a video using fal.ai, then add it to the media bin, then place it at 0:00 on Track 1."*
3. **The Tool Kit**: The Director has a set of "Tools" (like `generate_video`, `add_clip`, and `adjust_clip`). It calls these tools in the exact order needed to achieve your goal.
   Recent additions include `delete_transcript_range` (cut one exact sentence), `dub_transcript` (translate + ElevenLabs dub), and a local `upscale_media` command exposed in the editor toolbar.
4. **The Execution**: Clipper executes those tools in the background, and you see your timeline update in real-time.
5. **The Reflection (Learning)**: If the result is wrong, the Director analyzes the gap between what you wanted and what it did, writes a "Lesson" in its memory, and updates its behavior for next time.

---

## 🚀 How to Get the Best Results

To get the most out of the AI Director, follow these tips:

### 1. Be Specific

Instead of *"Fix the timing,"* try *"Move the second clip on Track 1 to start at 12 seconds."* The more coordinates and durations you provide, the more precise the AI will be.

### 2. Give Direct Feedback

The AI learns from your corrections. If it makes a mistake, tell it!

- *Example:* *"No, don't trim the end, trim the beginning instead."*
This triggers the **Reflection Loop**, ensuring the AI understands the nuance of your request for the future.

### 3. Use Visual Cues

Since the Director has vision, you can refer to what is actually happening in the video.

- *Example:* *"Find the part where the logo appears and cut the clip there."*

### 4. Experiment with "Vibes"

You can ask the Director to change the mood of the edit. Try: *"Make the pacing of this sequence feel more energetic"* or *"Slow down the cuts to make it feel more cinematic."*

### 5. Use the Reference Bank

Open the **Refs** tab and add style notes, reference images, or reference videos. The Director uses these to keep characters, locations, and visual style consistent across blueprints and AI-generated media.

- *Example:* Add a style note: "Warm sunset color grade, handheld documentary feel."
- *Example:* Add an image reference of your logo or host so generated B-roll matches.
