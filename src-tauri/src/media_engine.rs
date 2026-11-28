use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

/// Extensions FFmpeg can treat as a still image input (`-loop 1`).
const STILL_IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff", "avif", "apng",
];

/// Which backend performs an upscale.
///
/// `Local` runs FFmpeg's Lanczos + unsharp: offline, free, and bounded by the
/// source's real detail. `Neural` sends the clip to fal.ai (Topaz by default),
/// which can recover detail that was never in the pixels but costs credits and
/// requires an API key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpscaleEngine {
    Local,
    Neural,
}

impl UpscaleEngine {
    /// Parse the value the frontend sends. Missing/empty means `Local`.
    pub fn parse(value: Option<&str>) -> Result<Self, String> {
        match value.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
            None | Some("") | Some("local") => Ok(Self::Local),
            Some("neural") | Some("fal") | Some("topaz") => Ok(Self::Neural),
            Some(other) => Err(format!(
                "unknown upscale engine '{other}': use 'local' or 'neural'"
            )),
        }
    }

    /// Stable label, echoed back to the UI so it can say which path ran.
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::Neural => "neural",
        }
    }
}

/// Cache of "does this input have an audio stream?" probes, keyed by path.
fn audio_probe_cache() -> &'static Mutex<HashMap<String, bool>> {
    static CACHE: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// True when the path is a still image that must be looped to produce video.
pub fn is_still_image(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| STILL_IMAGE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// True when FFmpeg would find an audio stream in this input.
pub fn input_has_audio(path: &Path) -> bool {
    if is_still_image(path) {
        return false;
    }
    let key = path.to_string_lossy().to_string();
    if let Ok(cache) = audio_probe_cache().lock() {
        if let Some(&cached) = cache.get(&key) {
            return cached;
        }
    }

    let has_audio = path
        .to_str()
        .map(|p| {
            Command::new("ffprobe")
                .args([
                    "-v",
                    "error",
                    "-select_streams",
                    "a:0",
                    "-show_entries",
                    "stream=codec_type",
                    "-of",
                    "csv=p=0",
                    p,
                ])
                .output()
                .map(|output| !String::from_utf8_lossy(&output.stdout).trim().is_empty())
                .unwrap_or(false)
        })
        .unwrap_or(false);

    if let Ok(mut cache) = audio_probe_cache().lock() {
        cache.insert(key, has_audio);
    }
    has_audio
}

/// Save an in-memory capture (for example a MediaRecorder blob from the live
/// webcam pipeline) into the cache and return its path.
pub fn save_capture_bytes(base64_data: &str, extension: &str) -> Result<PathBuf, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    let raw = STANDARD
        .decode(base64_data)
        .map_err(|e| format!("the capture could not be decoded: {}", e))?;
    if raw.is_empty() {
        return Err("the capture was empty".to_string());
    }

    let sanitized: String = extension
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(5)
        .collect::<String>()
        .to_ascii_lowercase();
    let allowed = ["webm", "mp4", "mkv", "mov", "m4a"];
    let extension = if allowed.contains(&sanitized.as_str()) {
        sanitized
    } else {
        "webm".to_string()
    };

    let dir = cache_subdir("captures")?;
    let path = dir.join(format!("capture-{}.{}", uuid(), extension));
    std::fs::write(&path, raw).map_err(|e| format!("could not save the capture: {}", e))?;
    Ok(path)
}

/// Root directory for throwaway render/thumbnail artifacts.
///
/// Keeping these under the OS cache directory (instead of the process working
/// directory, which used to litter the repository) means they are easy to prune
/// and never end up committed.
pub fn scratch_root() -> Result<PathBuf, String> {
    let root = dirs::cache_dir()
        .ok_or("could not resolve the cache directory")?
        .join("clipper")
        .join("scratch");
    std::fs::create_dir_all(&root).map_err(|e| format!("could not create scratch dir: {}", e))?;
    Ok(root)
}

/// Persistent cache directory for derived media (waveforms, thumbnails, audio
/// proxies). Unlike [`scratch_root`] these artefacts are meant to be reused
/// across sessions.
pub fn cache_subdir(name: &str) -> Result<PathBuf, String> {
    let dir = dirs::cache_dir()
        .ok_or("could not resolve the cache directory")?
        .join("clipper")
        .join(name);
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create cache dir: {}", e))?;
    Ok(dir)
}

/// Cache key for a derived artefact: file identity (path + size + mtime) plus
/// any extra parameters, hashed so the key is filesystem-safe and short.
pub fn cache_key(path: &Path, extra: &str) -> String {
    let metadata = std::fs::metadata(path).ok();
    let len = metadata.as_ref().map(|m| m.len()).unwrap_or(0);
    let modified = metadata
        .and_then(|m| m.modified().ok())
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|delta| delta.as_millis())
        .unwrap_or(0);
    let seed = format!("{}|{}|{}|{}", path.to_string_lossy(), len, modified, extra);
    format!("{:x}", md5::compute(seed))
}

/// Remove cache entries older than `max_age`.
fn prune_cache(dir: &Path, max_age: std::time::Duration) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        if modified.elapsed().map(|age| age > max_age).unwrap_or(false) {
            let path = entry.path();
            if path.is_dir() {
                let _ = std::fs::remove_dir_all(path);
            } else {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

/// Delete scratch folders that have not been touched for six hours.
fn prune_scratch(root: &Path) {
    const MAX_AGE: std::time::Duration = std::time::Duration::from_secs(6 * 60 * 60);
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        let stale = modified.elapsed().map(|age| age > MAX_AGE).unwrap_or(false);
        if stale {
            let path = entry.path();
            if path.is_dir() {
                let _ = std::fs::remove_dir_all(path);
            } else {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

/// Resolve a scratch output directory by name.
///
/// Relative names are placed under [`scratch_root`]; absolute paths are used as
/// given so callers can still target a specific folder.
pub fn resolve_scratch_dir(name: &str) -> Result<PathBuf, String> {
    let root = scratch_root()?;
    prune_scratch(&root);
    let path = if Path::new(name).is_absolute() {
        PathBuf::from(name)
    } else {
        root.join(name)
    };
    std::fs::create_dir_all(&path)
        .map_err(|e| format!("could not create scratch subdir '{}': {}", name, e))?;
    Ok(path)
}

/// What to capture.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RecordingMode {
    /// Desktop capture (gdigrab) with optional system/microphone audio.
    Screen,
    /// Webcam capture (dshow) with optional microphone audio.
    Webcam,
    /// Microphone only.
    Audio,
}

impl RecordingMode {
    fn parse(value: &str) -> RecordingMode {
        match value {
            "webcam" => RecordingMode::Webcam,
            "audio" => RecordingMode::Audio,
            _ => RecordingMode::Screen,
        }
    }
}

/// A recording job.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingRequest {
    pub output_path: String,
    /// `screen`, `webcam`, or `audio`.
    #[serde(default = "default_mode")]
    pub mode: String,
    /// Screen capture region; `None` captures the whole desktop.
    #[serde(default)]
    pub crop: Option<crate::project_manager::RecordingArea>,
    /// DirectShow webcam name.
    #[serde(default)]
    pub video_device: Option<String>,
    /// DirectShow audio device (microphone or loopback).
    #[serde(default)]
    pub audio_device: Option<String>,
    /// Capture desktop audio through `audio_device` while recording the screen.
    #[serde(default)]
    pub system_audio: bool,
    /// Capture the microphone (`audio_device`) as well.
    #[serde(default)]
    pub record_mic: bool,
    #[serde(default = "default_fps")]
    pub fps: u32,
    /// Requested webcam size; the device decides what it actually supports.
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

fn default_mode() -> String {
    "screen".to_string()
}

fn default_fps() -> u32 {
    30
}

/// Capture devices reported by the platform.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RecordingDevices {
    pub video: Vec<String>,
    pub audio: Vec<String>,
    /// Audio devices that carry what the system plays (Stereo Mix, VB-Cable,
    /// virtual-audio-capturer). DirectShow cannot list speakers, so system audio
    /// is only possible through one of these; the UI needs to say so.
    #[serde(default)]
    pub loopback_audio: Vec<String>,
    pub platform: String,
}

/// A monitor, in virtual-desktop pixels, for `gdigrab -offset_x/-video_size`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
}

pub struct MediaEngine {
    recording: Mutex<Option<Child>>,
    /// Where the finished recording should end up.
    recording_output: Mutex<Option<PathBuf>>,
    /// The Matroska file FFmpeg actually writes while capturing.
    recording_temp: Mutex<Option<PathBuf>>,
    /// Whether the running take is expected to contain video.
    recording_expect_video: Mutex<bool>,
}

impl Default for MediaEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl MediaEngine {
    pub fn new() -> Self {
        Self {
            recording: Mutex::new(None),
            recording_output: Mutex::new(None),
            recording_temp: Mutex::new(None),
            recording_expect_video: Mutex::new(true),
        }
    }
    pub fn get_metadata(path: &Path) -> Result<Value, String> {
        let output = Command::new("ffprobe")
            .args([
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                path.to_str().ok_or("Invalid path")?,
            ])
            .output()
            .map_err(|e| format!("ffprobe failed: {}", e))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("ffprobe error: {}", stderr));
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut metadata: Value =
            serde_json::from_str(&stdout).map_err(|e| format!("JSON parse error: {}", e))?;

        // Detect VFR: if avg_frame_rate and r_frame_rate differ significantly,
        // the file is variable frame rate (common in phone recordings).
        let is_vfr = metadata
            .get("streams")
            .and_then(|s| s.as_array())
            .and_then(|streams| {
                streams.iter().find_map(|stream| {
                    let avg = stream.get("avg_frame_rate")?.as_str()?;
                    let r = stream.get("r_frame_rate")?.as_str()?;
                    let parse_rate = |rate: &str| -> Option<f64> {
                        let mut parts = rate.split('/');
                        let num = parts.next()?.parse::<f64>().ok()?;
                        let den = parts.next()?.parse::<f64>().ok()?;
                        if den == 0.0 {
                            None
                        } else {
                            Some(num / den)
                        }
                    };
                    let avg_rate = parse_rate(avg)?;
                    let r_rate = parse_rate(r)?;
                    // If the difference is more than 1%, consider it VFR.
                    Some((avg_rate - r_rate).abs() > (r_rate * 0.01))
                })
            })
            .unwrap_or(false);

        if let Some(obj) = metadata.as_object_mut() {
            obj.insert("is_vfr".to_string(), Value::Bool(is_vfr));
        }

        Ok(metadata)
    }

    pub fn trim_clip(input: &Path, output: &Path, start: f64, duration: f64) -> Result<(), String> {
        let output = Command::new("ffmpeg")
            .args([
                "-y",
                "-ss",
                &start.to_string(),
                "-i",
                input.to_str().ok_or("Invalid input path")?,
                "-t",
                &duration.to_string(),
                "-c",
                "copy",
                output.to_str().ok_or("Invalid output path")?,
            ])
            .output()
            .map_err(|e| format!("ffmpeg failed: {}", e))?;

        if output.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output.stderr).to_string())
        }
    }

    /// Render a timeline composed of segments with optional offsets (in-point).
    /// Each segment is rendered to a temp file, then concatenated.
    /// Reports progress as `current / total` segment count and checks the cancel flag between segments.
    #[allow(clippy::too_many_arguments)]
    pub fn render_timeline(
        segments: &[RenderSegment],
        output: &Path,
        resolution: (u32, u32),
        fps: u32,
        captions: &[CaptionSegment],
        audio_clips: &[AudioMixClip],
        codec: Option<&str>,
        bitrate: Option<&str>,
        loudness_target: Option<f64>,
        cancel: Option<Arc<AtomicBool>>,
        progress: Option<Box<dyn Fn(usize, usize) + Send>>,
    ) -> Result<(), String> {
        if segments.is_empty() {
            return Err("No segments to render".to_string());
        }

        let encoder = Self::choose_encoder(codec);
        let quality_args = Self::quality_args(&encoder, bitrate);
        // Single-pass loudnorm is accurate enough for delivery and avoids the
        // two-pass analysis FFmpeg would otherwise need.
        let loudnorm_filter = build_loudnorm_filter(loudness_target);

        let temp_dir = std::env::temp_dir().join(format!("clipper-render-{}", uuid()));
        std::fs::create_dir_all(&temp_dir).map_err(|e| format!("temp dir: {}", e))?;

        let mut segment_files: Vec<PathBuf> = Vec::new();
        let total = segments.len();

        for (idx, seg) in segments.iter().enumerate() {
            if cancel.as_ref().is_some_and(|c| c.load(Ordering::Relaxed)) {
                let _ = std::fs::remove_dir_all(&temp_dir);
                return Err("Export cancelled".to_string());
            }

            let segment_output = temp_dir.join(format!("seg_{}.mp4", idx));

            if let Some(ref transition) = seg.transition {
                Self::render_transition_segment(
                    transition,
                    seg.duration,
                    resolution,
                    fps,
                    &segment_output,
                    &encoder,
                    &quality_args,
                )?;
            } else if let Some(ref layers) = seg.layers {
                if layers.len() == 1 {
                    Self::render_single_layer_segment(
                        &layers[0],
                        seg.duration,
                        resolution,
                        fps,
                        &segment_output,
                        &encoder,
                        &quality_args,
                    )?;
                } else {
                    Self::render_composited_segment(
                        layers,
                        seg.duration,
                        resolution,
                        fps,
                        &segment_output,
                        &encoder,
                        &quality_args,
                    )?;
                }
            } else if let (Some(ref path), Some(offset)) = (&seg.path, seg.offset) {
                let layer = RenderLayer {
                    path: path.clone(),
                    offset,
                    duration: seg.duration,
                    opacity: None,
                    opacity_keyframes: None,
                    volume: None,
                    volume_keyframes: None,
                    audio_filter: None,
                    speed: None,
                    transform: None,
                    transform_x_keyframes: None,
                    transform_y_keyframes: None,
                    transform_scale_x_keyframes: None,
                    transform_scale_y_keyframes: None,
                    transform_rotation_keyframes: None,
                    effect_keyframes: None,
                    blend_mode: None,
                    filter: seg.filter.clone(),
                    transition: None,
                };
                Self::render_single_layer_segment(
                    &layer,
                    seg.duration,
                    resolution,
                    fps,
                    &segment_output,
                    &encoder,
                    &quality_args,
                )?;
            } else {
                return Err(format!(
                    "Segment {} has no layers, path, or transition",
                    idx
                ));
            }

            segment_files.push(segment_output);

            if let Some(ref p) = progress {
                p(idx + 1, total);
            }
        }

        if cancel.as_ref().is_some_and(|c| c.load(Ordering::Relaxed)) {
            let _ = std::fs::remove_dir_all(&temp_dir);
            return Err("Export cancelled".to_string());
        }

        // Build concat demuxer list
        let list_path = temp_dir.join("concat_list.txt");
        let list_content: String = segment_files
            .iter()
            .map(|p| format!("file '{}'\n", p.to_str().unwrap_or("")))
            .collect();
        std::fs::write(&list_path, list_content).map_err(|e| format!("concat list: {}", e))?;

        // Generate SRT if captions exist
        let mut final_args: Vec<String> = vec![
            "-y".to_string(),
            "-f".to_string(),
            "concat".to_string(),
            "-safe".to_string(),
            "0".to_string(),
            "-i".to_string(),
            list_path.to_str().ok_or("Invalid list path")?.to_string(),
        ];

        let srt_path = temp_dir.join("captions.srt");
        let has_captions = !captions.is_empty();
        if has_captions {
            let srt = build_srt(captions);
            std::fs::write(&srt_path, srt).map_err(|e| format!("srt write: {}", e))?;
        }
        let subtitle_path = srt_path.to_str().ok_or("Invalid srt path")?.to_string();

        // Audio-only tracks (music, voiceover) are mixed on top of the concatenated
        // video. Each clip is delayed to its timeline position and summed without
        // amix's automatic gain reduction.
        let total_duration: f64 = segments.iter().map(|segment| segment.duration).sum();
        if !audio_clips.is_empty() {
            for clip in audio_clips {
                final_args.extend([
                    "-ss".to_string(),
                    clip.offset.to_string(),
                    "-t".to_string(),
                    clip.duration.to_string(),
                    "-i".to_string(),
                    clip.path.clone(),
                ]);
            }

            let mut graph: Vec<String> = Vec::new();
            if has_captions {
                graph.push(format!("[0:v]subtitles={}[vout]", subtitle_path));
            }

            let mut mix_labels: Vec<String> = vec!["[0:a]".to_string()];
            for (index, clip) in audio_clips.iter().enumerate() {
                let input = index + 1;
                let mut chain = vec![Self::atempo_chain(clip.speed as f64)];
                chain.push(Self::volume_filter(
                    clip.volume,
                    clip.volume_keyframes.as_deref(),
                ));
                let delay_ms = (clip.start.max(0.0) * 1000.0).round() as i64;
                chain.push(format!("adelay={}:all=1", delay_ms));
                graph.push(format!("[{}:a]{}[mix{}]", input, chain.join(","), index));
                mix_labels.push(format!("[mix{}]", index));
            }
            let loudness_tail = loudnorm_filter
                .as_ref()
                .map(|filter| format!(",{}", filter))
                .unwrap_or_default();
            graph.push(format!(
                "{}amix=inputs={}:normalize=0:dropout_transition=0,apad{}[aout]",
                mix_labels.join(""),
                mix_labels.len(),
                loudness_tail
            ));

            final_args.extend([
                "-filter_complex".to_string(),
                graph.join(";"),
                "-map".to_string(),
                if has_captions {
                    "[vout]".to_string()
                } else {
                    "0:v:0".to_string()
                },
                "-map".to_string(),
                "[aout]".to_string(),
                "-t".to_string(),
                format!("{:.3}", total_duration),
            ]);
        } else {
            if has_captions {
                final_args.push("-vf".to_string());
                final_args.push(format!("subtitles={}", subtitle_path));
            }
            if let Some(filter) = loudnorm_filter.as_ref() {
                final_args.push("-af".to_string());
                final_args.push(filter.clone());
            }
        }

        final_args.extend([
            "-r".to_string(),
            fps.to_string(),
            "-c:v".to_string(),
            encoder.clone(),
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
            "-c:a".to_string(),
            "aac".to_string(),
            "-b:a".to_string(),
            "192k".to_string(),
        ]);
        final_args.extend(quality_args.clone());
        final_args.push(output.to_str().ok_or("Invalid output path")?.to_string());

        // Final concat with re-encode to ensure consistent parameters
        let output_status = Command::new("ffmpeg")
            .args(&final_args)
            .output()
            .map_err(|e| format!("ffmpeg failed: {}", e))?;

        // Best-effort cleanup
        let _ = std::fs::remove_dir_all(&temp_dir);

        if output_status.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output_status.stderr).to_string())
        }
    }

    /// Extract a single thumbnail/frame from a video at the given time.
    ///
    /// Seeking exactly to the end of a short clip can yield zero frames, so a
    /// failed attempt is retried slightly earlier and finally from the start of
    /// the file. `yuvj420p` keeps the MJPEG encoder happy with non-full-range
    /// YUV sources.
    pub fn extract_thumbnail(input: &Path, output: &Path, time: f64) -> Result<(), String> {
        let input_str = input.to_str().ok_or("Invalid input path")?;
        let output_str = output.to_str().ok_or("Invalid output path")?;

        let attempts: Vec<Option<f64>> = vec![
            Some(time),
            Some((time - 0.1).max(0.0)),
            None, // start of file
        ];

        let mut last_error = String::new();
        for attempt in attempts {
            let mut args: Vec<String> = vec!["-y".to_string()];
            if let Some(offset) = attempt {
                args.extend(["-ss".to_string(), offset.to_string()]);
            }
            args.extend([
                "-i".to_string(),
                input_str.to_string(),
                "-frames:v".to_string(),
                "1".to_string(),
                "-pix_fmt".to_string(),
                "yuvj420p".to_string(),
                "-q:v".to_string(),
                "2".to_string(),
                output_str.to_string(),
            ]);

            match Command::new("ffmpeg").args(&args).output() {
                Ok(status) if status.status.success() && output.exists() => return Ok(()),
                Ok(status) => {
                    last_error = String::from_utf8_lossy(&status.stderr).to_string();
                }
                Err(e) => return Err(format!("ffmpeg failed: {}", e)),
            }
        }

        Err(last_error)
    }

    /// Extract a set of thumbnails across the duration of a clip for the timeline filmstrip.
    pub fn extract_filmstrip(
        input: &Path,
        output_dir: &Path,
        duration: f64,
        count: usize,
    ) -> Result<Vec<PathBuf>, String> {
        std::fs::create_dir_all(output_dir).map_err(|e| format!("output dir: {}", e))?;
        let mut paths = Vec::new();

        for i in 0..count {
            let time = if count <= 1 {
                0.0
            } else {
                duration * i as f64 / (count - 1) as f64
            };
            let out = output_dir.join(format!("thumb_{}.jpg", i));
            MediaEngine::extract_thumbnail(input, &out, time)?;
            paths.push(out);
        }

        Ok(paths)
    }

    pub fn render_sequence(inputs: &[&Path], output: &Path) -> Result<(), String> {
        // Fallback simple concat for direct AI tool calls.
        if inputs.is_empty() {
            return Err("No inputs provided".to_string());
        }

        let temp_dir = std::env::temp_dir().join(format!("clipper-render-{}", uuid()));
        std::fs::create_dir_all(&temp_dir).map_err(|e| format!("temp dir: {}", e))?;

        let list_path = temp_dir.join("concat_list.txt");
        let list_content: String = inputs
            .iter()
            .map(|p| format!("file '{}'\n", p.to_str().unwrap_or("")))
            .collect();
        std::fs::write(&list_path, list_content).map_err(|e| format!("concat list: {}", e))?;

        let output_status = Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                list_path.to_str().ok_or("Invalid list path")?,
                "-c:v",
                "libx264",
                "-preset",
                "fast",
                "-crf",
                "18",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                output.to_str().ok_or("Invalid output path")?,
            ])
            .output()
            .map_err(|e| format!("ffmpeg failed: {}", e))?;

        let _ = std::fs::remove_dir_all(&temp_dir);

        if output_status.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output_status.stderr).to_string())
        }
    }

    /// List DirectShow capture devices.
    ///
    /// FFmpeg prints the device list to stderr and exits non-zero because the
    /// dummy input device does not exist — that is expected.
    pub fn list_devices() -> RecordingDevices {
        let mut devices = RecordingDevices {
            platform: std::env::consts::OS.to_string(),
            ..Default::default()
        };

        if !cfg!(target_os = "windows") {
            return devices;
        }

        let Ok(output) = Command::new("ffmpeg")
            .args([
                "-hide_banner",
                "-list_devices",
                "true",
                "-f",
                "dshow",
                "-i",
                "dummy",
            ])
            .output()
        else {
            return devices;
        };

        let text = String::from_utf8_lossy(&output.stderr);
        MediaEngine::parse_dshow_devices(&text, &mut devices);
        devices
    }

    /// Parse `ffmpeg -list_devices` output for DirectShow capture devices.
    ///
    /// Kept pure so the parsing rules can be tested without a camera.
    pub fn parse_dshow_devices(text: &str, devices: &mut RecordingDevices) {
        for line in text.lines() {
            let trimmed = line.trim();
            if trimmed.contains("Alternative name") {
                continue;
            }
            let kind = if trimmed.contains("(video)") {
                Some(true)
            } else if trimmed.contains("(audio)") {
                Some(false)
            } else {
                None
            };
            let Some(is_video) = kind else { continue };

            // The name is the first quoted string on the line.
            let Some(start) = trimmed.find('"') else {
                continue;
            };
            let Some(end) = trimmed[start + 1..].find('"') else {
                continue;
            };
            let name = trimmed[start + 1..start + 1 + end].to_string();
            if name.is_empty() {
                continue;
            }

            if is_video {
                if !devices.video.contains(&name) {
                    devices.video.push(name);
                }
            } else {
                if !devices.audio.contains(&name) {
                    devices.audio.push(name.clone());
                }
                if MediaEngine::is_loopback_device(&name) && !devices.loopback_audio.contains(&name)
                {
                    devices.loopback_audio.push(name);
                }
            }
        }
    }

    /// Does this capture device carry the system's own output?
    ///
    /// Windows exposes "what you hear" capture through Stereo Mix (Realtek), a
    /// virtual cable, or screen-capture-recorder's virtual-audio-capturer. Plain
    /// speakers/headphones never appear here — they are render devices, and
    /// DirectShow only lists capture devices.
    pub fn is_loopback_device(name: &str) -> bool {
        let lower = name.to_lowercase();
        [
            "stereo mix",
            "what u hear",
            "wave out mix",
            "virtual-audio-capturer",
            "cable output",
            "voice meter output",
            "voicemeeter out",
            "monitor of",
            "loopback",
        ]
        .iter()
        .any(|needle| lower.contains(needle))
    }

    /// Enumerate monitors so the user can pick which screen to record.
    pub fn list_displays() -> Vec<DisplayInfo> {
        if !cfg!(target_os = "windows") {
            return Vec::new();
        }

        // PowerShell is already present on Windows; this avoids a Win32 dependency.
        let script = concat!(
            "Add-Type -AssemblyName System.Windows.Forms; ",
            "[System.Windows.Forms.Screen]::AllScreens | ForEach-Object { ",
            "\"$($_.DeviceName)|$($_.Bounds.X)|$($_.Bounds.Y)|$($_.Bounds.Width)|$($_.Bounds.Height)|$($_.Primary)\" }"
        );

        let Ok(output) = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .output()
        else {
            return Vec::new();
        };

        MediaEngine::parse_displays(&String::from_utf8_lossy(&output.stdout))
    }

    /// Parse the `Screen|X|Y|W|H|Primary` lines produced by [`list_displays`].
    pub fn parse_displays(text: &str) -> Vec<DisplayInfo> {
        let mut displays = Vec::new();
        for line in text.lines() {
            let fields: Vec<&str> = line.trim().split('|').map(str::trim).collect();
            if fields.len() != 6 {
                continue;
            }
            let (Ok(x), Ok(y), Ok(width), Ok(height)) = (
                fields[1].parse::<i32>(),
                fields[2].parse::<i32>(),
                fields[3].parse::<u32>(),
                fields[4].parse::<u32>(),
            ) else {
                continue;
            };
            if width == 0 || height == 0 {
                continue;
            }
            // PowerShell reports "\.\DISPLAY1"; keep the readable tail.
            // PowerShell reports "\\\\.\\DISPLAY1"; keep the readable tail.
            let name = fields[0]
                .rsplit('\\')
                .next()
                .unwrap_or(fields[0])
                .to_string();
            displays.push(DisplayInfo {
                name,
                x,
                y,
                width,
                height,
                primary: fields[5].eq_ignore_ascii_case("true") || fields[5] == "1",
            });
        }
        displays
    }

    /// Build the FFmpeg argument list for a recording job.
    ///
    /// Kept pure so the command shapes can be unit-tested without touching a
    /// camera or the desktop.
    pub fn build_recording_args(request: &RecordingRequest) -> Result<Vec<String>, String> {
        if request.output_path.trim().is_empty() {
            return Err("an output path is required".to_string());
        }

        let mode = RecordingMode::parse(&request.mode);
        let fps = request.fps.clamp(1, 120);
        let mut args: Vec<String> = vec!["-y".to_string()];
        let mut has_audio = false;

        match mode {
            RecordingMode::Screen => {
                if !cfg!(target_os = "windows") {
                    return Err(
                        "screen recording is currently implemented for Windows (gdigrab)"
                            .to_string(),
                    );
                }
                args.extend([
                    "-f".into(),
                    "gdigrab".into(),
                    "-framerate".into(),
                    fps.to_string(),
                ]);
                if let Some(area) = &request.crop {
                    args.extend([
                        "-offset_x".into(),
                        area.x.to_string(),
                        "-offset_y".into(),
                        area.y.to_string(),
                        "-video_size".into(),
                        format!("{}x{}", area.width, area.height),
                    ]);
                }
                args.extend(["-i".into(), "desktop".into()]);

                if (request.system_audio || request.record_mic)
                    && request
                        .audio_device
                        .as_deref()
                        .unwrap_or("")
                        .trim()
                        .is_empty()
                {
                    return Err(
                        "choose an audio device to capture sound with the screen".to_string()
                    );
                }
                if request.system_audio || request.record_mic {
                    args.extend([
                        "-f".into(),
                        "dshow".into(),
                        "-i".into(),
                        format!("audio={}", request.audio_device.as_deref().unwrap_or("")),
                    ]);
                    has_audio = true;
                }
            }
            RecordingMode::Webcam => {
                if !cfg!(target_os = "windows") {
                    return Err(
                        "webcam recording is currently implemented for Windows (dshow)".to_string(),
                    );
                }
                let device = request
                    .video_device
                    .as_deref()
                    .filter(|value| !value.trim().is_empty())
                    .ok_or("choose a webcam device")?;

                args.extend([
                    "-f".into(),
                    "dshow".into(),
                    "-framerate".into(),
                    fps.to_string(),
                ]);
                if let (Some(width), Some(height)) = (request.width, request.height) {
                    args.extend(["-video_size".into(), format!("{}x{}", width, height)]);
                }
                args.extend(["-i".into(), format!("video={}", device)]);

                if request.record_mic {
                    let audio = request
                        .audio_device
                        .as_deref()
                        .filter(|value| !value.trim().is_empty())
                        .ok_or("choose a microphone to record audio with the webcam")?;
                    args.extend([
                        "-f".into(),
                        "dshow".into(),
                        "-i".into(),
                        format!("audio={}", audio),
                    ]);
                    has_audio = true;
                }
            }
            RecordingMode::Audio => {
                if !cfg!(target_os = "windows") {
                    return Err(
                        "microphone recording is currently implemented for Windows (dshow)"
                            .to_string(),
                    );
                }
                let audio = request
                    .audio_device
                    .as_deref()
                    .filter(|value| !value.trim().is_empty())
                    .ok_or("choose a microphone device")?;
                args.extend([
                    "-f".into(),
                    "dshow".into(),
                    "-i".into(),
                    format!("audio={}", audio),
                ]);
                has_audio = true;
            }
        }

        // Encoders: video for screen/webcam, audio-only for microphone mode.
        if mode == RecordingMode::Audio {
            args.extend([
                "-c:a".into(),
                "aac".into(),
                "-b:a".into(),
                "192k".into(),
                "-vn".into(),
            ]);
        } else {
            args.extend([
                "-c:v".into(),
                "libx264".into(),
                "-preset".into(),
                "fast".into(),
                "-crf".into(),
                "18".into(),
                "-pix_fmt".into(),
                "yuv420p".into(),
            ]);
            if has_audio {
                args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "160k".into()]);
            } else {
                args.push("-an".into());
            }
        }

        args.push(request.output_path.clone());
        Ok(args)
    }

    pub fn start_recording(&self, request: &RecordingRequest) -> Result<(), String> {
        let mut guard = self.recording.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Err("a recording is already in progress".to_string());
        }

        // Capture into Matroska: it stays playable if FFmpeg is ever interrupted,
        // where a half-written MP4 loses its index and ffprobe rejects it.
        let output_path = Self::resolve_output_path(&request.output_path)?;
        let temp_path = Self::recording_temp_path(&output_path);
        let log_path = Self::recording_log_path(&output_path);

        // FFmpeg needs the absolute target: the frontend asks for a bare file name,
        // which would otherwise land in the process working directory and import as
        // a path nothing can read.
        let mut resolved = request.clone();
        resolved.output_path = output_path.to_string_lossy().to_string();
        let mut args = Self::build_recording_args(&resolved)?;
        if let Some(target) = args.last_mut() {
            *target = temp_path.to_string_lossy().to_string();
        }

        let mut command = Command::new("ffmpeg");
        command
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null());
        // Keep FFmpeg's diagnostics: a silent capture failure is undebuggable.
        match std::fs::File::create(&log_path) {
            Ok(file) => command.stderr(Stdio::from(file)),
            Err(_) => command.stderr(Stdio::null()),
        };

        let child = command
            .spawn()
            .map_err(|e| format!("failed to start ffmpeg: {}", e))?;

        *guard = Some(child);
        if let Ok(mut path) = self.recording_output.lock() {
            *path = Some(output_path);
        }
        if let Ok(mut path) = self.recording_temp.lock() {
            *path = Some(temp_path);
        }
        if let Ok(mut expect) = self.recording_expect_video.lock() {
            *expect = RecordingMode::parse(&request.mode) != RecordingMode::Audio;
        }
        Ok(())
    }

    /// Recordings live in the cache so a relative name still becomes a real file.
    fn recordings_dir() -> Result<PathBuf, String> {
        cache_subdir("recordings")
    }

    /// Turn the requested name into an absolute path the importer can read.
    fn resolve_output_path(requested: &str) -> Result<PathBuf, String> {
        let path = PathBuf::from(requested.trim());
        if path.as_os_str().is_empty() {
            return Err("an output path is required".to_string());
        }
        if path.is_absolute() {
            return Ok(path);
        }
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("recording.mp4");
        Ok(Self::recordings_dir()?.join(name))
    }

    /// Next to the recording: what FFmpeg complained about.
    fn recording_log_path(output: &Path) -> PathBuf {
        let stem = output
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("recording");
        let parent = output.parent().unwrap_or_else(|| Path::new("."));
        parent.join(format!("{}-ffmpeg.log", stem))
    }

    /// Last few lines of FFmpeg's log, for an error the user can act on.
    fn log_tail(path: &Path) -> String {
        let Ok(text) = std::fs::read_to_string(path) else {
            return String::new();
        };
        let lines: Vec<&str> = text
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect();
        if lines.is_empty() {
            return String::new();
        }
        let tail = lines[lines.len().saturating_sub(6)..].join("\n");
        format!("\nFFmpeg said:\n{}", tail)
    }

    /// Duration in seconds, or 0.0 when it cannot be read.
    fn probe_duration(path: &Path) -> f64 {
        Command::new("ffprobe")
            .args([
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=nw=1:nk=1",
            ])
            .arg(path)
            .output()
            .ok()
            .and_then(|result| {
                String::from_utf8_lossy(&result.stdout)
                    .trim()
                    .parse::<f64>()
                    .ok()
            })
            .unwrap_or(0.0)
    }

    /// Why a finished take cannot be used, or `None` when it is fine.
    ///
    /// Kept pure so the wording and the decision are testable without capturing
    /// the screen. Stops that land before the first frame are the common case:
    /// DirectShow audio opens instantly, gdigrab needs a moment, so a one-second
    /// take easily ends up with sound and no picture.
    fn capture_failure(streams: &[String], duration: f64, expects_video: bool) -> Option<String> {
        if streams.is_empty() {
            return Some(
                "the recorder wrote no streams at all. It was stopped before capturing anything — \
                 start it again and give it a moment."
                    .to_string(),
            );
        }
        if expects_video && !streams.iter().any(|kind| kind == "video") {
            return Some(if duration < 2.0 {
                "the capture has no video: it stopped before the first frame was written. \
                 Record for at least a second before pressing stop."
                    .to_string()
            } else {
                "the capture has audio but no video track. If you picked one monitor, try \
                 “All screens”."
                    .to_string()
            });
        }
        None
    }

    /// Stream kinds FFmpeg reports for a file (`video`, `audio`).
    fn probe_streams(path: &Path) -> Vec<String> {
        Command::new("ffprobe")
            .args([
                "-v",
                "error",
                "-show_entries",
                "stream=codec_type",
                "-of",
                "csv=p=0",
            ])
            .arg(path)
            .output()
            .map(|result| {
                String::from_utf8_lossy(&result.stdout)
                    .lines()
                    .map(|line| line.trim().to_string())
                    .filter(|line| !line.is_empty())
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Where the in-flight capture is written: `<name>-capture.mkv` next to the target.
    fn recording_temp_path(output: &Path) -> PathBuf {
        let stem = output
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("recording");
        let parent = output.parent().unwrap_or_else(|| Path::new("."));
        parent.join(format!("{}-capture.mkv", stem))
    }

    /// Can FFmpeg read this file back? False for a truncated container.
    fn probe_ok(path: &Path) -> bool {
        Command::new("ffprobe")
            .args([
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=nw=1:nk=1",
            ])
            .arg(path)
            .output()
            .map(|result| {
                result.status.success()
                    && !String::from_utf8_lossy(&result.stdout).trim().is_empty()
            })
            .unwrap_or(false)
    }

    /// Convert the finished capture into the requested container, without re-encoding.
    fn remux_recording(source: &Path, target: &Path) -> bool {
        let Ok(result) = Command::new("ffmpeg")
            .args(["-y", "-v", "error", "-i"])
            .arg(source)
            .args(["-c", "copy", "-movflags", "+faststart"])
            .arg(target)
            .output()
        else {
            return false;
        };
        result.status.success() && target.exists() && Self::probe_ok(target)
    }

    /// Stop the active recording and return a playable file.
    ///
    /// Sending `q` is not enough on its own: a long capture can take seconds to
    /// close, and killing it mid-close leaves an MP4 without its index — which is
    /// exactly why saving used to fail with an ffprobe error.
    pub fn stop_recording(&self) -> Result<PathBuf, String> {
        let mut guard = self.recording.lock().map_err(|e| e.to_string())?;
        let mut child = guard.take().ok_or("no recording is in progress")?;
        let output = self
            .recording_output
            .lock()
            .ok()
            .and_then(|mut path| path.take())
            .ok_or("the recording output path was lost")?;
        let temp = self
            .recording_temp
            .lock()
            .ok()
            .and_then(|mut path| path.take())
            .unwrap_or_else(|| Self::recording_temp_path(&output));

        if let Some(stdin) = child.stdin.as_mut() {
            // `q` makes FFmpeg finish the file cleanly.
            let _ = stdin.write_all(b"q\n");
            let _ = stdin.flush();
        }

        // Give it time to close. Killing after a fixed 800 ms truncated the tail
        // of anything longer than a few seconds.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) if std::time::Instant::now() < deadline => {
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
            }
        }

        // Matroska finished: convert it to the requested file.
        let mut finished: Option<PathBuf> = None;
        if temp.exists() {
            if Self::remux_recording(&temp, &output) {
                let _ = std::fs::remove_file(&temp);
                finished = Some(output.clone());
            } else if !Self::probe_streams(&temp).is_empty() {
                // The remux failed but the capture itself is readable.
                finished = Some(temp.clone());
            }
        }
        if finished.is_none() && !Self::probe_streams(&output).is_empty() {
            finished = Some(output.clone());
        }

        let log = Self::log_tail(&Self::recording_log_path(&output));

        let Some(path) = finished else {
            let written = [&temp, &output]
                .iter()
                .filter(|path| path.exists())
                .filter_map(|path| std::fs::metadata(path).ok())
                .map(|meta| meta.len())
                .max()
                .unwrap_or(0);
            if written == 0 {
                return Err(format!("the recorder produced an empty file.{}", log));
            }
            return Err(format!(
                "the recording could not be finalized ({} bytes written).{}",
                written, log
            ));
        };

        // A take with no picture is not usable, and importing it silently puts a
        // blank clip on the timeline — so fail with an explanation instead.
        let expects_video = self
            .recording_expect_video
            .lock()
            .map(|flag| *flag)
            .unwrap_or(true);
        let streams = Self::probe_streams(&path);
        let duration = Self::probe_duration(&path);
        if let Some(problem) = Self::capture_failure(&streams, duration, expects_video) {
            // Keep the capture: it is often salvageable by hand.
            return Err(format!("{} ({}).{}", problem, path.display(), log));
        }

        Ok(path)
    }

    /// One FFmpeg input (video source or looped still image) plus whether it
    /// carries audio.
    fn build_input(path: &str, offset: f64, duration: f64, fps: u32) -> SegmentInput {
        let mut args: Vec<String> = Vec::new();
        let still = is_still_image(Path::new(path));
        if still {
            // Loop the still for the whole segment so it behaves like a video clip.
            args.extend([
                "-loop".to_string(),
                "1".to_string(),
                "-framerate".to_string(),
                fps.to_string(),
                "-t".to_string(),
                duration.to_string(),
                "-i".to_string(),
                path.to_string(),
            ]);
        } else {
            args.extend([
                "-ss".to_string(),
                offset.to_string(),
                "-t".to_string(),
                duration.to_string(),
                "-i".to_string(),
                path.to_string(),
            ]);
        }
        SegmentInput {
            args,
            has_audio: !still && input_has_audio(Path::new(path)),
        }
    }

    /// A silent stereo input, used when a layer has no audio so that every
    /// segment keeps the same stream layout for the concat demuxer.
    fn silence_input(duration: f64) -> Vec<String> {
        vec![
            "-f".to_string(),
            "lavfi".to_string(),
            "-t".to_string(),
            duration.to_string(),
            "-i".to_string(),
            "anullsrc=channel_layout=stereo:sample_rate=48000".to_string(),
        ]
    }

    fn render_single_layer_segment(
        layer: &RenderLayer,
        _duration: f64,
        resolution: (u32, u32),
        fps: u32,
        output: &Path,
        encoder: &str,
        quality_args: &[String],
    ) -> Result<(), String> {
        let opacity = layer.opacity.unwrap_or(1.0).clamp(0.0, 1.0);
        let speed = layer.speed.unwrap_or(1.0) as f64;
        let setpts = if (speed - 1.0).abs() > 0.001 {
            format!(
                ",setpts=PTS/{}",
                format!("{:.6}", speed)
                    .trim_end_matches('0')
                    .trim_end_matches('.')
            )
        } else {
            "".to_string()
        };
        let scale_pad = format!(
            "scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black{setpts},fps={fps}",
            resolution.0, resolution.1, resolution.0, resolution.1, setpts = setpts, fps = fps
        );

        let mut filter_parts = vec![scale_pad];
        if let Some(ref f) = layer.filter {
            if !f.is_empty() {
                filter_parts.push(f.clone());
            }
        }
        if opacity < 1.0 - f32::EPSILON {
            filter_parts.push(format!("format=yuva420p,colorchannelmixer=aa={}", opacity));
        }
        if let Some(ref kfs) = layer.opacity_keyframes {
            if opacity >= 1.0 - f32::EPSILON {
                filter_parts.push("format=yuva420p".to_string());
            }
            filter_parts.extend(opacity_keyframe_filters(kfs, layer.duration));
        }
        if let Some(ref effects) = layer.effect_keyframes {
            for (effect_id, kfs) in effects {
                filter_parts.extend(effect_keyframe_filters(effect_id, kfs, layer.duration));
            }
        }
        // Transform (position/scale/rotation, static or keyframed) applies to the
        // single-layer path too, so "add a zoom here" renders on export.
        filter_parts.extend(transform_filters(
            layer,
            layer.duration,
            resolution.0,
            resolution.1,
        ));
        let video_filter = filter_parts.join(",");

        let mut audio_parts = vec![Self::atempo_chain(speed)];
        audio_parts.push(Self::volume_filter(
            layer.volume.unwrap_or(1.0),
            layer.volume_keyframes.as_deref(),
        ));
        if let Some(ref f) = layer.audio_filter {
            if !f.is_empty() {
                audio_parts.push(f.clone());
            }
        }
        let audio_filter = audio_parts.join(",");

        let mut args: Vec<String> = vec!["-y".to_string()];
        let input = Self::build_input(&layer.path, layer.offset, layer.duration, fps);
        args.extend(input.args.iter().cloned());

        let audio_map = if input.has_audio {
            "0:a:0".to_string()
        } else {
            // Append a silent track so the segment always carries audio for the concat demuxer.
            args.extend(Self::silence_input(layer.duration));
            "1:a:0".to_string()
        };

        args.extend([
            "-map".to_string(),
            "0:v:0".to_string(),
            "-map".to_string(),
            audio_map,
            "-vf".to_string(),
            video_filter,
            "-af".to_string(),
            audio_filter,
            "-r".to_string(),
            fps.to_string(),
            "-c:v".to_string(),
            encoder.to_string(),
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
            "-c:a".to_string(),
            "aac".to_string(),
            "-b:a".to_string(),
            "192k".to_string(),
        ]);
        args.extend(quality_args.iter().cloned());
        args.push(output.to_str().ok_or("Invalid output path")?.to_string());

        let output_status = Command::new("ffmpeg")
            .args(&args)
            .output()
            .map_err(|e| format!("ffmpeg failed: {}", e))?;

        if output_status.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output_status.stderr).to_string())
        }
    }

    fn volume_filter(base_volume: f32, keyframes: Option<&[VolumeKeyframe]>) -> String {
        let base = base_volume.clamp(0.0, 1.0) as f64;
        let Some(kfs) = keyframes else {
            return format!("volume={:.4}", base);
        };
        if kfs.is_empty() {
            return format!("volume={:.4}", base);
        }
        let mut sorted = kfs.to_vec();
        sorted.sort_by(|a, b| {
            a.time
                .partial_cmp(&b.time)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        let last_value = if let Some(last) = sorted.last() {
            (last.value as f64 * base).clamp(0.0, 1.0)
        } else {
            base
        };
        let mut expr = format!("{:.4}", last_value);
        for i in (0..sorted.len() - 1).rev() {
            let left = &sorted[i];
            let right = &sorted[i + 1];
            let left_v = (left.value as f64 * base).clamp(0.0, 1.0);
            let right_v = (right.value as f64 * base).clamp(0.0, 1.0);
            let segment_expr = if left.interpolation == "hold" || right.interpolation == "hold" {
                format!("{:.4}", left_v)
            } else {
                let span = (right.time - left.time).max(1e-6);
                let u = format!("((t-{:.6})/{:.6})", left.time, span);
                let eased = eased_progress_expr(&u, &left.interpolation, left.bezier.as_ref());
                format!("{:.4}+({:.4}-{:.4})*({})", left_v, right_v, left_v, eased)
            };
            expr = format!(
                "if(between(t,{:.6},{:.6}),{},{})",
                left.time, right.time, segment_expr, expr
            );
        }
        let first = &sorted[0];
        let first_v = (first.value as f64 * base).clamp(0.0, 1.0);
        expr = format!("if(lt(t,{:.6}),{:.4},{})", first.time, first_v, expr);
        format!("volume='{}'", expr)
    }

    fn atempo_chain(speed: f64) -> String {
        let speed = speed.clamp(0.125, 8.0);
        if (0.5..=2.0).contains(&speed) {
            return format!("atempo={:.6}", speed);
        }
        let mut factors: Vec<f64> = Vec::new();
        let mut remaining = speed;
        while remaining < 0.5 {
            factors.push(0.5);
            remaining /= 0.5;
        }
        while remaining > 2.0 {
            factors.push(2.0);
            remaining /= 2.0;
        }
        if remaining != 1.0 {
            factors.push(remaining);
        }
        factors
            .iter()
            .map(|f| format!("atempo={:.6}", f))
            .collect::<Vec<_>>()
            .join(",")
    }

    /// Composite multiple layers into one output segment using an FFmpeg filter_complex.
    /// Layers are overlaid in order (bottom to top) with optional opacity, transform, blend mode, filter,
    /// and per-layer transitions (xfade + acrossfade with the other track clips).
    fn render_composited_segment(
        layers: &[RenderLayer],
        _duration: f64,
        resolution: (u32, u32),
        fps: u32,
        output: &Path,
        encoder: &str,
        quality_args: &[String],
    ) -> Result<(), String> {
        if layers.is_empty() {
            return Err("No layers to composite".to_string());
        }

        let mut args: Vec<String> = vec!["-y".to_string()];

        // Add inputs. Layers with transitions require two inputs (from + to).
        // Transition inputs need extra content beyond the interval duration so xfade has enough frames.
        let mut input_indices: Vec<(usize, Option<usize>)> = Vec::new();
        let mut input_audio: Vec<bool> = Vec::new();
        let mut next_input = 0usize;
        for layer in layers {
            let from_duration = if layer.transition.is_some() {
                layer.duration * 1.5
            } else {
                layer.duration
            };
            let from_input = Self::build_input(&layer.path, layer.offset, from_duration, fps);
            args.extend(from_input.args.iter().cloned());
            let from_idx = next_input;
            input_audio.push(from_input.has_audio);
            next_input += 1;

            let to_idx = if let Some(ref transition) = layer.transition {
                let to_input = Self::build_input(
                    &transition.to_path,
                    transition.to_offset,
                    from_duration,
                    fps,
                );
                args.extend(to_input.args.iter().cloned());
                let idx = next_input;
                input_audio.push(to_input.has_audio);
                next_input += 1;
                Some(idx)
            } else {
                None
            };
            input_indices.push((from_idx, to_idx));
        }

        let (w, h) = resolution;
        let mut filter_chains: Vec<String> = Vec::new();

        // Scale/pad and apply per-layer filters, opacity, transform, and transitions.
        for (i, layer) in layers.iter().enumerate() {
            let (from_idx, to_idx) = input_indices[i];
            let opacity = layer.opacity.unwrap_or(1.0).clamp(0.0, 1.0);

            let speed = layer.speed.unwrap_or(1.0) as f64;
            let setpts = if (speed - 1.0).abs() > 0.001 {
                format!(
                    ",setpts=PTS/{}",
                    format!("{:.6}", speed)
                        .trim_end_matches('0')
                        .trim_end_matches('.')
                )
            } else {
                "".to_string()
            };

            // `head` is the filter chain up to (but excluding) the output label.
            let head = if let Some(ref transition) = layer.transition {
                let to_idx = to_idx.ok_or("Missing transition to input")?;
                let xfade_name = Self::xfade_name(&transition.transition_type);
                let xfade_offset = transition.duration / 2.0;
                let normalized_speed = format!("{:.6}", speed)
                    .trim_end_matches('0')
                    .trim_end_matches('.')
                    .to_string();
                filter_chains.push(format!(
                    "[{from}]setpts=PTS/{speed},fps={fps},settb=AVTB[sp{idx}];                     [{to}]setpts=PTS/{speed},fps={fps},settb=AVTB[sp2{idx}];                     [sp{idx}][sp2{idx}]xfade=transition={xfade}:duration={dur}:offset={offset}[lt{idx}]",
                    from = from_idx,
                    to = to_idx,
                    speed = normalized_speed,
                    fps = fps,
                    idx = i,
                    xfade = xfade_name,
                    dur = transition.duration,
                    offset = xfade_offset
                ));
                format!(
                    "[lt{}]scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black",
                    i, w, h, w, h
                )
            } else if is_still_image(Path::new(&layer.path)) {
                // Still images keep their alpha so stickers composite cleanly.
                format!(
                    "[{from}]scale={w}:{h}:force_original_aspect_ratio=decrease,format=rgba,                     pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black@0{setpts},fps={fps}",
                    from = from_idx,
                    w = w,
                    h = h,
                    setpts = setpts,
                    fps = fps
                )
            } else {
                format!(
                    "[{from}]scale={w}:{h}:force_original_aspect_ratio=decrease,                     pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black{setpts},fps={fps}",
                    from = from_idx,
                    w = w,
                    h = h,
                    setpts = setpts,
                    fps = fps
                )
            };

            let mut extras: Vec<String> = Vec::new();
            if let Some(ref f) = layer.filter {
                if !f.is_empty() {
                    extras.push(f.clone());
                }
            }
            if opacity < 1.0 - f32::EPSILON {
                extras.push(format!("format=yuva420p,colorchannelmixer=aa={}", opacity));
            }
            if let Some(ref kfs) = layer.opacity_keyframes {
                if opacity >= 1.0 - f32::EPSILON {
                    extras.push("format=yuva420p".to_string());
                }
                extras.extend(opacity_keyframe_filters(kfs, layer.duration));
            }
            if let Some(ref effects) = layer.effect_keyframes {
                for (effect_id, kfs) in effects {
                    extras.extend(effect_keyframe_filters(effect_id, kfs, layer.duration));
                }
            }
            extras.extend(transform_filters(layer, layer.duration, w, h));

            let suffix = if extras.is_empty() {
                String::new()
            } else {
                format!(",{}", extras.join(","))
            };
            filter_chains.push(format!("{}{}[v{}]", head, suffix, i));
        }

        // Build overlay chain from bottom to top.
        let mut current_label = "[v0]".to_string();
        for i in 1..layers.len() {
            let top_label = format!("[v{}]", i);
            let out_label = if i == layers.len() - 1 {
                "[video]".to_string()
            } else {
                format!("[o{}]", i)
            };
            let blend_mode = layers[i]
                .blend_mode
                .as_deref()
                .unwrap_or("normal")
                .to_lowercase();
            let blend_param = match blend_mode.as_str() {
                "multiply" | "screen" | "overlay" | "soft-light" | "hard-light" | "color-dodge"
                | "color-burn" | "difference" | "exclusion" => {
                    format!("blend={}", blend_mode.replace('-', ""))
                }
                _ => "".to_string(),
            };
            if blend_param.is_empty() {
                // `format=auto` keeps RGBA overlays (stickers) blending correctly.
                let overlay_format = if is_still_image(Path::new(&layers[i].path)) {
                    "auto"
                } else {
                    "yuv420"
                };
                filter_chains.push(format!(
                    "{}{}overlay=format={}{}",
                    current_label, top_label, overlay_format, out_label
                ));
            } else {
                filter_chains.push(format!(
                    "{}{}{}{}",
                    current_label, top_label, blend_param, out_label
                ));
            }
            current_label = out_label.clone();
        }

        if layers.len() == 1 {
            filter_chains.push("[v0]format=yuv420p[video]".to_string());
        }

        // Map audio from the bottom layer. If it has a transition, both inputs carry audio; pick the from input.
        let bottom_index = input_indices[0].0;
        let audio_input = if input_audio.get(bottom_index).copied().unwrap_or(false) {
            format!("{}:a", bottom_index)
        } else {
            // The bottom layer is silent (e.g. an image): add a silent source instead.
            args.extend(Self::silence_input(layers[0].duration));
            format!("{}:a", next_input)
        };
        let bottom = &layers[0];
        let speed = bottom.speed.unwrap_or(1.0) as f64;
        let mut audio_parts = vec![Self::atempo_chain(speed)];
        audio_parts.push(Self::volume_filter(
            bottom.volume.unwrap_or(1.0),
            bottom.volume_keyframes.as_deref(),
        ));
        if let Some(ref f) = bottom.audio_filter {
            if !f.is_empty() {
                audio_parts.push(f.clone());
            }
        }
        let audio_chain = format!("[{}]{}[audio]", audio_input, audio_parts.join(","));
        filter_chains.push(audio_chain);
        args.extend([
            "-filter_complex".to_string(),
            filter_chains.join(";"),
            "-map".to_string(),
            "[video]".to_string(),
            "-map".to_string(),
            "[audio]".to_string(),
            "-r".to_string(),
            fps.to_string(),
            "-c:v".to_string(),
            encoder.to_string(),
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
            "-c:a".to_string(),
            "aac".to_string(),
            "-b:a".to_string(),
            "192k".to_string(),
            "-shortest".to_string(),
        ]);
        args.extend(quality_args.iter().cloned());
        args.push(output.to_str().ok_or("Invalid output path")?.to_string());

        let output_status = Command::new("ffmpeg")
            .args(&args)
            .output()
            .map_err(|e| format!("ffmpeg compositing failed: {}", e))?;

        if output_status.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output_status.stderr).to_string())
        }
    }

    fn render_transition_segment(
        transition: &TransitionSegment,
        duration: f64,
        resolution: (u32, u32),
        fps: u32,
        output: &Path,
        encoder: &str,
        quality_args: &[String],
    ) -> Result<(), String> {
        let scale_pad = format!(
            // `fps` + `settb` normalise stills and mismatched source frame rates so
            // xfade accepts both inputs (it requires an identical timebase).
            "fps={fps},settb=AVTB,scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black",
            resolution.0, resolution.1, resolution.0, resolution.1,
            fps = fps
        );

        // xfade offset is the point in the first input where the transition begins.
        // We use the last `duration / 2` of the from-segment and the first `duration / 2` of the to-segment.
        let from_portion = duration / 2.0;
        let xfade_offset = from_portion;

        let xfade_name = Self::xfade_name(&transition.transition_type);

        let video_filter = format!(
            "[0:v]{scale_pad}[v0];[1:v]{scale_pad}[v1];[v0][v1]xfade=transition={xfade_name}:duration={duration}:offset={xfade_offset}[video]",
            scale_pad = scale_pad,
            xfade_name = xfade_name,
            duration = duration,
            xfade_offset = xfade_offset
        );

        let total_duration = duration + from_portion;
        let from_input = Self::build_input(
            &transition.from_path,
            (transition.from_offset - from_portion).max(0.0),
            total_duration,
            fps,
        );
        let to_input = Self::build_input(
            &transition.to_path,
            transition.to_offset,
            total_duration,
            fps,
        );

        let mut args: Vec<String> = vec!["-y".to_string()];
        args.extend(from_input.args.iter().cloned());
        args.extend(to_input.args.iter().cloned());

        // acrossfade needs audio on both sides, so substitute silence for stills
        // and for clips that have no audio stream at all.
        let mut next_input = 2usize;
        let from_audio = if from_input.has_audio {
            "0:a".to_string()
        } else {
            args.extend(Self::silence_input(total_duration));
            next_input += 1;
            format!("{}:a", next_input - 1)
        };
        let to_audio = if to_input.has_audio {
            "1:a".to_string()
        } else {
            args.extend(Self::silence_input(total_duration));
            next_input += 1;
            format!("{}:a", next_input - 1)
        };

        let audio_filter = format!(
            "[{from}][{to}]acrossfade=d={duration}[audio]",
            from = from_audio,
            to = to_audio,
            duration = duration
        );

        args.extend([
            "-t".to_string(),
            total_duration.to_string(),
            "-filter_complex".to_string(),
            format!("{};{}", video_filter, audio_filter),
            "-map".to_string(),
            "[video]".to_string(),
            "-map".to_string(),
            "[audio]".to_string(),
            "-r".to_string(),
            fps.to_string(),
            "-c:v".to_string(),
            encoder.to_string(),
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
            "-c:a".to_string(),
            "aac".to_string(),
            "-b:a".to_string(),
            "192k".to_string(),
        ]);
        args.extend(quality_args.iter().cloned());
        args.push(output.to_str().ok_or("Invalid output path")?.to_string());

        let output_status = Command::new("ffmpeg")
            .args(&args)
            .output()
            .map_err(|e| format!("ffmpeg transition failed: {}", e))?;

        if output_status.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output_status.stderr).to_string())
        }
    }

    /// Extract a normalized peak-amplitude waveform envelope for an audio/video file.
    /// Returns `sample_count` values in the range [0.0, 1.0].
    pub fn extract_waveform(path: &Path, sample_count: usize) -> Result<Vec<f32>, String> {
        if sample_count == 0 {
            return Ok(Vec::new());
        }

        let output = Command::new("ffmpeg")
            .args([
                "-y",
                "-i",
                path.to_str().ok_or("Invalid input path")?,
                "-vn",
                "-ar",
                "11025",
                "-ac",
                "1",
                "-c:a",
                "pcm_s16le",
                "-f",
                "s16le",
                "-",
            ])
            .output()
            .map_err(|e| format!("ffmpeg waveform failed: {}", e))?;

        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).to_string());
        }

        let samples_16: Vec<i16> = output
            .stdout
            .chunks_exact(2)
            .map(|chunk| i16::from_le_bytes([chunk[0], chunk[1]]))
            .collect();

        if samples_16.is_empty() {
            return Ok(vec![0.0; sample_count]);
        }

        let chunk_size = (samples_16.len() / sample_count).max(1);
        let mut envelope = Vec::with_capacity(sample_count);

        for i in 0..sample_count {
            let start = i * chunk_size;
            let end = ((i + 1) * chunk_size).min(samples_16.len());
            if start >= samples_16.len() {
                envelope.push(0.0);
                continue;
            }
            let mut peak = 0i32;
            for sample in &samples_16[start..end] {
                let abs = sample.abs() as i32;
                if abs > peak {
                    peak = abs;
                }
            }
            envelope.push((peak as f32 / i16::MAX as f32).min(1.0));
        }

        Ok(envelope)
    }

    /// Waveform envelope with an on-disk cache.
    ///
    /// Decoding a long 4K source to PCM takes seconds, but the envelope only
    /// depends on the file identity, so it is cached across sessions.
    pub fn cached_waveform(path: &Path, sample_count: usize) -> Result<Vec<f32>, String> {
        if sample_count == 0 {
            return Ok(Vec::new());
        }
        let dir = cache_subdir("waveforms")?;
        let key = cache_key(path, &format!("waveform:{}", sample_count));
        let cache_file = dir.join(format!("{}.json", key));

        if let Ok(bytes) = std::fs::read(&cache_file) {
            if let Ok(cached) = serde_json::from_slice::<Vec<f32>>(&bytes) {
                if cached.len() == sample_count {
                    return Ok(cached);
                }
            }
        }

        let envelope = Self::extract_waveform(path, sample_count)?;
        if let Ok(bytes) = serde_json::to_vec(&envelope) {
            let _ = std::fs::write(&cache_file, bytes);
        }
        Ok(envelope)
    }

    /// Filmstrip thumbnails with a shared on-disk cache.
    ///
    /// Keys are derived from the source file identity, so scrubbing, zooming, or
    /// remounting the timeline reuses existing JPEGs instead of re-seeking a
    /// multi-gigabyte source.
    pub fn cached_filmstrip(
        input: &Path,
        duration: f64,
        count: usize,
    ) -> Result<Vec<PathBuf>, String> {
        let count = count.max(1);
        let root = cache_subdir("thumbs")?;
        prune_cache(&root, std::time::Duration::from_secs(7 * 24 * 60 * 60));

        let dir = root.join(cache_key(input, &format!("filmstrip:{}", count)));
        std::fs::create_dir_all(&dir).map_err(|e| format!("thumb cache dir: {}", e))?;

        let mut paths = Vec::with_capacity(count);
        for index in 0..count {
            let out = dir.join(format!("thumb_{}.jpg", index));
            if !out.exists() {
                // Sample inside the clip: seeking to exactly `duration` can land
                // past the final frame.
                let time = if count <= 1 {
                    0.0
                } else {
                    let raw = duration * index as f64 / (count - 1) as f64;
                    raw.min((duration - 0.05).max(0.0))
                };
                MediaEngine::extract_thumbnail(input, &out, time)?;
            }
            paths.push(out);
        }
        Ok(paths)
    }

    /// Extract an audio-only proxy for a video source.
    ///
    /// Mixing a 4K clip's audio through a second full video decode doubles the
    /// decoder load; a 128 kbps AAC track keeps the Web Audio mixer cheap.
    pub fn ensure_audio_proxy(input: &Path) -> Result<PathBuf, String> {
        if is_still_image(input) {
            return Err("still images have no audio".to_string());
        }
        let dir = cache_subdir("audio")?;
        prune_cache(&dir, std::time::Duration::from_secs(14 * 24 * 60 * 60));
        let target = dir.join(format!("{}.m4a", cache_key(input, "audio-proxy")));
        if target.exists() {
            return Ok(target);
        }

        let output_status = Command::new("ffmpeg")
            .args([
                "-y",
                "-i",
                input.to_str().ok_or("Invalid input path")?,
                "-vn",
                "-ac",
                "2",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                "-movflags",
                "+faststart",
                target.to_str().ok_or("Invalid output path")?,
            ])
            .output()
            .map_err(|e| format!("ffmpeg audio proxy failed: {}", e))?;

        if output_status.status.success() {
            Ok(target)
        } else {
            Err(String::from_utf8_lossy(&output_status.stderr).to_string())
        }
    }

    /// Generate a low-resolution proxy file for scrubbing/editing high-res sources.
    pub fn generate_proxy(input: &Path, output: &Path, target_height: u32) -> Result<(), String> {
        let output_status = Command::new("ffmpeg")
            .args([
                "-y",
                "-i",
                input.to_str().ok_or("Invalid input path")?,
                "-vf",
                &format!("scale=-2:{}", target_height),
                "-c:v",
                "libx264",
                "-preset",
                "faster",
                "-crf",
                "28",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "96k",
                output.to_str().ok_or("Invalid output path")?,
            ])
            .output()
            .map_err(|e| format!("ffmpeg proxy failed: {}", e))?;

        if output_status.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output_status.stderr).to_string())
        }
    }

    /// High-quality local upscale (Lanczos + light unsharp).
    ///
    /// Works offline and keeps the result in the source container. Use
    /// [`UpscaleEngine::Neural`] when real detail recovery is needed.
    pub fn upscale_media(input: &Path, output: &Path, scale_factor: f64) -> Result<(), String> {
        if !(1.05..=4.0).contains(&scale_factor) {
            return Err("scale factor must be between 1.05 and 4".to_string());
        }

        let mut args: Vec<String> = vec![
            "-y".to_string(),
            "-i".to_string(),
            input.to_str().ok_or("Invalid input path")?.to_string(),
            "-vf".to_string(),
            Self::upscale_filter(scale_factor),
        ];

        if is_still_image(input) {
            args.extend(["-frames:v".to_string(), "1".to_string()]);
        } else {
            args.extend([
                "-c:v".to_string(),
                "libx264".to_string(),
                "-preset".to_string(),
                "slow".to_string(),
                "-crf".to_string(),
                "16".to_string(),
                "-pix_fmt".to_string(),
                "yuv420p".to_string(),
                "-c:a".to_string(),
                "copy".to_string(),
            ]);
        }
        args.push(output.to_str().ok_or("Invalid output path")?.to_string());

        let output_status = Command::new("ffmpeg")
            .args(&args)
            .output()
            .map_err(|e| format!("ffmpeg upscale failed: {}", e))?;

        if output_status.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output_status.stderr).to_string())
        }
    }

    /// FFmpeg filter for the local upscale.
    fn upscale_filter(scale_factor: f64) -> String {
        let factor = scale_factor.clamp(1.05, 4.0);
        format!(
            "scale=trunc(iw*{factor:.4}/2)*2:trunc(ih*{factor:.4}/2)*2:flags=lanczos,unsharp=5:5:0.8:3:3:0.4",
            factor = factor
        )
    }

    /// Choose an encoder based on the requested codec name. Falls back to hardware/software auto-detection when unspecified.
    fn choose_encoder(codec: Option<&str>) -> String {
        match codec {
            Some("h264") => "libx264".to_string(),
            Some("hevc") => "libx265".to_string(),
            Some("prores") => "prores_ks".to_string(),
            _ => Self::select_encoder(),
        }
    }

    /// Map a Clipper transition ID to an FFmpeg `xfade` transition name.
    fn xfade_name(transition_type: &str) -> &str {
        match transition_type {
            "wipe_right" => "wipeleft",
            "wipe_left" => "wiperight",
            "wipe_up" => "wipedown",
            "wipe_down" => "wipeup",
            "slide_left" => "slideleft",
            "slide_right" => "slideright",
            "slide_up" => "slideup",
            "slide_down" => "slidedown",
            "zoom_in" => "circleopen",
            "zoom_out" => "circleclose",
            "blur" => "hblur",
            "pixelate" => "pixelize",
            "circle_open" => "circleopen",
            "circle_close" => "circleclose",
            "diag_tl" => "diagtl",
            "diag_tr" => "diagtr",
            "diag_bl" => "diagbl",
            "diag_br" => "diagbr",
            "fade_to_black" => "fadeblack",
            "fade_from_black" => "fadewhite",
            _ => "fade", // dissolve and fallback
        }
    }

    /// Build encoder quality/bitrate arguments. A user-supplied bitrate overrides quality presets.
    fn quality_args(encoder: &str, bitrate: Option<&str>) -> Vec<String> {
        if let Some(b) = bitrate {
            return vec!["-b:v".to_string(), b.to_string()];
        }

        match encoder {
            "libx264" => {
                vec![
                    "-preset".to_string(),
                    "fast".to_string(),
                    "-crf".to_string(),
                    "18".to_string(),
                ]
            }
            "libx265" => {
                vec![
                    "-preset".to_string(),
                    "fast".to_string(),
                    "-crf".to_string(),
                    "23".to_string(),
                ]
            }
            "prores_ks" => {
                vec!["-profile:v".to_string(), "3".to_string()]
            }
            _ => {
                // Hardware encoders and unknown codecs use QP-based quality by default.
                vec!["-qp".to_string(), "23".to_string()]
            }
        }
    }

    /// Detect available hardware video encoders on this system.
    pub fn detect_hw_encoders() -> Vec<String> {
        let mut encoders = Vec::new();
        let candidates = ["h264_nvenc", "h264_amf", "h264_qsv", "libx264"];

        if let Ok(output) = Command::new("ffmpeg").args(["-encoders"]).output() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for codec in candidates {
                if stdout.contains(codec) {
                    encoders.push(codec.to_string());
                }
            }
        }

        // Always ensure software fallback is present.
        if encoders.is_empty() {
            encoders.push("libx264".to_string());
        }
        encoders
    }

    /// Select the best available encoder, preferring hardware acceleration.
    pub fn select_encoder() -> String {
        let encoders = Self::detect_hw_encoders();
        encoders
            .into_iter()
            .find(|c| c != "libx264")
            .unwrap_or_else(|| "libx264".to_string())
    }
}

/// Build a single-pass `loudnorm` filter for the requested integrated loudness.
///
/// Single-pass mode is accurate enough for delivery and avoids the two-pass
/// analysis FFmpeg would otherwise need. Returns `None` when no target is set.
fn build_loudnorm_filter(target: Option<f64>) -> Option<String> {
    target.filter(|value| value.is_finite()).map(|value| {
        format!(
            "loudnorm=I={}:TP=-1.5:LRA=11",
            format!("{:.1}", value).trim_end_matches(".0")
        )
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
/// A single FFmpeg input for one layer of a segment.
pub struct SegmentInput {
    /// Ready-to-use input arguments (`-ss/-i`, or `-loop 1 ... -i`).
    pub args: Vec<String>,
    /// Whether the input exposes an audio stream we can map.
    pub has_audio: bool,
}

/// The two folders the app exposes to the AI Director.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppDirs {
    /// Drop-in media pool (music, b-roll, logos) the Director may read.
    pub media_pool: String,
    /// Default destination for exports.
    pub exports: String,
    /// Draft previews rendered for review (regenerable, safe to delete).
    pub previews: String,
}

/// A file found in the media pool.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolEntry {
    pub name: String,
    pub path: String,
    pub bytes: u64,
    /// `video`, `audio`, `image` — best-effort from the extension.
    pub kind: String,
}

const POOL_EXTENSIONS: &[&str] = &[
    "mp4", "mov", "mkv", "webm", "avi", "m4v", "mp3", "wav", "m4a", "aac", "flac", "ogg", "png",
    "jpg", "jpeg", "webp", "gif", "bmp",
];

fn pool_kind(extension: &str) -> &'static str {
    match extension {
        "mp3" | "wav" | "m4a" | "aac" | "flac" | "ogg" => "audio",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" => "image",
        _ => "video",
    }
}

/// Resolve the media-pool and exports folders under `base`.
///
/// Kept separate from the filesystem so the layout can be unit-tested.
pub fn app_dirs_under(base: &Path) -> AppDirs {
    let root = base.join("Clipper");
    AppDirs {
        media_pool: root.join("Media").to_string_lossy().to_string(),
        exports: root.join("Exports").to_string_lossy().to_string(),
        previews: root.join("Previews").to_string_lossy().to_string(),
    }
}

/// Create (if needed) and return the media-pool, exports and previews folders.
pub fn ensure_app_dirs() -> Result<AppDirs, String> {
    let base = dirs::video_dir()
        .or_else(dirs::document_dir)
        .or_else(dirs::data_local_dir)
        .ok_or("could not resolve a home folder for Clipper")?;
    let dirs = app_dirs_under(&base);

    for path in [&dirs.media_pool, &dirs.exports, &dirs.previews] {
        std::fs::create_dir_all(path).map_err(|e| format!("could not create {}: {}", path, e))?;
    }
    Ok(dirs)
}

/// List the media pool, newest first.
pub fn list_media_pool() -> Result<Vec<PoolEntry>, String> {
    let dirs = ensure_app_dirs()?;
    let dir = Path::new(&dirs.media_pool);

    let mut entries: Vec<PoolEntry> = std::fs::read_dir(dir)
        .map_err(|e| format!("could not read the media pool: {}", e))?
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.path().is_file())
        .filter_map(|entry| {
            let path = entry.path();
            let extension = path
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| value.to_ascii_lowercase())?;
            if !POOL_EXTENSIONS.contains(&extension.as_str()) {
                return None;
            }
            let metadata = entry.metadata().ok()?;
            Some(PoolEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                path: path.to_string_lossy().to_string(),
                bytes: metadata.len(),
                kind: pool_kind(&extension).to_string(),
            })
        })
        .collect();

    entries.sort_by(|left, right| left.name.cmp(&right.name));
    Ok(entries)
}

/// An audio-only clip (music bed, voiceover) that is mixed into the export.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioMixClip {
    pub path: String,
    /// Where the clip starts on the timeline, in seconds.
    pub start: f64,
    /// How long it plays on the timeline.
    pub duration: f64,
    /// In-point inside the source file.
    #[serde(default)]
    pub offset: f64,
    #[serde(default = "default_clip_volume")]
    pub volume: f32,
    #[serde(default = "default_clip_speed")]
    pub speed: f32,
    /// Optional volume automation, in clip-relative seconds.
    #[serde(default)]
    pub volume_keyframes: Option<Vec<VolumeKeyframe>>,
}

fn default_clip_volume() -> f32 {
    1.0
}

fn default_clip_speed() -> f32 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaptionSegment {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

fn build_srt(captions: &[CaptionSegment]) -> String {
    let mut out = String::new();
    for (i, cap) in captions.iter().enumerate() {
        out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            i + 1,
            format_time(cap.start),
            format_time(cap.end),
            cap.text
        ));
    }
    out
}

fn format_time(seconds: f64) -> String {
    let total_ms = (seconds * 1000.0).round() as u64;
    let ms = total_ms % 1000;
    let s = (total_ms / 1000) % 60;
    let m = (total_ms / 60_000) % 60;
    let h = total_ms / 3_600_000;
    format!("{:02}:{:02}:{:02},{:03}", h, m, s, ms)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Keyframe {
    pub time: f64,
    pub value: f32,
    pub interpolation: String,
    /// Cubic-bezier control points `[x1, y1, x2, y2]` for `"bezier"`.
    #[serde(default)]
    pub bezier: Option<[f64; 4]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderLayer {
    pub path: String,
    pub offset: f64,
    pub duration: f64,
    pub opacity: Option<f32>,
    pub opacity_keyframes: Option<Vec<Keyframe>>,
    pub volume: Option<f32>,
    pub volume_keyframes: Option<Vec<VolumeKeyframe>>,
    pub audio_filter: Option<String>,
    pub speed: Option<f32>,
    pub transform: Option<RenderTransform>,
    pub transform_x_keyframes: Option<Vec<Keyframe>>,
    pub transform_y_keyframes: Option<Vec<Keyframe>>,
    pub transform_scale_x_keyframes: Option<Vec<Keyframe>>,
    pub transform_scale_y_keyframes: Option<Vec<Keyframe>>,
    pub transform_rotation_keyframes: Option<Vec<Keyframe>>,
    pub effect_keyframes: Option<HashMap<String, Vec<Keyframe>>>,
    pub blend_mode: Option<String>,
    pub filter: Option<String>,
    pub transition: Option<LayerTransition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeKeyframe {
    pub time: f64,
    pub value: f32,
    pub interpolation: String,
    #[serde(default)]
    pub bezier: Option<[f64; 4]>,
}

fn keyframe_intervals(keyframes: &[Keyframe], duration: f64) -> Vec<(f64, f64)> {
    if keyframes.is_empty() {
        return vec![];
    }
    let mut times: Vec<f64> = keyframes.iter().map(|k| k.time).collect();
    times.push(0.0);
    times.push(duration);
    times.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    times.dedup_by(|a, b| (*a - *b).abs() < 0.001);
    times
        .windows(2)
        .map(|w| (w[0].max(0.0), w[1].min(duration)))
        .filter(|(start, end)| end - start > 0.001)
        .collect()
}

/// Map normalized segment progress (0..1) to eased progress.
///
/// Mirrors `applyKeyframeEasing` in `src/utils/keyframes.ts` so the preview and
/// the exported video agree.
fn bezier_component(t: f64, p1: f64, p2: f64) -> f64 {
    let mt = 1.0 - t;
    3.0 * mt * mt * t * p1 + 3.0 * mt * t * t * p2 + t * t * t
}

/// Solve `Bx(t) = x` and return `By(t)` for a cubic bezier.
fn bezier_y_at(x: f64, points: &[f64; 4]) -> f64 {
    let [x1, y1, x2, y2] = *points;
    let mut lo = 0.0;
    let mut hi = 1.0;
    for _ in 0..20 {
        let mid = (lo + hi) / 2.0;
        if bezier_component(mid, x1, x2) < x {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    bezier_component((lo + hi) / 2.0, y1, y2)
}

fn apply_keyframe_easing(t: f32, interpolation: &str, bezier: Option<&[f64; 4]>) -> f32 {
    let t = t.clamp(0.0, 1.0);
    match interpolation {
        "hold" => 0.0,
        "ease-in" => t * t,
        "ease-out" => 1.0 - (1.0 - t) * (1.0 - t),
        "ease" => t * t * (3.0 - 2.0 * t),
        "bezier" => bezier
            .map(|points| bezier_y_at(t as f64, points) as f32)
            .unwrap_or_else(|| t * t * (3.0 - 2.0 * t)),
        _ => t,
    }
}

fn evaluate_keyframes(keyframes: &[Keyframe], time: f64) -> f32 {
    if keyframes.is_empty() {
        return 0.0;
    }
    let mut sorted: Vec<&Keyframe> = keyframes.iter().collect();
    sorted.sort_by(|a, b| {
        a.time
            .partial_cmp(&b.time)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    if time <= sorted[0].time {
        return sorted[0].value;
    }
    if time >= sorted[sorted.len() - 1].time {
        return sorted[sorted.len() - 1].value;
    }
    for i in 0..sorted.len() - 1 {
        let left = sorted[i];
        let right = sorted[i + 1];
        if time >= left.time && time <= right.time {
            if left.interpolation == "hold" || right.interpolation == "hold" {
                return left.value;
            }
            let t = ((time - left.time) / (right.time - left.time)) as f32;
            let eased = apply_keyframe_easing(t, &left.interpolation, left.bezier.as_ref());
            return left.value + (right.value - left.value) * eased;
        }
    }
    sorted[sorted.len() - 1].value
}

fn opacity_keyframe_filters(opacity_keyframes: &[Keyframe], duration: f64) -> Vec<String> {
    let mut parts = vec![];
    for (start, end) in keyframe_intervals(opacity_keyframes, duration) {
        let mid = (start + end) / 2.0;
        let value = evaluate_keyframes(opacity_keyframes, mid).clamp(0.0, 1.0);
        parts.push(format!(
            "colorchannelmixer=aa={}:enable='between(t\\,{:.4}\\,{:.4})'",
            value, start, end
        ));
    }
    parts
}

fn effect_keyframe_filters(effect_id: &str, keyframes: &[Keyframe], duration: f64) -> Vec<String> {
    let mut parts = vec![];
    for (start, end) in keyframe_intervals(keyframes, duration) {
        let mid = (start + end) / 2.0;
        let value = evaluate_keyframes(keyframes, mid);
        let filter = match effect_id {
            "blur" => format!(
                "boxblur={}:enable='between(t\\,{:.4}\\,{:.4})'",
                value, start, end
            ),
            "brightness" => format!(
                "eq=brightness={}:enable='between(t\\,{:.4}\\,{:.4})'",
                value / 100.0,
                start,
                end
            ),
            "contrast" => format!(
                "eq=contrast={}:enable='between(t\\,{:.4}\\,{:.4})'",
                value / 100.0,
                start,
                end
            ),
            "saturate" => format!(
                "eq=saturation={}:enable='between(t\\,{:.4}\\,{:.4})'",
                value / 100.0,
                start,
                end
            ),
            _ => continue,
        };
        parts.push(filter);
    }
    parts
}

/// Piecewise-linear approximation of a cubic bezier over normalized time `u`.
fn bezier_progress_expr(u: &str, points: &[f64; 4]) -> String {
    const SAMPLES: usize = 6;
    let samples: Vec<(f64, f64)> = (0..=SAMPLES)
        .map(|i| {
            let x = i as f64 / SAMPLES as f64;
            (x, bezier_y_at(x, points))
        })
        .collect();
    let mut expr = format!("{:.6}", samples.last().map(|(_, y)| *y).unwrap_or(1.0));
    for i in (0..SAMPLES).rev() {
        let (x0, y0) = samples[i];
        let (x1, y1) = samples[i + 1];
        let segment = format!(
            "{:.6}+({:.6}-{:.6})*(({u})-{:.6})/{:.6}",
            y0,
            y1,
            y0,
            x0,
            (x1 - x0).max(1e-6),
            u = u
        );
        expr = format!("if(lt({u},{:.6}),{}, {})", x1, segment, expr, u = u);
    }
    expr
}

/// FFmpeg expression for eased progress `u` (already normalized to 0..1).
fn eased_progress_expr(u: &str, interpolation: &str, bezier: Option<&[f64; 4]>) -> String {
    match interpolation {
        "hold" => "0".to_string(),
        "ease-in" => format!("({u})*({u})", u = u),
        "ease-out" => format!("1-(1-({u}))*(1-({u}))", u = u),
        "ease" => format!("({u})*({u})*(3-2*({u}))", u = u),
        "bezier" => bezier
            .map(|points| bezier_progress_expr(u, points))
            .unwrap_or_else(|| format!("({u})*({u})*(3-2*({u}))", u = u)),
        _ => u.to_string(),
    }
}

/// Build a piecewise expression over `tvar` that reproduces the keyframe curve, clamping outside the first/last keyframe. Commas are escaped
/// for FFmpeg filter argument parsing.
fn piecewise_keyframe_expr(keyframes: &[Keyframe], tvar: &str) -> String {
    let mut sorted: Vec<&Keyframe> = keyframes.iter().collect();
    sorted.sort_by(|a, b| {
        a.time
            .partial_cmp(&b.time)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    if sorted.is_empty() {
        return "0".to_string();
    }
    if sorted.len() == 1 {
        return format!("{:.6}", sorted[0].value);
    }

    let first = sorted[0];
    let last = sorted[sorted.len() - 1];
    // Default (after the final keyframe) is the last value.
    let mut expr = format!("{:.6}", last.value);

    for pair in sorted.windows(2).rev() {
        let (a, b) = (pair[0], pair[1]);
        let segment = if a.interpolation == "hold" || b.interpolation == "hold" {
            format!("{:.6}", a.value)
        } else {
            let span = (b.time - a.time).max(1e-6);
            let u = format!("(({tv}-{:.6})/{:.6})", a.time, span, tv = tvar);
            let eased =
                eased_progress_expr(&u, &a.interpolation, a.bezier.as_ref()).replace(',', "\\,");
            format!("{:.6}+({:.6}-{:.6})*({})", a.value, b.value, a.value, eased)
        };
        expr = format!(
            "if(between({tv}\\,{:.6}\\,{:.6})\\,{}\\,{})",
            a.time,
            b.time,
            segment,
            expr,
            tv = tvar
        );
    }

    format!(
        "if(lt({tv}\\,{:.6})\\,{:.6}\\,{})",
        first.time,
        first.value,
        expr,
        tv = tvar
    )
}

/// Translate a clip transform (static values plus optional keyframes) into
/// FFmpeg filters.
///
/// Scaling uses `eval=frame`, and position uses `crop`, whose `x`/`y` accept
/// per-frame expressions, so both animate correctly. Rotation is animated with
/// `rotate`'s angle expression. FFmpeg's `scale`/`crop`/`pad` filters do not
/// support the `enable` timeline option, so per-interval values are expressed as
/// continuous expressions instead.
fn transform_filters(layer: &RenderLayer, _duration: f64, w: u32, h: u32) -> Vec<String> {
    let base = layer.transform.as_ref();
    let sx_base = base.map(|t| t.scale_x).unwrap_or(1.0);
    let sy_base = base.map(|t| t.scale_y).unwrap_or(1.0);
    let x_base = base.map(|t| t.x).unwrap_or(0.0);
    let y_base = base.map(|t| t.y).unwrap_or(0.0);
    let rot_base = base.map(|t| t.rotation).unwrap_or(0.0);

    let non_empty = |kfs: Option<&Vec<Keyframe>>| -> Option<Vec<Keyframe>> {
        kfs.filter(|k| !k.is_empty()).cloned()
    };
    let sx_kf = non_empty(layer.transform_scale_x_keyframes.as_ref());
    let sy_kf = non_empty(layer.transform_scale_y_keyframes.as_ref());
    let x_kf = non_empty(layer.transform_x_keyframes.as_ref());
    let y_kf = non_empty(layer.transform_y_keyframes.as_ref());
    let rot_kf = non_empty(layer.transform_rotation_keyframes.as_ref());

    let mut parts: Vec<String> = Vec::new();

    let scale_is_animated = sx_kf.is_some() || sy_kf.is_some();
    let has_scale =
        scale_is_animated || (sx_base - 1.0).abs() > 1e-3 || (sy_base - 1.0).abs() > 1e-3;

    // Conservative lower bound of the animated scale, used to decide whether the
    // frame always provides enough overflow for crop-based panning.
    let min_scale = |kfs: &Option<Vec<Keyframe>>, base_value: f32| -> f32 {
        match kfs {
            Some(k) => k.iter().map(|kf| kf.value).fold(f32::INFINITY, f32::min) * base_value,
            None => base_value,
        }
    };
    let scale_floor = min_scale(&sx_kf, sx_base).min(min_scale(&sy_kf, sy_base));

    if has_scale {
        let sx_expr = match &sx_kf {
            Some(k) => format!("({})*{:.6}", piecewise_keyframe_expr(k, "t"), sx_base),
            None => format!("{:.6}", sx_base),
        };
        let sy_expr = match &sy_kf {
            Some(k) => format!("({})*{:.6}", piecewise_keyframe_expr(k, "t"), sy_base),
            None => format!("{:.6}", sy_base),
        };
        parts.push(format!(
            "scale=eval=frame:w='trunc(iw*({sx})/2)*2':h='trunc(ih*({sy})/2)*2':flags=lanczos",
            sx = sx_expr,
            sy = sy_expr
        ));
    }

    let _position_is_animated = x_kf.is_some() || y_kf.is_some();
    let has_offset = x_base.abs() > 1e-3 || y_base.abs() > 1e-3;

    if has_scale && scale_floor >= 1.0 {
        // Crop a canvas-sized window out of the scaled frame, panning with the
        // (possibly animated) transform offsets.
        let x_expr = match &x_kf {
            Some(k) => format!(
                "(iw-ow)/2+({})*({:.6})",
                piecewise_keyframe_expr(k, "t"),
                1.0
            ),
            None => format!("(iw-ow)/2+({:.6})", x_base),
        };
        let y_expr = match &y_kf {
            Some(k) => format!(
                "(ih-oh)/2+({})*({:.6})",
                piecewise_keyframe_expr(k, "t"),
                1.0
            ),
            None => format!("(ih-oh)/2+({:.6})", y_base),
        };
        let x_expr = if x_kf.is_none() && !has_offset {
            "(iw-ow)/2".to_string()
        } else {
            x_expr
        };
        let y_expr = if y_kf.is_none() && !has_offset {
            "(ih-oh)/2".to_string()
        } else {
            y_expr
        };
        parts.push(format!(
            "crop={w}:{h}:x='{x}':y='{y}'",
            w = w,
            h = h,
            x = x_expr,
            y = y_expr
        ));
    } else if has_offset {
        // No scale overflow: apply the offset statically inside a canvas pad.
        let tx = x_base.round() as i32;
        let ty = y_base.round() as i32;
        if tx != 0 || ty != 0 {
            parts.push(format!(
                "crop={w}:{h}:{}:{}",
                (-tx).max(0),
                (-ty).max(0),
                w = w,
                h = h
            ));
            parts.push(format!(
                "pad={w}:{h}:{}:{}:color=black@0",
                tx.max(0),
                ty.max(0),
                w = w,
                h = h
            ));
        }
    }

    // Rotation: `rotate` accepts a per-frame angle expression.
    let rotation_is_animated = rot_kf.is_some();
    if rotation_is_animated || rot_base.abs() > 1e-3 {
        let angle = match &rot_kf {
            Some(k) => format!(
                "({}+{:.6})*PI/180",
                piecewise_keyframe_expr(k, "t"),
                rot_base
            ),
            None => format!("{:.6}*PI/180", rot_base),
        };
        parts.push(format!(
            "rotate='{angle}':ow=iw:oh=ih:c=black@0",
            angle = angle
        ));
    }

    // When the layer was scaled down, pad it back up to the canvas (centred).
    // Scaled-up frames were already cropped back to canvas size above.
    if has_scale && scale_floor < 1.0 {
        parts.push(format!(
            "pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black@0",
            w = w,
            h = h
        ));
    }

    parts
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerTransition {
    pub to_path: String,
    pub to_offset: f64,
    #[serde(rename = "type")]
    pub transition_type: String,
    pub duration: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderTransform {
    pub x: f32,
    pub y: f32,
    pub scale_x: f32,
    pub scale_y: f32,
    pub rotation: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransitionSegment {
    pub from_path: String,
    pub from_offset: f64,
    pub to_path: String,
    pub to_offset: f64,
    #[serde(rename = "type")]
    pub transition_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenderSegment {
    pub duration: f64,
    pub path: Option<String>,
    pub offset: Option<f64>,
    pub filter: Option<String>,
    pub layers: Option<Vec<RenderLayer>>,
    pub transition: Option<TransitionSegment>,
}

fn uuid() -> String {
    // Simple random id for temp directories. Not cryptographically secure but fine for temp dirs.
    let mut bytes = [0u8; 8];
    for b in &mut bytes {
        *b = rand::random();
    }
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

#[cfg(test)]
mod recording_tests {
    use super::*;
    use crate::project_manager::RecordingArea;

    fn request(mode: &str) -> RecordingRequest {
        RecordingRequest {
            output_path: "C:/out/capture.mp4".to_string(),
            mode: mode.to_string(),
            crop: None,
            video_device: None,
            audio_device: None,
            system_audio: false,
            record_mic: false,
            fps: 30,
            width: None,
            height: None,
        }
    }

    fn contains(args: &[String], expected: &str) -> bool {
        args.iter().any(|arg| arg == expected)
    }

    fn index_of(args: &[String], expected: &str) -> i32 {
        args.iter()
            .position(|arg| arg == expected)
            .map(|index| index as i32)
            .unwrap_or(-1)
    }

    #[test]
    fn parses_video_and_audio_devices_and_ignores_alternative_names() {
        let output = concat!(
            "\n[dshow @ 000001] \"Integrated Camera\" (video)\n",
            "[dshow @ 000001]   Alternative name \"@device_pnp_usb\"\n",
            "[dshow @ 000001] \"Microphone (Realtek(R) Audio)\" (audio)\n",
            "[dshow @ 000001] \"Stereo Mix (Realtek(R) Audio)\" (audio)\n",
            "[dshow @ 000001] \"OBS Virtual Camera\" (video)\n"
        );

        let mut devices = RecordingDevices::default();
        MediaEngine::parse_dshow_devices(output, &mut devices);

        assert_eq!(
            devices.video,
            vec!["Integrated Camera", "OBS Virtual Camera"]
        );
        assert_eq!(
            devices.audio,
            vec![
                "Microphone (Realtek(R) Audio)",
                "Stereo Mix (Realtek(R) Audio)"
            ]
        );
    }

    #[test]
    fn ignores_duplicate_and_malformed_device_lines() {
        let output = "[dshow @ 0] \"Mic\" (audio)\n[dshow @ 0] \"Mic\" (audio)\nnonsense line\n";
        let mut devices = RecordingDevices::default();
        MediaEngine::parse_dshow_devices(output, &mut devices);
        assert_eq!(devices.audio, vec!["Mic"]);
        assert!(devices.video.is_empty());
    }

    #[test]
    fn loopback_devices_are_flagged_so_system_audio_can_be_offered() {
        let output = concat!(
            "[dshow @ 0] \"Microphone (Realtek(R) Audio)\" (audio)
",
            "[dshow @ 0] \"Stereo Mix (Realtek(R) Audio)\" (audio)
",
            "[dshow @ 0] \"CABLE Output (VB-Audio Virtual Cable)\" (audio)
",
            "[dshow @ 0] \"virtual-audio-capturer\" (audio)
",
            "[dshow @ 0] \"Integrated Camera\" (video)
"
        );

        let mut devices = RecordingDevices::default();
        MediaEngine::parse_dshow_devices(output, &mut devices);

        // Every capture device is still offered for microphone use...
        assert_eq!(devices.audio.len(), 4);
        // ...but only these four kinds carry the system's own output.
        assert_eq!(
            devices.loopback_audio,
            vec![
                "Stereo Mix (Realtek(R) Audio)",
                "CABLE Output (VB-Audio Virtual Cable)",
                "virtual-audio-capturer"
            ]
        );
    }

    #[test]
    fn plain_audio_devices_are_not_mistaken_for_loopbacks() {
        let output = concat!(
            "[dshow @ 0] \"Headset Microphone (USB Audio)\" (audio)
",
            "[dshow @ 0] \"Line In (Realtek(R) Audio)\" (audio)
"
        );
        let mut devices = RecordingDevices::default();
        MediaEngine::parse_dshow_devices(output, &mut devices);
        assert!(
            devices.loopback_audio.is_empty(),
            "{:?}",
            devices.loopback_audio
        );
        assert_eq!(devices.audio.len(), 2);
    }

    #[test]
    fn parses_monitor_rectangles_for_per_screen_capture() {
        // PowerShell emits "\.\DISPLAY1|<x>|<y>|<w>|<h>|<primary>", one per screen.
        // A raw string keeps the separators literal and lets lines() split it.
        let output = r"\.\DISPLAY1|0|0|1920|1080|True
\.\DISPLAY2|-1440|0|1440|900|False
garbage line";

        let displays = MediaEngine::parse_displays(output);
        assert_eq!(displays.len(), 2);
        assert_eq!(
            displays[0],
            DisplayInfo {
                name: "DISPLAY1".to_string(),
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                primary: true,
            }
        );
        // A second screen to the left of the primary has a negative origin.
        assert_eq!(displays[1].x, -1440);
        assert_eq!(displays[1].width, 1440);
        assert!(!displays[1].primary);
        // Nothing usable reported (e.g. PowerShell missing) means no picker entries.
        assert!(MediaEngine::parse_displays("").is_empty());
        assert!(MediaEngine::parse_displays("display|0|0|0|0|True").is_empty());
    }

    #[test]
    fn captures_to_a_temp_matroska_next_to_the_target() {
        assert_eq!(
            MediaEngine::recording_temp_path(Path::new("C:/videos/take 1.mp4")),
            PathBuf::from("C:/videos/take 1-capture.mkv")
        );
        assert_eq!(
            MediaEngine::recording_temp_path(Path::new("recording.mp4")),
            PathBuf::from("recording-capture.mkv")
        );
    }

    #[test]
    fn short_takes_without_a_first_frame_are_reported_clearly() {
        let audio_only = vec!["audio".to_string()];
        let both = vec!["video".to_string(), "audio".to_string()];

        // Stopped before gdigrab wrote anything: say so, and say what to do.
        let early = MediaEngine::capture_failure(&audio_only, 0.7, true).expect("problem");
        assert!(early.contains("before the first frame"), "{}", early);
        assert!(early.contains("at least a second"), "{}", early);

        // Longer, still no picture: a different cause, a different hint.
        let no_video = MediaEngine::capture_failure(&audio_only, 12.0, true).expect("problem");
        assert!(no_video.contains("audio but no video"), "{}", no_video);
        assert!(no_video.contains("All screens"), "{}", no_video);

        // Nothing at all was written.
        let empty = MediaEngine::capture_failure(&[], 0.0, true).expect("problem");
        assert!(empty.contains("no streams at all"), "{}", empty);

        // A good take, and an audio-only mode, are both fine.
        assert!(MediaEngine::capture_failure(&both, 3.0, true).is_none());
        assert!(MediaEngine::capture_failure(&audio_only, 3.0, false).is_none());
    }

    #[test]
    fn relative_recording_names_land_in_the_recordings_folder() {
        let resolved = MediaEngine::resolve_output_path("clipper-recording.mp4").expect("resolved");
        assert!(resolved.is_absolute(), "{}", resolved.display());
        assert!(resolved.parent().expect("parent").is_dir());
        assert_eq!(
            resolved.file_name().and_then(|name| name.to_str()),
            Some("clipper-recording.mp4")
        );

        // An explicit absolute path is left exactly as the user chose it.
        let chosen = std::env::temp_dir().join("mine.mp4");
        assert_eq!(
            MediaEngine::resolve_output_path(&chosen.to_string_lossy()).expect("kept"),
            chosen
        );

        // FFmpeg's log sits next to the take so a failure can be explained.
        let log = MediaEngine::recording_log_path(&chosen);
        assert!(
            log.to_string_lossy().ends_with("mine-ffmpeg.log"),
            "{}",
            log.display()
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn builds_a_screen_recording_with_microphone_audio() {
        let mut req = request("screen");
        req.audio_device = Some("Microphone (Realtek)".into());
        req.record_mic = true;

        let args = MediaEngine::build_recording_args(&req).expect("valid");
        assert!(contains(&args, "gdigrab"));
        assert!(contains(&args, "desktop"));
        assert!(contains(&args, "audio=Microphone (Realtek)"));
        assert!(contains(&args, "libx264"));
        assert!(!contains(&args, "-an"));
        assert_eq!(args.last().map(String::as_str), Some("C:/out/capture.mp4"));
        // Encoder options must come before the output path.
        assert!(index_of(&args, "-c:v") < index_of(&args, "C:/out/capture.mp4"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn screen_recording_without_audio_is_muted_and_croppable() {
        let mut req = request("screen");
        req.crop = Some(RecordingArea {
            x: 10,
            y: 20,
            width: 1280,
            height: 720,
        });

        let args = MediaEngine::build_recording_args(&req).expect("valid");
        assert!(contains(&args, "-offset_x"));
        assert!(contains(&args, "1280x720"));
        assert!(contains(&args, "-an"));
        assert!(!contains(&args, "-c:a"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn screen_recording_with_system_audio_uses_the_selected_loopback_device() {
        let mut req = request("screen");
        req.audio_device = Some("Stereo Mix (Realtek)".into());
        req.system_audio = true;

        let args = MediaEngine::build_recording_args(&req).expect("valid");
        assert!(contains(&args, "audio=Stereo Mix (Realtek)"));
        assert!(contains(&args, "-c:a"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn webcam_recording_requests_a_size_and_optional_audio() {
        let mut req = request("webcam");
        req.video_device = Some("Integrated Camera".into());
        req.width = Some(1280);
        req.height = Some(720);
        req.audio_device = Some("Microphone (Realtek)".into());
        req.record_mic = true;

        let args = MediaEngine::build_recording_args(&req).expect("valid");
        assert!(contains(&args, "video=Integrated Camera"));
        assert!(contains(&args, "1280x720"));
        assert!(contains(&args, "audio=Microphone (Realtek)"));
        assert!(contains(&args, "-c:a"));
        assert!(!contains(&args, "-an"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn webcam_without_microphone_adds_no_audio_stream() {
        let mut req = request("webcam");
        req.video_device = Some("Integrated Camera".into());

        let args = MediaEngine::build_recording_args(&req).expect("valid");
        assert!(contains(&args, "-an"));
        assert!(!args.iter().any(|arg| arg.starts_with("audio=")));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn microphone_only_recording_drops_the_video_stream() {
        let mut req = request("audio");
        req.output_path = "C:/out/voice.m4a".into();
        req.audio_device = Some("Microphone".into());

        let args = MediaEngine::build_recording_args(&req).expect("valid");
        assert!(contains(&args, "audio=Microphone"));
        assert!(contains(&args, "-vn"));
        assert!(!contains(&args, "libx264"));
        assert_eq!(args.last().map(String::as_str), Some("C:/out/voice.m4a"));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn missing_required_devices_are_reported() {
        let webcam =
            MediaEngine::build_recording_args(&request("webcam")).expect_err("needs a camera");
        assert!(webcam.contains("webcam device"), "{}", webcam);

        let audio = MediaEngine::build_recording_args(&request("audio")).expect_err("needs a mic");
        assert!(audio.contains("microphone"), "{}", audio);

        let mut screen = request("screen");
        screen.system_audio = true;
        let missing = MediaEngine::build_recording_args(&screen).expect_err("needs a device");
        assert!(missing.contains("audio device"), "{}", missing);
    }

    #[test]
    fn output_path_is_required() {
        let mut req = request("screen");
        req.output_path = "   ".into();
        assert!(MediaEngine::build_recording_args(&req).is_err());
    }

    #[test]
    fn unknown_mode_falls_back_to_screen() {
        assert_eq!(RecordingMode::parse("nonsense"), RecordingMode::Screen);
        assert_eq!(RecordingMode::parse("webcam"), RecordingMode::Webcam);
        assert_eq!(RecordingMode::parse("audio"), RecordingMode::Audio);
    }
}

#[cfg(test)]
mod capture_tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    #[test]
    fn rejects_empty_and_invalid_payloads() {
        assert!(save_capture_bytes("", "webm").is_err());

        let invalid = save_capture_bytes("definitely not base64!!", "webm");
        assert!(invalid.is_err());
    }

    #[test]
    fn writes_the_capture_with_a_sanitised_extension() {
        let payload = STANDARD.encode(b"pretend webm bytes");
        // An unsupported extension falls back to webm.
        let path = save_capture_bytes(&payload, "../../evil").expect("saved");
        assert_eq!(path.extension().and_then(|e| e.to_str()), Some("webm"));
        assert_eq!(
            std::fs::read(&path).expect("readable"),
            b"pretend webm bytes"
        );
        assert_eq!(
            std::fs::metadata(&path).expect("exists").len(),
            b"pretend webm bytes".len() as u64
        );
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn keeps_supported_extensions() {
        let payload = STANDARD.encode(b"mp4 bytes");
        let path = save_capture_bytes(&payload, "mp4").expect("saved");
        assert_eq!(path.extension().and_then(|e| e.to_str()), Some("mp4"));
        let _ = std::fs::remove_file(&path);
    }
}

#[cfg(test)]
mod app_dirs_tests {
    use super::*;

    #[test]
    fn lays_out_media_and_exports_under_a_clipper_folder() {
        let dirs = app_dirs_under(Path::new("C:/Users/me/Videos"));
        let media = std::path::PathBuf::from(&dirs.media_pool);
        let exports = std::path::PathBuf::from(&dirs.exports);

        // Compare path components so the test works on either path separator.
        assert_eq!(
            media.file_name().and_then(|name| name.to_str()),
            Some("Media")
        );
        assert_eq!(
            exports.file_name().and_then(|name| name.to_str()),
            Some("Exports")
        );
        assert_eq!(media.parent(), exports.parent());
        assert_eq!(
            media.parent().and_then(|parent| parent.file_name()),
            Some(std::ffi::OsStr::new("Clipper"))
        );
    }

    #[test]
    fn classifies_pool_files() {
        assert_eq!(pool_kind("mp3"), "audio");
        assert_eq!(pool_kind("wav"), "audio");
        assert_eq!(pool_kind("png"), "image");
        assert_eq!(pool_kind("mp4"), "video");
        assert_eq!(pool_kind("weird"), "video");
    }
}

#[cfg(test)]
mod loudness_tests {
    use super::build_loudnorm_filter;

    #[test]
    fn formats_integrated_loudness_targets() {
        assert_eq!(
            build_loudnorm_filter(Some(-14.0)).as_deref(),
            Some("loudnorm=I=-14:TP=-1.5:LRA=11")
        );
        assert_eq!(
            build_loudnorm_filter(Some(-23.0)).as_deref(),
            Some("loudnorm=I=-23:TP=-1.5:LRA=11")
        );
        assert_eq!(
            build_loudnorm_filter(Some(-16.5)).as_deref(),
            Some("loudnorm=I=-16.5:TP=-1.5:LRA=11")
        );
    }

    #[test]
    fn skips_missing_and_non_finite_targets() {
        assert_eq!(build_loudnorm_filter(None), None);
        assert_eq!(build_loudnorm_filter(Some(f64::NAN)), None);
        assert_eq!(build_loudnorm_filter(Some(f64::INFINITY)), None);
    }
}

#[cfg(test)]
mod keyframe_easing_tests {
    use super::{apply_keyframe_easing, eased_progress_expr, evaluate_keyframes, Keyframe};

    fn keyframe(time: f64, value: f32, interpolation: &str) -> Keyframe {
        Keyframe {
            time,
            value,
            interpolation: interpolation.to_string(),
            bezier: None,
        }
    }

    #[test]
    fn easing_curves_hit_expected_midpoints() {
        assert!((apply_keyframe_easing(0.5, "linear", None) - 0.5).abs() < 1e-6);
        assert!((apply_keyframe_easing(0.5, "ease-in", None) - 0.25).abs() < 1e-6);
        assert!((apply_keyframe_easing(0.5, "ease-out", None) - 0.75).abs() < 1e-6);
        assert!((apply_keyframe_easing(0.5, "ease", None) - 0.5).abs() < 1e-6);
        assert!((apply_keyframe_easing(0.5, "hold", None)).abs() < 1e-6);
    }

    #[test]
    fn evaluate_keyframes_applies_outgoing_easing() {
        let ease_in = vec![
            keyframe(0.0, 0.0, "ease-in"),
            keyframe(2.0, 100.0, "linear"),
        ];
        assert!((evaluate_keyframes(&ease_in, 1.0) - 25.0).abs() < 1e-4);

        let ease_out = vec![
            keyframe(0.0, 0.0, "ease-out"),
            keyframe(2.0, 100.0, "linear"),
        ];
        assert!((evaluate_keyframes(&ease_out, 1.0) - 75.0).abs() < 1e-4);

        let smooth = vec![keyframe(0.0, 0.0, "ease"), keyframe(2.0, 100.0, "linear")];
        assert!((evaluate_keyframes(&smooth, 1.0) - 50.0).abs() < 1e-4);
    }

    #[test]
    fn bezier_curves_use_their_control_points() {
        // Identity bezier: control points on the diagonal.
        let identity = [1.0 / 3.0, 1.0 / 3.0, 2.0 / 3.0, 2.0 / 3.0];
        assert!((apply_keyframe_easing(0.5, "bezier", Some(&identity)) - 0.5).abs() < 1e-4);
        // Standard ease-in-out is symmetric at the midpoint.
        let ease = [0.42, 0.0, 0.58, 1.0];
        assert!((apply_keyframe_easing(0.5, "bezier", Some(&ease)) - 0.5).abs() < 1e-4);

        let keyframes = vec![
            Keyframe {
                time: 0.0,
                value: 0.0,
                interpolation: "bezier".to_string(),
                bezier: Some(ease),
            },
            keyframe(2.0, 100.0, "linear"),
        ];
        let midpoint = evaluate_keyframes(&keyframes, 1.0);
        assert!((midpoint - 50.0).abs() < 1.0);
    }

    #[test]
    fn progress_expression_matches_interpolation() {
        assert_eq!(eased_progress_expr("u", "linear", None), "u");
        assert_eq!(eased_progress_expr("u", "ease-in", None), "(u)*(u)");
        assert_eq!(
            eased_progress_expr("u", "ease-out", None),
            "1-(1-(u))*(1-(u))"
        );
        assert_eq!(eased_progress_expr("u", "ease", None), "(u)*(u)*(3-2*(u))");
        assert_eq!(eased_progress_expr("u", "hold", None), "0");
    }

    #[test]
    fn bezier_expression_is_piecewise() {
        let expr = eased_progress_expr("u", "bezier", Some(&[0.42, 0.0, 0.58, 1.0]));
        assert!(expr.contains("if(lt(u,"));
        assert!(expr.contains('u'));
    }
}

#[cfg(test)]
mod upscale_tests {
    use super::{MediaEngine, UpscaleEngine};

    #[test]
    fn filter_uses_lanczos_and_even_dimensions() {
        let filter = MediaEngine::upscale_filter(2.0);
        assert!(filter.contains("flags=lanczos"));
        assert!(filter.contains("trunc(iw*2.0000/2)*2"));
        assert!(filter.contains("trunc(ih*2.0000/2)*2"));
        assert!(filter.contains("unsharp="));
    }

    #[test]
    fn filter_clamps_the_factor() {
        let high = MediaEngine::upscale_filter(10.0);
        assert!(high.contains("4.0000"));
        let low = MediaEngine::upscale_filter(0.1);
        assert!(low.contains("1.0500"));
    }

    #[test]
    fn engine_defaults_to_local() {
        assert_eq!(UpscaleEngine::parse(None).unwrap(), UpscaleEngine::Local);
        assert_eq!(
            UpscaleEngine::parse(Some("")).unwrap(),
            UpscaleEngine::Local
        );
        assert_eq!(
            UpscaleEngine::parse(Some("local")).unwrap(),
            UpscaleEngine::Local
        );
    }

    #[test]
    fn engine_accepts_neural_aliases_case_insensitively() {
        for value in ["neural", "Neural", "fal", "topaz", " NEURAL "] {
            assert_eq!(
                UpscaleEngine::parse(Some(value)).unwrap(),
                UpscaleEngine::Neural,
                "failed for {value}"
            );
        }
    }

    #[test]
    fn engine_rejects_unknown_values_with_a_helpful_message() {
        let error = UpscaleEngine::parse(Some("magic")).unwrap_err();
        assert!(error.contains("magic"));
        assert!(error.contains("local"));
        assert!(error.contains("neural"));
    }

    #[test]
    fn engine_round_trips_through_its_label() {
        for engine in [UpscaleEngine::Local, UpscaleEngine::Neural] {
            assert_eq!(UpscaleEngine::parse(Some(engine.as_str())).unwrap(), engine);
        }
    }
}
