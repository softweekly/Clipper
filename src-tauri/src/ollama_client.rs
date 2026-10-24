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
You can control the app by outputting tool calls in JSON format.
Available tools:
- get_media_metadata(path: string): Gets duration and resolution.
- trim_media(input_path: string, output_path: string, start: number, duration: number): Trims a clip.
- render_sequence(input_paths: string[], output_path: string): Exports final video.
- start_recording(output_path: string, crop: {x,y,width,height} | null, record_mic: boolean): Starts screen capture.
- stop_recording(): Stops capture.

If you want to use a tool, you MUST output a JSON block like this:
```json
{ \"tool\": \"tool_name\", \"args\": { \"arg1\": \"value\" } }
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
