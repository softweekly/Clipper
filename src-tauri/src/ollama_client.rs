use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::error::Error;

#[derive(Debug, Serialize, Deserialize)]
pub struct OllamaRequest {
    pub model: String,
    pub prompt: String,
    pub stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<Value>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct OllamaResponse {
    pub response: String,
}

pub struct OllamaClient {
    pub client: Client,
    pub base_url: String,
}

/// Names of the models the server actually has, from `GET /api/tags`.
///
/// A curated list in the UI goes stale immediately (a locally pulled model is
/// never in it), so the picker asks the server instead.
pub async fn installed_models(base_url: &str) -> Result<Vec<String>, String> {
    let base = base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("an Ollama URL is required".to_string());
    }
    let url = format!("{}/api/tags", base);
    let response = reqwest::Client::new()
        .get(&url)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| format!("could not reach Ollama at {}: {}", base, e))?;
    let body = response
        .text()
        .await
        .map_err(|e| format!("could not read the Ollama response: {}", e))?;
    let names = parse_model_names(&body);
    if names.is_empty() {
        return Err(format!(
            "Ollama at {} reported no installed models",
            base
        ));
    }
    Ok(names)
}

/// Pull model names out of an `/api/tags` payload, newest-first from the server.
///
/// Kept pure so the parsing is testable without a running server.
pub fn parse_model_names(body: &str) -> Vec<String> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(body) else {
        return Vec::new();
    };
    let mut names: Vec<String> = value
        .get("models")
        .and_then(|models| models.as_array())
        .map(|models| {
            models
                .iter()
                .filter_map(|model| {
                    model
                        .get("name")
                        .or_else(|| model.get("model"))
                        .and_then(|name| name.as_str())
                        .map(|name| name.trim().to_string())
                })
                .filter(|name| !name.is_empty())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names.dedup();
    names
}

impl OllamaClient {
    pub fn new(base_url: String) -> Self {
        Self {
            client: Client::new(),
            base_url,
        }
    }

    fn build_tool_call_prompt(prompt: &str, project_context: &str) -> String {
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
Voiceovers: write the narration as one scene, not isolated sentences — the model reads the whole passage, so tone, pacing and emotional progression stay continuous, and a single line can be regenerated without breaking the flow. Direct the performance inside the text with square brackets: [whispers], [laughs], [sighs], or stacked tags for a sequence. Punctuation carries pauses and breaths. On v3/v4 those tags are the style control (v4 has no Style slider), and v3/v4 speak 90+ languages natively with a correct accent even on a cloned voice. Use one voice per passage.

Use the project state to pick the correct asset_id when the user refers to an asset by name.
If you do not need any tools, set tool_calls to an empty array and explain in 'response'.

Current project state also includes:
- falEnabled: boolean — whether fal.ai generation is enabled.
- falModel: string — the default fal.ai video model to use when the user does not specify one.
- falImageModel: string — the default fal.ai image model to use when the user does not specify one.
- selectedClipId: string | null — the currently selected clip on the timeline. Use this for 'this clip' / 'here' requests.",
            project_context,
            prompt,
            serde_json::to_string(&Self::tool_response_schema()).unwrap_or_default(),
            tools = crate::mcp_tools::prompt_tool_list()
        )
    }

    fn tool_response_schema() -> Value {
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

    /// Send a prompt to Ollama and return the raw text response.
    pub async fn chat(&self, model: &str, prompt: &str) -> Result<String, Box<dyn Error>> {
        let url = format!("{}/api/generate", self.base_url);

        let request = OllamaRequest {
            model: model.to_string(),
            prompt: prompt.to_string(),
            stream: false,
            format: None,
        };

        let res = self
            .client
            .post(url)
            .json(&request)
            .send()
            .await?
            .json::<OllamaResponse>()
            .await?;

        Ok(res.response)
    }

    /// Send a prompt to Ollama and force a JSON response that matches the tool-calling schema.
    pub async fn chat_with_tools(
        &self,
        model: &str,
        prompt: &str,
        project_context: &str,
    ) -> Result<String, Box<dyn Error>> {
        let url = format!("{}/api/generate", self.base_url);

        let full_prompt = Self::build_tool_call_prompt(prompt, project_context);

        let request = OllamaRequest {
            model: model.to_string(),
            prompt: full_prompt,
            stream: false,
            format: Some(Self::tool_response_schema()),
        };

        let res = self
            .client
            .post(url)
            .json(&request)
            .send()
            .await?
            .json::<OllamaResponse>()
            .await?;

        Ok(res.response)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installed_ollama_models_come_from_the_server_payload() {
        let body = r#"{"models":[
            {"name":"llama3.2:latest","model":"llama3.2:latest"},
            {"name":"deepseek-v4.1-flash:1017-cloud"},
            {"model":"no-name-field"}
        ]}"#;
        assert_eq!(
            parse_model_names(body),
            vec![
                "deepseek-v4.1-flash:1017-cloud".to_string(),
                "llama3.2:latest".to_string(),
                "no-name-field".to_string()
            ]
        );
        assert!(parse_model_names("{}").is_empty());
        assert!(parse_model_names("nonsense").is_empty());
    }

}
