//! Frame capture and contact sheets for the AI Director.
//!
//! The Director cannot reason about footage it has not seen. These helpers turn
//! a source file or a timeline range into small JPEGs: one frame for "look at
//! this moment", and a numbered grid for "look at this clip".
//!
//! Everything is cached under the app cache directory, keyed by the file
//! identity plus the requested time and width, so asking the same question
//! twice costs nothing.

use image::imageops::FilterType;
use image::{Rgb, RgbImage};
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::Command;

/// Largest grid the Director is allowed to request in one image.
const MAX_CELLS: u32 = 30;
/// Frames are capped so a 4K source cannot blow up the payload.
const MAX_WIDTH: u32 = 1600;
const MIN_WIDTH: u32 = 160;

/// One captured still.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameCapture {
    pub path: String,
    /// Source second the still was taken at.
    pub time: f64,
    pub width: u32,
    pub height: u32,
}

/// Where a frame sits in a contact sheet.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct FrameCell {
    /// 1-based cell number, matching the number drawn on the image.
    pub index: u32,
    /// Source second this cell was sampled at.
    pub time: f64,
    pub col: u32,
    pub row: u32,
}

/// A numbered grid of stills from one source range.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactSheet {
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub cell_width: u32,
    pub cell_height: u32,
    pub cols: u32,
    pub rows: u32,
    pub start: f64,
    pub end: f64,
    pub frames: Vec<FrameCell>,
}

/// Cache directory for captured frames.
fn cache_dir() -> Result<PathBuf, String> {
    let base = dirs::cache_dir()
        .or_else(dirs::data_local_dir)
        .ok_or("could not resolve a cache folder")?;
    let dir = base.join("clipper").join("frames");
    fs::create_dir_all(&dir).map_err(|e| format!("could not create {}: {}", dir.display(), e))?;
    Ok(dir)
}

/// Stable key for a (file, time, width, kind) request.
fn cache_key(source: &Path, at: f64, width: u32, kind: &str) -> String {
    let metadata = fs::metadata(source).ok();
    let mtime = metadata
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let size = metadata.map(|m| m.len()).unwrap_or(0);
    let identity = format!(
        "{}|{}|{}|{:.3}|{}|{}",
        source.to_string_lossy(),
        mtime,
        size,
        at.max(0.0),
        width,
        kind
    );
    format!("{:x}", md5::compute(identity.as_bytes()))
}

/// Grab one frame with FFmpeg, retrying a hair earlier and then at the start.
fn extract_scaled(source: &Path, output: &Path, at: f64, width: u32) -> Result<(), String> {
    let input = source.to_str().ok_or("invalid source path")?;
    let out = output.to_str().ok_or("invalid output path")?;
    let scale = format!("scale={width}:-2");

    let attempts = [Some(at), Some((at - 0.1).max(0.0)), None];
    let mut last_error = String::new();
    for attempt in attempts {
        let mut command = Command::new("ffmpeg");
        command.arg("-y");
        if let Some(offset) = attempt {
            command.args(["-ss", &offset.to_string()]);
        }
        command.args([
            "-i",
            input,
            "-frames:v",
            "1",
            "-vf",
            &scale,
            "-q:v",
            "3",
            out,
        ]);
        match command.output() {
            Ok(status) if status.status.success() && output.exists() => return Ok(()),
            Ok(status) => last_error = String::from_utf8_lossy(&status.stderr).to_string(),
            Err(error) => return Err(format!("ffmpeg could not run: {error}")),
        }
    }
    Err(if last_error.is_empty() {
        "ffmpeg produced no frame".to_string()
    } else {
        last_error
    })
}

/// Capture a single frame at `at` seconds, scaled to `width` (aspect kept).
pub fn capture_frame(source: &Path, at: f64, width: u32) -> Result<FrameCapture, String> {
    if !source.exists() {
        return Err(format!("'{}' does not exist", source.display()));
    }
    let time = at.max(0.0);
    let width = width.clamp(MIN_WIDTH, MAX_WIDTH);
    let output = cache_dir()?.join(format!("{}.jpg", cache_key(source, time, width, "frame")));

    if !output.exists() {
        extract_scaled(source, &output, time, width)?;
    }

    let (width, height) = image::image_dimensions(&output)
        .map_err(|e| format!("could not read {}: {e}", output.display()))?;

    Ok(FrameCapture {
        path: output.to_string_lossy().to_string(),
        time,
        width,
        height,
    })
}

/// Evenly spaced sample times across a range (inclusive of both ends).
pub fn plan_frame_times(start: f64, end: f64, count: u32) -> Vec<f64> {
    let count = count.clamp(1, MAX_CELLS);
    if count == 1 {
        return vec![start.max(0.0)];
    }
    let start = start.max(0.0);
    let end = end.max(start);
    (0..count)
        .map(|index| start + (end - start) * index as f64 / (count - 1) as f64)
        .collect()
}

/// Grid geometry for a given cell count and column count.
pub fn grid_shape(count: u32, cols: u32) -> (u32, u32) {
    let count = count.clamp(1, MAX_CELLS);
    let cols = cols.clamp(1, count);
    // `div_ceil` is newer than the crate's MSRV, so round up by hand.
    let rows = (count + cols - 1) / cols;
    (cols, rows)
}

// A 3x5 bitmap for the digits 0-9, drawn as filled blocks.
const DIGITS: [[u8; 5]; 10] = [
    [0b111, 0b101, 0b101, 0b101, 0b111],
    [0b010, 0b110, 0b010, 0b010, 0b111],
    [0b111, 0b001, 0b111, 0b100, 0b111],
    [0b111, 0b001, 0b111, 0b001, 0b111],
    [0b101, 0b101, 0b111, 0b001, 0b001],
    [0b111, 0b100, 0b111, 0b001, 0b111],
    [0b111, 0b100, 0b111, 0b101, 0b111],
    [0b111, 0b001, 0b010, 0b010, 0b010],
    [0b111, 0b101, 0b111, 0b101, 0b111],
    [0b111, 0b101, 0b111, 0b001, 0b111],
];

/// Draw a small number using the bitmap font, with a dark plate behind it.
fn draw_number(canvas: &mut RgbImage, x: u32, y: u32, value: u32, scale: u32) {
    let digits: Vec<u32> = value
        .to_string()
        .chars()
        .filter_map(|c| c.to_digit(10))
        .collect();
    if digits.is_empty() {
        return;
    }
    let glyph_w = 3 * scale;
    let gap = scale;
    let width = digits.len() as u32 * glyph_w + (digits.len() as u32 - 1) * gap;
    let height = 5 * scale;
    let pad = scale.max(2);

    // Plate so the number reads over both light and dark footage.
    for py in y.saturating_sub(pad)..(y + height + pad).min(canvas.height()) {
        for px in x.saturating_sub(pad)..(x + width + pad).min(canvas.width()) {
            canvas.put_pixel(px, py, Rgb([0, 0, 0]));
        }
    }

    for (slot, digit) in digits.iter().enumerate() {
        let glyph = DIGITS[(*digit as usize).min(9)];
        let origin_x = x + slot as u32 * (glyph_w + gap);
        for (row, bits) in glyph.iter().enumerate() {
            for col in 0..3u32 {
                if bits & (0b100 >> col) == 0 {
                    continue;
                }
                for dy in 0..scale {
                    for dx in 0..scale {
                        let px = origin_x + col * scale + dx;
                        let py = y + row as u32 * scale + dy;
                        if px < canvas.width() && py < canvas.height() {
                            canvas.put_pixel(px, py, Rgb([255, 255, 255]));
                        }
                    }
                }
            }
        }
    }
}

/// Compose a numbered grid of stills sampled evenly across `[start, end]`.
pub fn contact_sheet(
    source: &Path,
    start: f64,
    end: f64,
    count: u32,
    cols: u32,
    cell_width: u32,
) -> Result<ContactSheet, String> {
    if !source.exists() {
        return Err(format!("'{}' does not exist", source.display()));
    }
    let start = start.max(0.0);
    let end = end.max(start);
    let cell_width = cell_width.clamp(160, 960);
    let times = plan_frame_times(start, end, count);
    let count = times.len() as u32;
    let (cols, rows) = grid_shape(count, cols);

    let key = cache_key(source, start, cell_width, "sheet");
    // Count and columns change the layout, so they belong in the file name too.
    let output = cache_dir()?.join(format!("{key}-{count}x{cols}-{}.jpg", end.round() as i64));

    let mut frames = Vec::with_capacity(times.len());
    for (index, time) in times.iter().enumerate() {
        frames.push(FrameCell {
            index: index as u32 + 1,
            time: *time,
            col: index as u32 % cols,
            row: index as u32 / cols,
        });
    }

    if output.exists() {
        let (width, height) = image::image_dimensions(&output)
            .map_err(|e| format!("could not read {}: {e}", output.display()))?;
        let cell_height = height.checked_div(rows).unwrap_or(height);
        return Ok(ContactSheet {
            path: output.to_string_lossy().to_string(),
            width,
            height,
            cell_width,
            cell_height,
            cols,
            rows,
            start,
            end,
            frames,
        });
    }

    // Sample into a scratch folder first so a failure never leaves a half grid.
    let scratch = std::env::temp_dir().join(format!("clipper-sheet-{}", std::process::id()));
    fs::create_dir_all(&scratch)
        .map_err(|e| format!("could not create {}: {e}", scratch.display()))?;

    let mut decoded: Vec<RgbImage> = Vec::with_capacity(times.len());
    for (index, time) in times.iter().enumerate() {
        let still = scratch.join(format!("cell_{index}.jpg"));
        extract_scaled(source, &still, *time, cell_width)?;
        decoded.push(
            image::open(&still)
                .map_err(|e| format!("could not decode {}: {e}", still.display()))?
                .to_rgb8(),
        );
    }
    let _ = fs::remove_dir_all(&scratch);

    if decoded.is_empty() {
        return Err("no frames could be sampled".to_string());
    }

    let first = &decoded[0];
    let (first_w, first_h) = first.dimensions();
    let cell_height = ((cell_width as f64 * first_h as f64) / first_w.max(1) as f64).round() as u32;
    let cell_height = cell_height.max(2);
    let width = cols * cell_width;
    let height = rows * cell_height;

    let mut canvas = RgbImage::from_pixel(width, height, Rgb([18, 18, 18]));
    for (index, frame) in decoded.iter().enumerate() {
        let index = index as u32;
        let col = index % cols;
        let row = index / cols;
        let resized = image::imageops::resize(frame, cell_width, cell_height, FilterType::Triangle);
        image::imageops::replace(
            &mut canvas,
            &resized,
            (col * cell_width) as i64,
            (row * cell_height) as i64,
        );
    }

    // Cell separators, then the 1-based number in each cell's corner.
    for col in 1..cols {
        let x = col * cell_width;
        for y in 0..height {
            canvas.put_pixel(x.min(width - 1), y, Rgb([40, 40, 40]));
        }
    }
    for row in 1..rows {
        let y = row * cell_height;
        for x in 0..width {
            canvas.put_pixel(x, y.min(height - 1), Rgb([40, 40, 40]));
        }
    }
    let scale = (cell_width / 120).clamp(1, 4);
    for frame in frames.iter() {
        let x = frame.col * cell_width + 4;
        let y = frame.row * cell_height + cell_height.saturating_sub(5 * scale + 4);
        draw_number(&mut canvas, x, y, frame.index, scale);
    }

    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(
        File::create(&output).map_err(|e| format!("could not write {}: {e}", output.display()))?,
        82,
    );
    encoder
        .encode_image(&canvas)
        .map_err(|e| format!("could not encode contact sheet: {e}"))?;

    Ok(ContactSheet {
        path: output.to_string_lossy().to_string(),
        width,
        height,
        cell_width,
        cell_height,
        cols,
        rows,
        start,
        end,
        frames,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_frame_times_spans_the_range_inclusively() {
        assert_eq!(plan_frame_times(0.0, 8.0, 3), vec![0.0, 4.0, 8.0]);
        assert_eq!(plan_frame_times(2.0, 2.0, 1), vec![2.0]);
        // A single frame lands on the start, not the middle.
        assert_eq!(plan_frame_times(5.0, 9.0, 1), vec![5.0]);
    }

    #[test]
    fn plan_frame_times_clamps_count_and_negative_start() {
        assert_eq!(plan_frame_times(-4.0, 4.0, 2), vec![0.0, 4.0]);
        assert_eq!(plan_frame_times(0.0, 10.0, 999).len(), MAX_CELLS as usize);
    }

    #[test]
    fn grid_shape_rounds_rows_up_and_bounds_columns() {
        assert_eq!(grid_shape(9, 3), (3, 3));
        assert_eq!(grid_shape(10, 3), (3, 4));
        assert_eq!(grid_shape(4, 9), (4, 1));
        assert_eq!(grid_shape(0, 3), (1, 1));
    }

    #[test]
    fn drawing_numbers_stays_inside_the_canvas() {
        let mut canvas = RgbImage::from_pixel(40, 20, Rgb([0, 0, 0]));
        draw_number(&mut canvas, 30, 15, 12, 2);
        // No panic and the plate never grew the image.
        assert_eq!(canvas.dimensions(), (40, 20));
    }

    #[test]
    fn cache_key_changes_with_time_and_width() {
        let path = Path::new("C:/media/clip.mp4");
        assert_ne!(
            cache_key(path, 1.0, 640, "frame"),
            cache_key(path, 2.0, 640, "frame")
        );
        assert_ne!(
            cache_key(path, 1.0, 640, "frame"),
            cache_key(path, 1.0, 320, "frame")
        );
        assert_eq!(
            cache_key(path, 1.0, 640, "frame"),
            cache_key(path, 1.0, 640, "frame")
        );
    }
}
