//! Automated finishing pass for Director-led edits.
//!
//! After a rough cut is assembled, this module can suggest or apply final
//! polish steps: music/SFX, color correction, captions, audio levels, and export.
//! It is intentionally separate from the blueprint logic so it can be invoked
//! both automatically and on demand.

use serde::{Deserialize, Serialize};

/// One suggested finishing action.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FinishingAction {
    /// Add a music clip from the local audio library to the timeline.
    AddMusic {
        asset_id: String,
        start_time: f64,
        duration: f64,
        volume: f64,
    },
    /// Add an SFX clip from the local audio library.
    AddSfx {
        asset_id: String,
        start_time: f64,
        volume: f64,
    },
    /// Apply color correction to a clip or asset.
    AutoColor {
        clip_id: Option<String>,
        asset_id: Option<String>,
    },
    /// Generate captions from a clip or asset.
    GenerateCaptions { asset_id: String },
    /// Fade audio in/out on a clip.
    AudioFade { clip_id: String, edge: String },
    /// Normalize audio on a clip.
    NormalizeAudio { clip_id: String },
    /// Export the finished timeline.
    Export { output_path: String },
}

/// A complete finishing plan.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct FinishingPlan {
    pub summary: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<FinishingAction>,
}

/// Prompt that asks the Director for a finishing plan.
pub fn build_finishing_prompt(
    original_brief: &str,
    project_context: &str,
    available_music: &str,
    available_sfx: &str,
    memory: &str,
) -> String {
    format!(
        "You are the AI Director for Clipper. The user has a rough cut ready and wants an automated finishing pass.

ORIGINAL BRIEF:
{}

CURRENT PROJECT STATE (JSON):
{}

AVAILABLE MUSIC ASSETS:
{}

AVAILABLE SFX ASSETS:
{}

DIRECTOR MEMORY (persistent preferences, facts, and patterns to respect):
{}

You MUST respond with a single JSON object matching this schema:
{{
  \"summary\": \"string\",
  \"actions\": [
    {{
      \"kind\": \"add_music\" | \"add_sfx\" | \"auto_color\" | \"generate_captions\" | \"audio_fade\" | \"normalize_audio\" | \"export\",
      \"asset_id\": \"string\",
      \"start_time\": number,
      \"duration\": number,
      \"volume\": number,
      \"clip_id\": \"string\",
      \"edge\": \"in\" | \"out\",
      \"output_path\": \"string\"
    }}
  ]
}}

Guidelines:
- Only include actions that are appropriate for the project. If there is no music library, do not add a music action.
- Music should sit under dialogue on a dedicated audio track. Use volume around 0.15-0.25 so it does not drown speech.
- SFX should be short and tied to a specific moment.
- Auto-color should target the main video clips. Prefer `asset_id` to apply to every clip of that asset.
- Generate captions only when the project has dialogue/narration clips and no captions yet.
- Audio fades: fade in music at the start, fade out at the end.
- Normalize dialogue/narration clips.
- Export should be the last action, with a sensible output path under the user's videos/exports folder.",
        original_brief,
        project_context,
        available_music,
        available_sfx,
        memory
    )
}

/// Strip markdown fences and parse the JSON payload.
pub fn parse_finishing_plan(raw: &str) -> Result<FinishingPlan, String> {
    let cleaned = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    serde_json::from_str(cleaned).map_err(|e| format!("failed to parse finishing plan: {}", e))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn parse_empty_plan() {
        let raw = r#"{
            "summary": "No finishing needed.",
            "actions": []
        }"#;
        let plan = parse_finishing_plan(raw).expect("parse");
        assert!(plan.actions.is_empty());
    }

    #[test]
    fn parse_music_and_export() {
        let raw = r#"{
            "summary": "Add a music bed and export.",
            "actions": [
                {"kind": "add_music", "asset_id": "music_1", "start_time": 0, "duration": 60, "volume": 0.2},
                {"kind": "export", "output_path": "C:/Users/Me/Videos/final.mp4"}
            ]
        }"#;
        let plan = parse_finishing_plan(raw).expect("parse");
        assert_eq!(plan.actions.len(), 2);
        assert!(matches!(plan.actions[1], FinishingAction::Export { .. }));
    }

    #[test]
    fn markdown_fences_are_stripped() {
        let raw = "```json\n{\"summary\": \"x\", \"actions\": []}\n```";
        let plan = parse_finishing_plan(raw).expect("parse");
        assert_eq!(plan.summary, "x");
    }
}
