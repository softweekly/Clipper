use serde::{Deserialize, Serialize};
use std::error::Error;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

type BoxError = Box<dyn Error + Send + Sync>;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TranscriptionSegment {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ModelInfo {
    pub name: String,
    pub url: String,
    pub md5: Option<String>,
}

impl ModelInfo {
    pub fn whisper_tiny() -> Self {
        Self {
            name: "ggml-tiny.bin".to_string(),
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin"
                .to_string(),
            md5: Some("bd319485dd209f3af9c0a9b4e753f3b4".to_string()),
        }
    }
}

pub struct AiEngine {
    cancel_flag: Arc<AtomicBool>,
}

impl Default for AiEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl AiEngine {
    pub fn new() -> Self {
        Self {
            cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn cancel(&self) {
        self.cancel_flag.store(true, Ordering::Relaxed);
    }

    fn models_dir() -> Result<PathBuf, BoxError> {
        let dir = dirs::data_local_dir()
            .ok_or("Could not determine local data dir")?
            .join("clipper")
            .join("models");
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    pub fn cache_dir() -> Result<PathBuf, BoxError> {
        let dir = dirs::cache_dir()
            .ok_or("Could not determine cache dir")?
            .join("clipper");
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    pub async fn ensure_model(model: &ModelInfo) -> Result<PathBuf, BoxError> {
        let models_dir = Self::models_dir()?;
        let model_path = models_dir.join(&model.name);

        if model_path.exists() {
            if let Some(expected_md5) = &model.md5 {
                let actual = Self::md5_file(&model_path)?;
                if actual.eq_ignore_ascii_case(expected_md5) {
                    return Ok(model_path);
                }
            } else {
                return Ok(model_path);
            }
        }

        let client = reqwest::Client::new();
        let mut response = client.get(&model.url).send().await?;
        if !response.status().is_success() {
            return Err(format!("Failed to download model: {}", response.status()).into());
        }

        let mut file = std::fs::File::create(&model_path)?;
        while let Some(chunk) = response.chunk().await? {
            if chunk.is_empty() {
                continue;
            }
            std::io::copy(&mut chunk.as_ref(), &mut file)?;
        }

        if let Some(expected_md5) = &model.md5 {
            let actual = Self::md5_file(&model_path)?;
            if !actual.eq_ignore_ascii_case(expected_md5) {
                return Err("Downloaded model checksum mismatch".into());
            }
        }

        Ok(model_path)
    }

    fn md5_file(path: &Path) -> Result<String, BoxError> {
        use md5::Context;
        let mut file = std::fs::File::open(path)?;
        let mut ctx = Context::new();
        let mut buf = [0u8; 8192];
        loop {
            let n = std::io::Read::read(&mut file, &mut buf)?;
            if n == 0 {
                break;
            }
            ctx.consume(&buf[..n]);
        }
        Ok(hex::encode(ctx.compute().0))
    }

    fn extract_audio(input: &Path, output: &Path) -> Result<(), BoxError> {
        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-i",
                input.to_str().ok_or("Invalid input path")?,
                "-ar",
                "16000",
                "-ac",
                "1",
                "-c:a",
                "pcm_s16le",
                output.to_str().ok_or("Invalid output path")?,
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()?;

        if !status.success() {
            return Err("ffmpeg audio extraction failed".into());
        }
        Ok(())
    }

    /// Discover a usable Whisper binary in PATH or the Clipper cache dir.
    pub fn discover_whisper_binary() -> Option<PathBuf> {
        let candidates = ["whisper-cli", "whisper-main", "whisper.exe", "whisper"];
        let cache = Self::cache_dir().ok()?;
        let search_dirs: Vec<PathBuf> =
            std::env::split_paths(&std::env::var("PATH").unwrap_or_default())
                .chain(std::iter::once(cache))
                .collect();

        for dir in search_dirs {
            for name in candidates {
                let path = dir.join(name);
                if path.exists() {
                    return Some(path);
                }
                #[cfg(windows)]
                {
                    let with_exe = dir.join(format!("{}.exe", name));
                    if with_exe.exists() {
                        return Some(with_exe);
                    }
                }
            }
        }
        None
    }

    pub async fn transcribe(path: &Path) -> Result<Vec<TranscriptionSegment>, BoxError> {
        let engine = Self::new();
        engine.transcribe_with_cancel(path).await
    }

    pub async fn transcribe_with_cancel(
        &self,
        path: &Path,
    ) -> Result<Vec<TranscriptionSegment>, BoxError> {
        let binary = Self::discover_whisper_binary()
            .ok_or("Whisper binary not found. Install whisper.cpp CLI and add it to PATH, or place it in the Clipper cache directory.")?;

        let model = ModelInfo::whisper_tiny();
        let model_path = Self::ensure_model(&model).await?;

        let temp_dir = std::env::temp_dir().join(format!("clipper-whisper-{}", uuid()));
        std::fs::create_dir_all(&temp_dir)?;
        let wav_path = temp_dir.join("audio.wav");
        let json_path = temp_dir.join("audio.wav.json");

        let input = path.to_path_buf();
        let wav = wav_path.clone();
        let json = json_path.clone();
        let cancel = self.cancel_flag.clone();
        let bin = binary.clone();
        let model = model_path.clone();
        let segments =
            tokio::task::spawn_blocking(move || -> Result<Vec<TranscriptionSegment>, BoxError> {
                Self::extract_audio(&input, &wav)?;
                if cancel.load(Ordering::Relaxed) {
                    return Err("Cancelled".into());
                }
                Self::run_whisper_cli(&bin, &model, &wav, &json, &cancel)
            })
            .await
            .map_err(|e| format!("Whisper task failed: {}", e))?;

        let _ = std::fs::remove_dir_all(&temp_dir);
        segments
    }

    fn run_whisper_cli(
        binary: &Path,
        model_path: &Path,
        wav_path: &Path,
        json_path: &Path,
        cancel: &AtomicBool,
    ) -> Result<Vec<TranscriptionSegment>, BoxError> {
        let output = Command::new(binary)
            .args([
                "-m",
                model_path.to_str().ok_or("Invalid model path")?,
                "-f",
                wav_path.to_str().ok_or("Invalid wav path")?,
                "--output-json",
                "--language",
                "en",
                "--no-timestamps",
                "0",
            ])
            .output()
            .map_err(|e| format!("Failed to run Whisper binary: {}", e))?;

        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).to_string().into());
        }

        if cancel.load(Ordering::Relaxed) {
            return Err("Cancelled".into());
        }

        let json_text = std::fs::read_to_string(json_path)
            .map_err(|e| format!("Whisper output JSON not found: {}", e))?;
        let parsed: serde_json::Value = serde_json::from_str(&json_text)
            .map_err(|e| format!("Failed to parse Whisper output: {}", e))?;

        let mut segments = Vec::new();
        if let Some(results) = parsed["transcription"].as_array() {
            for entry in results {
                let start = entry["offsets"]["from"].as_f64().unwrap_or(0.0) / 1000.0;
                let end = entry["offsets"]["to"].as_f64().unwrap_or(0.0) / 1000.0;
                let text = entry["text"].as_str().unwrap_or("").trim().to_string();
                if !text.is_empty() {
                    segments.push(TranscriptionSegment { start, end, text });
                }
            }
        }

        Ok(segments)
    }

    pub async fn segment_human(path: &Path) -> Result<(), BoxError> {
        // Skeleton for ONNX background removal via MediaPipe
        println!("Segmenting human in file: {:?}", path);
        Ok(())
    }
}

fn uuid() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    format!(
        "{:08x}-{:04x}-{:04x}-{:04x}-{:12x}",
        u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
        u16::from_le_bytes([bytes[4], bytes[5]]),
        u16::from_le_bytes([bytes[6], bytes[7]]),
        u16::from_le_bytes([bytes[8], bytes[9]]),
        u64::from_le_bytes([
            bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15], 0, 0,
        ]) & 0x0000_ffff_ffff_ffff
    )
}
