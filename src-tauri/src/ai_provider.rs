use async_trait::async_trait;
use serde_json::Value;
use std::error::Error;
use crate::lesson_manager::Lesson;

mod ollama_provider;
mod openai_provider;

pub use ollama_provider::OllamaProvider;
pub use openai_provider::OpenAiCompatibleProvider;

/// Configuration for an AI provider.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub provider: String, // "ollama" | "openai"
    pub base_url: String,
    pub api_key: Option<String>,
    pub model: String,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub enum MessageContent {
    Text(String),
    Image {
        path: String,
        mime_type: String,
    },
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct Message {
    pub role: String,
    pub content: Vec<MessageContent>,
}

/// Trait implemented by every AI backend used by the AI Director.
#[async_trait]
pub trait AiProvider: Send + Sync {
    /// Generic chat completion.
    async fn chat(&self,
        model: &str,
        messages: Vec<Message>,
    ) -> Result<String, Box<dyn Error + Send + Sync>>;

    /// Chat with a project-aware tool-calling schema enforced as JSON.
    async fn chat_with_tools(
        &self,
        model: &str,
        messages: Vec<Message>,
        project_context: &str,
        lessons: &[Lesson],
    ) -> Result<String, Box<dyn Error + Send + Sync>>;
}

/// Build the unified tool-calling prompt that is reused by every provider.
pub fn build_tool_call_prompt(prompt: &str, project_context: &str, lessons: &[Lesson]) -> String {
    let lessons_section = if lessons.is_empty() {
        "".to_string()
    } else {
        let list = lessons
            .iter()
            .map(|l| format!("- Prompt: '{}' | Correction: '{}'", l.prompt, l.corrected_action))
            .collect::<Vec<_>>()
            .join("\n");
        format!("\n\nPAST LESSONS:\n{}", list)
    };

    format!(
        "You are the AI Director for Clipper, a professional video editor.

Current project state (JSON):
{}
{}

The user says: {}

You MUST respond with a single JSON object (no markdown, no extra text outside the JSON). The JSON must match this schema:
{}

The 'tool_calls' array lists tools to execute in order. Available tools and their parameters:
{tools}

Only use tools from this list. If you do not need any tools, set tool_calls to an empty array and explain in 'response'.

Use the project state to pick the correct asset_id or clip_id. If the user refers to 'this clip' or 'here', use the selectedClipId from the project state.

If the user's request reveals a new persistent preference, mention it in your response so the user can save it to Director memory.",
        project_context,
        lessons_section,
        prompt,
        serde_json::to_string(&tool_response_schema()).unwrap_or_default(),
        tools = crate::mcp_tools::prompt_tool_list()
    )
}

/// Shared JSON schema for structured tool-calling responses.
pub fn tool_response_schema() -> Value {
    serde_json::json!({
        "type": "object",
        "properties": {
            "thought": {
                "type": "string",
                "description": "Brief internal reasoning about what the user wants"
            },
            "response": {
                "type": "string",
                "description": "Friendly explanation shown to the user"
            },
            "tool_calls": {
                "type": "array",
                "description": "Tools to execute, in order",
                "items": {
                    "type": "object",
                    "properties": {
                        "tool": { "type": "string" },
                        "args": { "type": "object" }
                    },
                    "required": ["tool", "args"]
                }
            }
        },
        "required": ["thought", "response", "tool_calls"]
    })
}

/// Model-id fragments that identify a vision-capable family.
///
/// Both provider adapters already understand `MessageContent::Image`; this is
/// the gate that decides whether sending one is meaningful, so the Director
/// never silently drops a frame on a text-only model.
const VISION_MARKERS: &[&str] = &[
    "-vl",
    "vision",
    "4o",
    "gpt-4.1",
    "gpt-5",
    "claude-3",
    "claude-4",
    "claude-sonnet",
    "claude-opus",
    "claude-haiku",
    "gemini",
    "pixtral",
    "llava",
    "moondream",
    "internvl",
    "minicpm-v",
    "phi-4-multimodal",
    "qwen2-vl",
    "qwen2.5-vl",
    "qwen3-vl",
    "llama4",
];

/// Families that are never image inputs even if a marker appears in the id.
const VISION_EXCLUSIONS: &[&str] = &["coder", "embed", "rerank", "whisper", "tts"];

/// Whether a model id is known to accept images.
///
/// This is a curated substring check, not a capability probe: unknown ids are
/// treated as text-only so a frame is never sent blind, and the Director is told
/// to switch models instead.
pub fn model_supports_vision(model: &str) -> bool {
    let id = model.to_ascii_lowercase();
    if VISION_EXCLUSIONS.iter().any(|marker| id.contains(marker)) {
        return false;
    }
    VISION_MARKERS.iter().any(|marker| id.contains(marker))
}

/// Best-guess MIME type for a captured still.
pub fn image_mime_type(path: &str) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else {
        "image/jpeg"
    }
}

/// Create a concrete provider from a user configuration.
pub fn provider_from_config(config: ProviderConfig) -> Box<dyn AiProvider> {
    match config.provider.as_str() {
        "ollama" => Box::new(OllamaProvider::new(config.base_url)),
        _ => Box::new(OpenAiCompatibleProvider::new(
            config.base_url,
            config.api_key,
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_vision_families() {
        for model in [
            "gpt-4o",
            "gpt-4o-mini",
            "openai/gpt-4.1",
            "claude-3-5-sonnet",
            "claude-sonnet-4",
            "gemini-2.0-flash",
            "qwen2.5-vl:7b",
            "qwen3-vl:4b",
            "llava:13b",
            "moondream",
            "pixtral-12b",
            "llama4-scout",
        ] {
            assert!(model_supports_vision(model), "{model} should be vision");
        }
    }

    #[test]
    fn rejects_text_only_and_coder_models() {
        for model in [
            "llama3.2:latest",
            "deepseek-v4.1-flash:1017-cloud",
            "qwen2.5-coder:7b",
            "nomic-embed-text",
            "whisper-large-v3",
            "",
        ] {
            assert!(!model_supports_vision(model), "{model} should not be vision");
        }
    }

    #[test]
    fn picks_the_mime_type_from_the_extension() {
        assert_eq!(image_mime_type("C:/cache/a.jpg"), "image/jpeg");
        assert_eq!(image_mime_type("C:/cache/a.PNG"), "image/png");
        assert_eq!(image_mime_type("C:/cache/a.webp"), "image/webp");
        assert_eq!(image_mime_type("C:/cache/noext"), "image/jpeg");
    }
}
