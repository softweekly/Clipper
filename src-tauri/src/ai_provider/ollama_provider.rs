use super::{build_tool_call_prompt, AiProvider, Message, MessageContent};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::error::Error;
use std::fs;
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};

#[derive(Debug, Serialize, Deserialize)]
struct OllamaChatRequest {
    model: String,
    messages: Vec<OllamaMessage>,
    stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    format: Option<Value>,
}

#[derive(Debug, Serialize, Deserialize)]
struct OllamaMessage {
    role: String,
    content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    images: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct OllamaChatResponse {
    message: OllamaMessageResponse,
}

#[derive(Debug, Deserialize)]
struct OllamaMessageResponse {
    content: String,
}

pub struct OllamaProvider {
    client: reqwest::Client,
    base_url: String,
}

impl OllamaProvider {
    pub fn new(base_url: String) -> Self {
        Self {
            client: reqwest::Client::new(),
            base_url,
        }
    }

    fn map_message(&self, msg: &Message) -> OllamaMessage {
        let mut text_parts = Vec::new();
        let mut images = Vec::new();

        for part in &msg.content {
            match part {
                MessageContent::Text(text) => text_parts.push(text.clone()),
                MessageContent::Image { path, .. } => {
                    let bytes = fs::read(path).unwrap_or_default();
                    images.push(BASE64_STANDARD.encode(&bytes));
                }
            }
        }

        OllamaMessage {
            role: msg.role.clone(),
            content: text_parts.join(" "),
            images: if images.is_empty() { None } else { Some(images) },
        }
    }
}

#[async_trait]
impl AiProvider for OllamaProvider {
    async fn chat(
        &self,
        model: &str,
        messages: Vec<Message>,
    ) -> Result<String, Box<dyn Error + Send + Sync>> {
        let url = format!("{}/api/chat", self.base_url);
        let request = OllamaChatRequest {
            model: model.to_string(),
            messages: messages.iter().map(|m| self.map_message(m)).collect(),
            stream: false,
            format: None,
        };
        let res = self
            .client
            .post(url)
            .json(&request)
            .send()
            .await
            .map_err(|e| format!("ollama chat failed: {}", e))?;
        let status = res.status();
        if !status.is_success() {
            let text = res.text().await.unwrap_or_default();
            return Err(format!("ollama chat returned {}: {}", status, text).into());
        }
        let body: OllamaChatResponse = res
            .json()
            .await
            .map_err(|e| format!("failed to parse ollama chat response: {}", e))?;
        Ok(body.message.content)
    }

    async fn chat_with_tools(
        &self,
        model: &str,
        messages: Vec<Message>,
        project_context: &str,
        lessons: &[crate::lesson_manager::Lesson],
    ) -> Result<String, Box<dyn Error + Send + Sync>> {
        let url = format!("{}/api/chat", self.base_url);
        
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
            
            last_msg.content = vec![MessageContent::Text(full_prompt)];
        }

        let request = OllamaChatRequest {
            model: model.to_string(),
            messages: final_messages.iter().map(|m| self.map_message(m)).collect(),
            stream: false,
            format: Some(super::tool_response_schema()),
        };
        let res = self
            .client
            .post(url)
            .json(&request)
            .send()
            .await
            .map_err(|e| format!("ollama tool chat failed: {}", e))?;
        let status = res.status();
        if !status.is_success() {
            let text = res.text().await.unwrap_or_default();
            return Err(format!("ollama tool chat returned {}: {}", status, text).into());
        }
        let body: OllamaChatResponse = res
            .json()
            .await
            .map_err(|e| format!("failed to parse ollama chat response: {}", e))?;
        Ok(body.message.content)
    }
}
