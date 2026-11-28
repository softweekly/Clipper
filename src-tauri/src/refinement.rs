//! Follow-up refinement loop for the AI Director.
//!
//! After the Director produces a first draft (blueprint or auto-edit), the user
//! can give feedback. This module turns that feedback into either:
//! - a set of clarifying questions, or
//! - a concrete plan of tool calls to apply, plus optional memory entries.

use crate::blueprint::BlueprintStep;
use serde::{Deserialize, Serialize};

/// A memory entry the Director thinks should be saved after a refinement.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MemorySuggestion {
    pub category: String,
    pub key: String,
    pub value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
}

/// Result of asking the Director how to refine a draft.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RefinementPlan {
    pub summary: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub questions: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tool_calls: Vec<BlueprintStep>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub memory_suggestions: Vec<MemorySuggestion>,
}

/// Build the prompt that asks the Director for a refinement plan.
pub fn build_refinement_prompt(
    original_brief: &str,
    previous_blueprint: &str,
    current_project_context: &str,
    feedback: &str,
    memory: &str,
) -> String {
    format!(
        "You are the AI Director for Clipper. The user is refining a video edit you already drafted.

ORIGINAL BRIEF:
{}

PREVIOUS BLUEPRINT / PLAN:
{}

CURRENT PROJECT STATE (JSON):
{}

DIRECTOR MEMORY (persistent preferences, facts, and patterns to respect):
{}

USER FEEDBACK:
{}

You MUST respond with a single JSON object matching this schema:
{{
  \"summary\": \"string\",
  \"questions\": [\"string\"],
  \"tool_calls\": [
    {{
      \"tool\": \"string\",
      \"args\": {{}},
      \"notes\": \"string or null\"
    }}
  ],
  \"memory_suggestions\": [
    {{
      \"category\": \"preference\" | \"fact\" | \"pattern\" | \"lesson\",
      \"key\": \"string\",
      \"value\": \"string\",
      \"context\": \"string or null\"
    }}
  ]
}}

Guidelines:
- If the user's feedback is vague, incomplete, or needs clarification, set `questions` with 1-3 specific clarifying questions and leave `tool_calls` empty.
- If the feedback is clear enough to act on, set `questions` to empty and provide concrete `tool_calls` using existing Clipper tools (move_clip, trim_clip, split_clip, add_clip, add_text_clip, add_transition, apply_audio_preset, auto_color, etc.).
- Only suggest memory entries for genuine long-term preferences or corrections (e.g. preferred pacing, brand color, default voice). Do not save one-off requests.
- Keep the plan small and focused on the feedback.",
        original_brief,
        previous_blueprint,
        current_project_context,
        memory,
        feedback
    )
}

/// Strip markdown fences and parse the JSON payload.
pub fn parse_refinement_response(raw: &str) -> Result<RefinementPlan, String> {
    let cleaned = raw
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    serde_json::from_str(cleaned).map_err(|e| format!("failed to parse refinement plan: {}", e))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn parse_questions_only_plan() {
        let raw = r#"{
            "summary": "I need more information before I can make these changes.",
            "questions": ["What genre of music do you want?", "Should the intro be slower?"],
            "tool_calls": [],
            "memory_suggestions": []
        }"#;
        let plan = parse_refinement_response(raw).expect("parse");
        assert_eq!(plan.questions.len(), 2);
        assert!(plan.tool_calls.is_empty());
    }

    #[test]
    fn parse_tool_calls_and_memory() {
        let raw = r#"{
            "summary": "I'll speed up the first clip and add a title.",
            "questions": [],
            "tool_calls": [
                {"tool": "set_clip_properties", "args": {"clip_id": "abc", "speed": 1.5}, "notes": null}
            ],
            "memory_suggestions": [
                {"category": "preference", "key": "pacing", "value": "fast cuts", "context": null}
            ]
        }"#;
        let plan = parse_refinement_response(raw).expect("parse");
        assert_eq!(plan.tool_calls.len(), 1);
        assert_eq!(plan.memory_suggestions.len(), 1);
        assert_eq!(plan.memory_suggestions[0].key, "pacing");
    }

    #[test]
    fn markdown_fences_are_stripped() {
        let raw = "```json\n{\"summary\": \"x\", \"questions\": [], \"tool_calls\": [], \"memory_suggestions\": []}\n```";
        let plan = parse_refinement_response(raw).expect("parse");
        assert_eq!(plan.summary, "x");
    }
}
