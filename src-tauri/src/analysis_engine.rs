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

#[cfg(test)]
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
}
