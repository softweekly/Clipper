use super::{build_tool_call_prompt, AiProvider};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::error::Error;

#[derive(Debug, Serialize, Deserialize)]
struct OllamaRequest {
    model: String,
    prompt: String,
    stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    format: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct OllamaResponse {
    response: String,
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
}

#[async_trait]
impl AiProvider for OllamaProvider {
    async fn chat(
        &self,
        model: &str,
        prompt: &str,
    ) -> Result<String, Box<dyn Error + Send + Sync>> {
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
            .await
            .map_err(|e| format!("ollama chat failed: {}", e))?;
        let status = res.status();
        if !status.is_success() {
            let text = res.text().await.unwrap_or_default();
            return Err(format!("ollama chat returned {}: {}", status, text).into());
        }
        let body: OllamaResponse = res
            .json()
            .await
            .map_err(|e| format!("failed to parse ollama chat response: {}", e))?;
        Ok(body.response)
    }

    async fn chat_with_tools(
        &self,
        model: &str,
        prompt: &str,
        project_context: &str,
    ) -> Result<String, Box<dyn Error + Send + Sync>> {
        let url = format!("{}/api/generate", self.base_url);
        let full_prompt = build_tool_call_prompt(prompt, project_context);
        let request = OllamaRequest {
            model: model.to_string(),
            prompt: full_prompt,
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
        let body: OllamaResponse = res
            .json()
            .await
            .map_err(|e| format!("failed to parse ollama tool response: {}", e))?;
        Ok(body.response)
    }
}
