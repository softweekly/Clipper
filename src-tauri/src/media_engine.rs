use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

pub struct MediaEngine {
    recording: Mutex<Option<Child>>,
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
    /// Reports progress as `current / total` segment count and checks the cancel flag between segments.
    #[allow(clippy::too_many_arguments)]
    pub fn render_timeline(
        segments: &[RenderSegment],
        output: &Path,
        resolution: (u32, u32),
        fps: u32,
        captions: &[CaptionSegment],
        codec: Option<&str>,
        bitrate: Option<&str>,
        cancel: Option<Arc<AtomicBool>>,
        progress: Option<Box<dyn Fn(usize, usize) + Send>>,
    ) -> Result<(), String> {
        if segments.is_empty() {
            return Err("No segments to render".to_string());
        }

        let encoder = Self::choose_encoder(codec);
        let quality_args = Self::quality_args(&encoder, bitrate);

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
            final_args.push("-vf".to_string());
            final_args.push(format!(
                "subtitles={}",
                srt_path.to_str().ok_or("Invalid srt path")?
            ));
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
            "scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black{setpts}",
            resolution.0, resolution.1, resolution.0, resolution.1, setpts = setpts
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

        let mut args: Vec<String> = vec![
            "-y".to_string(),
            "-ss".to_string(),
            layer.offset.to_string(),
            "-i".to_string(),
            Path::new(&layer.path)
                .to_str()
                .ok_or("Invalid input path")?
                .to_string(),
            "-t".to_string(),
            layer.duration.to_string(),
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
        ];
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
        let mut expr = format!(
            "{:.4}",
            (sorted.last().unwrap().value as f64 * base).clamp(0.0, 1.0)
        );
        for i in (0..sorted.len() - 1).rev() {
            let left = &sorted[i];
            let right = &sorted[i + 1];
            let left_v = (left.value as f64 * base).clamp(0.0, 1.0);
            let right_v = (right.value as f64 * base).clamp(0.0, 1.0);
            let segment_expr = if left.interpolation == "hold" || right.interpolation == "hold" {
                format!("{:.4}", left_v)
            } else {
                format!(
                    "{:.4}+({:.4}-{:.4})*(t-{:.6})/{:.6}",
                    left_v,
                    right_v,
                    left_v,
                    left.time,
                    right.time - left.time
                )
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
        let mut next_input = 0usize;
        for layer in layers {
            let from_duration = if layer.transition.is_some() {
                layer.duration * 1.5
            } else {
                layer.duration
            };
            args.extend([
                "-ss".to_string(),
                layer.offset.to_string(),
                "-t".to_string(),
                from_duration.to_string(),
                "-i".to_string(),
                Path::new(&layer.path)
                    .to_str()
                    .ok_or("Invalid input path")?
                    .to_string(),
            ]);
            let from_idx = next_input;
            next_input += 1;

            let to_idx = if let Some(ref transition) = layer.transition {
                let to_duration = layer.duration * 1.5;
                args.extend([
                    "-ss".to_string(),
                    transition.to_offset.to_string(),
                    "-t".to_string(),
                    to_duration.to_string(),
                    "-i".to_string(),
                    Path::new(&transition.to_path)
                        .to_str()
                        .ok_or("Invalid to path")?
                        .to_string(),
                ]);
                let idx = next_input;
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
            let scaled_label = format!("[v{}]", i);
            let opacity = layer.opacity.unwrap_or(1.0).clamp(0.0, 1.0);
            let mut chain_parts: Vec<String>;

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

            if let Some(ref transition) = layer.transition {
                let to_idx = to_idx.ok_or("Missing transition to input")?;
                let xfade_name = Self::xfade_name(&transition.transition_type);
                let xfade_offset = transition.duration / 2.0;
                chain_parts = vec![format!(
                    "[{from}]setpts=PTS/{speed}[sp{idx}];[{to}]setpts=PTS/{speed}[sp2{idx}];[sp{idx}][sp2{idx}]xfade=transition={xfade}:duration={dur}:offset={offset}[lt{idx}]",
                    from = from_idx,
                    to = to_idx,
                    speed = format!("{:.6}", speed).trim_end_matches('0').trim_end_matches('.'),
                    idx = i,
                    xfade = xfade_name,
                    dur = transition.duration,
                    offset = xfade_offset
                )];
                chain_parts.push(format!(
                    "[lt{}]scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black",
                    i, w, h, w, h
                ));
            } else {
                chain_parts = vec![format!(
                    "[{from}]scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black{setpts}[v{i}]",
                    from = from_idx,
                    w = w,
                    h = h,
                    setpts = setpts,
                    i = i
                )];
            }

            if let Some(ref f) = layer.filter {
                if !f.is_empty() {
                    chain_parts.push(f.clone());
                }
            }
            if opacity < 1.0 - f32::EPSILON {
                chain_parts.push(format!("format=yuva420p,colorchannelmixer=aa={}", opacity));
            }
            if let Some(ref kfs) = layer.opacity_keyframes {
                if opacity >= 1.0 - f32::EPSILON {
                    chain_parts.push("format=yuva420p".to_string());
                }
                chain_parts.extend(opacity_keyframe_filters(kfs, layer.duration));
            }
            if let Some(ref effects) = layer.effect_keyframes {
                for (effect_id, kfs) in effects {
                    chain_parts.extend(effect_keyframe_filters(effect_id, kfs, layer.duration));
                }
            }
            chain_parts.extend(transform_keyframe_filters(layer, layer.duration, w, h));
            // For non-transition paths chain_parts already ends with [v{i}]; for transitions append label.
            if layer.transition.is_some() {
                filter_chains.push(format!("{}{}", chain_parts.join(","), scaled_label));
            }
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
                filter_chains.push(format!(
                    "{}{}overlay=format=yuv420{}",
                    current_label, top_label, out_label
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
        let audio_input = input_indices[0].0.to_string();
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
        let audio_chain = format!("[{}:a]{}[audio]", audio_input, audio_parts.join(","));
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
            "scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black",
            resolution.0, resolution.1, resolution.0, resolution.1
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

        let audio_filter = format!(
            "[0:a][1:a]acrossfade=d={duration}[audio]",
            duration = duration
        );

        let mut args: Vec<String> = vec![
            "-y".to_string(),
            "-ss".to_string(),
            (transition.from_offset - from_portion).max(0.0).to_string(),
            "-i".to_string(),
            Path::new(&transition.from_path)
                .to_str()
                .ok_or("Invalid from path")?
                .to_string(),
            "-ss".to_string(),
            transition.to_offset.to_string(),
            "-i".to_string(),
            Path::new(&transition.to_path)
                .to_str()
                .ok_or("Invalid to path")?
                .to_string(),
            "-t".to_string(),
            (duration + from_portion).to_string(),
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
        ];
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
}

fn keyframe_intervals(keyframes: &[Keyframe], duration: f64) -> Vec<(f64, f64)> {
    if keyframes.is_empty() {
        return vec![];
    }
    let mut times: Vec<f64> = keyframes.iter().map(|k| k.time).collect();
    times.push(0.0);
    times.push(duration);
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    times.dedup_by(|a, b| (*a - *b).abs() < 0.001);
    times
        .windows(2)
        .map(|w| (w[0].max(0.0), w[1].min(duration)))
        .filter(|(start, end)| end - start > 0.001)
        .collect()
}

fn evaluate_keyframes(keyframes: &[Keyframe], time: f64) -> f32 {
    if keyframes.is_empty() {
        return 0.0;
    }
    let mut sorted: Vec<&Keyframe> = keyframes.iter().collect();
    sorted.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap());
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
            return left.value + (right.value - left.value) * t;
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

fn transform_keyframe_filters(layer: &RenderLayer, duration: f64, w: u32, h: u32) -> Vec<String> {
    let x_kf = layer.transform_x_keyframes.as_deref();
    let y_kf = layer.transform_y_keyframes.as_deref();
    let sx_kf = layer.transform_scale_x_keyframes.as_deref();
    let sy_kf = layer.transform_scale_y_keyframes.as_deref();
    let rot_kf = layer.transform_rotation_keyframes.as_deref();

    let mut all_times: Vec<f64> = vec![0.0, duration];
    for kfs in [x_kf, y_kf, sx_kf, sy_kf, rot_kf].iter().copied().flatten() {
        for k in kfs {
            all_times.push(k.time);
        }
    }
    all_times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    all_times.dedup_by(|a, b| (*a - *b).abs() < 0.001);

    let mut parts = vec![];
    for window in all_times.windows(2) {
        let (start, end) = (window[0], window[1]);
        if end - start < 0.001 {
            continue;
        }
        let mid = (start + end) / 2.0;

        let base = layer.transform.as_ref();
        let x = evaluate_keyframes(x_kf.unwrap_or(&[]), mid) + base.map(|t| t.x).unwrap_or(0.0);
        let y = evaluate_keyframes(y_kf.unwrap_or(&[]), mid) + base.map(|t| t.y).unwrap_or(0.0);
        let sx =
            evaluate_keyframes(sx_kf.unwrap_or(&[]), mid) * base.map(|t| t.scale_x).unwrap_or(1.0);
        let sy =
            evaluate_keyframes(sy_kf.unwrap_or(&[]), mid) * base.map(|t| t.scale_y).unwrap_or(1.0);
        let rotation = evaluate_keyframes(rot_kf.unwrap_or(&[]), mid)
            + base.map(|t| t.rotation).unwrap_or(0.0);

        if x != 0.0 || y != 0.0 {
            let tx = x.round() as i32;
            let ty = y.round() as i32;
            parts.push(format!(
                "crop={}:{}:{}:{}:enable='between(t\\,{:.4}\\,{:.4})'",
                w,
                h,
                -tx.min(0),
                -ty.min(0),
                start,
                end
            ));
            parts.push(format!(
                "pad={}:{}:{}:{}:black:enable='between(t\\,{:.4}\\,{:.4})'",
                w,
                h,
                tx.max(0),
                ty.max(0),
                start,
                end
            ));
        }
        if (sx - 1.0).abs() > 0.001 || (sy - 1.0).abs() > 0.001 {
            parts.push(format!(
                "scale=iw*{}:ih*{}:flags=lanczos:enable='between(t\\,{:.4}\\,{:.4})'",
                sx, sy, start, end
            ));
            parts.push(format!(
                "pad={}:{}:(ow-iw)/2:(oh-ih)/2:black:enable='between(t\\,{:.4}\\,{:.4})'",
                w, h, start, end
            ));
        }
        if rotation.abs() > 0.1 {
            parts.push(format!(
                "rotate=PI*{}:ow=ih:oh=ih:enable='between(t\\,{:.4}\\,{:.4})'",
                rotation / 180.0,
                start,
                end
            ));
            parts.push(format!(
                "scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2:black:enable='between(t\\,{:.4}\\,{:.4})'",
                w, h, w, h, start, end
            ));
        }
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
