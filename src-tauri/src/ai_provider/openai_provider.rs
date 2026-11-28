use super::{build_tool_call_prompt, AiProvider, Message, MessageContent};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::error::Error;
use std::fs;
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};

#[derive(Debug, Serialize)]
struct ChatCompletionRequest {
    model: String,
    messages: Vec<OpenAiMessage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    response_format: Option<ResponseFormat>,
}

#[derive(Debug, Serialize)]
struct OpenAiMessage {
    role: String,
    content: serde_json::Value,
}

#[derive(Debug, Serialize)]
struct ResponseFormat {
    #[serde(rename = "type")]
    r#type: String,
}

#[derive(Debug, Deserialize)]
struct ChatCompletionResponse {
    choices: Vec<Choice>,
}

#[derive(Debug, Deserialize)]
struct Choice {
    message: MessageResponse,
}

#[derive(Debug, Deserialize)]
struct MessageResponse {
    content: String,
}

pub struct OpenAiCompatibleProvider {
    client: reqwest::Client,
    base_url: String,
    api_key: Option<String>,
}

impl OpenAiCompatibleProvider {
    pub fn new(base_url: String, api_key: Option<String>) -> Self {
        Self {
            client: reqwest::Client::new(),
            base_url,
            api_key,
        }
    }

    fn map_message(&self, msg: &Message) -> OpenAiMessage {
        let mut content_list = Vec::new();

        for part in &msg.content {
            match part {
                MessageContent::Text(text) => {
                    content_list.push(serde_json::json!({
                        "type": "text",
                        "text": text
                    }));
                }
                MessageContent::Image { path, mime_type } => {
                    let bytes = fs::read(path).unwrap_or_default();
                    let b64 = BASE64_STANDARD.encode(&bytes);
                    content_list.push(serde_json::json!({
                        "type": "image_url",
                        "image_url": {
                            "url": format!("data:{};base64,{}", mime_type, b64)
                        }
                    }));
                }
            }
        }

        OpenAiMessage {
            role: msg.role.clone(),
            content: if content_list.len() == 1 {
                // Some providers prefer a simple string if there's only one text part
                if let Some(serde_json::Value::Object(map)) = content_list.first() {
                    if let Some(serde_json::Value::String(text)) = map.get("text") {
                        serde_json::Value::String(text.clone())
                    } else {
                        serde_json::Value::Array(content_list.clone())
                    }
                } else {
                    serde_json::Value::Array(content_list.clone())
                }
            } else {
                serde_json::Value::Array(content_list)
            },
        }
    }
}

#[async_trait]
impl AiProvider for OpenAiCompatibleProvider {
    async fn chat(
        &self,
        model: &str,
        messages: Vec<Message>,
    ) -> Result<String, Box<dyn Error + Send + Sync>> {
        let url = format!("{}/v1/chat/completions", self.base_url);
        let request = ChatCompletionRequest {
            model: model.to_string(),
            messages: messages.iter().map(|m| self.map_message(m)).collect(),
            response_format: None,
        };
        let mut req = self.client.post(url).json(&request);
        if let Some(key) = &self.api_key {
            req = req.header("Authorization", format!("Bearer {}", key));
        }
        let res = req
            .send()
            .await
            .map_err(|e| format!("openai chat failed: {}", e))?;
        let status = res.status();
        if !status.is_success() {
            let text = res.text().await.unwrap_or_default();
            return Err(format!("openai chat returned {}: {}", status, text).into());
        }
        let body: ChatCompletionResponse = res
            .json()
            .await
            .map_err(|e| format!("failed to parse openai chat response: {}", e))?;
        body.choices
            .into_iter()
            .next()
            .map(|c| c.message.content)
            .ok_or_else(|| "openai response contained no choices".into())
    }

    async fn chat_with_tools(
        &self,
        model: &str,
        messages: Vec<Message>,
        project_context: &str,
        lessons: &[crate::lesson_manager::Lesson],
    ) -> Result<String, Box<dyn Error + Send + Sync>> {
        let url = format!("{}/v1/chat/completions", self.base_url);
        
        // The prompt is now part of the last message.
        // We need to construct the final prompt from the last message's text.
        let mut final_messages = messages.clone();
        if let Some(last_msg) = final_messages.last_mut() {
            let mut text_parts = Vec::new();
            for part in &last_msg.content {
                if let MessageContent::Text(t) = part {
                    text_parts.push(t.clone());
                }
            }
            let prompt = text_parts.join(" ");
            let full_prompt = build_tool_call_prompt(&prompt, project_context, lessons);
            
            // Replace the last message's content with the expanded tool prompt
            last_msg.content = vec![MessageContent::Text(full_prompt)];
        }

        let request = ChatCompletionRequest {
            model: model.to_string(),
            messages: final_messages.iter().map(|m| self.map_message(m)).collect(),
            response_format: Some(ResponseFormat {
                r#type: "json_object".to_string(),
            }),
        };
        let mut req = self.client.post(url).json(&request);
        if let Some(key) = &self.api_key {
            req = req.header("Authorization", format!("Bearer {}", key));
        }
        let res = req
            .send()
            .await
            .map_err(|e| format!("openai tool chat failed: {}", e))?;
        let status = res.status();
        if !status.is_success() {
            let text = res.text().await.unwrap_or_default();
            return Err(format!("openai tool chat returned {}: {}", status, text).into());
        }
        let body: ChatCompletionResponse = res
            .json()
            .await
            .map_err(|e| format!("failed to parse openai tool response: {}", e))?;
        body.choices
            .into_iter()
            .next()
            .map(|c| c.message.content)
            .ok_or_else(|| "openai response contained no choices".into())
    }
}
