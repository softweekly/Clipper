# 📐 Project Blueprints

A **Project Blueprint** is the AI Director's way of planning an entire video production before it starts editing. Instead of making one change at a time, the Director can now think like a producer and lay out a complete project structure for you to review.

## What is a Blueprint?

Think of a blueprint as a **storyboard with instructions**. It describes:

- **The Title**: What the production is called.
- **The Audio**: Which song or voiceover drives the edit.
- **The Total Duration**: How long the final video should be.
- **The Global Style**: The overall mood, pacing, and look.
- **The Reference Bank**: A list of characters, locations, props, or styles that should stay consistent across scenes.
- **The Scenes**: Timed blocks that describe what happens at each point in the video.
- **The Steps**: The actual tool calls needed to build each scene.

## The Reference Bank

The Reference Bank is a shared collection of notes, images, and videos that tell the AI Director what should stay visually consistent across your production.

You can create three kinds of references:

- **Style / Note**: A text description of a character, mood, color grade, or brand guideline. These are perfect for recurring characters or a specific visual style.
- **Image**: A still reference image. Useful for character likeness, logos, location photos, or color palettes.
- **Video**: A reference video clip. Useful for motion style, camera movement, or recurring B-roll.

### How to Add References

1. Open the **Refs** tab in the left source panel.
2. Click the **+** button.
3. Choose a kind: Style, Image, or Video.
4. Enter a name and a clear description.
5. For image or video references, pick a file from your computer.

### How the Director Uses References

When the Director builds a blueprint, it reads the Reference Bank and can:

- Attach relevant references to individual scenes (`reference_ids`).
- Keep characters, locations, and props consistent across scenes.
- Append reference descriptions to AI generation prompts so generated B-roll or images match your references.

When a scene step calls `generate_video_with_fal` or `generate_image_with_fal`, the Director can include `reference_asset_ids` in the tool call. The tool then appends the reference descriptions to the prompt automatically.

## Example Blueprint

```json
{
  "title": "Summer Vlog Intro",
  "audio_path": "/music/summer.mp3",
  "duration": 15.0,
  "global_style": "energetic, warm, fast cuts",
  "references": [
    {
      "id": "host",
      "name": "The Host",
      "kind": "style",
      "description": "A young woman with sunglasses"
    }
  ],
  "scenes": [
    {
      "id": "scene_1",
      "start_time": 0.0,
      "end_time": 5.0,
      "description": "Opening beach shot",
      "reference_ids": ["host"],
      "steps": [
        {
          "tool": "generate_video_with_fal",
          "args": { "prompt": "Cinematic beach sunrise" },
          "notes": "5 second intro clip"
        }
      ]
    }
  ]
}
```

## How to Generate a Blueprint

You can ask the AI Director to create a blueprint by describing your project in natural language:

> *"Plan a 30-second music video for this song. It should start calm, build energy at the drop, and end with the logo."*

The Director will analyze your request, look at your current project state, and return a structured blueprint. You can review the blueprint before approving it.

## Validation

Every blueprint is automatically validated for basic correctness:

- Scenes must have unique IDs.
- Scenes must start before they end.
- Scenes cannot extend past the total duration.
- Every reference used by a scene must exist in the reference bank.
- The production must have a title.

If a blueprint fails validation, the Director will tell you exactly what is wrong so you can fix it.

## Execution

Once a blueprint is validated, it can be executed. Execution runs the steps in order:

1. **Generation Steps**: Create new media with tools like `generate_video_with_fal` or `render_motion_graphic`.
2. **Timeline Steps**: Place clips on the timeline with tools like `add_clip`.
3. **Review**: Each step reports whether it succeeded or failed, so you can see the progress of the entire production.

## Best Practices

### Keep Scenes Focused

Each scene should represent one clear moment or shot. If a scene tries to do too much, split it into two scenes.

### Build the Reference Bank First

Before generating a blueprint, spend a moment building your Reference Bank. Even two or three short style notes ("warm documentary lighting," "fast-paced cuts," "our host wears sunglasses") dramatically improve the Director's consistency.

### Use the Reference Bank

If your video has a recurring character or location, add it to the reference bank and assign it to scenes. This helps the AI maintain visual consistency. For generated media, include `reference_asset_ids` in `generate_video_with_fal` or `generate_image_with_fal` steps so the prompt includes the reference descriptions.

### Review Before Executing

A blueprint is a plan, not a final edit. Always review the scene descriptions and timing before telling the Director to execute it.

### Start Simple

For your first blueprint, try a short production (10–15 seconds) with 3–5 scenes. Once you are comfortable with the format, you can plan longer and more complex videos.
