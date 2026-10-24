use serde::{Deserialize, Serialize};
use reqwest::Client;
use std::error::Error;

#[derive(Debug, Serialize, Deserialize)]
pub struct OllamaRequest {
    pub model: String,
    pub prompt: String,
    pub stream: bool,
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

pub async fn chat(&self, model: &str, prompt: &str) -> Result<String, Box<dyn Error>> {
    let url = format!("{}/api/generate", self.base_url);
    
    let system_prompt = "You are the AI Director for Clipper, a professional video editor. 
You control the app by outputting tool calls in JSON format inside a fenced code block.
Available tools:
- add_asset(): Opens a file dialog and imports a media asset. Returns asset info.
- add_clip(asset_id: string, track_id: string = 'v1', start_time: number = 0, duration: number?, offset: number = 0): Places a media asset on the timeline.
- set_playhead(time: number): Moves the playhead to the given time in seconds.
- export_timeline(output_path: string = 'export_output.mp4'): Renders the current timeline to an MP4.
- save_project(): Saves the current project to a file.
- get_media_metadata(path: string): Gets duration and resolution of a media file.
- trim_media(input_path, output_path, start, duration): Trims a media file.
- render_sequence(input_paths: string[], output_path: string): Concatenates files into a video.
- start_recording(output_path, crop, record_mic): Starts screen capture.
- stop_recording(): Stops capture.

You are given the current project state (assets, timeline clips, resolution) before each user message. If the user asks to edit, use the project state to pick the right asset_id.
If you want to use a tool, you MUST output exactly one JSON block like this:
```json
{ \"tool\": \"tool_name\", \"args\": { ... } }
```
Always explain what you are doing to the user in plain text before or after the JSON block.";

    let full_prompt = format!("{}\n\nUser: {}", system_prompt, prompt);

    let request = OllamaRequest {
        model: model.to_string(),
        prompt: full_prompt,
        stream: false,
    };

    let res = self.client.post(url)
        .json(&request)
        .send()
        .await?
        .json::<OllamaResponse>()
        .await?;

    Ok(res.response)
}
}
