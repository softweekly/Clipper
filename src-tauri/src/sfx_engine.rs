//! SFX orchestrator for automated sound design.
//!
//! This module detects "cues" in a project (via transcript keywords or scene changes)
//! and matches them with the best candidates from the local audio library.

use crate::ai_engine::TranscriptionSegment;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

/// A detected cue that warrants a sound effect.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SfxCue {
    /// Time of the cue in the timeline, in seconds.
    pub time: f64,
    /// The keyword or event that triggered the cue (e.g., "door slam", "scene change").
    pub trigger: String,
    /// Confidence score (0..1).
    pub confidence: f64,
    /// The matched asset from the library, if found.
    pub matched_asset: Option<AudioLibraryMatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioLibraryMatch {
    pub asset_id: String,
    pub name: String,
    pub score: f64,
}

/// A proposal for an SFX placement.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SfxPlacement {
    pub cue: SfxCue,
    pub start_time: f64,
    pub volume: f64,
    pub fade_in: f64,
    pub fade_out: f64,
}

/// Result of the SFX orchestration pass.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SfxOrchestrationResult {
    pub placements: Vec<SfxPlacement>,
    pub missing_cues: Vec<SfxCue>,
}

/// Basic lexicon mapping keywords to SFX categories.
/// In a real production app, this would be a larger external JSON file.
fn get_sfx_lexicon() -> HashMap<&'static str, &'static str> {
    let mut lexicon = HashMap::new();
    // Mechanical / Household
    lexicon.insert("door", "door");
    lexicon.insert("slam", "impact");
    lexicon.insert("click", "click");
    lexicon.insert("key", "click");
    lexicon.insert("lock", "mechanical");
    // Human / Vocal
    lexicon.insert("laugh", "laugh");
    lexicon.insert("gasp", "human");
    lexicon.insert("scream", "human");
    lexicon.insert("sigh", "human");
    // Nature / Environment
    lexicon.insert("wind", "wind");
    lexicon.insert("rain", "rain");
    lexicon.insert("thunder", "thunder");
    lexicon.insert("bird", "nature");
    // Cinematic / UI
    lexicon.insert("whoosh", "whoosh");
    lexicon.insert("boom", "impact");
    lexicon.insert("ding", "ui");
    lexicon.insert("alert", "ui");
    lexicon
}

/// Detect cues based on the provided transcript segments.
pub fn detect_transcript_cues(segments: &[TranscriptionSegment]) -> Vec<SfxCue> {
    let lexicon = get_sfx_lexicon();
    let mut cues = Vec::new();

    for segment in segments {
        let text = segment.text.to_lowercase();
        for (keyword, category) in &lexicon {
            if text.contains(keyword) {
                cues.push(SfxCue {
                    time: segment.start,
                    trigger: format!("{} ({})", keyword, category),
                    confidence: 0.8,
                    matched_asset: None,
                });
            }
        }
    }

    // Deduplicate cues within 0.5s
    cues.sort_by(|a, b| {
        a.time
            .partial_cmp(&b.time)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut filtered = Vec::new();
    for cue in cues {
        if filtered
            .last()
            .map_or(true, |prev: &SfxCue| cue.time - prev.time > 0.5)
        {
            filtered.push(cue);
        }
    }
    filtered
}

/// Detect cues based on scene changes in a source file.
pub fn detect_scene_cues(
    path: &Path,
    threshold: f64,
    min_length: f64,
) -> Result<Vec<SfxCue>, String> {
    let cuts = crate::analysis_engine::detect_scenes(path, threshold, min_length)?;
    Ok(cuts
        .into_iter()
        .map(|cut| SfxCue {
            time: cut.time,
            trigger: "scene change".to_string(),
            confidence: 0.5,
            matched_asset: None,
        })
        .collect())
}

/// Match a cue to the best asset in the provided library.
pub fn match_cue_to_library(cue: &mut SfxCue, library: &[crate::audio_library::AudioLibraryEntry]) {
    let trigger = cue.trigger.to_lowercase();
    let mut best_match: Option<AudioLibraryMatch> = None;
    let mut max_score = 0.0;

    for entry in library {
        let name = entry.name.to_lowercase();
        let mut score = 0.0;

        // Exact keyword match in name
        for word in trigger.split_whitespace() {
            if name.contains(word) {
                score += 0.5;
            }
        }

        // Category match (Sfx only)
        if entry.category == crate::audio_library::AudioLibraryCategory::Sfx {
            score += 0.1;
        }

        if score > max_score {
            max_score = score;
            best_match = Some(AudioLibraryMatch {
                asset_id: entry.path.clone(),
                name: entry.name.clone(),
                score,
            });
        }
    }

    if max_score > 0.2 {
        cue.matched_asset = best_match;
    }
}

/// Orchestrate the SFX pass: detect, match, and propose placements.
pub fn orchestrate_sfx(
    transcript_segments: &[TranscriptionSegment],
    source_path: Option<&Path>,
    library: &[crate::audio_library::AudioLibraryEntry],
) -> SfxOrchestrationResult {
    let mut all_cues = detect_transcript_cues(transcript_segments);

    if let Some(path) = source_path {
        if let Ok(scene_cues) = detect_scene_cues(path, 0.3, 1.0) {
            all_cues.extend(scene_cues);
        }
    }

    all_cues.sort_by(|a, b| {
        a.time
            .partial_cmp(&b.time)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut placements = Vec::new();
    let mut missing = Vec::new();

    for mut cue in all_cues {
        match_cue_to_library(&mut cue, library);

        if let Some(_matched) = &cue.matched_asset {
            placements.push(SfxPlacement {
                cue: cue.clone(),
                start_time: cue.time - 0.1, // Slight lead-in
                volume: 0.7,
                fade_in: 0.05,
                fade_out: 0.2,
            });
        } else {
            missing.push(cue);
        }
    }

    SfxOrchestrationResult {
        placements,
        missing_cues: missing,
    }
}

// Removed dummy TranscriptSegment struct in favor of crate::ai_engine::TranscriptionSegment
