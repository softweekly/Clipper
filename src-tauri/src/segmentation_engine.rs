use serde::{Deserialize, Serialize};
use std::error::Error;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SegmentationModel {
    pub name: String,
    pub url: String,
    pub input_size: (u32, u32),
}

impl Default for SegmentationModel {
    fn default() -> Self {
        Self {
            name: "mediapipe_selfie_segmentation.onnx".to_string(),
            url: "https://example.com/models/mediapipe_selfie_segmentation.onnx".to_string(),
            input_size: (256, 256),
        }
    }
}

pub struct SegmentationEngine;

type BoxError = Box<dyn Error + Send + Sync>;

impl SegmentationEngine {
    fn models_dir() -> Result<PathBuf, BoxError> {
        let dir = dirs::data_local_dir()
            .ok_or("Could not determine local data dir")?
            .join("clipper")
            .join("models");
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    pub async fn ensure_model(model: &SegmentationModel) -> Result<PathBuf, BoxError> {
        let dir = Self::models_dir()?;
        let path = dir.join(&model.name);
        if path.exists() {
            return Ok(path);
        }

        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(300))
            .build()?;
        let mut response = client.get(&model.url).send().await?;
        if !response.status().is_success() {
            return Err(format!("Failed to download segmentation model: {}", response.status()).into());
        }

        let mut file = std::fs::File::create(&path)?;
        while let Some(chunk) = response.chunk().await? {
            std::io::copy(&mut chunk.as_ref(), &mut file)?;
        }
        Ok(path)
    }

    /// Segment the human subject from the input video and write a transparent output.
    /// This implementation uses a green-screen chroma key as a robust fallback while
    /// keeping the ONNX / MediaPipe model download path for future integration.
    pub async fn segment_human(
        input: &Path,
        output: &Path,
        _model: Option<SegmentationModel>,
    ) -> Result<(), BoxError> {
        // TODO: when a real ONNX MediaPipe segmentation model URL is configured,
        // run per-frame inference here and alpha-composite the subject over transparency.
        Self::chroma_key_fallback(input, output)
    }

    fn chroma_key_fallback(input: &Path, output: &Path) -> Result<(), BoxError> {
        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-i",
                input.to_str().ok_or("Invalid input path")?,
                "-vf",
                "colorkey=0x00FF00:0.3:0.1,format=yuva420p",
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-crf",
                "18",
                "-c:a",
                "copy",
                output.to_str().ok_or("Invalid output path")?,
            ])
            .status()?;

        if !status.success() {
            return Err("Chroma key fallback failed".into());
        }
        Ok(())
    }
}
