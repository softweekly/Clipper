use serde::{Deserialize, Serialize};
use std::error::Error;
use std::path::{Path, PathBuf};
use std::process::Command;
use tract_onnx::prelude::*;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SegmentationModel {
    pub name: String,
    pub url: String,
    pub input_size: (u32, u32),
}

impl Default for SegmentationModel {
    fn default() -> Self {
        Self {
            name: "mediapipe_selfie_segmentation.onnx".to_string(),
            url: "https://huggingface.co/onnx-community/mediapipe_selfie_segmentation/resolve/main/onnx/model.onnx".to_string(),
            input_size: (256, 256),
        }
    }
}

/// How a background was removed.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SegmentationMethod {
    /// Neural segmentation with the MediaPipe selfie model.
    Onnx,
    /// Green-screen keying (no neural model).
    ChromaKey,
}

pub struct SegmentationEngine;

type BoxError = Box<dyn Error + Send + Sync>;

impl SegmentationEngine {
    fn models_dir() -> Result<PathBuf, BoxError> {
        let dir = dirs::data_local_dir()
            .ok_or("Could not determine local data dir")?
            .join("clipper")
            .join("models");
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    pub async fn ensure_model(model: &SegmentationModel) -> Result<PathBuf, BoxError> {
        let dir = Self::models_dir()?;
        let path = dir.join(&model.name);
        if path.exists() {
            return Ok(path);
        }

        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(300))
            .build()?;
        let mut response = client.get(&model.url).send().await?;
        if !response.status().is_success() {
            return Err(format!(
                "Failed to download segmentation model: {}",
                response.status()
            )
            .into());
        }

        let mut file = std::fs::File::create(&path)?;
        while let Some(chunk) = response.chunk().await? {
            std::io::copy(&mut chunk.as_ref(), &mut file)?;
        }
        Ok(path)
    }

    /// Segment the human subject from the input video and write an output with an alpha matte.
    /// Attempts to run a real ONNX MediaPipe segmentation model, and falls back to green-screen
    /// chroma key if the model is unavailable or inference fails.
    /// MediaPipe selfie segmenter in TFLite form.
    ///
    /// This is the model the live (in-app) matte runs through MediaPipe Tasks in
    /// the webview — the same family of models the OBS background-removal plugin
    /// uses, which is why it can run at camera frame rates.
    pub fn live_segmenter_model() -> SegmentationModel {
        SegmentationModel {
            name: "selfie_segmenter.tflite".to_string(),
            url: "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite".to_string(),
            input_size: (256, 256),
        }
    }

    /// Download (once) and return the TFLite model used for live background removal.
    pub async fn ensure_live_segmenter() -> Result<PathBuf, String> {
        Self::ensure_model(&Self::live_segmenter_model())
            .await
            .map_err(|e| e.to_string())
    }

    pub async fn segment_human(
        input: &Path,
        output: &Path,
        model: Option<SegmentationModel>,
    ) -> Result<SegmentationMethod, BoxError> {
        let model = model.unwrap_or_default();
        let model_path = match Self::ensure_model(&model).await {
            Ok(p) => p,
            Err(e) => {
                eprintln!(
                    "Segmentation model download failed: {}. Falling back to chroma key.",
                    e
                );
                Self::chroma_key_fallback(input, output)?;
                return Ok(SegmentationMethod::ChromaKey);
            }
        };

        if let Err(e) = Self::segment_with_onnx(input, output, &model_path).await {
            eprintln!(
                "ONNX segmentation failed: {}. Falling back to chroma key.",
                e
            );
            Self::chroma_key_fallback(input, output)?;
            return Ok(SegmentationMethod::ChromaKey);
        }
        Ok(SegmentationMethod::Onnx)
    }

    async fn segment_with_onnx(
        input: &Path,
        output: &Path,
        model_path: &Path,
    ) -> Result<(), BoxError> {
        let temp_dir = std::env::temp_dir().join(format!("clipper-seg-{}", uuid()));
        let in_dir = temp_dir.join("in");
        let out_dir = temp_dir.join("out");
        std::fs::create_dir_all(&in_dir)?;
        std::fs::create_dir_all(&out_dir)?;

        // 1. Extract frames as PNG.
        let extract_status = Command::new("ffmpeg")
            .args([
                "-y",
                "-i",
                input.to_str().ok_or("Invalid input path")?,
                "-pix_fmt",
                "rgb24",
                in_dir
                    .join("frame_%06d.png")
                    .to_str()
                    .ok_or("Invalid temp path")?,
            ])
            .status()?;
        if !extract_status.success() {
            return Err("Failed to extract video frames".into());
        }

        let mut frames: Vec<PathBuf> = std::fs::read_dir(&in_dir)?
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("png"))
            .collect();
        frames.sort();
        if frames.is_empty() {
            return Err("No frames extracted from input video".into());
        }

        // 2. Load the ONNX model.
        let model = tract_onnx::onnx()
            .model_for_path(model_path)?
            .into_optimized()?
            .into_runnable()?;

        let input_fact = model.model().input_fact(0)?;
        let input_shape: Vec<usize> = input_fact
            .shape
            .iter()
            .map(|d| d.to_i64().unwrap_or(1) as usize)
            .collect();
        if input_shape.len() != 4 {
            return Err(format!("Unexpected model input shape: {:?}", input_shape).into());
        }
        let model_h = input_shape[input_shape.len() - 2];
        let model_w = input_shape[input_shape.len() - 1];
        let is_nchw = input_shape[1] == 3;

        // 3. Process each frame.
        for (idx, frame_path) in frames.iter().enumerate() {
            let original = image::open(frame_path)?;
            let original_rgb = original.to_rgb8();
            let (orig_w, orig_h) = original_rgb.dimensions();

            let resized = image::imageops::resize(
                &original_rgb,
                model_w as u32,
                model_h as u32,
                image::imageops::FilterType::Triangle,
            );

            let normalized: Vec<f32> = if is_nchw {
                // [1, 3, H, W]
                let mut buf = vec![0.0f32; 3 * model_h * model_w];
                for (y, row) in resized.enumerate_rows() {
                    for (x, _, pixel) in row {
                        let x = x as usize;
                        let y = y as usize;
                        let r = pixel.0[0] as f32 / 255.0;
                        let g = pixel.0[1] as f32 / 255.0;
                        let b = pixel.0[2] as f32 / 255.0;
                        buf[y * model_w + x] = r;
                        buf[model_h * model_w + y * model_w + x] = g;
                        buf[2 * model_h * model_w + y * model_w + x] = b;
                    }
                }
                buf
            } else {
                // [1, H, W, 3]
                resized
                    .pixels()
                    .flat_map(|p| {
                        [
                            p.0[0] as f32 / 255.0,
                            p.0[1] as f32 / 255.0,
                            p.0[2] as f32 / 255.0,
                        ]
                    })
                    .collect()
            };

            let tensor = Tensor::from_shape(&input_shape, &normalized)?;
            let outputs = model.run(tvec!(tensor.into()))?;
            let mask_view = outputs[0].to_array_view::<f32>()?;
            let mask_shape: Vec<usize> = mask_view.shape().to_vec();

            // Locate spatial dimensions in the mask tensor.
            let (h_dim, w_dim) = if mask_shape.len() == 4 {
                if mask_shape[1] == model_h && mask_shape[2] == model_w {
                    (1, 2)
                } else if (mask_shape[1] == 1 || mask_shape[3] == model_w)
                    && mask_shape[2] == model_h
                {
                    (2, 3)
                } else {
                    (mask_shape.len() - 2, mask_shape.len() - 1)
                }
            } else if mask_shape.len() == 3 {
                (1, 2)
            } else {
                (mask_shape.len() - 2, mask_shape.len() - 1)
            };

            let mut mask_img = image::GrayImage::new(model_w as u32, model_h as u32);
            for y in 0..model_h {
                for x in 0..model_w {
                    let mut indices = vec![0usize; mask_shape.len()];
                    indices[h_dim] = y;
                    indices[w_dim] = x;
                    let value = *mask_view.get(ndarray::IxDyn(&indices)).unwrap_or(&0.0f32);
                    let alpha = (value.clamp(0.0, 1.0) * 255.0) as u8;
                    mask_img.put_pixel(x as u32, y as u32, image::Luma([alpha]));
                }
            }

            let mask_resized = image::imageops::resize(
                &mask_img,
                orig_w,
                orig_h,
                image::imageops::FilterType::Triangle,
            );

            let mut rgba = image::RgbaImage::new(orig_w, orig_h);
            for (x, y, pixel) in rgba.enumerate_pixels_mut() {
                let rgb = original_rgb.get_pixel(x, y);
                let alpha = mask_resized.get_pixel(x, y).0[0];
                *pixel = image::Rgba([rgb.0[0], rgb.0[1], rgb.0[2], alpha]);
            }

            let out_path = out_dir.join(format!("frame_{:06}.png", idx + 1));
            rgba.save(&out_path)?;
        }

        // 4. Encode processed frames back to a video with alpha and copy audio.
        let encode_status = Command::new("ffmpeg")
            .args([
                "-y",
                "-framerate",
                "30",
                "-i",
                out_dir
                    .join("frame_%06d.png")
                    .to_str()
                    .ok_or("Invalid temp path")?,
                "-i",
                input.to_str().ok_or("Invalid input path")?,
                "-c:v",
                "libvpx-vp9",
                "-pix_fmt",
                "yuva420p",
                "-c:a",
                "libopus",
                "-b:a",
                "128k",
                "-shortest",
                output.to_str().ok_or("Invalid output path")?,
            ])
            .status()?;

        let _ = std::fs::remove_dir_all(&temp_dir);

        if encode_status.success() {
            Ok(())
        } else {
            Err("Failed to encode segmented video".into())
        }
    }

    fn chroma_key_fallback(input: &Path, output: &Path) -> Result<(), BoxError> {
        let status = Command::new("ffmpeg")
            .args([
                "-y",
                "-i",
                input.to_str().ok_or("Invalid input path")?,
                "-vf",
                "colorkey=0x00FF00:0.3:0.1,format=yuva420p",
                "-c:v",
                "libvpx-vp9",
                "-pix_fmt",
                "yuva420p",
                "-c:a",
                "libopus",
                "-b:a",
                "128k",
                output.to_str().ok_or("Invalid output path")?,
            ])
            .status()?;

        if !status.success() {
            return Err("Chroma key fallback failed".into());
        }
        Ok(())
    }
}

fn uuid() -> String {
    rand::random::<u64>().to_string()
}
