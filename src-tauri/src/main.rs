// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use app::ai_engine::{AiEngine, ModelInfo, TranscriptionSegment};
use app::ai_provider::{provider_from_config, AiProvider, ProviderConfig};
use app::fal_client::{
    default_fal_models, delete_ai_provider_api_key as delete_ai_provider_key,
    delete_fal_api_key, get_ai_provider_api_key as get_ai_provider_key, get_fal_api_key,
    set_ai_provider_api_key as set_ai_provider_key, set_fal_api_key, FalClient,
    FalGenerationOptions, FalMode,
};
use app::elevenlabs_client::{
    self as elevenlabs, GeneratedVoiceover, Voice, VoiceSettings,
};
use app::mcp_bridge::McpBridge;
use app::ollama_client;
use app::mcp_commands;
use app::media_engine::{
    AppDirs, AudioMixClip, CaptionSegment, MediaEngine, PoolEntry, RenderSegment,
};
use app::media_engine::{RecordingDevices, RecordingRequest};
use app::project_manager::ProjectManager;
use app::segmentation_engine::{SegmentationEngine, SegmentationMethod, SegmentationModel};
use app::sticker_engine::{StickerEntry, StickerSpec};
use serde_json::Value;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{command, Emitter, Manager, State, Window};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExportSettings {
    output_path: String,
    width: u32,
    height: u32,
    fps: u32,
    codec: Option<String>,
    bitrate: Option<String>,
    /// Audio-only clips (music, voiceover) mixed into the export.
    #[serde(default)]
    audio_tracks: Vec<AudioMixClip>,
}

/// Managed state for the active AI provider. The frontend can update the
/// provider configuration at runtime, and subsequent calls build the correct
/// backend implementation on demand.
struct AiProviderState {
    config: std::sync::Mutex<ProviderConfig>,
}

impl AiProviderState {
    fn new(config: ProviderConfig) -> Self {
        Self {
            config: std::sync::Mutex::new(config),
        }
    }

    fn provider(&self) -> Box<dyn AiProvider> {
        let config = self.config.lock().unwrap_or_else(|e| e.into_inner()).clone();
        provider_from_config(config)
    }

    fn update(&self, config: ProviderConfig) {
        let mut guard = self.config.lock().unwrap_or_else(|e| e.into_inner());
        *guard = config;
    }

    fn current_config(&self) -> ProviderConfig {
        self.config.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

#[command]
async fn get_ai_provider_config(
    state: State<'_, AiProviderState>,
) -> Result<ProviderConfig, String> {
    Ok(state.current_config())
}

#[command]
async fn set_ai_provider_config(
    config: ProviderConfig,
    state: State<'_, AiProviderState>,
) -> Result<(), String> {
    state.update(config);
    Ok(())
}

#[command]
async fn store_ai_provider_api_key(key: String) -> Result<(), String> {
    set_ai_provider_key(&key).map_err(|e| e.to_string())
}

#[command]
async fn get_ai_provider_api_key_command() -> Result<Option<String>, String> {
    match get_ai_provider_key() {
        Ok(key) => Ok(Some(key)),
        Err(e) if e.to_string().contains("not configured") => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
async fn delete_ai_provider_api_key_command() -> Result<(), String> {
    delete_ai_provider_key().map_err(|e| e.to_string())
}

#[command]
async fn get_media_metadata(path: String) -> Result<Value, String> {
    MediaEngine::get_metadata(Path::new(&path)).map_err(|e| e.to_string())
}

#[command]
async fn trim_media(
    input_path: String,
    output_path: String,
    start: f64,
    duration: f64,
) -> Result<(), String> {
    MediaEngine::trim_clip(
        Path::new(&input_path),
        Path::new(&output_path),
        start,
        duration,
    )
    .map_err(|e| e.to_string())
}

#[command]
async fn export_timeline(
    segments: Vec<RenderSegment>,
    settings: ExportSettings,
    captions: Vec<CaptionSegment>,
    window: Window,
    state: State<'_, Arc<AtomicBool>>,
) -> Result<(), String> {
    state.store(false, Ordering::SeqCst);
    let cancel = Arc::clone(&state);
    let progress_window = window.clone();

    tokio::task::spawn_blocking(move || {
        let progress = Some(Box::new(move |current: usize, total: usize| {
            let payload = serde_json::json!({
                "type": "progress",
                "current": current,
                "total": total,
            });
            let _ = progress_window.emit("export-progress", payload);
        }) as Box<dyn Fn(usize, usize) + Send>);

        MediaEngine::render_timeline(
            &segments,
            Path::new(&settings.output_path),
            (settings.width, settings.height),
            settings.fps,
            &captions,
            &settings.audio_tracks,
            settings.codec.as_deref(),
            settings.bitrate.as_deref(),
            Some(cancel),
            progress,
        )
    })
    .await
    .map_err(|e| format!("render task failed: {}", e))?
    .map_err(|e| e.to_string())
}

#[command]
async fn cancel_export(state: State<'_, Arc<AtomicBool>>) -> Result<(), String> {
    state.store(true, Ordering::SeqCst);
    Ok(())
}

#[command]
async fn sync_mcp_state(state: String, bridge: State<'_, McpBridge>) -> Result<(), String> {
    bridge.sync_state(&state).await
}

#[command]
async fn mcp_action_response(
    id: u64,
    result: Value,
    bridge: State<'_, McpBridge>,
) -> Result<(), String> {
    bridge.action_response(id, result).await;
    Ok(())
}

#[command]
async fn extract_thumbnails(
    input_path: String,
    output_dir: String,
    duration: f64,
    count: usize,
) -> Result<Vec<String>, String> {
    // Relative output dirs are redirected into the app cache so thumbnails never
    // land in the working directory (or the repository).
    let output_dir = app::media_engine::resolve_scratch_dir(&output_dir)?;
    let paths = MediaEngine::extract_filmstrip(
        Path::new(&input_path),
        &output_dir,
        duration,
        count,
    )
    .map_err(|e| e.to_string())?;

    Ok(paths
        .into_iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect())
}

#[command]
async fn generate_captions(path: String) -> Result<Vec<TranscriptionSegment>, String> {
    AiEngine::transcribe(Path::new(&path))
        .await
        .map_err(|e| e.to_string())
}

#[command]
async fn extract_waveform(input_path: String, sample_count: usize) -> Result<Vec<f32>, String> {
    // Cached on disk: decoding a long 4K source to PCM is expensive.
    MediaEngine::cached_waveform(Path::new(&input_path), sample_count).map_err(|e| e.to_string())
}

/// Extract (or reuse) filmstrip thumbnails for a source file.
#[command]
async fn get_cached_thumbnails(
    input_path: String,
    duration: f64,
    count: usize,
) -> Result<Vec<String>, String> {
    let paths = MediaEngine::cached_filmstrip(Path::new(&input_path), duration, count)
        .map_err(|e| e.to_string())?;
    Ok(paths
        .into_iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect())
}

/// Build (or reuse) a lightweight audio track for a video source.
#[command]
async fn ensure_audio_proxy(input_path: String) -> Result<String, String> {
    MediaEngine::ensure_audio_proxy(Path::new(&input_path))
        .map(|p| p.to_string_lossy().to_string())
        .map_err(|e| e.to_string())
}

#[command]
async fn generate_proxy(
    input_path: String,
    output_path: String,
    target_height: u32,
) -> Result<(), String> {
    MediaEngine::generate_proxy(
        Path::new(&input_path),
        Path::new(&output_path),
        target_height,
    )
    .map_err(|e| e.to_string())
}

#[command]
async fn detect_hw_encoders() -> Result<Vec<String>, String> {
    Ok(MediaEngine::detect_hw_encoders())
}

#[command]
async fn remove_background(input_path: String, output_path: String) -> Result<SegmentationMethod, String> {
    SegmentationEngine::segment_human(
        Path::new(&input_path),
        Path::new(&output_path),
        Some(SegmentationModel::default()),
    )
    .await
    .map_err(|e| e.to_string())
}

#[command]
async fn download_model(name: String) -> Result<String, String> {
    match name.as_str() {
        "whisper" => {
            let path = AiEngine::ensure_model(&ModelInfo::whisper_tiny())
                .await
                .map_err(|e| e.to_string())?;
            Ok(path.to_string_lossy().to_string())
        }
        "segmentation" => {
            let path = SegmentationEngine::ensure_model(&SegmentationModel::default())
                .await
                .map_err(|e| e.to_string())?;
            Ok(path.to_string_lossy().to_string())
        }
        _ => Err(format!("Unknown model: {}", name)),
    }
}

// ---------------------------------------------------------------------------
// ElevenLabs voiceovers
// ---------------------------------------------------------------------------

#[command]
async fn store_elevenlabs_api_key(key: String) -> Result<(), String> {
    elevenlabs::set_api_key(&key).map_err(|e| e.to_string())
}

#[command]
async fn get_elevenlabs_api_key_command() -> Result<Option<String>, String> {
    match elevenlabs::get_api_key() {
        Ok(key) => Ok(Some(key)),
        Err(e) if e.to_string().contains("not configured") => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
async fn delete_elevenlabs_api_key_command() -> Result<(), String> {
    elevenlabs::delete_api_key().map_err(|e| e.to_string())
}

#[command]
async fn list_elevenlabs_voices(force_refresh: Option<bool>) -> Result<Vec<Voice>, String> {
    elevenlabs::voices_cached(force_refresh.unwrap_or(false)).await
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateVoiceoverRequest {
    text: String,
    voice: Option<String>,
    model_id: Option<String>,
    stability: Option<f64>,
    similarity_boost: Option<f64>,
    style: Option<f64>,
    speaker_boost: Option<bool>,
    /// Leave the voice's settings to elevenlabs.io (the defaults are `true`).
    #[serde(default)]
    use_voice_settings: Option<bool>,
}

#[command]
async fn generate_voiceover(request: GenerateVoiceoverRequest) -> Result<GeneratedVoiceover, String> {
    // `None` asks ElevenLabs for the settings saved on the voice itself, which is
    // what the website shows; only send our own values when the user turns that off.
    let settings = if request.use_voice_settings.unwrap_or(true) {
        None
    } else {
        Some(VoiceSettings {
            stability: request.stability.unwrap_or(0.5),
            similarity_boost: request.similarity_boost.unwrap_or(0.75),
            style: request.style.unwrap_or(0.0),
            use_speaker_boost: request.speaker_boost.unwrap_or(true),
        })
    };

    elevenlabs::generate_voiceover(
        &request.text,
        request.voice.as_deref(),
        request.model_id.as_deref(),
        settings,
    )
    .await
}

/// The settings saved for one voice on elevenlabs.io.
#[command]
async fn get_elevenlabs_voice_settings(voice_id: String) -> Result<VoiceSettings, String> {
    let client = elevenlabs::ElevenLabsClient::from_keyring()?;
    client.voice_settings(&voice_id).await
}

/// Models the Ollama server actually has installed (not a curated list).
#[command]
async fn list_ollama_models(base_url: Option<String>) -> Result<Vec<String>, String> {
    let base = base_url
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "http://localhost:11434".to_string());
    ollama_client::installed_models(&base).await
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct VoiceNoteTranscript {
    text: String,
    /// `whisper` (local) or `elevenlabs`.
    source: String,
}

/// Transcribe a short dictation recorded in the app.
///
/// Prefers the local Whisper binary (private and free); falls back to ElevenLabs
/// Scribe when Whisper is not installed but a key is configured.
#[command]
async fn transcribe_voice_note(
    data_base64: String,
    extension: Option<String>,
) -> Result<VoiceNoteTranscript, String> {
    let path = elevenlabs::save_voice_note(
        &data_base64,
        extension.as_deref().unwrap_or("webm"),
    )?;

    if AiEngine::discover_whisper_binary().is_some() {
        match AiEngine::transcribe(&path).await {
            Ok(segments) => {
                let text = segments
                    .iter()
                    .map(|segment| segment.text.trim().to_string())
                    .filter(|text| !text.is_empty())
                    .collect::<Vec<_>>()
                    .join(" ");
                let _ = std::fs::remove_file(&path);
                return Ok(VoiceNoteTranscript {
                    text,
                    source: "whisper".to_string(),
                });
            }
            Err(error) => {
                eprintln!("Whisper dictation failed, trying ElevenLabs: {}", error);
            }
        }
    }

    if elevenlabs::get_api_key().is_ok() {
        let client = elevenlabs::ElevenLabsClient::from_keyring()?;
        let text = client
            .transcribe(&path, elevenlabs::DEFAULT_STT_MODEL)
            .await?;
        let _ = std::fs::remove_file(&path);
        return Ok(VoiceNoteTranscript {
            text,
            source: "elevenlabs".to_string(),
        });
    }

    let _ = std::fs::remove_file(&path);
    Err(
        "Dictation needs a speech-to-text engine: install whisper-cli, or add an ElevenLabs API key in Settings."
            .to_string(),
    )
}

/// Download (once) and return the TFLite model used for live background removal.
///
/// The webview runs it through MediaPipe Tasks, so the bytes are handed over
/// base64-encoded instead of as a path (the wasm loader fetches buffers).
/// The media-pool and exports folders (created on first use).
// ---------------------------------------------------------------------------
// Motion graphics (HyperFrames)
// ---------------------------------------------------------------------------

#[command]
async fn hyperframes_status() -> Result<app::hyperframes::HyperframesStatus, String> {
    tauri::async_runtime::spawn_blocking(app::hyperframes::status)
        .await
        .map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenderCaptionsRequest {
    #[serde(default)]
    cues: Vec<app::hyperframes::CaptionCue>,
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    /// Backdrop; defaults to black (white text, screen blend).
    #[serde(default)]
    background: Option<String>,
    #[serde(default = "default_caption_position")]
    position: String,
    #[serde(default = "default_caption_font")]
    font_size: u32,
    #[serde(default = "default_graphic_quality")]
    quality: String,
}

fn default_caption_position() -> String {
    "bottom".to_string()
}

fn default_caption_font() -> u32 {
    54
}

/// Render styled captions (HyperFrames) from caption lines.
#[command]
async fn render_captions(
    request: RenderCaptionsRequest,
) -> Result<app::hyperframes::RenderedGraphic, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app::hyperframes::render_captions(
            &request.cues,
            request.duration.unwrap_or(0.0),
            request.width.unwrap_or(1920),
            request.height.unwrap_or(1080),
            request.background.as_deref(),
            &request.position,
            request.font_size,
            &request.quality,
        )
    })
    .await
    .map_err(|e| format!("caption render task failed: {}", e))?
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenderCompositionRequest {
    /// Self-contained HTML composition (data-composition-id + paused timeline).
    html: String,
    /// Absolute media paths copied to `<project>/assets` for the composition.
    #[serde(default)]
    assets: Vec<String>,
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default = "default_graphic_quality")]
    quality: String,
}

/// Render a whole authored composition (intro, outro, promo) rather than one template.
#[command]
async fn render_composition(
    request: RenderCompositionRequest,
) -> Result<app::hyperframes::RenderedGraphic, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app::hyperframes::render_composition(
            &request.html,
            &request.assets,
            request.duration.unwrap_or(10.0),
            request.width.unwrap_or(1920),
            request.height.unwrap_or(1080),
            &request.quality,
        )
    })
    .await
    .map_err(|e| format!("composition render task failed: {}", e))?
}

#[command]
async fn list_motion_graphics() -> Result<Vec<app::hyperframes::MotionGraphicTemplate>, String> {
    Ok(app::hyperframes::templates())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RenderMotionGraphicRequest {
    template_id: String,
    #[serde(default)]
    variables: std::collections::HashMap<String, String>,
    #[serde(default = "default_graphic_duration")]
    duration: f64,
    #[serde(default = "default_graphic_width")]
    width: u32,
    #[serde(default = "default_graphic_height")]
    height: u32,
    /// Backdrop colour. Omitted means "let the template decide" (green for
    /// motion graphics, black for grain, white for a vignette).
    #[serde(default)]
    background: Option<String>,
    #[serde(default = "default_graphic_quality")]
    quality: String,
}

fn default_graphic_duration() -> f64 {
    4.0
}

fn default_graphic_width() -> u32 {
    1920
}

fn default_graphic_height() -> u32 {
    1080
}

fn default_graphic_quality() -> String {
    "draft".to_string()
}

#[command]
async fn render_motion_graphic(
    request: RenderMotionGraphicRequest,
) -> Result<app::hyperframes::RenderedGraphic, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app::hyperframes::render(
            &request.template_id,
            request.variables,
            request.duration,
            request.width,
            request.height,
            request.background.as_deref(),
            &request.quality,
        )
    })
    .await
    .map_err(|e| format!("motion graphic render task failed: {}", e))?
}

#[command]
async fn get_app_dirs() -> Result<AppDirs, String> {
    app::media_engine::ensure_app_dirs()
}

/// Files in the media pool the AI Director may use.
#[command]
async fn list_media_pool() -> Result<Vec<PoolEntry>, String> {
    app::media_engine::list_media_pool()
}

#[command]
async fn ensure_live_segmenter_model() -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    let path = SegmentationEngine::ensure_live_segmenter().await?;
    let bytes =
        std::fs::read(&path).map_err(|e| format!("could not read the segmentation model: {}", e))?;
    Ok(STANDARD.encode(bytes))
}

/// Persist a recorded blob (from MediaRecorder) and return its path.
#[command]
async fn save_capture_blob(data_base64: String, extension: Option<String>) -> Result<String, String> {
    app::media_engine::save_capture_bytes(&data_base64, extension.as_deref().unwrap_or("webm"))
        .map(|path| path.to_string_lossy().to_string())
}

#[command]
async fn detect_scene_cuts(
    path: String,
    threshold: f64,
    min_scene_length: f64,
) -> Result<Vec<app::analysis_engine::SceneCut>, String> {
    app::analysis_engine::detect_scenes(Path::new(&path), threshold, min_scene_length)
}

#[command]
async fn analyze_media_color(
    path: String,
    at: f64,
) -> Result<app::analysis_engine::ColorStats, String> {
    app::analysis_engine::analyze_color(Path::new(&path), at)
}

/// Environment report used by the AI director and the MCP tool layer.
#[command]
async fn get_environment_status() -> Result<Value, String> {
    let ffmpeg_version = std::process::Command::new("ffmpeg")
        .arg("-version")
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| {
            String::from_utf8_lossy(&output.stdout)
                .lines()
                .next()
                .unwrap_or_default()
                .trim()
                .to_string()
        });

    let ollama_reachable = tokio::net::TcpStream::connect(("127.0.0.1", 11434))
        .await
        .is_ok();

    let whisper_binary = AiEngine::discover_whisper_binary()
        .map(|path| path.to_string_lossy().to_string());

    let fal_configured = get_fal_api_key().is_ok();

    Ok(serde_json::json!({
        "ffmpeg": {
            "available": ffmpeg_version.is_some(),
            "version": ffmpeg_version,
        },
        "whisper": {
            "available": whisper_binary.is_some(),
            "binary": whisper_binary,
        },
        "ollama": {
            "reachable": ollama_reachable,
            "url": "http://localhost:11434",
        },
        "fal": {
            "configured": fal_configured,
        },
        "elevenlabs": {
            "configured": elevenlabs::get_api_key().is_ok(),
        },
        "encoders": MediaEngine::detect_hw_encoders(),
        "mcp": {
            "tools": app::mcp_tools::tool_names(),
        },
    }))
}

#[command]
async fn generate_sticker(spec: StickerSpec) -> Result<String, String> {
    app::sticker_engine::generate(&spec)
        .map(|path| path.to_string_lossy().to_string())
}

#[command]
async fn list_stickers() -> Result<Vec<StickerEntry>, String> {
    app::sticker_engine::list()
}

#[command]
async fn import_sticker_file(source_path: String) -> Result<String, String> {
    app::sticker_engine::import(Path::new(&source_path))
        .map(|path| path.to_string_lossy().to_string())
}

#[command]
async fn delete_sticker_file(path: String) -> Result<(), String> {
    app::sticker_engine::delete(Path::new(&path))
}

#[command]
async fn check_whisper_status() -> Result<bool, String> {
    Ok(AiEngine::discover_whisper_binary().is_some())
}

#[command]
async fn save_project(path: String, data: String) -> Result<(), String> {
    std::fs::write(&path, data).map_err(|e| format!("failed to write project: {}", e))?;
    Ok(())
}

#[command]
async fn load_project(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("failed to read project: {}", e))
}

#[command]
async fn render_sequence(input_paths: Vec<String>, output_path: String) -> Result<(), String> {
    let paths: Vec<&Path> = input_paths.iter().map(Path::new).collect();
    MediaEngine::render_sequence(&paths, Path::new(&output_path)).map_err(|e| e.to_string())
}

#[command]
async fn start_recording(
    state: State<'_, MediaEngine>,
    request: RecordingRequest,
) -> Result<(), String> {
    state.start_recording(&request)
}

#[command]
async fn stop_recording(state: State<'_, MediaEngine>) -> Result<String, String> {
    state
        .stop_recording()
        .map(|path| path.to_string_lossy().to_string())
}

/// List cameras and microphones available for recording.
#[command]
async fn list_recording_devices() -> Result<RecordingDevices, String> {
    Ok(MediaEngine::list_devices())
}

/// Enumerate monitors so the user can choose which screen to capture.
#[command]
async fn list_displays() -> Result<Vec<app::media_engine::DisplayInfo>, String> {
    Ok(MediaEngine::list_displays())
}

#[command]
async fn chat_with_ai(
    state: State<'_, AiProviderState>,
    model: String,
    prompt: String,
    project_context: Option<String>,
) -> Result<String, String> {
    let provider = state.provider();
    match project_context {
        Some(ctx) => provider
            .chat_with_tools(&model, &prompt, &ctx)
            .await
            .map_err(|e| e.to_string()),
        None => provider.chat(&model, &prompt).await.map_err(|e| e.to_string()),
    }
}

#[command]
async fn store_fal_api_key(key: String) -> Result<(), String> {
    set_fal_api_key(&key).map_err(|e| e.to_string())
}

#[command]
async fn get_fal_api_key_command() -> Result<Option<String>, String> {
    match get_fal_api_key() {
        Ok(key) => Ok(Some(key)),
        Err(e) if e.to_string().contains("not configured") => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[command]
async fn delete_fal_api_key_command() -> Result<(), String> {
    delete_fal_api_key().map_err(|e| e.to_string())
}

#[command]
async fn list_fal_models() -> Result<Vec<(String, String)>, String> {
    Ok(default_fal_models())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateFalVideoRequest {
    prompt: String,
    mode: String,
    duration: Option<f64>,
    aspect_ratio: Option<String>,
    image_path: Option<String>,
    seed: Option<u32>,
    enhance_prompt: bool,
    model: String,
}

#[command]
async fn generate_fal_video(
    request: GenerateFalVideoRequest,
    provider: State<'_, AiProviderState>,
    window: Window,
) -> Result<String, String> {
    let mode = match request.mode.as_str() {
        "image_to_video" => FalMode::ImageToVideo,
        _ => FalMode::TextToVideo,
    };

    let final_prompt = if request.enhance_prompt {
        let enhancement_prompt = format!(
            "You are an expert prompt engineer for fal.ai {} generation.
Rewrite the following user prompt into a single, detailed, high-quality prompt optimized for the {} model.
Keep camera movement, lighting, mood, subject, and style in mind. Return ONLY the rewritten prompt, nothing else.

User prompt: {}",
            mode.as_str(),
            request.model,
            request.prompt
        );
        match provider.provider().chat(&request.model, &enhancement_prompt).await {
            Ok(enhanced) => enhanced.trim().to_string(),
            Err(_) => request.prompt,
        }
    } else {
        request.prompt
    };

    let client = FalClient::from_keyring(request.model.clone()).map_err(|e| e.to_string())?;

    let output_dir = AiEngine::cache_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&output_dir).map_err(|e| e.to_string())?;
    let output_path = output_dir.join(format!(
        "fal_{}_{}.mp4",
        mode.as_str(),
        uuid()
    ));

    let options = FalGenerationOptions {
        prompt: final_prompt,
        mode,
        image_path: request.image_path,
        duration: request.duration,
        aspect_ratio: request.aspect_ratio,
        seed: request.seed,
        enhance_prompt: request.enhance_prompt,
    };

    let window_for_progress = window.clone();
    let progress = Some(Box::new(move |status: &str| {
        let _ = window_for_progress.emit(
            "fal-generation-status",
            serde_json::json!({
                "status": status,
                "phase": "generating",
            }),
        );
    }) as Box<dyn Fn(&str) + Send>);

    let result = client
        .generate_video(&options, &output_path, progress)
        .await;

    match result {
        Ok(path) => {
            let _ = window.emit(
                "fal-generation-status",
                serde_json::json!({
                    "status": "Generation complete",
                    "phase": "done",
                    "path": path.to_string_lossy().to_string(),
                }),
            );
            Ok(path.to_string_lossy().to_string())
        }
        Err(e) => {
            let _ = window.emit(
                "fal-generation-status",
                serde_json::json!({
                    "status": e.to_string(),
                    "phase": "failed",
                }),
            );
            Err(e.to_string())
        }
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateFalImageRequest {
    prompt: String,
    aspect_ratio: Option<String>,
    seed: Option<u32>,
    model: String,
    enhance_prompt: bool,
}

#[command]
async fn generate_fal_image(
    request: GenerateFalImageRequest,
    provider: State<'_, AiProviderState>,
    window: Window,
) -> Result<String, String> {
    let final_prompt = if request.enhance_prompt {
        let enhancement_prompt = format!(
            "You are an expert prompt engineer for fal.ai text-to-image generation.
Rewrite the following user prompt into a single, detailed, high-quality prompt optimized for the {} model.
Keep lighting, composition, subject, style, and mood in mind. Return ONLY the rewritten prompt, nothing else.

User prompt: {}",
            request.model, request.prompt
        );
        match provider.provider().chat(&request.model, &enhancement_prompt).await {
            Ok(enhanced) => enhanced.trim().to_string(),
            Err(_) => request.prompt,
        }
    } else {
        request.prompt
    };

    let client = FalClient::from_keyring(request.model.clone()).map_err(|e| e.to_string())?;
    let output_dir = AiEngine::cache_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&output_dir).map_err(|e| e.to_string())?;
    let output_path = output_dir.join(format!("fal_image_{}.png", uuid()));

    let url = format!("{}/{}", app::fal_client::FAL_QUEUE_BASE, request.model);
    let mut body = serde_json::Map::new();
    body.insert("prompt".to_string(), serde_json::Value::String(final_prompt));
    if let Some(ref ar) = request.aspect_ratio {
        body.insert("aspect_ratio".to_string(), serde_json::Value::String(ar.clone()));
    }
    if let Some(seed) = request.seed {
        body.insert("seed".to_string(), serde_json::Value::from(seed));
    }

    let window_for_progress = window.clone();
    let emit = move |status: &str| {
        let _ = window_for_progress.emit(
            "fal-generation-status",
            serde_json::json!({
                "status": status,
                "phase": "generating",
                "kind": "image",
            }),
        );
    };

    emit("Queued on fal.ai");

    let submit_response = client
        .client
        .post(&url)
        .header("Authorization", format!("Key {}", client.api_key))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("fal image submit failed: {}", e))?;

    let submit_status = submit_response.status();
    if !submit_status.is_success() {
        let text = submit_response.text().await.unwrap_or_default();
        return Err(format!("fal image submit returned {}: {}", submit_status, text));
    }

    let submit: serde_json::Value = submit_response
        .json()
        .await
        .map_err(|e| format!("failed to parse fal image submit response: {}", e))?;
    let request_id = submit
        .get("request_id")
        .and_then(|v| v.as_str())
        .ok_or("fal submit response missing request_id")?;

    let result_url = format!("{}/requests/{}", app::fal_client::FAL_QUEUE_BASE, request_id);
    let status_url = format!("{}/status", result_url);

    loop {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        let status: serde_json::Value = client
            .client
            .get(&status_url)
            .header("Authorization", format!("Key {}", client.api_key))
            .send()
            .await
            .map_err(|e| format!("fal image status poll failed: {}", e))?
            .json()
            .await
            .map_err(|e| format!("failed to parse fal image status: {}", e))?;
        let status_str = status.get("status").and_then(|v| v.as_str()).unwrap_or("");
        emit(&format!("Status: {}", status_str));
        match status_str {
            "COMPLETED" => break,
            "FAILED" => return Err("fal image generation failed".into()),
            _ => continue,
        }
    }

    let result: serde_json::Value = client
        .client
        .get(&result_url)
        .header("Authorization", format!("Key {}", client.api_key))
        .send()
        .await
        .map_err(|e| format!("fal image result fetch failed: {}", e))?
        .json()
        .await
        .map_err(|e| format!("failed to parse fal image result: {}", e))?;

    let image_url = result
        .get("images")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|img| img.get("url").and_then(|u| u.as_str()))
        .or_else(|| result.get("image").and_then(|v| v.get("url").and_then(|u| u.as_str())))
        .ok_or("fal image result did not contain an image URL")?;

    emit("Downloading result");
    let bytes = client
        .client
        .get(image_url)
        .send()
        .await
        .map_err(|e| format!("failed to download fal image result: {}", e))?
        .bytes()
        .await
        .map_err(|e| format!("failed to read fal image result bytes: {}", e))?;

    std::fs::write(&output_path, bytes).map_err(|e| e.to_string())?;

    let _ = window.emit(
        "fal-generation-status",
        serde_json::json!({
            "status": "Image generation complete",
            "phase": "done",
            "path": output_path.to_string_lossy().to_string(),
            "kind": "image",
        }),
    );

    Ok(output_path.to_string_lossy().to_string())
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

#[command]
async fn enhance_fal_prompt(
    prompt: String,
    mode: String,
    provider: State<'_, AiProviderState>,
    model: String,
) -> Result<String, String> {
    let mode_label = if mode == "image_to_video" {
        "image-to-video"
    } else {
        "text-to-video"
    };
    let enhancement_prompt = format!(
        "You are an expert prompt engineer for fal.ai {} generation.
Rewrite the following user prompt into a single, detailed, high-quality prompt optimized for the {} model.
Keep camera movement, lighting, mood, subject, and style in mind. Return ONLY the rewritten prompt, nothing else.

User prompt: {}",
        mode_label, model, prompt
    );
    provider
        .provider()
        .chat(&model, &enhancement_prompt)
        .await
        .map_err(|e| e.to_string())
}

#[command]
async fn mcp_invoke_tool(tool: String, args: Value) -> Result<Value, String> {
    match tool.as_str() {
        "add_asset" => {
            let path = args["asset_path"].as_str().ok_or("missing asset_path")?;
            let res = mcp_commands::mcp_add_asset(path.to_string());
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "add_clip" => {
            let asset_id = args["asset_id"].as_str().ok_or("missing asset_id")?;
            let start = args["start"].as_f64().unwrap_or(0.0);
            let duration = args["duration"].as_f64().unwrap_or(5.0);
            let res = mcp_commands::mcp_add_clip(asset_id.to_string(), start, duration);
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        "export_video" => {
            let path = args["output_path"].as_str().ok_or("missing output_path")?;
            let res = mcp_commands::mcp_export_video(path.to_string());
            serde_json::to_value(res).map_err(|e| e.to_string())
        }
        _ => Err(format!("Unknown MCP tool: {}", tool)),
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(MediaEngine::new())
        .manage(ProjectManager::new())
        .manage(AiProviderState::new(ProviderConfig {
            provider: "ollama".to_string(),
            base_url: "http://localhost:11434".to_string(),
            api_key: None,
            model: "llama3.2".to_string(),
        }))
        .manage(Arc::new(AtomicBool::new(false)))
        .setup(|app| {
            let bridge = McpBridge::new(app.handle().clone());
            let managed = bridge.clone();
            app.manage(managed);
            tauri::async_runtime::spawn(async move {
                match bridge.start_server().await {
                    Ok(port) => println!("MCP bridge listening on port {}", port),
                    Err(e) => eprintln!("MCP bridge failed to start: {}", e),
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_media_metadata,
            trim_media,
            render_sequence,
            export_timeline,
            cancel_export,
            sync_mcp_state,
            mcp_action_response,
            extract_thumbnails,
            extract_waveform,
            get_cached_thumbnails,
            ensure_audio_proxy,
            generate_proxy,
            detect_hw_encoders,
            save_project,
            load_project,
            generate_captions,
            remove_background,
            download_model,
            check_whisper_status,
            store_elevenlabs_api_key,
            get_elevenlabs_api_key_command,
            delete_elevenlabs_api_key_command,
            list_elevenlabs_voices,
            generate_voiceover,
            get_elevenlabs_voice_settings,
            list_ollama_models,
            transcribe_voice_note,
            hyperframes_status,
            list_motion_graphics,
            render_captions,
            render_composition,
            render_motion_graphic,
            get_app_dirs,
            list_media_pool,
            ensure_live_segmenter_model,
            save_capture_blob,
            detect_scene_cuts,
            analyze_media_color,
            get_environment_status,
            generate_sticker,
            list_stickers,
            import_sticker_file,
            delete_sticker_file,
            list_recording_devices,
            list_displays,
            start_recording,
            stop_recording,
            chat_with_ai,
            get_ai_provider_config,
            set_ai_provider_config,
            store_ai_provider_api_key,
            get_ai_provider_api_key_command,
            delete_ai_provider_api_key_command,
            store_fal_api_key,
            get_fal_api_key_command,
            delete_fal_api_key_command,
            list_fal_models,
            generate_fal_video,
            generate_fal_image,
            enhance_fal_prompt,
            mcp_invoke_tool
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
