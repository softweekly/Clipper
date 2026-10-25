// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use app::ai_engine::{AiEngine, ModelInfo, TranscriptionSegment};
use app::mcp_bridge::McpBridge;
use app::mcp_commands;
use app::media_engine::{CaptionSegment, MediaEngine, RenderSegment};
use app::ollama_client::OllamaClient;
use app::project_manager::{ProjectManager, RecordingArea};
use app::segmentation_engine::{SegmentationEngine, SegmentationModel};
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
    let paths = MediaEngine::extract_filmstrip(
        Path::new(&input_path),
        Path::new(&output_dir),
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
    MediaEngine::extract_waveform(Path::new(&input_path), sample_count).map_err(|e| e.to_string())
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
async fn remove_background(input_path: String, output_path: String) -> Result<(), String> {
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
    output_path: String,
    crop: Option<RecordingArea>,
    record_mic: bool,
) -> Result<(), String> {
    state
        .start_recording(Path::new(&output_path), crop, record_mic)
        .map_err(|e| e.to_string())
}

#[command]
async fn stop_recording(state: State<'_, MediaEngine>) -> Result<(), String> {
    state.stop_recording().map_err(|e| e.to_string())
}

#[command]
async fn chat_with_ai(
    state: State<'_, OllamaClient>,
    model: String,
    prompt: String,
    project_context: Option<String>,
) -> Result<String, String> {
    match project_context {
        Some(ctx) => state.chat_with_tools(&model, &prompt, &ctx).await,
        None => state.chat(&model, &prompt).await,
    }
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
        .manage(OllamaClient::new("http://10.0.0.252:11434".to_string()))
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
            generate_proxy,
            detect_hw_encoders,
            save_project,
            load_project,
            generate_captions,
            remove_background,
            download_model,
            check_whisper_status,
            start_recording,
            stop_recording,
            chat_with_ai,
            mcp_invoke_tool
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
