//! Source analysis used by the AI tool layer: scene-change detection for
//! suggested cuts, and colour/exposure analysis for automatic colour correction.
//!
//! Both functions shell out to FFmpeg (already a hard dependency) so no extra
//! decoding stack is needed, and both are deterministic and unit-testable.

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneCut {
    /// Absolute source time of the detected cut, in seconds.
    pub time: f64,
    /// Scene-change score reported by FFmpeg's `scdet` filter (0..100).
    pub score: f64,
}

/// Detect scene changes in a source file.
///
/// `threshold` is FFmpeg's `scdet` threshold (percentage of change, 0..100 as
/// accepted by the filter; callers pass 0..1 and it is scaled here).
/// `min_scene_length` drops cuts that are closer together than the given number
/// of seconds, which avoids clusters of near-duplicate cuts in fast motion.
pub fn detect_scenes(
    path: &Path,
    threshold: f64,
    min_scene_length: f64,
) -> Result<Vec<SceneCut>, String> {
    if !path.exists() {
        return Err(format!("source not found: {}", path.display()));
    }
    // Callers pass a 0..1 sensitivity; FFmpeg's `scdet` threshold is a 0..100
    // percentage. A factor of 25 keeps the default 0.35 close to FFmpeg's own
    // default of 10 while still catching colour-only cuts (which score ~15).
    let threshold = (threshold.clamp(0.0, 1.0) * 25.0).max(1.0);
    let filter = format!(
        "scdet=threshold={threshold:.2},metadata=print:file=-",
        threshold = threshold
    );

    let output = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-nostats",
            "-i",
            path.to_str().ok_or("invalid source path")?,
            "-vf",
            &filter,
            "-f",
            "null",
            "-",
        ])
        .output()
        .map_err(|e| format!("ffmpeg scene detection failed: {}", e))?;

    // `metadata=print:file=-` writes to stdout; FFmpeg progress goes to stderr.
    let text = String::from_utf8_lossy(&output.stdout);
    if text.trim().is_empty() && !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let mut cuts: Vec<SceneCut> = Vec::new();
    let mut current_time: Option<f64> = None;

    for line in text.lines() {
        let line = line.trim();
        if let Some(rest) = line.split("pts_time:").nth(1) {
            current_time = rest
                .split_whitespace()
                .next()
                .and_then(|value| value.parse::<f64>().ok());
            continue;
        }
        if let Some(rest) = line.split("lavfi.scd.score=").nth(1) {
            let score = rest
                .split_whitespace()
                .next()
                .and_then(|value| value.parse::<f64>().ok())
                .unwrap_or(0.0);
            if let Some(time) = current_time {
                if score >= threshold && time > 0.0 {
                    cuts.push(SceneCut { time, score });
                }
            }
        }
    }

    cuts.sort_by(|a, b| {
        a.time
            .partial_cmp(&b.time)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    // Enforce a minimum gap between cuts, keeping the strongest of a cluster.
    let mut filtered: Vec<SceneCut> = Vec::new();
    for cut in cuts {
        match filtered.last() {
            Some(previous) if cut.time - previous.time < min_scene_length => {
                if cut.score > previous.score {
                    filtered.pop();
                    filtered.push(cut);
                }
            }
            _ => filtered.push(cut),
        }
    }

    Ok(filtered)
}

/// A detected scene range inside a source.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneRange {
    /// Start time in the source, in seconds.
    pub start: f64,
    /// End time in the source, in seconds.
    pub end: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scene_type: Option<String>,
}

/// Result of analysing a source into scenes.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneAnalysis {
    /// Detected scene ranges.
    pub scenes: Vec<SceneRange>,
    /// Number of raw cuts found before clustering.
    pub cut_count: usize,
}

/// Analyse a video source and return contiguous scene ranges.
///
/// Uses the existing `detect_scenes` cut detector and turns the cut list into
/// full source-time ranges. Non-video sources return a single scene covering
/// the whole duration.
pub fn analyze_scenes(
    path: &Path,
    threshold: f64,
    min_scene_length: f64,
) -> Result<SceneAnalysis, String> {
    if !path.exists() {
        return Err(format!("source not found: {}", path.display()));
    }

    let duration = crate::media_engine::MediaEngine::get_metadata(path)
        .ok()
        .and_then(|m| m.get("format").and_then(|f| f.get("duration")).cloned())
        .and_then(|d| d.as_str().and_then(|s| s.parse::<f64>().ok()))
        .unwrap_or(0.0);

    if duration <= 0.0 {
        return Ok(SceneAnalysis {
            scenes: vec![SceneRange {
                start: 0.0,
                end: 0.0,
                label: None,
                scene_type: None,
            }],
            cut_count: 0,
        });
    }

    let cuts = detect_scenes(path, threshold, min_scene_length)?;
    let mut scenes: Vec<SceneRange> = Vec::new();
    let mut previous = 0.0f64;

    for cut in &cuts {
        let start = previous;
        let end = cut.time.clamp(start, duration);
        if end - start >= min_scene_length {
            scenes.push(SceneRange {
                start,
                end,
                label: None,
                scene_type: None,
            });
        }
        previous = end;
    }

    if previous < duration && duration - previous >= min_scene_length {
        scenes.push(SceneRange {
            start: previous,
            end: duration,
            label: None,
            scene_type: None,
        });
    }

    Ok(SceneAnalysis {
        scenes,
        cut_count: cuts.len(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorStats {
    /// Mean luma, 0..255.
    pub luma: f64,
    /// Luma standard deviation (contrast proxy).
    pub contrast: f64,
    /// Mean HSV saturation, 0..1.
    pub saturation: f64,
    /// Suggested `brightness` effect value (100 = unchanged).
    pub brightness_effect: f64,
    /// Suggested `contrast` effect value (100 = unchanged).
    pub contrast_effect: f64,
    /// Suggested `saturate` effect value (100 = unchanged).
    pub saturation_effect: f64,
    /// One-line explanation of what was detected.
    pub diagnosis: String,
}

/// Result of matching one clip's look to a reference.
///
/// Unlike [`ColorStats`], which grades toward fixed ideals, these values move the
/// target *toward the reference*: 100 means "leave it alone".
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorMatch {
    pub brightness_effect: f64,
    pub contrast_effect: f64,
    pub saturation_effect: f64,
    /// How far apart the two looks were, 0..1 (0 = already matching).
    pub difference: f64,
    pub diagnosis: String,
}

/// Effect clamps for matching. Wider than the normalizer's, because matching a
/// deliberately moody reference may legitimately need a bigger swing.
const MATCH_BRIGHTNESS_RANGE: (f64, f64) = (60.0, 160.0);
const MATCH_CONTRAST_RANGE: (f64, f64) = (60.0, 170.0);
const MATCH_SATURATION_RANGE: (f64, f64) = (50.0, 175.0);

/// Derive the corrections that move `target` toward `reference`.
///
/// Pure so it can be tested without decoding a single frame.
pub fn color_match_from_stats(target: &ColorStats, reference: &ColorStats) -> ColorMatch {
    // Brightness is additive on the effect scale the app already uses: 2.55
    // luma units per point (the inverse of `analyze_color`'s mapping).
    let brightness_effect = (100.0 + (reference.luma - target.luma) / 2.55)
        .clamp(MATCH_BRIGHTNESS_RANGE.0, MATCH_BRIGHTNESS_RANGE.1);

    // Contrast and saturation are multiplicative in FFmpeg (`eq=contrast=1.2`),
    // so they are ratios, not differences. Guard a near-zero denominator.
    let contrast_ratio = if target.contrast > 1.0 {
        reference.contrast / target.contrast
    } else {
        1.0
    };
    let contrast_effect =
        (100.0 * contrast_ratio).clamp(MATCH_CONTRAST_RANGE.0, MATCH_CONTRAST_RANGE.1);

    let saturation_ratio = if target.saturation > 0.01 {
        reference.saturation / target.saturation
    } else {
        1.0
    };
    let saturation_effect =
        (100.0 * saturation_ratio).clamp(MATCH_SATURATION_RANGE.0, MATCH_SATURATION_RANGE.1);

    // How different the two frames were, so the UI can say "already close".
    let luma_gap = (reference.luma - target.luma).abs() / 255.0;
    let contrast_gap = (reference.contrast - target.contrast).abs() / 100.0;
    let saturation_gap = (reference.saturation - target.saturation).abs();
    let difference = ((luma_gap + contrast_gap + saturation_gap) / 3.0).clamp(0.0, 1.0);

    let mut notes: Vec<String> = Vec::new();
    if (brightness_effect - 100.0).abs() >= 2.0 {
        notes.push(if brightness_effect > 100.0 {
            "reference is brighter".to_string()
        } else {
            "reference is darker".to_string()
        });
    }
    if (contrast_effect - 100.0).abs() >= 3.0 {
        notes.push(if contrast_effect > 100.0 {
            "reference has more contrast".to_string()
        } else {
            "reference is flatter".to_string()
        });
    }
    if (saturation_effect - 100.0).abs() >= 3.0 {
        notes.push(if saturation_effect > 100.0 {
            "reference is more saturated".to_string()
        } else {
            "reference is more muted".to_string()
        });
    }
    if notes.is_empty() {
        notes.push("looks already match".to_string());
    }

    ColorMatch {
        brightness_effect: round_to(brightness_effect, 0.5),
        contrast_effect: round_to(contrast_effect, 0.5),
        saturation_effect: round_to(saturation_effect, 0.5),
        difference: round_to(difference, 0.001),
        diagnosis: notes.join(", "),
    }
}

/// Compare one frame of `target` against one frame of `reference`.
pub fn compare_color(
    target: &Path,
    target_at: f64,
    reference: &Path,
    reference_at: f64,
) -> Result<ColorMatch, String> {
    let target_stats = analyze_color(target, target_at)?;
    let reference_stats = analyze_color(reference, reference_at)?;
    Ok(color_match_from_stats(&target_stats, &reference_stats))
}

const TARGET_LUMA: f64 = 118.0;
const LOW_CONTRAST: f64 = 42.0;
const HIGH_CONTRAST: f64 = 92.0;
const LOW_SATURATION: f64 = 0.22;
const HIGH_SATURATION: f64 = 0.72;

fn round_to(value: f64, step: f64) -> f64 {
    (value / step).round() * step
}

/// Analyze a single frame of a source and suggest colour corrections.
pub fn analyze_color(path: &Path, at: f64) -> Result<ColorStats, String> {
    if !path.exists() {
        return Err(format!("source not found: {}", path.display()));
    }

    let dir = crate::media_engine::resolve_scratch_dir(&format!(
        "analysis-{}",
        crate::media_engine::cache_key(path, "color")
    ))?;
    let frame = dir.join("frame.png");
    crate::media_engine::MediaEngine::extract_thumbnail(path, &frame, at.max(0.0))?;

    let image = image::open(&frame).map_err(|e| format!("could not read frame: {}", e))?;
    let rgb = image.to_rgb8();
    let (width, height) = (rgb.width(), rgb.height());
    if width == 0 || height == 0 {
        return Err("frame had no pixels".to_string());
    }

    let mut luma_sum = 0.0f64;
    let mut luma_sq_sum = 0.0f64;
    let mut saturation_sum = 0.0f64;
    let total = (width as f64) * (height as f64);

    // Sample at most ~40k pixels; full 4K frames are unnecessary for statistics.
    let step = (((width as f64 * height as f64) / 40_000.0).sqrt().ceil() as u32).max(1);

    let mut count = 0.0;
    for y in (0..height).step_by(step as usize) {
        for x in (0..width).step_by(step as usize) {
            let pixel = rgb.get_pixel(x, y);
            let (r, g, b) = (pixel[0] as f64, pixel[1] as f64, pixel[2] as f64);
            let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            luma_sum += luma;
            luma_sq_sum += luma * luma;

            let max = r.max(g).max(b);
            let min = r.min(g).min(b);
            let saturation = if max > 0.0 { (max - min) / max } else { 0.0 };
            saturation_sum += saturation;
            count += 1.0;
        }
    }

    if count == 0.0 {
        return Err("frame had no samples".to_string());
    }

    let luma = luma_sum / count;
    let variance = (luma_sq_sum / count - luma * luma).max(0.0);
    let contrast = variance.sqrt();
    let saturation = saturation_sum / count;
    let _ = total; // kept for readability of the sampling logic

    // Brightness: move the mean luma toward the target, capped to a tasteful range.
    let brightness_effect = (100.0 + (TARGET_LUMA - luma) / 2.55).clamp(70.0, 145.0);
    let contrast_effect = if contrast < LOW_CONTRAST {
        (100.0 + (LOW_CONTRAST - contrast) * 1.2).clamp(100.0, 150.0)
    } else if contrast > HIGH_CONTRAST {
        (100.0 - (contrast - HIGH_CONTRAST) * 0.7).clamp(75.0, 100.0)
    } else {
        100.0
    };
    let saturation_effect = if saturation < LOW_SATURATION {
        (100.0 + (LOW_SATURATION - saturation) * 120.0).clamp(100.0, 150.0)
    } else if saturation > HIGH_SATURATION {
        (100.0 - (saturation - HIGH_SATURATION) * 100.0).clamp(75.0, 100.0)
    } else {
        100.0
    };

    let mut notes: Vec<String> = Vec::new();
    if luma < 95.0 {
        notes.push("underexposed".to_string());
    } else if luma > 160.0 {
        notes.push("overexposed".to_string());
    } else {
        notes.push("exposure looks good".to_string());
    }
    if contrast < LOW_CONTRAST {
        notes.push("flat contrast".to_string());
    } else if contrast > HIGH_CONTRAST {
        notes.push("very contrasty".to_string());
    }
    if saturation < LOW_SATURATION {
        notes.push("desaturated".to_string());
    } else if saturation > HIGH_SATURATION {
        notes.push("oversaturated".to_string());
    }

    Ok(ColorStats {
        luma: round_to(luma, 0.1),
        contrast: round_to(contrast, 0.1),
        saturation: round_to(saturation, 0.001),
        brightness_effect: round_to(brightness_effect, 0.5),
        contrast_effect: round_to(contrast_effect, 0.5),
        saturation_effect: round_to(saturation_effect, 0.5),
        diagnosis: notes.join(", "),
    })
}

/// Detected beat in an audio source.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Beat {
    /// Time of the beat in seconds from the start of the source.
    pub time: f64,
    /// Relative strength of the beat (0..1, estimated from local energy).
    pub strength: f64,
}

/// Beat detection result for an audio source.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BeatDetection {
    /// Detected beat timestamps.
    pub beats: Vec<Beat>,
    /// Estimated tempo in beats per minute, if one could be derived.
    pub bpm: Option<f64>,
}

/// Detect beats in an audio file using an energy-based onset detector.
///
/// This is intentionally lightweight: it relies only on FFmpeg (already a
/// dependency) and a small amount of Rust math. It is not a replacement for a
/// dedicated beat tracker, but it is good enough to align cuts and transitions
/// to musical transients.
///
/// `sensitivity` controls how aggressive the detector is. 0.0 is the most
/// conservative, 1.0 the most aggressive. The default in callers is 0.5.
/// `min_interval` is the minimum gap between two beats, in seconds.
pub fn detect_beats(
    path: &Path,
    sensitivity: f64,
    min_interval: f64,
) -> Result<BeatDetection, String> {
    if !path.exists() {
        return Err(format!("source not found: {}", path.display()));
    }

    let sample_rate = 22050u32;
    let samples = extract_audio_samples(path, sample_rate)?;
    if samples.is_empty() {
        return Ok(BeatDetection {
            beats: Vec::new(),
            bpm: None,
        });
    }

    let window_size = 1024usize;
    let hop_size = 512usize;
    let sensitivity = sensitivity.clamp(0.0, 1.0);
    // Threshold scales from 1.5 (conservative) to 0.5 (aggressive).
    let threshold = 1.5 - sensitivity * 1.0;

    let mut energies: Vec<f64> = Vec::new();
    let mut i = 0usize;
    while i + window_size <= samples.len() {
        let mut energy = 0.0f64;
        for &sample in &samples[i..i + window_size] {
            energy += (sample as f64).powi(2);
        }
        energies.push(energy / window_size as f64);
        i += hop_size;
    }

    if energies.len() < 2 {
        return Ok(BeatDetection {
            beats: Vec::new(),
            bpm: None,
        });
    }

    // Local average over ~0.5s (43 windows at ~23ms each).
    let avg_window = 43usize;
    let mut detection: Vec<f64> = Vec::with_capacity(energies.len());
    for i in 0..energies.len() {
        let start = i.saturating_sub(avg_window / 2);
        let end = (i + avg_window / 2 + 1).min(energies.len());
        let local_mean = energies[start..end].iter().sum::<f64>() / (end - start) as f64;
        // Novelty = positive difference from local mean, normalised.
        let novelty = ((energies[i] - local_mean) / local_mean.max(1e-10)).max(0.0);
        detection.push(novelty);
    }

    // Find local maxima that exceed the adaptive threshold.
    let mut raw_beats: Vec<Beat> = Vec::new();
    for i in 1..detection.len() - 1 {
        if detection[i] > detection[i - 1]
            && detection[i] > detection[i + 1]
            && detection[i] > threshold
        {
            let time = (i * hop_size) as f64 / sample_rate as f64;
            let strength = (detection[i] / (threshold.max(0.1))).min(1.0);
            raw_beats.push(Beat { time, strength });
        }
    }

    // Enforce minimum interval, keeping the strongest beat in each cluster.
    let mut beats: Vec<Beat> = Vec::new();
    for beat in raw_beats {
        match beats.last() {
            Some(prev) if beat.time - prev.time < min_interval => {
                if beat.strength > prev.strength {
                    beats.pop();
                    beats.push(beat);
                }
            }
            _ => beats.push(beat),
        }
    }

    let bpm = estimate_bpm(&beats);

    Ok(BeatDetection { beats, bpm })
}

/// Extract mono f32 audio samples using FFmpeg.
fn extract_audio_samples(path: &Path, sample_rate: u32) -> Result<Vec<f32>, String> {
    let output = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-nostats",
            "-loglevel",
            "error",
            "-i",
            path.to_str().ok_or("invalid source path")?,
            "-ar",
            &sample_rate.to_string(),
            "-ac",
            "1",
            "-sample_fmt",
            "flt",
            "-f",
            "f32le",
            "pipe:1",
        ])
        .output()
        .map_err(|e| format!("ffmpeg audio extraction failed: {}", e))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let bytes = output.stdout;
    let sample_count = bytes.len() / 4;
    let mut samples = Vec::with_capacity(sample_count);
    for chunk in bytes.chunks_exact(4) {
        let value = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
        samples.push(value);
    }
    Ok(samples)
}

/// Estimate BPM from inter-beat intervals using the median gap.
fn estimate_bpm(beats: &[Beat]) -> Option<f64> {
    if beats.len() < 2 {
        return None;
    }

    let mut intervals: Vec<f64> = Vec::with_capacity(beats.len() - 1);
    for window in beats.windows(2) {
        intervals.push(window[1].time - window[0].time);
    }

    if intervals.is_empty() {
        return None;
    }

    intervals.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let median = intervals[intervals.len() / 2];
    if median > 0.0 {
        Some(round_to(60.0 / median, 1.0))
    } else {
        None
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn render_color_clip(name: &str, color: &str, duration: f64) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("clipper-analysis-{}", name));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join(format!("{}.mp4", name));
        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                &format!("color=c={}:s=160x120:d={}:r=25", color, duration),
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                path.to_str().expect("path"),
            ])
            .status()
            .expect("ffmpeg");
        assert!(status.success(), "failed to render {}", name);
        path
    }

    #[test]
    fn detects_a_single_scene_change_between_two_colors() {
        let dir = std::env::temp_dir().join("clipper-analysis-scenes");
        std::fs::create_dir_all(&dir).expect("temp dir");
        let output = dir.join("two-colors.mp4");

        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=160x120:d=1:r=25",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=160x120:d=1:r=25",
                "-filter_complex",
                "[0:v][1:v]concat=n=2:v=1:a=0",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                output.to_str().expect("path"),
            ])
            .status()
            .expect("ffmpeg");
        assert!(status.success());

        let cuts = detect_scenes(&output, 0.2, 0.5).expect("detect");
        assert_eq!(cuts.len(), 1, "expected exactly one cut, got {:?}", cuts);
        assert!(
            (cuts[0].time - 1.0).abs() < 0.2,
            "cut should land near the colour change at 1s, got {}",
            cuts[0].time
        );
    }

    #[test]
    fn minimum_scene_length_filters_clustered_cuts() {
        // Alternating colours every 0.2s produce many candidates.
        let dir = std::env::temp_dir().join("clipper-analysis-cluster");
        std::fs::create_dir_all(&dir).expect("temp dir");
        let output = dir.join("alternating.mp4");
        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=160x120:d=0.3:r=25",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=160x120:d=0.3:r=25",
                "-f",
                "lavfi",
                "-i",
                "color=c=green:s=160x120:d=0.3:r=25",
                "-f",
                "lavfi",
                "-i",
                "color=c=white:s=160x120:d=0.3:r=25",
                "-filter_complex",
                "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                output.to_str().expect("path"),
            ])
            .status()
            .expect("ffmpeg");
        assert!(status.success());

        let dense = detect_scenes(&output, 0.2, 0.1).expect("detect");
        let sparse = detect_scenes(&output, 0.2, 1.0).expect("detect");
        assert!(
            sparse.len() <= dense.len(),
            "a longer minimum scene length must not create more cuts"
        );
        for pair in sparse.windows(2) {
            assert!(pair[1].time - pair[0].time >= 1.0 - 1e-6);
        }
    }

    #[test]
    fn reports_a_missing_source() {
        let error = detect_scenes(Path::new("C:/definitely/not/here.mp4"), 0.3, 1.0)
            .expect_err("missing file must fail");
        assert!(error.contains("source not found"));
    }

    #[test]
    fn dark_frames_are_brightened_and_flat_frames_gain_contrast() {
        let dark = render_color_clip("dark", "black", 1.0);
        let stats = analyze_color(&dark, 0.2).expect("analyze");
        assert!(stats.luma < 20.0, "black frame luma should be low");
        assert!(
            stats.brightness_effect > 100.0,
            "dark footage should be brightened, got {}",
            stats.brightness_effect
        );
        assert!(
            stats.contrast_effect >= 100.0,
            "flat footage should not lose contrast, got {}",
            stats.contrast_effect
        );
    }

    #[test]
    fn colorful_frames_keep_saturation_and_bright_frames_are_toned_down() {
        let colorful = render_color_clip("colorful", "blue", 1.0);
        let stats = analyze_color(&colorful, 0.2).expect("analyze");
        assert!(stats.saturation > 0.5, "saturated source expected");
        assert!(
            stats.saturation_effect <= 100.0,
            "saturated footage must not be pushed further, got {}",
            stats.saturation_effect
        );

        let white = render_color_clip("white", "white", 1.0);
        let white_stats = analyze_color(&white, 0.2).expect("analyze");
        assert!(
            white_stats.brightness_effect < 100.0,
            "overexposed footage should be darkened, got {}",
            white_stats.brightness_effect
        );
    }

    fn stats(luma: f64, contrast: f64, saturation: f64) -> ColorStats {
        ColorStats {
            luma,
            contrast,
            saturation,
            brightness_effect: 100.0,
            contrast_effect: 100.0,
            saturation_effect: 100.0,
            diagnosis: String::new(),
        }
    }

    #[test]
    fn matching_identical_looks_is_a_no_op() {
        let a = stats(120.0, 50.0, 0.4);
        let match_ = color_match_from_stats(&a, &a);
        assert_eq!(match_.brightness_effect, 100.0);
        assert_eq!(match_.contrast_effect, 100.0);
        assert_eq!(match_.saturation_effect, 100.0);
        assert_eq!(match_.difference, 0.0);
        assert!(match_.diagnosis.contains("already match"));
    }

    #[test]
    fn matching_moves_the_target_toward_the_reference() {
        let dark_flat = stats(80.0, 30.0, 0.2);
        let bright_punchy = stats(160.0, 60.0, 0.6);
        let match_ = color_match_from_stats(&dark_flat, &bright_punchy);

        // Must brighten, add contrast and add saturation.
        assert!(
            match_.brightness_effect > 100.0,
            "{}",
            match_.brightness_effect
        );
        assert!(match_.contrast_effect > 100.0, "{}", match_.contrast_effect);
        assert!(
            match_.saturation_effect > 100.0,
            "{}",
            match_.saturation_effect
        );
        assert!(match_.diagnosis.contains("brighter"));
        assert!(match_.diagnosis.contains("more contrast"));
        assert!(match_.diagnosis.contains("more saturated"));
    }

    #[test]
    fn matching_is_symmetric_in_direction() {
        let bright = stats(160.0, 60.0, 0.6);
        let dark = stats(80.0, 30.0, 0.2);
        let down = color_match_from_stats(&bright, &dark);
        assert!(down.brightness_effect < 100.0);
        assert!(down.contrast_effect < 100.0);
        assert!(down.saturation_effect < 100.0);
        assert!(down.diagnosis.contains("darker"));
    }

    #[test]
    fn matching_clamps_extreme_references() {
        let flat = stats(118.0, 1.0, 0.005);
        let extreme = stats(255.0, 400.0, 1.0);
        let match_ = color_match_from_stats(&flat, &extreme);
        assert!((MATCH_BRIGHTNESS_RANGE.0..=MATCH_BRIGHTNESS_RANGE.1)
            .contains(&match_.brightness_effect));
        assert!((MATCH_CONTRAST_RANGE.0..=MATCH_CONTRAST_RANGE.1).contains(&match_.contrast_effect));
        assert!((MATCH_SATURATION_RANGE.0..=MATCH_SATURATION_RANGE.1)
            .contains(&match_.saturation_effect));
    }

    #[test]
    fn matching_survives_a_black_target_without_dividing_by_zero() {
        let black = stats(0.0, 0.0, 0.0);
        let reference = stats(120.0, 50.0, 0.4);
        let match_ = color_match_from_stats(&black, &reference);
        assert!(
            match_.contrast_effect.is_finite(),
            "{}",
            match_.contrast_effect
        );
        assert!(match_.saturation_effect.is_finite());
        // A zero-contrast target keeps the neutral ratio rather than blowing up.
        assert_eq!(match_.contrast_effect, 100.0);
    }

    #[test]
    fn difference_grows_with_the_gap() {
        let base = stats(120.0, 50.0, 0.4);
        let near = stats(126.0, 52.0, 0.42);
        let far = stats(200.0, 90.0, 0.95);
        let near_diff = color_match_from_stats(&base, &near).difference;
        let far_diff = color_match_from_stats(&base, &far).difference;
        assert!(near_diff < far_diff);
        assert!(far_diff <= 1.0);
    }

    #[test]
    fn detects_regular_pulses_in_synthetic_audio() {
        let dir = std::env::temp_dir().join(format!("clipper-beat-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let audio = dir.join("pulses.wav");
        // 4 seconds of audio with a loud 100ms pulse every second.
        let filter = "sine=frequency=1000:duration=4, volume='if(between(t,0,0.1)+between(t,1,1.1)+between(t,2,2.1)+between(t,3,3.1),1,0.01)':eval=frame";
        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                filter,
                "-ar",
                "22050",
                "-ac",
                "1",
                audio.to_str().expect("path"),
            ])
            .status()
            .expect("ffmpeg");
        assert!(status.success());

        let result = detect_beats(&audio, 0.6, 0.3).expect("beat detection should run");
        assert!(
            result.beats.len() >= 3,
            "expected at least 3 pulses, got {}",
            result.beats.len()
        );
        if let Some(bpm) = result.bpm {
            assert!(
                (50.0..=80.0).contains(&bpm),
                "expected bpm near 60, got {bpm}"
            );
        }
    }

    #[test]
    fn analyze_scenes_builds_ranges_from_cuts() {
        let dir = std::env::temp_dir().join(format!("clipper-scene-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let output = dir.join("alternating.mp4");
        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=160x120:d=0.5:r=25",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=160x120:d=0.5:r=25",
                "-f",
                "lavfi",
                "-i",
                "color=c=green:s=160x120:d=0.5:r=25",
                "-filter_complex",
                "[0:v][1:v][2:v]concat=n=3:v=1:a=0",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
                output.to_str().expect("path"),
            ])
            .status()
            .expect("ffmpeg");
        assert!(status.success());

        let analysis = analyze_scenes(&output, 0.3, 0.1).expect("analyze scenes");
        assert!(
            analysis.scenes.len() >= 2,
            "expected at least 2 scenes from 3 color segments, got {}",
            analysis.scenes.len()
        );
        let total: f64 = analysis.scenes.iter().map(|s| s.end - s.start).sum();
        assert!(
            total >= 1.4,
            "scene ranges should cover most of the 1.5s clip"
        );
    }

    #[test]
    fn analyze_scenes_reports_missing_source() {
        let error = analyze_scenes(Path::new("C:/definitely/not/here.mp4"), 0.5, 0.3)
            .expect_err("missing file must fail");
        assert!(error.contains("source not found"));
    }
}
