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
- add_asset(): Opens a file dialog and imports a media asset.
- import_media_path(path: string): Imports a media file from an absolute path without opening a dialog.
- add_clip(asset_id: string, track_id: string = 'v1', start_time: number = 0, duration: number?, offset: number = 0): Places a media asset on the timeline.
- generate_video_with_fal(prompt: string, mode: string = 'text_to_video' | 'image_to_video', image_asset_id?: string, image_path?: string, duration?: number, aspect_ratio?: string, model?: string, enhance_prompt?: boolean): Generates a video clip using fal.ai and adds it to the timeline. Requires falEnabled=true in project state and a configured API key.
- generate_image_with_fal(prompt: string, aspect_ratio?: string, model?: string, enhance_prompt?: boolean): Generates a still image using fal.ai and imports it into the media bin. Requires falEnabled=true in project state and a configured API key.
- set_playhead(time: number): Moves the playhead to the given time in seconds.
- export_timeline(output_path: string = 'export_output.mp4'): Renders the current timeline to an MP4.
- save_project(): Saves the current project to a file.
- get_media_metadata(path: string): Gets duration and resolution of a media file.
- trim_media(input_path, output_path, start, duration): Trims a media file.
- render_sequence(input_paths: string[], output_path: string): Concatenates files into a video.
- start_recording(output_path, crop, record_mic): Starts screen capture.
- stop_recording(): Stops capture.

When fal.ai generation is enabled in the project state and the user asks to create, generate, or synthesize a video clip, use generate_video_with_fal. The prompt argument should be concise; set enhance_prompt=true to have the model rewrite it into a high-quality fal.ai prompt internally.
When the user asks to create, generate, or draw a still image, illustration, or thumbnail, use generate_image_with_fal.
For image-to-video, use image_asset_id to reference an existing image asset in the project, or image_path for an absolute file path.

Use the project state to pick the correct asset_id when the user refers to an asset by name.
If you do not need any tools, set tool_calls to an empty array and explain in 'response'.

Current project state also includes:
- falEnabled: boolean — whether fal.ai generation is enabled.
- falModel: string — the default fal.ai video model to use when the user does not specify one.
- falImageModel: string — the default fal.ai image model to use when the user does not specify one.",
            project_context,
            prompt,
            serde_json::to_string(&Self::tool_response_schema()).unwrap_or_default()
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
