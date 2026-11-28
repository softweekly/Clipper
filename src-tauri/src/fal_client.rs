use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::error::Error;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const FAL_QUEUE_BASE: &str = "https://queue.fal.run";
/// Topaz's video upscaler. Model ids stay free text (see `falModels.ts`), so this
/// is only the default suggestion.
pub const DEFAULT_UPSCALE_MODEL: &str = "fal-ai/topaz/upscale/video";
const CREDENTIAL_SERVICE: &str = "clipper";
const CREDENTIAL_USER: &str = "fal_api_key";

pub type ProgressCallback = Box<dyn Fn(&str) + Send>;

pub struct FalClient {
    pub client: reqwest::Client,
    pub api_key: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FalGenerationOptions {
    pub prompt: String,
    pub mode: FalMode,
    pub image_path: Option<String>,
    pub video_path: Option<String>,
    pub duration: Option<f64>,
    pub aspect_ratio: Option<String>,
    pub seed: Option<u32>,
    pub enhance_prompt: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FalMode {
    TextToVideo,
    ImageToVideo,
    VideoToVideo,
}

impl FalMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            FalMode::TextToVideo => "text-to-video",
            FalMode::ImageToVideo => "image-to-video",
            FalMode::VideoToVideo => "video-to-video",
        }
    }
}

#[derive(Debug, Deserialize)]
struct QueueSubmitResponse {
    #[serde(default)]
    request_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct QueueStatusResponse {
    #[serde(default)]
    status: String,
}

#[derive(Debug, Deserialize)]
struct FalResult {
    #[serde(default)]
    video: Option<FalMedia>,
    #[serde(default)]
    image: Option<FalMedia>,
}

#[derive(Debug, Deserialize)]
struct FalMedia {
    #[serde(default)]
    url: Option<String>,
}

impl FalClient {
    pub fn new(api_key: String, model: String) -> Self {
        Self {
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(120))
                .build()
                .unwrap_or_default(),
            api_key,
            model,
        }
    }

    pub fn from_keyring(model: String) -> Result<Self, Box<dyn Error + Send + Sync>> {
        let api_key = get_fal_api_key()?;
        Ok(Self::new(api_key, model))
    }

    pub async fn generate_video(
        &self,
        options: &FalGenerationOptions,
        output_path: &Path,
        progress: Option<ProgressCallback>,
    ) -> Result<PathBuf, Box<dyn Error + Send + Sync>> {
        let mut body = serde_json::Map::new();
        body.insert("prompt".to_string(), serde_json::Value::String(options.prompt.clone()));

        if let Some(d) = options.duration {
            body.insert("duration".to_string(), serde_json::Value::from(d));
        }
        if let Some(ref ar) = options.aspect_ratio {
            body.insert("aspect_ratio".to_string(), serde_json::Value::String(ar.clone()));
        }
        if let Some(seed) = options.seed {
            body.insert("seed".to_string(), serde_json::Value::from(seed));
        }

        if options.mode == FalMode::ImageToVideo {
            let image_url = match &options.image_path {
                Some(path) => Self::image_to_data_url(Path::new(path))?,
                None => return Err("image_path is required for image-to-video".into()),
            };
            body.insert("image_url".to_string(), serde_json::Value::String(image_url));
        } else if options.mode == FalMode::VideoToVideo {
            let video_url = match &options.video_path {
                Some(path) => Self::video_to_data_url(Path::new(path))?,
                None => return Err("video_path is required for video-to-video".into()),
            };
            body.insert("video_url".to_string(), serde_json::Value::String(video_url));
        }

        self.run_queue(&self.model, &body, output_path, progress)
            .await
    }

    /// Submit a job to fal's queue, wait for it, and download the resulting
    /// media to `output_path`. Shared by generation and upscaling.
    ///
    /// `progress` is taken by value: a borrowed `&Box<dyn Fn>` is not `Sync`, so
    /// holding one across an await would make the caller's Tauri future
    /// non-`Send`.
    async fn run_queue(
        &self,
        model: &str,
        body: &serde_json::Map<String, serde_json::Value>,
        output_path: &Path,
        progress: Option<ProgressCallback>,
    ) -> Result<PathBuf, Box<dyn Error + Send + Sync>> {
        let url = format!("{}/{}", FAL_QUEUE_BASE, model);
        let submit_response = self
            .client
            .post(&url)
            .header("Authorization", format!("Key {}", self.api_key))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("fal submit failed: {}", e))?;

        let submit_status = submit_response.status();
        if !submit_status.is_success() {
            let text = submit_response.text().await.unwrap_or_default();
            return Err(format!("fal submit returned {}: {}", submit_status, text).into());
        }

        let submit: QueueSubmitResponse = submit_response
            .json()
            .await
            .map_err(|e| format!("failed to parse fal submit response: {}", e))?;

        let request_id = submit
            .request_id
            .ok_or("fal submit response missing request_id")?;

        if let Some(p) = progress.as_ref() {
            p("Queued on fal.ai");
        }

        let result_url = format!("{}/requests/{}", FAL_QUEUE_BASE, request_id);
        let status_url = format!("{}/status", result_url);

        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;

            let status: QueueStatusResponse = self
                .client
                .get(&status_url)
                .header("Authorization", format!("Key {}", self.api_key))
                .send()
                .await
                .map_err(|e| format!("fal status poll failed: {}", e))?
                .json()
                .await
                .map_err(|e| format!("failed to parse fal status: {}", e))?;

            if let Some(p) = progress.as_ref() {
                p(&format!("Status: {}", status.status));
            }

            match status.status.as_str() {
                "COMPLETED" => break,
                "FAILED" => return Err("fal generation failed".into()),
                _ => continue,
            }
        }

        let result: FalResult = self
            .client
            .get(&result_url)
            .header("Authorization", format!("Key {}", self.api_key))
            .send()
            .await
            .map_err(|e| format!("fal result fetch failed: {}", e))?
            .json()
            .await
            .map_err(|e| format!("failed to parse fal result: {}", e))?;

        let media_url = result
            .video
            .and_then(|v| v.url)
            .or_else(|| result.image.and_then(|i| i.url))
            .ok_or("fal result did not contain a video or image URL")?;

        if let Some(p) = progress.as_ref() {
            p("Downloading result");
        }

        let bytes = self
            .client
            .get(&media_url)
            .send()
            .await
            .map_err(|e| format!("failed to download fal result: {}", e))?
            .bytes()
            .await
            .map_err(|e| format!("failed to read fal result bytes: {}", e))?;

        std::fs::create_dir_all(output_path.parent().unwrap_or(Path::new(".")))?;
        std::fs::write(output_path, bytes)?;

        Ok(output_path.to_path_buf())
    }

    /// Neural video upscale through fal (Topaz by default).
    ///
    /// The model id is free text, so any upscale endpoint on fal can be used —
    /// `upscale_body` only sends the fields those models share.
    pub async fn upscale_video(
        &self,
        input: &Path,
        output_path: &Path,
        scale_factor: f64,
        progress: Option<ProgressCallback>,
    ) -> Result<PathBuf, Box<dyn Error + Send + Sync>> {
        // These endpoints take `video_url`; posting a still would fail deep
        // inside fal with an opaque error. Fail here with something actionable.
        if crate::media_engine::is_still_image(input) {
            return Err(
                "neural upscaling handles video only; use the local engine for stills".into(),
            );
        }
        let video_url = Self::video_to_data_url(input)?;
        let body = Self::upscale_body(&video_url, scale_factor);
        self.run_queue(&self.model, &body, output_path, progress)
            .await
    }

    /// Request body for an upscale model, as a pure function so it can be tested.
    ///
    /// Topaz accepts 1×–8×; the value is clamped and rounded so a fractional
    /// factor from the UI does not produce float noise in the request.
    pub fn upscale_body(
        video_url: &str,
        scale_factor: f64,
    ) -> serde_json::Map<String, serde_json::Value> {
        let factor = if scale_factor.is_finite() {
            ((scale_factor.clamp(1.0, 8.0) * 100.0).round()) / 100.0
        } else {
            2.0
        };
        let mut body = serde_json::Map::new();
        body.insert(
            "video_url".to_string(),
            serde_json::Value::String(video_url.to_string()),
        );
        body.insert("upscale_factor".to_string(), serde_json::Value::from(factor));
        body
    }

    fn image_to_data_url(path: &Path) -> Result<String, Box<dyn Error + Send + Sync>> {
        let bytes = std::fs::read(path)?;
        let mime = match path.extension().and_then(|e| e.to_str()) {
            Some("png") => "image/png",
            Some("jpg") | Some("jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            _ => "application/octet-stream",
        };
        let encoded = BASE64_STANDARD.encode(&bytes);
        Ok(format!("data:{};base64,{}", mime, encoded))
    }

    fn video_to_data_url(path: &Path) -> Result<String, Box<dyn Error + Send + Sync>> {
        let bytes = std::fs::read(path)?;
        let mime = match path.extension().and_then(|e| e.to_str()) {
            Some("mp4") => "video/mp4",
            Some("webm") => "video/webm",
            _ => "video/mp4",
        };
        let encoded = BASE64_STANDARD.encode(&bytes);
        Ok(format!("data:{};base64,{}", mime, encoded))
    }
}

pub fn get_fal_api_key() -> Result<String, Box<dyn Error + Send + Sync>> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(CREDENTIAL_SERVICE, CREDENTIAL_USER)?;
        match entry.get_password() {
            Ok(key) => Ok(key),
            Err(keyring::Error::NoEntry) => Err("fal API key not configured".into()),
            Err(e) => Err(format!("failed to read fal API key: {}", e).into()),
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("secure credential storage is not supported on this platform".into())
    }
}

pub fn set_fal_api_key(key: &str) -> Result<(), Box<dyn Error + Send + Sync>> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(CREDENTIAL_SERVICE, CREDENTIAL_USER)?;
        entry.set_password(key)?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("secure credential storage is not supported on this platform".into())
    }
}

pub fn delete_fal_api_key() -> Result<(), Box<dyn Error + Send + Sync>> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(CREDENTIAL_SERVICE, CREDENTIAL_USER)?;
        entry.delete_password()?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("secure credential storage is not supported on this platform".into())
    }
}

const AI_PROVIDER_USER: &str = "ai_provider_api_key";

pub fn get_ai_provider_api_key() -> Result<String, Box<dyn Error + Send + Sync>> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(CREDENTIAL_SERVICE, AI_PROVIDER_USER)?;
        match entry.get_password() {
            Ok(key) => Ok(key),
            Err(keyring::Error::NoEntry) => Err("AI provider API key not configured".into()),
            Err(e) => Err(format!("failed to read AI provider API key: {}", e).into()),
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("secure credential storage is not supported on this platform".into())
    }
}

pub fn set_ai_provider_api_key(key: &str) -> Result<(), Box<dyn Error + Send + Sync>> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(CREDENTIAL_SERVICE, AI_PROVIDER_USER)?;
        entry.set_password(key)?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("secure credential storage is not supported on this platform".into())
    }
}

pub fn delete_ai_provider_api_key() -> Result<(), Box<dyn Error + Send + Sync>> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    {
        let entry = keyring::Entry::new(CREDENTIAL_SERVICE, AI_PROVIDER_USER)?;
        entry.delete_password()?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        Err("secure credential storage is not supported on this platform".into())
    }
}

pub fn default_fal_models() -> Vec<(String, String)> {
    vec![
        ("alibaba/wan-3.0/reference-to-video".to_string(), "Wan 3.0 (Ref-to-Video)".to_string()),
        ("fal-ai/luma-dream-machine".to_string(), "Luma Dream Machine".to_string()),
        ("fal-ai/kling-video/v1/standard".to_string(), "Kling Standard".to_string()),
        ("fal-ai/minimax/video-01".to_string(), "MiniMax Video-01".to_string()),
        ("fal-ai/mochi-1".to_string(), "Mochi 1".to_string()),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_models_are_non_empty() {
        let models = default_fal_models();
        assert!(!models.is_empty());
        for (id, name) in &models {
            assert!(!id.is_empty());
            assert!(!name.is_empty());
        }
    }

    #[test]
    fn upscale_body_sends_the_video_and_factor() {
        let body = FalClient::upscale_body("data:video/mp4;base64,AAAA", 2.0);
        assert_eq!(
            body.get("video_url").and_then(|v| v.as_str()),
            Some("data:video/mp4;base64,AAAA")
        );
        assert_eq!(
            body.get("upscale_factor").and_then(|v| v.as_f64()),
            Some(2.0)
        );
    }

    #[test]
    fn upscale_body_clamps_and_rounds_the_factor() {
        let low = FalClient::upscale_body("u", 0.2);
        assert_eq!(low.get("upscale_factor").and_then(|v| v.as_f64()), Some(1.0));

        let high = FalClient::upscale_body("u", 99.0);
        assert_eq!(high.get("upscale_factor").and_then(|v| v.as_f64()), Some(8.0));

        // Float noise from the UI must not reach the request.
        let noisy = FalClient::upscale_body("u", 1.5000000000000002);
        assert_eq!(noisy.get("upscale_factor").and_then(|v| v.as_f64()), Some(1.5));

        let nan = FalClient::upscale_body("u", f64::NAN);
        assert_eq!(nan.get("upscale_factor").and_then(|v| v.as_f64()), Some(2.0));
    }

    #[test]
    fn default_upscale_model_is_a_fal_id() {
        assert!(DEFAULT_UPSCALE_MODEL.contains('/'));
        assert!(!DEFAULT_UPSCALE_MODEL.starts_with('/'));
    }

    #[tokio::test]
    async fn neural_upscale_refuses_still_images_before_any_request() {
        // A fake key is fine: the guard returns before the queue is contacted and
        // the file is never opened, so this test works offline.
        let client = FalClient::new(
            "not-a-real-key".to_string(),
            DEFAULT_UPSCALE_MODEL.to_string(),
        );
        let error = client
            .upscale_video(Path::new("still.png"), Path::new("out.mp4"), 2.0, None)
            .await
            .unwrap_err()
            .to_string();
        assert!(error.contains("video only"), "unexpected error: {error}");
    }

    #[test]
    fn image_to_data_url_produces_base64_data_uri() -> Result<(), Box<dyn Error + Send + Sync>> {
        let dir = std::env::temp_dir().join(format!("clipper-fal-test-{}", uuid()));
        std::fs::create_dir_all(&dir)?;
        let path = dir.join("pixel.png");
        // Minimal 1x1 PNG
        let png: Vec<u8> = vec![
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
            0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90,
            0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8,
            0x0f, 0x00, 0x00, 0x01, 0x01, 0x00, 0x05, 0x18, 0xd8, 0x4d, 0x00, 0x00, 0x00, 0x00, 0x49,
            0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
        ];
        std::fs::write(&path, &png)?;
        let uri = FalClient::image_to_data_url(&path)?;
        assert!(uri.starts_with("data:image/png;base64,"));
        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    fn uuid() -> String {
        use rand::RngCore;
        let mut bytes = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut bytes);
        format!(
            "{:08x}-{:04x}-{:04x}-{:04x}-{:012x}",
            u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
            u16::from_le_bytes([bytes[4], bytes[5]]),
            u16::from_le_bytes([bytes[6], bytes[7]]),
            u16::from_le_bytes([bytes[8], bytes[9]]),
            u64::from_le_bytes([
                bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15], 0, 0,
            ]) & 0x0000_ffff_ffff_ffff
        )
    }
}
