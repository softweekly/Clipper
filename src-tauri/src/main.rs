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
    self as elevenlabs, GeneratedVoiceover, Voice, VoiceReplacement, VoiceSettings,
};
use app::mcp_bridge::McpBridge;
use app::ollama_client;
use app::reference_bank::{ReferenceBank, ReferenceKind};
use app::mcp_commands;
use app::media_engine::{
    AppDirs, AudioMixClip, CaptionSegment, MediaEngine, PoolEntry, RenderSegment, UpscaleEngine,
};
use app::frame_probe::{ContactSheet, FrameCapture};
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
    /// Target integrated loudness in LUFS (`-14` YouTube, `-16` podcast,
    /// `-23` broadcast). `None` leaves the mix untouched.
    #[serde(default)]
    loudness_target: Option<f64>,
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
            settings.loudness_target,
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

/// Plan the emotional arc for a brief; the app measures the real one locally.
#[command]
async fn generate_pacing_plan(
    state: State<'_, AiProviderState>,
    model: Option<String>,
    brief: String,
    project_context: String,
    duration: Option<f64>,
) -> Result<app::pacing::PacingPlan, String> {
    let provider = state.provider();
    let model = model.unwrap_or_else(|| state.current_config().model);
    let prompt = app::pacing::build_pacing_prompt(&brief, &project_context, duration.unwrap_or(0.0));

    let messages = vec![app::ai_provider::Message {
        role: "user".to_string(),
        content: vec![app::ai_provider::MessageContent::Text(prompt)],
    }];
    let raw = provider
        .chat(&model, messages)
        .await
        .map_err(|e| e.to_string())?;
    app::pacing::parse_pacing_response(&raw)
}

/// Review the cut against the brief; findings carry executable fix steps.
#[command]
async fn critique_cut(
    state: State<'_, AiProviderState>,
    model: Option<String>,
    brief: String,
    project_context: String,
    include_frames: Option<bool>,
    image_paths: Option<Vec<String>>,
) -> Result<app::critique::CritiqueReport, String> {
    let provider = state.provider();
    let model = model.unwrap_or_else(|| state.current_config().model);
    let include_frames = include_frames.unwrap_or(false);
    let prompt = app::critique::build_critique_prompt(&brief, &project_context, include_frames);

    let mut content = vec![app::ai_provider::MessageContent::Text(prompt)];
    if include_frames {
        for path in image_paths.unwrap_or_default().into_iter().take(MAX_CHAT_IMAGES) {
            let mime = app::ai_provider::image_mime_type(&path).to_string();
            content.push(app::ai_provider::MessageContent::Image { path, mime_type: mime });
        }
    }

    let messages = vec![app::ai_provider::Message { role: "user".to_string(), content }];
    let raw = provider
        .chat(&model, messages)
        .await
        .map_err(|e| e.to_string())?;
    app::critique::parse_critique_response(&raw)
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
async fn upscale_media(
    input_path: String,
    output_path: String,
    scale_factor: f64,
    engine: Option<String>,
    model: Option<String>,
) -> Result<String, String> {
    let engine = UpscaleEngine::parse(engine.as_deref())?;
    match engine {
        UpscaleEngine::Local => {
            MediaEngine::upscale_media(
                Path::new(&input_path),
                Path::new(&output_path),
                scale_factor,
            )
            .map_err(|e| e.to_string())?;
        }
        UpscaleEngine::Neural => {
            // Model ids are free text everywhere else in the app, so an empty
            // field means "use the documented default" rather than an error.
            let model = model
                .map(|m| m.trim().to_string())
                .filter(|m| !m.is_empty())
                .unwrap_or_else(|| app::fal_client::DEFAULT_UPSCALE_MODEL.to_string());
            let client = FalClient::from_keyring(model).map_err(|e| e.to_string())?;
            client
                .upscale_video(
                    Path::new(&input_path),
                    Path::new(&output_path),
                    scale_factor,
                    None,
                )
                .await
                .map_err(|e| e.to_string())?;
        }
    }
    // Tell the UI which path actually ran, the same way segmentation reports
    // whether it used the neural model or the chroma-key fallback.
    Ok(engine.as_str().to_string())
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

use app::lesson_manager::{Lesson, LessonManager};
use app::director_memory::{DirectorMemoryStore, MemoryEntry};

/// Managed state for the AI Director's lessons.
struct LessonManagerState {
    manager: std::sync::Mutex<LessonManager>,
}

/// Managed state for the AI Director's persistent memory.
struct DirectorMemoryState {
    store: std::sync::Mutex<DirectorMemoryStore>,
}

impl LessonManagerState {
    fn new(app_handle: &tauri::AppHandle) -> Self {
        Self {
            manager: std::sync::Mutex::new(LessonManager::new(app_handle)),
        }
    }
}

impl DirectorMemoryState {
    fn new(app_handle: &tauri::AppHandle) -> Result<Self, String> {
        let store = DirectorMemoryStore::try_new(app_handle)?;
        Ok(Self {
            store: std::sync::Mutex::new(store),
        })
    }
}

#[command]
async fn record_ai_lesson(
    state: State<'_, LessonManagerState>,
    lesson: Lesson,
) -> Result<(), String> {
    let manager = state.manager.lock().unwrap_or_else(|e| e.into_inner());
    manager.save_lesson(lesson)
}

#[command]
async fn reflect_on_mistake(
    state: State<'_, AiProviderState>,
    lesson_state: State<'_, LessonManagerState>,
    prompt: String,
    action_taken: String,
    outcome: String,
) -> Result<String, String> {
    let config = state.current_config();
    let provider = state.provider();
    
    let reflection_prompt = format!(
        "You are an AI Reflection Agent. Your goal is to analyze a failure in a video editing assistant and extract a concise lesson to prevent it from happening again.

User Prompt: \"{}\"
Action Taken: \"{}\"
Outcome/Error: \"{}\"

Analyze why this happened. Was it a misunderstanding of the project state? A wrong tool choice? An incorrect argument?

Return your analysis in a JSON object with the following keys:
- \"prompt\": The original user prompt.
- \"wrong_action\": A brief description of the mistake.
- \"corrected_action\": What should have been done instead.
- \"lesson\": A clear, general rule for the AI to follow in the future.

Return ONLY the JSON object.",
        prompt, action_taken, outcome
    );

    let messages = vec![app::ai_provider::Message {
        role: "user".to_string(),
        content: vec![app::ai_provider::MessageContent::Text(reflection_prompt)],
    }];

    let response = provider.chat(&config.model, messages).await
        .map_err(|e| e.to_string())?;

    // Attempt to parse as JSON
    if let Ok(lesson) = serde_json::from_str::<Lesson>(&response) {
        let manager = lesson_state.manager.lock().unwrap_or_else(|e| e.into_inner());
        let _ = manager.save_lesson(lesson.clone());
        Ok(format!("Lesson learned: {}", lesson.lesson))
    } else {
        // If it's not pure JSON, we might need to clean it (strip markdown)
        let cleaned = response.trim().trim_start_matches("```json").trim_start_matches("```").trim_end_matches("```").trim();
        if let Ok(lesson) = serde_json::from_str::<Lesson>(cleaned) {
            let manager = lesson_state.manager.lock().unwrap_or_else(|e| e.into_inner());
            let _ = manager.save_lesson(lesson.clone());
            Ok(format!("Lesson learned: {}", lesson.lesson))
        } else {
            Err("Could not parse reflection into a valid lesson".to_string())
        }
    }
}

#[command]
async fn load_director_memory(
    state: State<'_, DirectorMemoryState>,
) -> Result<app::director_memory::DirectorMemory, String> {
    let store = state.store.lock().unwrap_or_else(|e| e.into_inner());
    Ok(store.load())
}

#[command]
async fn save_director_memory_entry(
    state: State<'_, DirectorMemoryState>,
    category: String,
    key: String,
    value: String,
    context: Option<String>,
    source: Option<String>,
) -> Result<MemoryEntry, String> {
    let store = state.store.lock().unwrap_or_else(|e| e.into_inner());
    store.set(&category,
        &key,
        &value,
        context.as_deref(),
        source.as_deref(),
    )
}

#[command]
async fn delete_director_memory_entry(
    state: State<'_, DirectorMemoryState>,
    id: String,
) -> Result<bool, String> {
    let store = state.store.lock().unwrap_or_else(|e| e.into_inner());
    store.delete(&id)
}

#[command]
async fn find_relevant_memory(
    state: State<'_, DirectorMemoryState>,
    prompt: String,
    limit: Option<usize>,
) -> Result<Vec<MemoryEntry>, String> {
    let store = state.store.lock().unwrap_or_else(|e| e.into_inner());
    Ok(store.find_relevant(&prompt, limit.unwrap_or(5)))
}

#[command]
async fn import_lessons_to_memory(
    state: State<'_, DirectorMemoryState>,
    lesson_state: State<'_, LessonManagerState>,
) -> Result<usize, String> {
    let store = state.store.lock().unwrap_or_else(|e| e.into_inner());
    let lessons = {
        let manager = lesson_state.manager.lock().unwrap_or_else(|e| e.into_inner());
        manager.load_lessons()
    };
    store.import_lessons(&lessons)
}

/// Run a user request through the multi-agent orchestrator.
///
/// The orchestrator splits the request into Planner/Producer/Editor/Post/QA
/// tasks, runs each with a focused system prompt, and returns a structured
/// workflow result. The frontend can then execute the tool calls or show the
/// plan for approval.
#[command]
async fn run_director_workflow(
    state: State<'_, AiProviderState>,
    memory_state: State<'_, DirectorMemoryState>,
    model: String,
    prompt: String,
    project_context: String,
) -> Result<app::director_agents::WorkflowResult, String> {
    let provider = state.provider();
    let memory = {
        let store = memory_state.store.lock().unwrap_or_else(|e| e.into_inner());
        store.find_relevant(&prompt, 5)
    };
    let orchestrator = app::director_agents::DirectorOrchestrator::new(provider, model);
    orchestrator
        .run_workflow(&prompt, &project_context, &memory)
        .await
}

#[command]
async fn analyze_scenes(
    path: String,
    threshold: Option<f64>,
    min_scene_length: Option<f64>,
) -> Result<app::analysis_engine::SceneAnalysis, String> {
    let path = std::path::Path::new(&path);
    app::analysis_engine::analyze_scenes(
        path,
        threshold.unwrap_or(0.35),
        min_scene_length.unwrap_or(0.5),
    )
}

#[command]
async fn detect_beats(
    path: String,
    sensitivity: Option<f64>,
    min_interval: Option<f64>,
) -> Result<app::analysis_engine::BeatDetection, String> {
    let path = std::path::Path::new(&path);
    app::analysis_engine::detect_beats(
        path,
        sensitivity.unwrap_or(0.5),
        min_interval.unwrap_or(0.3),
    )
}

/// Scan a user folder for audio files and return metadata for the AudioLibrary panel.
#[command]
async fn scan_audio_library(path: String) -> Result<Vec<app::audio_library::AudioLibraryEntry>, String> {
    let dir = std::path::Path::new(&path);
    app::audio_library::scan_audio_library(dir)
}

#[command]
async fn store_elevenlabs_api_key(key: String) -> Result<(), String> {
    elevenlabs::set_api_key(&key).map_err(|e| e.to_string())
}

#[command]
async fn add_reference_asset(
    name: Option<String>,
    description: String,
    kind: String,
    source_path: Option<String>,
) -> Result<app::blueprint::ReferenceAsset, String> {
    let kind = match kind.as_str() {
        "image" => ReferenceKind::Image,
        "video" => ReferenceKind::Video,
        _ => ReferenceKind::Style,
    };
    let bank = ReferenceBank::new()?;
    bank.add_reference(name, description, kind, source_path)
}

#[command]
async fn remove_reference_asset(id: String) -> Result<(), String> {
    let bank = ReferenceBank::new()?;
    bank.remove_reference(&id)
}

#[command]
async fn list_reference_assets() -> Result<Vec<app::blueprint::ReferenceAsset>, String> {
    let bank = ReferenceBank::new()?;
    bank.list_references()
}

#[command]
async fn generate_blueprint(
    state: State<'_, AiProviderState>,
    lesson_state: State<'_, LessonManagerState>,
    memory_state: State<'_, DirectorMemoryState>,
    model: String,
    prompt: String,
    project_context: String,
) -> Result<app::blueprint::ProjectBlueprint, String> {
    let provider = state.provider();
    let lessons = {
        let manager = lesson_state.manager.lock().unwrap_or_else(|e| e.into_inner());
        manager.find_relevant_lessons(&prompt, 5)
    };
    let memory = {
        let store = memory_state.store.lock().unwrap_or_else(|e| e.into_inner());
        store.find_relevant(&prompt, 5)
    };
    let references = ReferenceBank::new()?
        .list_references()
        .unwrap_or_default();

    let blueprint_prompt = format!(
        "You are the AI Director for Clipper. The user wants to create a video production.

Current project state (JSON):
{}

REFERENCE BANK (characters, locations, props, or styles to keep consistent):
{}

PAST LESSONS TO AVOID REPEATING MISTAKES:
{}

DIRECTOR MEMORY (persistent preferences, facts, and patterns to respect):
{}

The user says: {}

You MUST respond with a single JSON object that matches the following ProjectBlueprint schema. Do not include markdown or any text outside the JSON.

Schema:
{{
  \"title\": \"string\",
  \"audio_path\": \"string or null\",
  \"duration\": number,
  \"global_style\": \"string or null\",
  \"references\": [
    {{
      \"id\": \"string\",
      \"name\": \"string or null\",
      \"path\": \"string or null\",
      \"kind\": \"style\" | \"image\" | \"video\",
      \"description\": \"string\"
    }}
  ],
  \"scenes\": [
    {{
      \"id\": \"string\",
      \"start_time\": number,
      \"end_time\": number,
      \"description\": \"string\",
      \"reference_ids\": [\"string\"],
      \"steps\": [
        {{
          \"tool\": \"string\",
          \"args\": {{}},
          \"notes\": \"string or null\"
        }}
      ]
    }}
  ]
}}

Guidelines:
- Break the production into 3-10 timed scenes that cover the full duration.
- Use the reference bank to keep characters, locations, or props consistent across scenes.
- Respect the Director memory entries when choosing style, pacing, voices, colors, and export defaults.
- Each scene's steps should use existing Clipper tools to generate media or edit the timeline.
- If you do not need any scenes, return an empty scenes array and set duration to 0.",
        project_context,
        serde_json::to_string(&references).unwrap_or_else(|_| "[]".to_string()),
        if lessons.is_empty() {
            "None".to_string()
        } else {
            lessons
                .iter()
                .map(|l| format!("- {}", l.lesson))
                .collect::<Vec<_>>()
                .join("\n")
        },
        if memory.is_empty() {
            "None".to_string()
        } else {
            memory
                .iter()
                .map(|m| format!("- [{}] {}: {}", m.category, m.key, m.value))
                .collect::<Vec<_>>()
                .join("\n")
        },
        prompt
    );

    let messages = vec![app::ai_provider::Message {
        role: "user".to_string(),
        content: vec![app::ai_provider::MessageContent::Text(blueprint_prompt)],
    }];

    let response = provider
        .chat(&model, messages)
        .await
        .map_err(|e| e.to_string())?;

    // Strip markdown fences if present.
    let cleaned = response
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    let blueprint: app::blueprint::ProjectBlueprint =
        serde_json::from_str(cleaned).map_err(|e| format!("failed to parse blueprint: {}", e))?;

    blueprint
        .validate()
        .map_err(|e| format!("generated blueprint is invalid: {}", e))?;

    Ok(blueprint)
}

/// Generate a refinement plan from user feedback on a draft edit.
///
/// The Director receives the original brief, the previous blueprint, the current
/// project state, and the user's feedback. It returns either clarifying
/// questions or a list of tool calls to apply, plus optional memory suggestions.
#[command]
async fn generate_refinement_plan(
    state: State<'_, AiProviderState>,
    memory_state: State<'_, DirectorMemoryState>,
    model: String,
    original_brief: String,
    previous_blueprint: String,
    project_context: String,
    feedback: String,
) -> Result<app::refinement::RefinementPlan, String> {
    let provider = state.provider();
    let memory = {
        let store = memory_state.store.lock().unwrap_or_else(|e| e.into_inner());
        let relevant_brief = store.find_relevant(&original_brief, 3);
        let relevant_feedback = store.find_relevant(&feedback, 3);
        let mut combined = relevant_brief;
        for entry in relevant_feedback {
            if !combined.iter().any(|e| e.id == entry.id) {
                combined.push(entry);
            }
        }
        combined
    };

    let prompt = app::refinement::build_refinement_prompt(
        &original_brief,
        &previous_blueprint,
        &project_context,
        &feedback,
        &if memory.is_empty() {
            "None".to_string()
        } else {
            memory
                .iter()
                .map(|m| format!("- [{}] {}: {}", m.category, m.key, m.value))
                .collect::<Vec<_>>()
                .join("\n")
        },
    );

    let messages = vec![app::ai_provider::Message {
        role: "user".to_string(),
        content: vec![app::ai_provider::MessageContent::Text(prompt)],
    }];

    let response = provider
        .chat(&model, messages)
        .await
        .map_err(|e| e.to_string())?;

    app::refinement::parse_refinement_response(&response)
}

#[command]
async fn validate_blueprint(
    blueprint: app::blueprint::ProjectBlueprint,
) -> Result<(), String> {
    blueprint.validate()
}

/// One-shot "generate a complete edit from the source material" command.
///
/// The Director scans every video asset in the project, detects its scenes,
/// and then asks the configured AI provider to produce a full ProjectBlueprint
/// that maps those scenes to timeline tracks. The caller can execute the
/// returned blueprint through the existing executor.
#[command]
async fn generate_edit_from_source(
    state: State<'_, AiProviderState>,
    memory_state: State<'_, DirectorMemoryState>,
    model: String,
    prompt: String,
    project_context: String,
) -> Result<app::blueprint::ProjectBlueprint, String> {
    let provider = state.provider();
    let memory = {
        let store = memory_state.store.lock().unwrap_or_else(|e| e.into_inner());
        store.find_relevant(&prompt, 5)
    };

    // Parse the project context so we can run local analysis on source assets.
    let context: serde_json::Value =
        serde_json::from_str(&project_context).unwrap_or(serde_json::Value::Null);

    // Collect video asset paths and ids.
    let mut video_assets: Vec<(String, String)> = Vec::new();
    if let Some(assets) = context.get("assets").and_then(|v| v.as_array()) {
        for asset in assets {
            let id = asset
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let path = asset
                .get("path")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let kind = asset.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if !id.is_empty() && !path.is_empty() && kind == "video" {
                video_assets.push((id, path));
            }
        }
    }

    // Analyze scenes for every video source.
    let mut asset_scenes: Vec<serde_json::Value> = Vec::with_capacity(video_assets.len());
    for (asset_id, path) in &video_assets {
        let analysis = app::analysis_engine::analyze_scenes(
            std::path::Path::new(path),
            0.35,
            0.5,
        )?;
        asset_scenes.push(serde_json::json!({
            "asset_id": asset_id,
            "path": path,
            "scene_count": analysis.scenes.len(),
            "scenes": analysis.scenes,
        }));
    }

    let references = ReferenceBank::new()?
        .list_references()
        .unwrap_or_default();

    let edit_prompt = format!(
        "You are the AI Director for Clipper. The user wants you to create a complete video edit from the source material already loaded in the project.

Current project state (JSON):
{}

DETECTED SCENES IN SOURCE FOOTAGE (use these ranges when placing clips):
{}

REFERENCE BANK (characters, locations, props, or styles to keep consistent):
{}

DIRECTOR MEMORY (persistent preferences, facts, and patterns to respect):
{}

The user says: {}

You MUST respond with a single JSON object matching the following ProjectBlueprint schema. Do not include markdown or any text outside the JSON.

Schema:
{{
  \"title\": \"string\",
  \"audio_path\": \"string or null\",
  \"duration\": number,
  \"global_style\": \"string or null\",
  \"references\": [
    {{
      \"id\": \"string\",
      \"name\": \"string or null\",
      \"path\": \"string or null\",
      \"kind\": \"style\" | \"image\" | \"video\",
      \"description\": \"string\"
    }}
  ],
  \"scenes\": [
    {{
      \"id\": \"string\",
      \"start_time\": number,
      \"end_time\": number,
      \"description\": \"string\",
      \"reference_ids\": [\"string\"],
      \"steps\": [
        {{
          \"tool\": \"string\",
          \"args\": {{}},
          \"notes\": \"string or null\"
        }}
      ]
    }}
  ]
}}

Guidelines:
- The source footage has already been split into scenes. Use the detected scene ranges when adding clips (asset_id + start/duration matching the scene).
- Place different kinds of scenes on different tracks when it improves the story: A-roll on Track 1, B-roll/cutaways on an overlay track, titles above everything, music on an audio track.
- Respect the Director memory entries when choosing style, pacing, voices, colors, and export defaults.
- Each scene's steps should use existing Clipper tools such as add_clip, add_text_clip, add_track, render_motion_graphic, generate_voiceover, apply_audio_preset.
- If a music track is needed, leave audio_path null and add an add_clip step for a music asset if one exists; otherwise note that music must be added.
- Keep the total duration reasonable for the requested output (e.g. 30-120s for social media).
- If there is no usable footage, return an empty scenes array and set duration to 0.",
        project_context,
        serde_json::to_string(&asset_scenes).unwrap_or_else(|_| "[]".to_string()),
        serde_json::to_string(&references).unwrap_or_else(|_| "[]".to_string()),
        if memory.is_empty() {
            "None".to_string()
        } else {
            memory
                .iter()
                .map(|m| format!("- [{}] {}: {}", m.category, m.key, m.value))
                .collect::<Vec<_>>()
                .join("\n")
        },
        prompt
    );

    let messages = vec![app::ai_provider::Message {
        role: "user".to_string(),
        content: vec![app::ai_provider::MessageContent::Text(edit_prompt)],
    }];

    let response = provider
        .chat(&model, messages)
        .await
        .map_err(|e| e.to_string())?;

    let cleaned = response
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    let blueprint: app::blueprint::ProjectBlueprint =
        serde_json::from_str(cleaned).map_err(|e| format!("failed to parse blueprint: {}", e))?;

    blueprint
        .validate()
        .map_err(|e| format!("generated blueprint is invalid: {}", e))?;

    Ok(blueprint)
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
/// Suggest a finishing pass for the current project.
///
/// The Director receives the original brief, current project state, and any
/// available local music/SFX, then returns a list of finishing actions such as
/// add music, auto-color, captions, fades, normalize, and export.
#[command]
async fn suggest_finishing_pass(
    state: State<'_, AiProviderState>,
    memory_state: State<'_, DirectorMemoryState>,
    model: String,
    original_brief: String,
    project_context: String,
    audio_library_path: Option<String>,
) -> Result<app::finishing::FinishingPlan, String> {
    let provider = state.provider();
    let memory = {
        let store = memory_state.store.lock().unwrap_or_else(|e| e.into_inner());
        store.find_relevant(&original_brief, 5)
    };

    let available_music = if let Some(path) = audio_library_path.as_deref() {
        app::audio_library::scan_audio_library(std::path::Path::new(path))
            .map(|entries| {
                entries
                    .into_iter()
                    .filter(|e| e.category == app::audio_library::AudioLibraryCategory::Music)
                    .map(|e| serde_json::json!({ "asset_id": e.path, "name": e.name, "duration": e.duration }))
                    .collect::<Vec<_>>()
            })
            .map(|v| serde_json::to_string(&v).unwrap_or_default())
            .unwrap_or_default()
    } else {
        String::new()
    };

    let available_sfx = if let Some(path) = audio_library_path.as_deref() {
        app::audio_library::scan_audio_library(std::path::Path::new(path))
            .map(|entries| {
                entries
                    .into_iter()
                    .filter(|e| e.category == app::audio_library::AudioLibraryCategory::Sfx)
                    .map(|e| serde_json::json!({ "asset_id": e.path, "name": e.name, "duration": e.duration }))
                    .collect::<Vec<_>>()
            })
            .map(|v| serde_json::to_string(&v).unwrap_or_default())
            .unwrap_or_default()
    } else {
        String::new()
    };

    let prompt = app::finishing::build_finishing_prompt(
        &original_brief,
        &project_context,
        if available_music.is_empty() { "None" } else { &available_music },
        if available_sfx.is_empty() { "None" } else { &available_sfx },
        &if memory.is_empty() {
            "None".to_string()
        } else {
            memory
                .iter()
                .map(|m| format!("- [{}] {}: {}", m.category, m.key, m.value))
                .collect::<Vec<_>>()
                .join("\n")
        },
    );

    let messages = vec![app::ai_provider::Message {
        role: "user".to_string(),
        content: vec![app::ai_provider::MessageContent::Text(prompt)],
    }];

    let response = provider
        .chat(&model, messages)
        .await
        .map_err(|e| e.to_string())?;

    app::finishing::parse_finishing_plan(&response)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloudSyncConfigUpdate {
    provider: app::cloud_sync::CloudProvider,
}

struct CloudSyncState {
    config_path: std::sync::Mutex<std::path::PathBuf>,
}

impl CloudSyncState {
    fn new() -> Self {
        let base = dirs::data_local_dir()
            .or_else(dirs::config_dir)
            .unwrap_or_else(|| std::path::PathBuf::from("."));
        let config_path = base.join("Clipper").join("cloud-sync.json");
        Self {
            config_path: std::sync::Mutex::new(config_path),
        }
    }
}

#[command]
async fn configure_cloud_sync(
    state: State<'_, CloudSyncState>,
    config: CloudSyncConfigUpdate,
) -> Result<app::cloud_sync::CloudSyncConfig, String> {
    let path = {
        let guard = state.config_path.lock().unwrap_or_else(|e| e.into_inner());
        guard.clone()
    };
    let mut existing = app::cloud_sync::load_cloud_sync_config(&path);
    existing.provider = Some(config.provider);
    app::cloud_sync::save_cloud_sync_config(&path, &existing)?;
    Ok(existing)
}

#[command]
async fn get_cloud_sync_config(
    state: State<'_, CloudSyncState>,
) -> Result<app::cloud_sync::CloudSyncConfig, String> {
    let path = {
        let guard = state.config_path.lock().unwrap_or_else(|e| e.into_inner());
        guard.clone()
    };
    Ok(app::cloud_sync::load_cloud_sync_config(&path))
}

#[command]
async fn disconnect_cloud_sync(
    state: State<'_, CloudSyncState>,
) -> Result<(), String> {
    let path = {
        let guard = state.config_path.lock().unwrap_or_else(|e| e.into_inner());
        guard.clone()
    };
    let mut config = app::cloud_sync::load_cloud_sync_config(&path);
    config.provider = None;
    app::cloud_sync::save_cloud_sync_config(&path, &config)?;
    Ok(())
}

#[command]
async fn list_cloud_projects(
    state: State<'_, CloudSyncState>,
) -> Result<Vec<app::cloud_sync::CloudProjectEntry>, String> {
    let path = {
        let guard = state.config_path.lock().unwrap_or_else(|e| e.into_inner());
        guard.clone()
    };
    let config = app::cloud_sync::load_cloud_sync_config(&path);
    let provider = config.provider.ok_or("cloud sync is not configured")?;
    let storage = app::cloud_sync::storage_from_provider(&provider)?;
    storage.list_projects()
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncProjectToCloudRequest {
    local_path: String,
    name: String,
    data: String,
}

#[command]
async fn sync_project_to_cloud(
    state: State<'_, CloudSyncState>,
    request: SyncProjectToCloudRequest,
) -> Result<app::cloud_sync::CloudProjectEntry, String> {
    let path = {
        let guard = state.config_path.lock().unwrap_or_else(|e| e.into_inner());
        guard.clone()
    };
    let mut config = app::cloud_sync::load_cloud_sync_config(&path);
    let provider = config.provider.as_ref().ok_or("cloud sync is not configured")?;
    let storage = app::cloud_sync::storage_from_provider(provider)?;

    let id = config
        .project_ids
        .get(&request.local_path)
        .cloned()
        .unwrap_or_else(|| {
            app::cloud_sync::cloud_id_for_project(&request.name, &request.local_path)
        });

    storage.upload_project(&id,
        &request.name,
        request.data.as_bytes(),
    )?;

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    config.project_ids.insert(request.local_path.clone(), id.clone());
    config.last_sync_at.insert(request.local_path, now);
    app::cloud_sync::save_cloud_sync_config(&path, &config)?;

    Ok(app::cloud_sync::CloudProjectEntry {
        id,
        name: request.name,
        updated_at: now,
        size_bytes: request.data.len() as u64,
    })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncProjectFromCloudRequest {
    cloud_id: String,
}

#[command]
async fn sync_project_from_cloud(
    state: State<'_, CloudSyncState>,
    request: SyncProjectFromCloudRequest,
) -> Result<String, String> {
    let path = {
        let guard = state.config_path.lock().unwrap_or_else(|e| e.into_inner());
        guard.clone()
    };
    let config = app::cloud_sync::load_cloud_sync_config(&path);
    let provider = config.provider.as_ref().ok_or("cloud sync is not configured")?;
    let storage = app::cloud_sync::storage_from_provider(provider)?;
    let data = storage.download_project(&request.cloud_id)?;
    String::from_utf8(data).map_err(|e| e.to_string())
}

#[command]
async fn get_elevenlabs_voice_settings(voice_id: String) -> Result<VoiceSettings, String> {
    let client = elevenlabs::ElevenLabsClient::from_keyring()?;
    client.voice_settings(&voice_id).await
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct CloneVoiceRequest {
    name: String,
    description: Option<String>,
    sample_paths: Vec<String>,
}

/// Clone a voice from one or more sample audio files.
#[command]
async fn clone_elevenlabs_voice(request: CloneVoiceRequest) -> Result<Voice, String> {
    let paths: Vec<std::path::PathBuf> = request
        .sample_paths
        .into_iter()
        .map(std::path::PathBuf::from)
        .collect();
    elevenlabs::clone_voice(&request.name, request.description.as_deref(), &paths).await
}

/// Delete a cloned voice from the ElevenLabs account.
#[command]
async fn delete_elevenlabs_voice(voice_id: String) -> Result<(), String> {
    elevenlabs::delete_voice(&voice_id).await
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReplaceClipVoiceRequest {
    source_path: String,
    offset: f64,
    duration: f64,
    voice: Option<String>,
    model_id: Option<String>,
    stability: Option<f64>,
    similarity_boost: Option<f64>,
    style: Option<f64>,
    speaker_boost: Option<bool>,
    #[serde(default)]
    use_voice_settings: Option<bool>,
    #[serde(default)]
    remove_background_noise: Option<bool>,
}

/// Replace a clip's audio with a cloned voice via ElevenLabs speech-to-speech.
#[command]
async fn replace_clip_voice(
    request: ReplaceClipVoiceRequest,
) -> Result<VoiceReplacement, String> {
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

    elevenlabs::replace_voice(
        std::path::Path::new(&request.source_path),
        request.offset,
        request.duration,
        request.voice.as_deref(),
        request.model_id.as_deref(),
        settings,
        request.remove_background_noise.unwrap_or(true),
    )
    .await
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

#[command]
async fn suggest_sfx(
    _range: Option<Vec<f64>>,
    asset_id: Option<String>,
    library_path: Option<String>,
    apply: Option<bool>,
    max_cues: Option<u32>,
    state: State<'_, ProjectManager>,
) -> Result<Value, String> {
    let apply = apply.unwrap_or(false);
    let _max_cues = max_cues.unwrap_or(10);

    // 1. Get the audio library entries.
    let lib_path = library_path.clone().unwrap_or_else(|| {
        // Fallback to default library dirs if not provided.
        app::audio_library::default_library_dirs()
            .first()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default()
    });
    let library = app::audio_library::scan_audio_library(std::path::Path::new(&lib_path))
        .map_err(|e| e.to_string())?;

    // 2. Resolve transcript segments.
    let mut segments = Vec::new();
    if let Some(id) = &asset_id {
        if let Some(transcript) = state.get_transcript(id) {
            segments.extend(transcript);
        }
    } else {
        let project = state.get_current_project().map_err(|e| e.to_string())?;
        for clip in project.clips.values() {
            if let Some(transcript) = state.get_transcript(&clip.asset_id) {
                segments.extend(transcript);
            }
        }
    }

    // 3. Resolve source path if available.
    let source_path = asset_id.as_ref().and_then(|id| {
        state.get_asset(id).map(|asset| std::path::PathBuf::from(&asset.path))
    });

    // 4. Orchestrate.
    let result = app::sfx_engine::orchestrate_sfx(
        segments.as_slice(),
        source_path.as_deref(),
        &library,
    );

    if apply {
        return Ok(serde_json::json!({
            "error": "Apply not yet implemented on the backend",
            "proposal": result
        }));
    }

    serde_json::to_value(result).map_err(|e| e.to_string())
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

/// Bundled Blender-rendered overlay effects (lightning, light leaks, dust …).
#[command]
async fn list_stock_overlays() -> Result<Vec<app::stock_effects::StockOverlay>, String> {
    Ok(app::stock_effects::catalog())
}

/// Materialise a bundled overlay into the cache and return its file path.
#[command]
async fn ensure_stock_overlay(id: String) -> Result<String, String> {
    app::stock_effects::ensure_path(&id).map(|path| path.to_string_lossy().to_string())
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

/// Most images attached to one Director turn.
const MAX_CHAT_IMAGES: usize = 4;

/// Capture a single still from a source file for the Director to look at.
#[command]
async fn capture_frame(
    path: String,
    at: f64,
    width: Option<u32>,
) -> Result<FrameCapture, String> {
    let width = width.unwrap_or(640);
    tokio::task::spawn_blocking(move || {
        app::frame_probe::capture_frame(Path::new(&path), at, width)
    })
    .await
    .map_err(|e| format!("frame capture failed: {e}"))?
}

/// Compose a numbered grid of stills across a source range.
#[command]
async fn contact_sheet(
    path: String,
    start: Option<f64>,
    end: Option<f64>,
    count: Option<u32>,
    cols: Option<u32>,
    width: Option<u32>,
) -> Result<ContactSheet, String> {
    let source = Path::new(&path).to_path_buf();
    // Default the range to the whole file so "look at this clip" needs no math.
    let duration = if start.is_none() || end.is_none() {
        MediaEngine::get_metadata(&source)
            .ok()
            .and_then(|meta| meta["format"]["duration"].as_f64())
            .unwrap_or(0.0)
    } else {
        0.0
    };
    let start = start.unwrap_or(0.0);
    let end = end.unwrap_or(if duration > 0.0 { duration } else { start });
    let count = count.unwrap_or(9);
    let cols = cols.unwrap_or(3);
    let width = width.unwrap_or(480);

    tokio::task::spawn_blocking(move || {
        app::frame_probe::contact_sheet(&source, start, end, count, cols, width)
    })
    .await
    .map_err(|e| format!("contact sheet failed: {e}"))?
}

/// Report what the selected model can accept (currently: images).
#[command]
fn model_capabilities(model: String) -> Value {
    serde_json::json!({
        "model": model,
        "vision": app::ai_provider::model_supports_vision(&model),
    })
}

/// Append edit events to the project's rolling history log (bounded).
#[command]
fn append_edit_events(project_id: String, events: Vec<Value>) -> Result<usize, String> {
    app::edit_history::append_events(&project_id, &events)
}

/// Propose memory entries from user-reverted Director edits.
#[command]
async fn analyze_reversal_lessons(
    project_id: String,
    min_count: Option<u32>,
) -> Result<Vec<app::reversal_analyzer::MemoryCandidate>, String> {
    let events = app::edit_history::read_events(&project_id, 500)?;
    Ok(app::reversal_analyzer::analyze_reversals(
        &events,
        min_count.unwrap_or(3),
    ))
}

/// Read the most recent edit events for a project, oldest first.
#[command]
fn read_edit_events(project_id: String, limit: Option<usize>) -> Result<Vec<Value>, String> {
    app::edit_history::read_events(&project_id, limit.unwrap_or(200))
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

/// Grade `path` toward the look of `reference_path` instead of toward fixed ideals.
#[command]
async fn match_color_to_reference(
    target_path: String,
    target_at: f64,
    reference_path: String,
    reference_at: f64,
) -> Result<app::analysis_engine::ColorMatch, String> {
    app::analysis_engine::compare_color(
        Path::new(&target_path),
        target_at,
        Path::new(&reference_path),
        reference_at,
    )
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
async fn list_builtin_luts() -> Result<Vec<app::lut_engine::BuiltinLut>, String> {
    app::lut_engine::ensure_builtin_luts()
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

/// Read a UTF-8 text file (subtitles, EDLs, …).
#[command]
async fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("failed to read {}: {}", path, e))
}

/// Write a UTF-8 text file, creating it if needed.
#[command]
async fn write_text_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("failed to write {}: {}", path, e))
}

/// A recoverable autosave snapshot on disk.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct RecoverySnapshot {
    path: String,
    /// Seconds since the UNIX epoch.
    modified_at: u64,
    size: u64,
}

fn recovery_dir() -> Result<std::path::PathBuf, String> {
    app::media_engine::cache_subdir("recovery")
}

/// Persist a recovery snapshot so a crash or force-quit never loses work.
///
/// Writes a stable `<id>.autosave` for the latest state plus a timestamped
/// backup. Older copies are pruned to the five most recent, which is enough to
/// step back one or two autosaves without filling the cache.
#[command]
async fn save_recovery_snapshot(project_id: String, data: String) -> Result<String, String> {
    let dir = recovery_dir()?;
    let safe_id: String = project_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let id = if safe_id.is_empty() {
        "untitled".to_string()
    } else {
        safe_id
    };

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let latest = dir.join(format!("{}.autosave", id));
    let timestamped = dir.join(format!("{}-{}.autosave", id, now));
    std::fs::write(&timestamped, &data).map_err(|e| e.to_string())?;
    std::fs::write(&latest, &data).map_err(|e| e.to_string())?;

    // Prune older timestamped snapshots for this project, keeping the five latest.
    if let Ok(entries) = std::fs::read_dir(&dir) {
        let mut files: Vec<(std::path::PathBuf, u64)> = entries
            .flatten()
            .filter_map(|entry| {
                let path = entry.path();
                let name = path.file_name()?.to_str()?;
                if !name.starts_with(&format!("{}-", id)) || !name.ends_with(".autosave") {
                    return None;
                }
                let modified = entry
                    .metadata()
                    .ok()?
                    .modified()
                    .ok()?
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()?
                    .as_secs();
                Some((path, modified))
            })
            .collect();
        files.sort_by_key(|(_, modified)| std::cmp::Reverse(*modified));
        for (path, _) in files.into_iter().skip(5) {
            let _ = std::fs::remove_file(path);
        }
    }

    Ok(latest.to_string_lossy().to_string())
}

#[command]
async fn list_recovery_snapshots() -> Result<Vec<RecoverySnapshot>, String> {
    let dir = recovery_dir()?;
    let mut snapshots = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("autosave") {
                continue;
            }
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            let modified_at = metadata
                .modified()
                .ok()
                .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            snapshots.push(RecoverySnapshot {
                path: path.to_string_lossy().to_string(),
                modified_at,
                size: metadata.len(),
            });
        }
    }
    snapshots.sort_by_key(|snapshot| std::cmp::Reverse(snapshot.modified_at));
    Ok(snapshots)
}

/// Drop recovery snapshots once the project has been saved normally.
#[command]
async fn delete_recovery_snapshots() -> Result<(), String> {
    let dir = recovery_dir()?;
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("autosave") {
                let _ = std::fs::remove_file(path);
            }
        }
    }
    Ok(())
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
    lesson_state: State<'_, LessonManagerState>,
    model: String,
    prompt: String,
    project_context: Option<String>,
    image_paths: Option<Vec<String>>,
) -> Result<String, String> {
    let provider = state.provider();
    let lessons = {
        let manager = lesson_state.manager.lock().unwrap_or_else(|e| e.into_inner());
        manager.find_relevant_lessons(&prompt, 5)
    };

    // Captured stills ride along with the prompt as image parts. Both provider
    // adapters already know how to encode them; the cap keeps a runaway frame
    // loop from turning one turn into a huge request.
    let mut content = vec![app::ai_provider::MessageContent::Text(prompt)];
    for path in image_paths.unwrap_or_default().into_iter().take(MAX_CHAT_IMAGES) {
        let mime = app::ai_provider::image_mime_type(&path).to_string();
        content.push(app::ai_provider::MessageContent::Image { path, mime_type: mime });
    }

    // Construct the message history. For now, it's just the current user prompt.
    let messages = vec![app::ai_provider::Message { role: "user".to_string(), content }];

    match project_context {
        Some(ctx) => {
            provider
                .chat_with_tools(&model, messages, &ctx, &lessons)
                .await
                .map_err(|e| e.to_string())
        }
        None => provider
            .chat(&model, messages)
            .await
            .map_err(|e| e.to_string()),
    }
}

/// One transcript segment plus its timing, used by the dubbing flow.
#[derive(serde::Serialize, serde::Deserialize)]
struct TranslateSegment {
    start: f64,
    end: f64,
    text: String,
}

/// Translate transcript segments while preserving their timings.
///
/// Uses the configured AI provider and asks for strict JSON so the caller can
/// place the translated lines back on the timeline.
#[command]
async fn translate_segments(
    state: State<'_, AiProviderState>,
    segments: Vec<TranslateSegment>,
    target_language: String,
) -> Result<Vec<TranslateSegment>, String> {
    if segments.is_empty() {
        return Ok(Vec::new());
    }
    let config = state.current_config();
    let provider = state.provider();
    let json = serde_json::to_string(&segments).map_err(|e| e.to_string())?;
    let prompt = format!(
        "Translate the following subtitle segments into {}. Keep `start` and `end` exactly as they are; translate only `text`. Return ONLY a JSON array of the same shape: [{{\"start\":number,\"end\":number,\"text\":string}}]. Do not add markdown fences or commentary.\n\n{}",
        target_language, json
    );
    let messages = vec![app::ai_provider::Message {
        role: "user".to_string(),
        content: vec![app::ai_provider::MessageContent::Text(prompt)],
    }];
    let response = provider
        .chat(&config.model, messages)
        .await
        .map_err(|e| e.to_string())?;
    let cleaned = response
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    let translated: Vec<TranslateSegment> = serde_json::from_str(cleaned)
        .map_err(|e| format!("could not parse translated segments: {}", e))?;
    Ok(translated)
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
        match provider.provider().chat(&request.model,
            vec![app::ai_provider::Message {
                role: "user".to_string(),
                content: vec![app::ai_provider::MessageContent::Text(enhancement_prompt)],
            }]
        ).await {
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
        video_path: None,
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
        match provider.provider().chat(&request.model,
            vec![app::ai_provider::Message {
                role: "user".to_string(),
                content: vec![app::ai_provider::MessageContent::Text(enhancement_prompt)],
            }]
        ).await {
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
        .chat(
            &model,
            vec![app::ai_provider::Message {
                role: "user".to_string(),
                content: vec![app::ai_provider::MessageContent::Text(enhancement_prompt)],
            }],
        )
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
        .manage(CloudSyncState::new())
        .manage(AiProviderState::new(ProviderConfig {
            provider: "ollama".to_string(),
            base_url: "http://localhost:11434".to_string(),
            api_key: None,
            model: "llama3.2".to_string(),
        }))
        .manage(Arc::new(AtomicBool::new(false)))
        .setup(|app| {
            app.manage(LessonManagerState::new(app.handle()));
            if let Ok(memory_state) = DirectorMemoryState::new(app.handle()) {
                app.manage(memory_state);
            }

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
            upscale_media,
            detect_hw_encoders,
            save_project,
            load_project,
            read_text_file,
            write_text_file,
            save_recovery_snapshot,
            list_recovery_snapshots,
            delete_recovery_snapshots,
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
            clone_elevenlabs_voice,
            delete_elevenlabs_voice,
            replace_clip_voice,
            list_ollama_models,
            transcribe_voice_note,
            hyperframes_status,
            list_motion_graphics,
            list_stock_overlays,
            ensure_stock_overlay,
            render_captions,
            render_composition,
            render_motion_graphic,
            get_app_dirs,
            list_media_pool,
            capture_frame,
            contact_sheet,
            model_capabilities,
            append_edit_events,
            read_edit_events,
            analyze_reversal_lessons,
            ensure_live_segmenter_model,
            save_capture_blob,
            detect_scene_cuts,
            analyze_scenes,
            analyze_media_color,
            match_color_to_reference,
            detect_beats,
            scan_audio_library,
            get_environment_status,
            generate_sticker,
            list_stickers,
            list_builtin_luts,
            import_sticker_file,
            delete_sticker_file,
            list_recording_devices,
            list_displays,
            start_recording,
            stop_recording,
            chat_with_ai,
            critique_cut,
            generate_pacing_plan,
            translate_segments,
            record_ai_lesson,
            reflect_on_mistake,
            load_director_memory,
            save_director_memory_entry,
            delete_director_memory_entry,
            find_relevant_memory,
            import_lessons_to_memory,
            run_director_workflow,
            generate_blueprint,
            generate_edit_from_source,
            generate_refinement_plan,
            suggest_finishing_pass,
            configure_cloud_sync,
            get_cloud_sync_config,
            disconnect_cloud_sync,
            list_cloud_projects,
            sync_project_to_cloud,
            sync_project_from_cloud,
            validate_blueprint,
            add_reference_asset,
            remove_reference_asset,
            list_reference_assets,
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
