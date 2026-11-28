use app::media_engine::{
    AudioMixClip, CaptionSegment, Keyframe, MediaEngine, RenderLayer, RenderSegment,
    TransitionSegment,
};
use std::path::Path;
use std::process::Command;

type BoxError = Box<dyn std::error::Error + Send + Sync>;

fn create_test_video(path: &Path, duration: f64, color: &str) -> Result<(), BoxError> {
    let video_filter = format!("color=c={}:s=320x240:d={}", color, duration);
    let audio_filter = "anullsrc=r=44100:cl=mono".to_string();
    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            &video_filter,
            "-f",
            "lavfi",
            "-i",
            &audio_filter,
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "64k",
            "-shortest",
            path.to_str().ok_or("invalid path")?,
        ])
        .status()?;
    if !status.success() {
        return Err("failed to create test video".into());
    }
    Ok(())
}

#[test]
fn export_two_clips_with_dissolve_transition() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-e2e-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;

    let red = temp_dir.join("red.mp4");
    let blue = temp_dir.join("blue.mp4");
    create_test_video(&red, 2.0, "red")?;
    create_test_video(&blue, 2.0, "blue")?;

    let segment = RenderSegment {
        duration: 1.0,
        path: None,
        offset: None,
        filter: None,
        layers: None,
        transition: Some(TransitionSegment {
            from_path: red.to_string_lossy().to_string(),
            from_offset: 1.0,
            to_path: blue.to_string_lossy().to_string(),
            to_offset: 0.0,
            transition_type: "dissolve".to_string(),
        }),
    };

    let output = temp_dir.join("output.mp4");
    MediaEngine::render_timeline(
        &[segment],
        &output,
        (320, 240),
        30,
        &[] as &[CaptionSegment],
        &[] as &[AudioMixClip],
        Some("h264"),
        None,
        None,
        None,
        None,
    )?;

    let meta = std::fs::metadata(&output)?;
    assert!(meta.len() > 1000, "output file should be non-empty");

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

#[test]
fn export_multi_track_layers() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-e2e-layers-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;

    let bottom = temp_dir.join("bottom.mp4");
    let top = temp_dir.join("top.mp4");
    create_test_video(&bottom, 2.0, "blue")?;
    create_test_video(&top, 2.0, "red")?;

    let segment = RenderSegment {
        duration: 2.0,
        path: None,
        offset: None,
        filter: None,
        layers: Some(vec![
            RenderLayer {
                path: bottom.to_string_lossy().to_string(),
                offset: 0.0,
                duration: 2.0,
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
                filter: None,
                transition: None,
            },
            RenderLayer {
                path: top.to_string_lossy().to_string(),
                offset: 0.0,
                duration: 2.0,
                opacity: Some(0.7),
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
                filter: None,
                transition: None,
            },
        ]),
        transition: None,
    };

    let output = temp_dir.join("output.mp4");
    MediaEngine::render_timeline(
        &[segment],
        &output,
        (320, 240),
        30,
        &[] as &[CaptionSegment],
        &[] as &[AudioMixClip],
        Some("h264"),
        None,
        None,
        None,
        None,
    )?;

    let meta = std::fs::metadata(&output)?;
    assert!(meta.len() > 1000, "output file should be non-empty");

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

#[test]
fn export_opacity_keyframes() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-e2e-keyframes-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;

    let input = temp_dir.join("input.mp4");
    create_test_video(&input, 2.0, "red")?;

    let segment = RenderSegment {
        duration: 2.0,
        path: None,
        offset: None,
        filter: None,
        layers: Some(vec![RenderLayer {
            path: input.to_string_lossy().to_string(),
            offset: 0.0,
            duration: 2.0,
            opacity: Some(1.0),
            opacity_keyframes: Some(vec![
                Keyframe {
                    time: 0.0,
                    value: 1.0,
                    interpolation: "linear".to_string(),
                    bezier: None,
                },
                Keyframe {
                    time: 2.0,
                    value: 0.0,
                    interpolation: "linear".to_string(),
                    bezier: None,
                },
            ]),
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
            filter: None,
            transition: None,
        }]),
        transition: None,
    };

    let output = temp_dir.join("output.mp4");
    MediaEngine::render_timeline(
        &[segment],
        &output,
        (320, 240),
        30,
        &[] as &[CaptionSegment],
        &[] as &[AudioMixClip],
        Some("h264"),
        None,
        None,
        None,
        None,
    )?;

    let meta = std::fs::metadata(&output)?;
    assert!(meta.len() > 1000, "output file should be non-empty");

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

/// A patterned source so scaling/panning is observable in the output frames.
fn create_pattern_video(path: &Path, duration: f64) -> Result<(), BoxError> {
    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            &format!("testsrc2=s=320x240:d={}:r=25", duration),
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=44100:cl=mono",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "64k",
            "-shortest",
            path.to_str().ok_or("invalid path")?,
        ])
        .status()?;
    if !status.success() {
        return Err("failed to create pattern video".into());
    }
    Ok(())
}

fn mean_abs_diff(a: &[u8], b: &[u8]) -> f64 {
    if a.len() != b.len() || a.is_empty() {
        return f64::MAX;
    }
    let total: u64 = a
        .iter()
        .zip(b.iter())
        .map(|(x, y)| (*x as i32 - *y as i32).unsigned_abs() as u64)
        .sum();
    total as f64 / a.len() as f64
}

#[test]
fn export_animates_scale_keyframes() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-e2e-zoom-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;

    let input = temp_dir.join("pattern.mp4");
    create_pattern_video(&input, 2.0)?;

    let zoom = |time: f64, value: f32| Keyframe {
        time,
        value,
        interpolation: "linear".to_string(),
        bezier: None,
    };

    let segment = RenderSegment {
        duration: 2.0,
        path: None,
        offset: None,
        filter: None,
        layers: Some(vec![RenderLayer {
            path: input.to_string_lossy().to_string(),
            offset: 0.0,
            duration: 2.0,
            opacity: None,
            opacity_keyframes: None,
            volume: None,
            volume_keyframes: None,
            audio_filter: None,
            speed: None,
            transform: None,
            transform_x_keyframes: None,
            transform_y_keyframes: None,
            transform_scale_x_keyframes: Some(vec![zoom(0.0, 1.0), zoom(2.0, 1.8)]),
            transform_scale_y_keyframes: Some(vec![zoom(0.0, 1.0), zoom(2.0, 1.8)]),
            transform_rotation_keyframes: None,
            effect_keyframes: None,
            blend_mode: None,
            filter: None,
            transition: None,
        }]),
        transition: None,
    };

    let output = temp_dir.join("output.mp4");
    MediaEngine::render_timeline(
        &[segment],
        &output,
        (320, 240),
        30,
        &[] as &[CaptionSegment],
        &[] as &[AudioMixClip],
        Some("h264"),
        None,
        None,
        None,
        None,
    )?;

    let (_, _, first) = read_frame_rgb(&output, 0.1)?;
    let (_, _, last) = read_frame_rgb(&output, 1.85)?;
    let diff = mean_abs_diff(&first, &last);
    assert!(
        diff > 2.0,
        "scaling keyframes should visibly zoom (mean pixel diff was {:.3})",
        diff
    );

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

// ---------------------------------------------------------------------------
// Derived-media caches (thumbnails, waveforms, audio proxies)
// ---------------------------------------------------------------------------

#[test]
fn cache_key_is_stable_and_parameter_sensitive() {
    let temp_dir = std::env::temp_dir().join(format!("clipper-cache-key-{}", uuid()));
    std::fs::create_dir_all(&temp_dir).unwrap();
    let file = temp_dir.join("source.bin");
    std::fs::write(&file, b"hello").unwrap();

    let a = app::media_engine::cache_key(&file, "filmstrip:5");
    let b = app::media_engine::cache_key(&file, "filmstrip:5");
    let c = app::media_engine::cache_key(&file, "filmstrip:9");

    assert_eq!(a, b, "same file + params must produce the same key");
    assert_ne!(a, c, "different params must produce a different key");
    assert!(
        !a.contains('/') && !a.contains(char::from(92)),
        "key must be path-safe"
    );

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn cached_filmstrip_reuses_thumbnails_on_second_call() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-cache-thumbs-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;
    let input = temp_dir.join("pattern.mp4");
    create_pattern_video(&input, 1.0)?;

    let first = MediaEngine::cached_filmstrip(&input, 1.0, 3)?;
    assert_eq!(first.len(), 3);
    assert!(first.iter().all(|path| path.exists()));
    let modified: Vec<_> = first
        .iter()
        .map(|path| std::fs::metadata(path).and_then(|m| m.modified()).ok())
        .collect();

    let second = MediaEngine::cached_filmstrip(&input, 1.0, 3)?;
    assert_eq!(first, second, "cache must return the same paths");
    let modified_again: Vec<_> = second
        .iter()
        .map(|path| std::fs::metadata(path).and_then(|m| m.modified()).ok())
        .collect();
    assert_eq!(
        modified, modified_again,
        "cached thumbnails must not be re-extracted"
    );

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

#[test]
fn cached_waveform_matches_direct_extraction() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-cache-wave-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;
    let input = temp_dir.join("pattern.mp4");
    create_pattern_video(&input, 1.0)?;

    let direct = MediaEngine::extract_waveform(&input, 64)?;
    let cached = MediaEngine::cached_waveform(&input, 64)?;
    let cached_again = MediaEngine::cached_waveform(&input, 64)?;

    assert_eq!(direct.len(), 64);
    assert_eq!(cached, direct, "cache must match a fresh extraction");
    assert_eq!(cached_again, cached, "second read must hit the cache");

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

#[test]
fn audio_proxy_is_created_for_video_and_rejected_for_images() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-cache-audio-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;
    let input = temp_dir.join("pattern.mp4");
    create_pattern_video(&input, 1.0)?;

    let proxy = MediaEngine::ensure_audio_proxy(&input)?;
    assert!(proxy.exists(), "audio proxy should exist");
    assert_eq!(
        proxy.extension().and_then(|e| e.to_str()),
        Some("m4a"),
        "audio proxy should be an m4a"
    );
    assert_eq!(
        MediaEngine::ensure_audio_proxy(&input)?,
        proxy,
        "second request must reuse the proxy"
    );

    let sticker = write_sticker(&temp_dir, "star", "#ffd23f", "#8a6b00")?;
    let error = MediaEngine::ensure_audio_proxy(&sticker).expect_err("images have no audio");
    assert!(error.contains("still images"));

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

fn uuid() -> String {
    rand::random::<u64>().to_string()
}

// ---------------------------------------------------------------------------
// Still image / sticker support
// ---------------------------------------------------------------------------

/// Write a generated sticker PNG (transparent background) into `dir`.
fn write_sticker(
    dir: &Path,
    shape: &str,
    color: &str,
    accent: &str,
) -> Result<std::path::PathBuf, BoxError> {
    use app::sticker_engine::{render_png, StickerSpec};
    let bytes = render_png(&StickerSpec {
        shape: shape.to_string(),
        color: color.to_string(),
        accent: Some(accent.to_string()),
        size: 256,
    })?;
    let path = dir.join(format!("{}-{}.png", shape, color.trim_start_matches('#')));
    std::fs::write(&path, bytes)?;
    Ok(path)
}

/// Decode a single RGB frame from a video at `time` seconds.
fn read_frame_rgb(path: &Path, time: f64) -> Result<(u32, u32, Vec<u8>), BoxError> {
    let output = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-ss",
            &time.to_string(),
            "-i",
            path.to_str().ok_or("invalid path")?,
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-",
        ])
        .output()?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into());
    }
    // Infer dimensions from the frame count/expected geometry is unreliable, so
    // take them from ffprobe instead.
    let probe = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=p=0",
            path.to_str().ok_or("invalid path")?,
        ])
        .output()?;
    let text = String::from_utf8_lossy(&probe.stdout);
    let mut parts = text.trim().split(',');
    let width: u32 = parts.next().ok_or("missing width")?.trim().parse()?;
    let height: u32 = parts.next().ok_or("missing height")?.trim().parse()?;
    Ok((width, height, output.stdout))
}

fn pixel(frame: &[u8], width: u32, x: u32, y: u32) -> (u8, u8, u8) {
    let offset = ((y * width + x) * 3) as usize;
    (frame[offset], frame[offset + 1], frame[offset + 2])
}

#[test]
fn export_single_still_image_segment() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-e2e-image-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;

    let sticker = write_sticker(&temp_dir, "star", "#ff0000", "#880000")?;

    let segment = RenderSegment {
        duration: 2.0,
        path: None,
        offset: None,
        filter: None,
        layers: Some(vec![RenderLayer {
            path: sticker.to_string_lossy().to_string(),
            offset: 0.0,
            duration: 2.0,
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
            filter: None,
            transition: None,
        }]),
        transition: None,
    };

    let output = temp_dir.join("output.mp4");
    MediaEngine::render_timeline(
        &[segment],
        &output,
        (320, 240),
        30,
        &[] as &[CaptionSegment],
        &[] as &[AudioMixClip],
        Some("h264"),
        None,
        None,
        None,
        None,
    )?;

    assert!(
        std::fs::metadata(&output)?.len() > 1000,
        "output should be non-empty"
    );

    // A still image must be looped for the whole segment, not a single frame.
    let probe = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
            output.to_str().ok_or("invalid path")?,
        ])
        .output()?;
    let duration: f64 = String::from_utf8_lossy(&probe.stdout).trim().parse()?;
    assert!(
        (duration - 2.0).abs() < 0.35,
        "still image segment should last ~2s, got {}",
        duration
    );

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

#[test]
fn export_video_with_transparent_png_sticker_overlay() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-e2e-sticker-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;

    let bottom = temp_dir.join("bottom.mp4");
    create_test_video(&bottom, 2.0, "blue")?;
    let sticker = write_sticker(&temp_dir, "circle", "#ff0000", "#880000")?;

    let layer = |path: &Path, blend: Option<&str>| RenderLayer {
        path: path.to_string_lossy().to_string(),
        offset: 0.0,
        duration: 2.0,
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
        blend_mode: blend.map(|b| b.to_string()),
        filter: None,
        transition: None,
    };

    let segment = RenderSegment {
        duration: 2.0,
        path: None,
        offset: None,
        filter: None,
        layers: Some(vec![layer(&bottom, None), layer(&sticker, None)]),
        transition: None,
    };

    let output = temp_dir.join("output.mp4");
    MediaEngine::render_timeline(
        &[segment],
        &output,
        (320, 240),
        30,
        &[] as &[CaptionSegment],
        &[] as &[AudioMixClip],
        Some("h264"),
        None,
        None,
        None,
        None,
    )?;

    let (width, height, frame) = read_frame_rgb(&output, 1.0)?;
    assert_eq!((width, height), (320, 240));

    // The sticker is scaled to 240x240 and centred, so the centre pixel is the
    // sticker fill (red channel dominant) ...
    let (cr, cg, cb) = pixel(&frame, width, width / 2, height / 2);
    assert!(
        i16::from(cr) > i16::from(cb) + 40 && i16::from(cr) > i16::from(cg) + 40,
        "centre should show the red sticker, got ({}, {}, {})",
        cr,
        cg,
        cb
    );

    // ... while a point inside the sticker's bounding box but outside the circle
    // stays transparent, letting the blue video show through.
    let (tr, _tg, tb) = pixel(&frame, width, 46, 14);
    assert!(
        i16::from(tb) > i16::from(tr) + 25,
        "sticker transparency was lost: expected blue video, got ({}, {}, {})",
        tr,
        _tg,
        tb
    );

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

#[test]
fn export_still_image_with_transition_to_video() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-e2e-imgxfade-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;

    let video = temp_dir.join("clip.mp4");
    create_test_video(&video, 2.0, "green")?;
    let sticker = write_sticker(&temp_dir, "star", "#ffd23f", "#8a6b00")?;

    let segment = RenderSegment {
        duration: 1.0,
        path: None,
        offset: None,
        filter: None,
        layers: None,
        transition: Some(TransitionSegment {
            from_path: sticker.to_string_lossy().to_string(),
            from_offset: 0.0,
            to_path: video.to_string_lossy().to_string(),
            to_offset: 0.5,
            transition_type: "dissolve".to_string(),
        }),
    };

    let output = temp_dir.join("output.mp4");
    MediaEngine::render_timeline(
        &[segment],
        &output,
        (320, 240),
        30,
        &[] as &[CaptionSegment],
        &[] as &[AudioMixClip],
        Some("h264"),
        None,
        None,
        None,
        None,
    )?;

    assert!(
        std::fs::metadata(&output)?.len() > 1000,
        "output should be non-empty"
    );

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

/// Measure the loudest sample in a file (dBFS) using ffmpeg's volumedetect.
fn max_volume_db(path: &Path) -> Result<f64, BoxError> {
    let output = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-i",
            path.to_str().ok_or("invalid path")?,
            "-af",
            "volumedetect",
            "-f",
            "null",
            "-",
        ])
        .output()?;
    let text = String::from_utf8_lossy(&output.stderr);
    let line = text
        .lines()
        .find(|line| line.contains("max_volume:"))
        .ok_or("volumedetect produced no max_volume")?;
    let value = line
        .split("max_volume:")
        .nth(1)
        .ok_or("missing value")?
        .trim()
        .trim_end_matches("dB")
        .trim();
    Ok(value.parse::<f64>()?)
}

fn create_tone(path: &Path, duration: f64) -> Result<(), BoxError> {
    let status = Command::new("ffmpeg")
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            &format!("sine=frequency=440:duration={}", duration),
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            path.to_str().ok_or("invalid path")?,
        ])
        .status()?;
    if !status.success() {
        return Err("failed to create the tone".into());
    }
    Ok(())
}

#[test]
fn export_mixes_audio_track_clips_into_the_final_file() -> Result<(), BoxError> {
    let temp_dir = std::env::temp_dir().join(format!("clipper-e2e-audiomix-{}", uuid()));
    std::fs::create_dir_all(&temp_dir)?;

    // A silent 2s video plus a loud music bed starting 0.25s in.
    let video = temp_dir.join("video.mp4");
    create_test_video(&video, 2.0, "blue")?;
    let music = temp_dir.join("music.mp3");
    create_tone(&music, 1.5)?;

    let segment = RenderSegment {
        duration: 2.0,
        path: None,
        offset: None,
        filter: None,
        layers: Some(vec![RenderLayer {
            path: video.to_string_lossy().to_string(),
            offset: 0.0,
            duration: 2.0,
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
            filter: None,
            transition: None,
        }]),
        transition: None,
    };

    let audio_clip = AudioMixClip {
        path: music.to_string_lossy().to_string(),
        start: 0.25,
        duration: 1.5,
        offset: 0.0,
        volume: 1.0,
        speed: 1.0,
        volume_keyframes: None,
    };

    let output = temp_dir.join("output.mp4");
    MediaEngine::render_timeline(
        &[segment],
        &output,
        (320, 240),
        30,
        &[] as &[CaptionSegment],
        &[audio_clip],
        Some("h264"),
        None,
        None,
        None,
        None,
    )?;

    // The music must be audible in the result ...
    let loudness = max_volume_db(&output)?;
    assert!(
        loudness > -40.0,
        "expected an audible music bed, max_volume was {} dB",
        loudness
    );

    // ... and the output must still be exactly as long as the video.
    let probe = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
            output.to_str().ok_or("invalid path")?,
        ])
        .output()?;
    let duration: f64 = String::from_utf8_lossy(&probe.stdout).trim().parse()?;
    assert!(
        (duration - 2.0).abs() < 0.35,
        "audio mixing must not change the duration, got {}",
        duration
    );

    // Sanity check: the same export without audio is silent.
    let silent_output = temp_dir.join("silent.mp4");
    MediaEngine::render_timeline(
        &[RenderSegment {
            duration: 2.0,
            path: None,
            offset: None,
            filter: None,
            layers: Some(vec![RenderLayer {
                path: video.to_string_lossy().to_string(),
                offset: 0.0,
                duration: 2.0,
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
                filter: None,
                transition: None,
            }]),
            transition: None,
        }],
        &silent_output,
        (320, 240),
        30,
        &[] as &[CaptionSegment],
        &[] as &[AudioMixClip],
        Some("h264"),
        None,
        None,
        None,
        None,
    )?;
    let silent_loudness = max_volume_db(&silent_output)?;
    assert!(
        silent_loudness < -60.0,
        "expected silence without audio clips, got {} dB",
        silent_loudness
    );

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}
