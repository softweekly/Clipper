// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod media_engine;
mod ai_engine;
mod project_manager;
mod mcp_commands;
mod ollama_client;

use media_engine::{MediaEngine, RenderSegment, CaptionSegment};
use ai_engine::AiEngine;
use project_manager::{ProjectManager, RecordingArea};
use ollama_client::OllamaClient;
use std::path::Path;
use tauri::{command, State};
use serde_json::Value;

#[command]
async fn get_media_metadata(path: String) -> Result<Value, String> {
    MediaEngine::get_metadata(Path::new(&path))
        .map_err(|e| e.to_string())
}

#[command]
async fn trim_media(input_path: String, output_path: String, start: f64, duration: f64) -> Result<(), String> {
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
    output_path: String,
    width: u32,
    height: u32,
    fps: u32,
    captions: Vec<CaptionSegment>,
) -> Result<(), String> {
    MediaEngine::render_timeline(
        &segments,
        Path::new(&output_path),
        (width, height),
        fps,
        &captions,
    )
    .map_err(|e| e.to_string())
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

    Ok(paths.into_iter().map(|p| p.to_string_lossy().to_string()).collect())
}

#[command]
async fn generate_captions(path: String) -> Result<Vec<ai_engine::TranscriptionSegment>, String> {
    AiEngine::transcribe(Path::new(&path))
        .await
        .map_err(|e| e.to_string())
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
    MediaEngine::render_sequence(&paths, Path::new(&output_path))
        .map_err(|e| e.to_string())
}

#[command]
async fn start_recording(
    state: State<'_, MediaEngine>, 
    output_path: String, 
    crop: Option<RecordingArea>, 
    record_mic: bool
) -> Result<(), String> {
    state.start_recording(Path::new(&output_path), crop, record_mic)
        .map_err(|e| e.to_string())
}

#[command]
async fn stop_recording(state: State<'_, MediaEngine>) -> Result<(), String> {
    state.stop_recording()
        .map_err(|e| e.to_string())
}

#[command]
async fn chat_with_ai(
    state: State<'_, OllamaClient>,
    model: String,
    prompt: String,
) -> Result<String, String> {
    state.chat(&model, &prompt)
        .await
        .map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(MediaEngine::new())
        .manage(ProjectManager::new())
        .manage(OllamaClient::new("http://10.0.0.252:11434".to_string()))
        .invoke_handler(tauri::generate_handler![
            get_media_metadata,
            trim_media,
            render_sequence,
            export_timeline,
            extract_thumbnails,
            save_project,
            load_project,
            generate_captions,
            start_recording,
            stop_recording,
            chat_with_ai
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
