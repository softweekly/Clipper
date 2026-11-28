//! Local audio-library scanner for music and SFX.
//!
//! Users can point Clipper at a folder of audio files. The scanner returns
//! entries with duration and a heuristic category (music vs SFX). Results are
//! displayed in the AudioLibrary panel and can be imported onto the timeline.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// A single audio file discovered in the user's library folder.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioLibraryEntry {
    pub name: String,
    pub path: String,
    /// Duration in seconds, if ffprobe could read it.
    pub duration: Option<f64>,
    /// Heuristic category based on duration.
    pub category: AudioLibraryCategory,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum AudioLibraryCategory {
    Music,
    Sfx,
    Unknown,
}

const AUDIO_EXTENSIONS: &[&str] = &["mp3", "wav", "m4a", "aac", "flac", "ogg", "wma"];

fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            let ext = ext.to_ascii_lowercase();
            AUDIO_EXTENSIONS.contains(&ext.as_str())
        })
        .unwrap_or(false)
}

/// Heuristic category: short clips are SFX, longer ones are music.
fn category_from_duration(duration: Option<f64>) -> AudioLibraryCategory {
    match duration {
        Some(d) if d > 0.0 && d < 15.0 => AudioLibraryCategory::Sfx,
        Some(d) if d >= 15.0 => AudioLibraryCategory::Music,
        _ => AudioLibraryCategory::Unknown,
    }
}

/// Try to read duration from ffprobe metadata.
fn read_duration(path: &Path) -> Option<f64> {
    let metadata = crate::media_engine::MediaEngine::get_metadata(path).ok()?;
    metadata
        .get("format")
        .and_then(|f| f.get("duration"))
        .and_then(|d| d.as_str())
        .and_then(|d| d.parse::<f64>().ok())
        .filter(|d| *d > 0.0)
}

/// Scan a folder for audio files and return metadata for each.
pub fn scan_audio_library(dir: &Path) -> Result<Vec<AudioLibraryEntry>, String> {
    if !dir.exists() {
        return Err(format!("directory not found: {}", dir.display()));
    }
    if !dir.is_dir() {
        return Err(format!("not a directory: {}", dir.display()));
    }

    let mut entries: Vec<AudioLibraryEntry> = std::fs::read_dir(dir)
        .map_err(|e| format!("could not read directory {}: {}", dir.display(), e))?
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            let path = entry.path();
            path.is_file() && is_audio_file(&path)
        })
        .map(|entry| {
            let path = entry.path();
            let duration = read_duration(&path);
            AudioLibraryEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                path: path.to_string_lossy().to_string(),
                duration,
                category: category_from_duration(duration),
            }
        })
        .collect();

    entries.sort_by_key(|a| a.name.to_lowercase());
    Ok(entries)
}

/// Resolve common SFX/music library locations.
pub fn default_library_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(documents) = dirs::document_dir() {
        dirs.push(documents.join("Clipper Audio"));
        dirs.push(documents.join("Audio"));
    }
    if let Some(music) = dirs::audio_dir() {
        dirs.push(music);
    }
    dirs
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn empty_dir_returns_empty() {
        let dir = std::env::temp_dir().join(format!("clipper-audio-empty-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let entries = scan_audio_library(&dir).expect("scan");
        assert!(entries.is_empty());
    }

    #[test]
    fn missing_dir_errors() {
        let dir = std::env::temp_dir().join("clipper-audio-definitely-missing-12345");
        let err = scan_audio_library(&dir).expect_err("missing");
        assert!(err.contains("directory not found"));
    }

    #[test]
    fn duration_category_thresholds() {
        assert_eq!(category_from_duration(Some(5.0)), AudioLibraryCategory::Sfx);
        assert_eq!(
            category_from_duration(Some(20.0)),
            AudioLibraryCategory::Music
        );
        assert_eq!(category_from_duration(None), AudioLibraryCategory::Unknown);
    }
}
