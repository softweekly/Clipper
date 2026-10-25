use app::media_engine::{
    CaptionSegment, Keyframe, MediaEngine, RenderLayer, RenderSegment, TransitionSegment,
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
        Some("h264"),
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
        Some("h264"),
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
                },
                Keyframe {
                    time: 2.0,
                    value: 0.0,
                    interpolation: "linear".to_string(),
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
        Some("h264"),
        None,
        None,
        None,
    )?;

    let meta = std::fs::metadata(&output)?;
    assert!(meta.len() > 1000, "output file should be non-empty");

    let _ = std::fs::remove_dir_all(&temp_dir);
    Ok(())
}

fn uuid() -> String {
    rand::random::<u64>().to_string()
}
