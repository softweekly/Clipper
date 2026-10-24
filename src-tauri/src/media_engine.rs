use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

pub struct MediaEngine {
    recording: Mutex<Option<Child>>,
}

impl MediaEngine {
    pub fn new() -> Self {
        Self {
            recording: Mutex::new(None),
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
        serde_json::from_str(&stdout).map_err(|e| format!("JSON parse error: {}", e))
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
    pub fn render_timeline(
        segments: &[RenderSegment],
        output: &Path,
        resolution: (u32, u32),
        fps: u32,
        captions: &[CaptionSegment],
    ) -> Result<(), String> {
        if segments.is_empty() {
            return Err("No segments to render".to_string());
        }

        let temp_dir = std::env::temp_dir().join(format!("clipper-render-{}", uuid()));
        std::fs::create_dir_all(&temp_dir).map_err(|e| format!("temp dir: {}", e))?;

        let mut segment_files: Vec<PathBuf> = Vec::new();

        for (idx, seg) in segments.iter().enumerate() {
            let segment_output = temp_dir.join(format!("seg_{}.mp4", idx));

            let scale_pad = format!(
                "scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black",
                resolution.0, resolution.1, resolution.0, resolution.1
            );
            let video_filter = if let Some(ref f) = seg.filter {
                format!("{},{}", f, scale_pad)
            } else {
                scale_pad
            };

            let encoder = Self::select_encoder();
            let mut args: Vec<String> = vec![
                "-y".to_string(),
                "-ss".to_string(),
                seg.offset.to_string(),
                "-i".to_string(),
                Path::new(&seg.path).to_str().ok_or("Invalid input path")?.to_string(),
                "-t".to_string(),
                seg.duration.to_string(),
                "-vf".to_string(),
                video_filter,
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
                segment_output.to_str().ok_or("Invalid output path")?.to_string(),
            ];

            if encoder == "libx264" {
                args.extend([
                    "-preset".to_string(),
                    "fast".to_string(),
                    "-crf".to_string(),
                    "18".to_string(),
                ]);
            } else {
                args.extend([
                    "-qp".to_string(),
                    "23".to_string(),
                ]);
            }

            let output_status = Command::new("ffmpeg")
                .args(&args)
                .output()
                .map_err(|e| format!("ffmpeg failed: {}", e))?;

            if !output_status.status.success() {
                return Err(String::from_utf8_lossy(&output_status.stderr).to_string());
            }

            segment_files.push(segment_output);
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
            final_args.push("-vf".to_string());
            final_args.push(format!(
                "subtitles={}",
                srt_path.to_str().ok_or("Invalid srt path")?
            ));
        }

        let encoder = Self::select_encoder();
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
            output.to_str().ok_or("Invalid output path")?.to_string(),
        ]);

        if encoder == "libx264" {
            final_args.extend([
                "-preset".to_string(),
                "fast".to_string(),
                "-crf".to_string(),
                "18".to_string(),
            ]);
        } else {
            final_args.extend([
                "-qp".to_string(),
                "23".to_string(),
            ]);
        }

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
    pub fn extract_thumbnail(input: &Path, output: &Path, time: f64) -> Result<(), String> {
        let output_status = Command::new("ffmpeg")
            .args([
                "-y",
                "-ss",
                &time.to_string(),
                "-i",
                input.to_str().ok_or("Invalid input path")?,
                "-frames:v",
                "1",
                "-q:v",
                "2",
                output.to_str().ok_or("Invalid output path")?,
            ])
            .output()
            .map_err(|e| format!("ffmpeg failed: {}", e))?;

        if output_status.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output_status.stderr).to_string())
        }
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

    pub fn start_recording(
        &self,
        output: &Path,
        crop: Option<crate::project_manager::RecordingArea>,
        record_mic: bool,
    ) -> Result<(), String> {
        let mut cmd = Command::new("ffmpeg");
        cmd.arg("-y")
            .arg("-f")
            .arg("gdigrab")
            .arg("-framerate")
            .arg("30");

        if let Some(area) = crop {
            cmd.arg("-offset_x").arg(area.x.to_string());
            cmd.arg("-offset_y").arg(area.y.to_string());
            cmd.arg("-video_size")
                .arg(format!("{}x{}", area.width, area.height));
            cmd.arg("-i").arg("desktop");
        } else {
            cmd.arg("-i").arg("desktop");
        }

        if record_mic {
            cmd.arg("-f").arg("dshow").arg("-i").arg("audio=Microphone");
        }

        cmd.arg("-c:v")
            .arg("libx264")
            .arg("-preset")
            .arg("fast")
            .arg("-crf")
            .arg("18")
            .arg("-pix_fmt")
            .arg("yuv420p")
            .arg(output.to_str().ok_or("Invalid output path")?)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        let child = cmd
            .spawn()
            .map_err(|e| format!("failed to start ffmpeg: {}", e))?;

        let mut guard = self.recording.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Err("Recording already in progress".to_string());
        }
        *guard = Some(child);
        Ok(())
    }

    pub fn stop_recording(&self) -> Result<(), String> {
        let mut guard = self.recording.lock().map_err(|e| e.to_string())?;
        let mut child = guard.take().ok_or("No recording in progress")?;

        if let Some(stdin) = child.stdin.as_mut() {
            let _ = stdin.write_all(b"q\n");
            let _ = stdin.flush();
        }

        std::thread::sleep(std::time::Duration::from_millis(500));
        let _ = child.kill();
        let _ = child.wait();
        Ok(())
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
pub struct RenderSegment {
    pub path: String,
    pub offset: f64,
    pub duration: f64,
    pub filter: Option<String>,
}

fn uuid() -> String {
    // Simple random id for temp directories. Not cryptographically secure but fine for temp dirs.
    let mut bytes = [0u8; 8];
    for b in &mut bytes {
        *b = rand::random();
    }
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}
