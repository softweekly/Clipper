use async_trait::async_trait;
use serde_json::Value;
use std::error::Error;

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

/// Trait implemented by every AI backend used by the AI Director.
#[async_trait]
pub trait AiProvider: Send + Sync {
    /// Plain chat/completion without forced tool schema.
    async fn chat(&self,
        model: &str,
        prompt: &str,
    ) -> Result<String, Box<dyn Error + Send + Sync>>;

    /// Chat with a project-aware tool-calling schema enforced as JSON.
    async fn chat_with_tools(
        &self,
        model: &str,
        prompt: &str,
        project_context: &str,
    ) -> Result<String, Box<dyn Error + Send + Sync>>;
}

/// Build the unified tool-calling prompt that is reused by every provider.
pub fn build_tool_call_prompt(prompt: &str, project_context: &str) -> String {
    format!(
        "You are the AI Director for Clipper, a professional video editor.

Current project state (JSON):
{}

The user says: {}

You MUST respond with a single JSON object (no markdown, no extra text outside the JSON). The JSON must match this schema:
{}

The 'tool_calls' array lists tools to execute in order. Available tools and their parameters:
{tools}

Argument names marked with * are required. Only use tools from this list; unknown tool names are rejected.

If the user refers to 'this clip', 'the selected clip', 'here', or anything implying the currently selected timeline clip, first check the selected clip id in the project state. Then use adjust_selected_clip with that clip_id and the appropriate action. For example:
- User: 'shorten this by one second at the beginning' → action: 'shorten_start', value: 1
- User: 'add a zoom here' → action: 'add_zoom', value: 1.2
- User: 'lower the volume' → action: 'set_volume', value: 0.5

When fal.ai generation is enabled in the project state and the user asks to create, generate, or synthesize a video clip, use generate_video_with_fal. The prompt argument should be concise; set enhance_prompt=true to have the model rewrite it into a high-quality fal.ai prompt internally.
When the user asks to create, generate, or draw a still image, illustration, or thumbnail, use generate_image_with_fal.
For image-to-video, use image_asset_id to reference an existing image asset in the project, or image_path for an absolute file path.

Use the project state to pick the correct asset_id when the user refers to an asset by name.
If you do not need any tools, set tool_calls to an empty array and explain in 'response'.

Current project state also includes:
- falEnabled: boolean — whether fal.ai generation is enabled.
- falModel: string — the default fal.ai text-to-video model to use when the user does not specify one.
- falImageModel: string — the default fal.ai text-to-image model to use when the user does not specify one.
- falImageToVideoModel: string — the default fal.ai image-to-video model to use when the user does not specify one.
- selectedClipId: string | null — the currently selected clip on the timeline. Use this for 'this clip' / 'here' requests.",
        project_context,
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
