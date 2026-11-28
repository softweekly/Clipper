//! Local sticker generation and import.
//!
//! Clipper ships a catalog of geometric sticker shapes that are rasterised to
//! transparent PNGs on demand. PNGs (rather than SVG) are used so the same
//! asset works in the DOM preview *and* in FFmpeg exports.
//!
//! Rendering is deterministic: the same spec always produces the same file
//! name, so repeated clicks reuse the cached PNG instead of writing new files.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Supersampling factor per axis. 4 means 16 samples per output pixel, which is
/// enough for smooth edges without a meaningful cost at sticker sizes.
const SUPERSAMPLE: u32 = 4;

const DEFAULT_COLOR: &str = "#ffd23f";
const DEFAULT_SIZE: u32 = 512;

const IMAGE_EXTENSIONS: &[&str] = &["png", "webp", "jpg", "jpeg", "bmp", "gif"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StickerSpec {
    /// One of [`supported_shapes`].
    pub shape: String,
    /// Base fill colour as `#rrggbb`.
    #[serde(default = "default_color")]
    pub color: String,
    /// Outline colour. Defaults to a darkened base colour.
    #[serde(default)]
    pub accent: Option<String>,
    /// Output edge length in pixels (clamped to 64..=2048).
    #[serde(default = "default_size")]
    pub size: u32,
}

fn default_color() -> String {
    DEFAULT_COLOR.to_string()
}

fn default_size() -> u32 {
    DEFAULT_SIZE
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StickerEntry {
    pub id: String,
    pub name: String,
    /// Absolute path to the PNG on disk.
    pub path: String,
    /// `builtin` for generated shapes, `custom` for user-imported files.
    pub kind: String,
    pub shape: Option<String>,
    pub color: Option<String>,
}

/// Every shape this engine can rasterise.
pub fn supported_shapes() -> &'static [&'static str] {
    &[
        "star",
        "sparkle",
        "heart",
        "circle",
        "badge",
        "squircle",
        "burst",
        "speech",
        "arrow-right",
        "arrow-left",
        "arrow-up",
        "arrow-down",
        "triangle",
        "diamond",
        "hexagon",
        "lightning",
        "check",
        "cross",
        "plus",
        "play",
        "pause",
    ]
}

fn shape_label(shape: &str) -> String {
    shape
        .split('-')
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Sticker storage directory: `<local app data>/clipper/stickers`.
pub fn sticker_dir() -> Result<PathBuf, String> {
    let dir = dirs::data_local_dir()
        .ok_or("could not resolve the local app data directory")?
        .join("clipper")
        .join("stickers");
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create sticker dir: {}", e))?;
    Ok(dir)
}

fn builtin_palette() -> &'static [(&'static str, &'static str)] {
    &[
        ("#ffd23f", "#8a6b00"),
        ("#ff6b6b", "#8c2222"),
        ("#4dd4ac", "#12735a"),
        ("#5b8cff", "#1d3f8f"),
        ("#c77dff", "#5b2a80"),
        ("#ff9f43", "#8a4a00"),
        ("#38d9a9", "#1a6b52"),
        ("#ff8fab", "#8a2f4a"),
    ]
}

/// The built-in sticker catalog shown in the library.
pub fn builtin_specs() -> Vec<StickerSpec> {
    let mut specs = Vec::new();
    for (index, shape) in supported_shapes().iter().enumerate() {
        let (color, accent) = builtin_palette()[index % builtin_palette().len()];
        specs.push(StickerSpec {
            shape: (*shape).to_string(),
            color: color.to_string(),
            accent: Some(accent.to_string()),
            size: 256,
        });
    }
    specs
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
struct Point {
    x: f32,
    y: f32,
}

impl Point {
    fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }
}

#[derive(Clone, Debug)]
enum Primitive {
    /// Filled polygon; inside test uses the even-odd rule.
    Poly(Vec<Point>),
    /// Thick polyline, used for check/cross/plus/pause glyphs.
    Stroke(Vec<Point>, f32),
}

impl Primitive {
    fn contains(&self, x: f32, y: f32) -> bool {
        match self {
            Primitive::Poly(points) => point_in_polygon(points, x, y),
            Primitive::Stroke(points, width) => {
                let limit = *width * 0.5;
                points
                    .windows(2)
                    .any(|seg| distance_to_segment(x, y, seg[0], seg[1]) <= limit)
            }
        }
    }

    /// Grow the primitive outwards to build the sticker outline.
    fn outline(&self, factor: f32) -> Primitive {
        match self {
            Primitive::Poly(points) => Primitive::Poly(
                points
                    .iter()
                    .map(|p| Point::new(p.x * factor, p.y * factor))
                    .collect(),
            ),
            Primitive::Stroke(points, width) => Primitive::Stroke(points.clone(), width * factor),
        }
    }
}

fn point_in_polygon(points: &[Point], x: f32, y: f32) -> bool {
    let mut inside = false;
    let len = points.len();
    if len < 3 {
        return false;
    }
    let mut j = len - 1;
    for i in 0..len {
        let pi = points[i];
        let pj = points[j];
        let intersects =
            ((pi.y > y) != (pj.y > y)) && (x < (pj.x - pi.x) * (y - pi.y) / (pj.y - pi.y) + pi.x);
        if intersects {
            inside = !inside;
        }
        j = i;
    }
    inside
}

fn distance_to_segment(px: f32, py: f32, a: Point, b: Point) -> f32 {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len_sq = dx * dx + dy * dy;
    if len_sq <= f32::EPSILON {
        return ((px - a.x).powi(2) + (py - a.y).powi(2)).sqrt();
    }
    let t = (((px - a.x) * dx + (py - a.y) * dy) / len_sq).clamp(0.0, 1.0);
    let cx = a.x + t * dx;
    let cy = a.y + t * dy;
    ((px - cx).powi(2) + (py - cy).powi(2)).sqrt()
}

fn regular_polygon(sides: usize, radius: f32, rotation: f32) -> Vec<Point> {
    (0..sides)
        .map(|i| {
            let angle = rotation + (i as f32) * std::f32::consts::TAU / sides as f32;
            Point::new(angle.cos() * radius, angle.sin() * radius)
        })
        .collect()
}

fn star_polygon(points: usize, outer: f32, inner: f32, rotation: f32) -> Vec<Point> {
    let mut out = Vec::with_capacity(points * 2);
    for i in 0..points * 2 {
        let radius = if i % 2 == 0 { outer } else { inner };
        let angle = rotation + (i as f32) * std::f32::consts::PI / points as f32;
        out.push(Point::new(angle.cos() * radius, angle.sin() * radius));
    }
    out
}

fn superellipse(n: f32, rx: f32, ry: f32, cx: f32, cy: f32) -> Vec<Point> {
    let steps = 96;
    (0..steps)
        .map(|i| {
            let angle = (i as f32) * std::f32::consts::TAU / steps as f32;
            let cos = angle.cos();
            let sin = angle.sin();
            let x = cos.signum() * cos.abs().powf(2.0 / n) * rx;
            let y = sin.signum() * sin.abs().powf(2.0 / n) * ry;
            Point::new(cx + x, cy + y)
        })
        .collect()
}

fn heart_polygon() -> Vec<Point> {
    let steps = 120;
    let mut raw: Vec<Point> = (0..steps)
        .map(|i| {
            let t = (i as f32) * std::f32::consts::TAU / steps as f32;
            let x = 16.0 * t.sin().powi(3);
            let y =
                13.0 * t.cos() - 5.0 * (2.0 * t).cos() - 2.0 * (3.0 * t).cos() - (4.0 * t).cos();
            Point::new(x, -y)
        })
        .collect();
    let max = raw
        .iter()
        .fold(0.0_f32, |acc, p| acc.max(p.x.abs()).max(p.y.abs()));
    if max > 0.0 {
        for p in &mut raw {
            p.x = p.x / max * 0.95;
            p.y = p.y / max * 0.95;
        }
    }
    raw
}

fn arrow_polygon(rotation: f32) -> Vec<Point> {
    let base = vec![
        Point::new(-0.95, -0.26),
        Point::new(0.1, -0.26),
        Point::new(0.1, -0.72),
        Point::new(0.95, 0.0),
        Point::new(0.1, 0.72),
        Point::new(0.1, 0.26),
        Point::new(-0.95, 0.26),
    ];
    rotate(&base, rotation)
}

fn rotate(points: &[Point], rotation: f32) -> Vec<Point> {
    let cos = rotation.cos();
    let sin = rotation.sin();
    points
        .iter()
        .map(|p| Point::new(p.x * cos - p.y * sin, p.x * sin + p.y * cos))
        .collect()
}

/// Fill primitives for a shape (union of everything returned).
fn shape_primitives(shape: &str) -> Option<Vec<Primitive>> {
    use std::f32::consts::{FRAC_PI_2, PI};
    let prims = match shape {
        "star" => vec![Primitive::Poly(star_polygon(5, 0.95, 0.42, -FRAC_PI_2))],
        "sparkle" => vec![Primitive::Poly(star_polygon(4, 0.98, 0.16, -FRAC_PI_2))],
        "heart" => vec![Primitive::Poly(heart_polygon())],
        "circle" | "badge" => vec![Primitive::Poly(regular_polygon(96, 0.95, 0.0))],
        "squircle" => vec![Primitive::Poly(superellipse(4.0, 0.95, 0.95, 0.0, 0.0))],
        "burst" => vec![Primitive::Poly(star_polygon(14, 0.98, 0.6, -FRAC_PI_2))],
        "speech" => vec![
            Primitive::Poly(superellipse(3.0, 0.95, 0.66, 0.0, -0.18)),
            Primitive::Poly(vec![
                Point::new(-0.32, 0.28),
                Point::new(0.12, 0.2),
                Point::new(-0.05, 0.92),
            ]),
        ],
        "arrow-right" => vec![Primitive::Poly(arrow_polygon(0.0))],
        "arrow-left" => vec![Primitive::Poly(arrow_polygon(PI))],
        "arrow-up" => vec![Primitive::Poly(arrow_polygon(-FRAC_PI_2))],
        "arrow-down" => vec![Primitive::Poly(arrow_polygon(FRAC_PI_2))],
        "triangle" => vec![Primitive::Poly(regular_polygon(3, 0.98, -FRAC_PI_2))],
        "diamond" => vec![Primitive::Poly(regular_polygon(4, 0.98, -FRAC_PI_2))],
        "hexagon" => vec![Primitive::Poly(regular_polygon(6, 0.95, 0.0))],
        "lightning" => vec![Primitive::Poly(vec![
            Point::new(0.15, -0.95),
            Point::new(0.75, -0.95),
            Point::new(0.05, -0.10),
            Point::new(0.55, -0.10),
            Point::new(-0.20, 0.95),
            Point::new(-0.05, 0.05),
            Point::new(-0.55, 0.05),
        ])],
        "check" => vec![Primitive::Stroke(
            vec![
                Point::new(-0.62, 0.05),
                Point::new(-0.16, 0.56),
                Point::new(0.68, -0.58),
            ],
            0.20,
        )],
        "cross" => vec![
            Primitive::Stroke(vec![Point::new(-0.62, -0.62), Point::new(0.62, 0.62)], 0.20),
            Primitive::Stroke(vec![Point::new(0.62, -0.62), Point::new(-0.62, 0.62)], 0.20),
        ],
        "plus" => vec![
            Primitive::Stroke(vec![Point::new(0.0, -0.75), Point::new(0.0, 0.75)], 0.26),
            Primitive::Stroke(vec![Point::new(-0.75, 0.0), Point::new(0.75, 0.0)], 0.26),
        ],
        "play" => vec![Primitive::Poly(regular_polygon(3, 0.98, FRAC_PI_2))],
        "pause" => vec![
            Primitive::Stroke(vec![Point::new(-0.34, -0.7), Point::new(-0.34, 0.7)], 0.30),
            Primitive::Stroke(vec![Point::new(0.34, -0.7), Point::new(0.34, 0.7)], 0.30),
        ],
        _ => return None,
    };
    Some(prims)
}

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

type Rgb = [f32; 3];

fn parse_hex(value: &str) -> Option<Rgb> {
    let hex = value.trim().trim_start_matches('#');
    let hex = if hex.len() == 3 {
        hex.chars().flat_map(|c| [c, c]).collect::<String>()
    } else {
        hex.to_string()
    };
    if hex.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
    let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
    let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
    Some([r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0])
}

fn to_hex(rgb: Rgb) -> String {
    format!(
        "#{:02x}{:02x}{:02x}",
        (rgb[0].clamp(0.0, 1.0) * 255.0).round() as u8,
        (rgb[1].clamp(0.0, 1.0) * 255.0).round() as u8,
        (rgb[2].clamp(0.0, 1.0) * 255.0).round() as u8
    )
}

fn mix(a: Rgb, b: Rgb, t: f32) -> Rgb {
    let t = t.clamp(0.0, 1.0);
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

/// Deterministic file name for a spec so repeated requests reuse the PNG.
pub fn file_name_for(spec: &StickerSpec) -> String {
    let accent = spec
        .accent
        .clone()
        .unwrap_or_else(|| to_hex(mix(fill_color(spec), [0.0, 0.0, 0.0], 0.55)));
    format!(
        "builtin-{}-{}-{}-{}px.png",
        spec.shape,
        spec.color.trim_start_matches('#'),
        accent.trim_start_matches('#'),
        spec.size.clamp(64, 2048)
    )
}

fn fill_color(spec: &StickerSpec) -> Rgb {
    parse_hex(&spec.color)
        .or_else(|| parse_hex(DEFAULT_COLOR))
        .unwrap_or([1.0, 0.82, 0.25])
}

fn accent_color(spec: &StickerSpec) -> Rgb {
    spec.accent
        .as_deref()
        .and_then(parse_hex)
        .unwrap_or_else(|| mix(fill_color(spec), [0.0, 0.0, 0.0], 0.55))
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/// Rasterise a sticker to PNG bytes (RGBA, transparent background).
pub fn render_png(spec: &StickerSpec) -> Result<Vec<u8>, String> {
    let size = spec.size.clamp(64, 2048);
    let fill = shape_primitives(&spec.shape).ok_or_else(|| {
        format!(
            "unknown sticker shape '{}' (supported: {})",
            spec.shape,
            supported_shapes().join(", ")
        )
    })?;

    let outline: Vec<Primitive> = fill.iter().map(|p| p.outline(1.09)).collect();

    let base = fill_color(spec);
    let accent = accent_color(spec);
    let top = mix(base, [1.0, 1.0, 1.0], 0.22);
    let bottom = mix(base, [0.0, 0.0, 0.0], 0.18);

    let samples = (SUPERSAMPLE * SUPERSAMPLE) as f32;
    let mut buffer = vec![0u8; (size as usize) * (size as usize) * 4];

    for py in 0..size {
        for px in 0..size {
            let mut inner_hits = 0u32;
            let mut ring_hits = 0u32;
            for sy in 0..SUPERSAMPLE {
                for sx in 0..SUPERSAMPLE {
                    // Map the sub-sample into normalised [-1, 1] coordinates.
                    let nx = ((px as f32 + (sx as f32 + 0.5) / SUPERSAMPLE as f32) / size as f32)
                        * 2.0
                        - 1.0;
                    let ny = ((py as f32 + (sy as f32 + 0.5) / SUPERSAMPLE as f32) / size as f32)
                        * 2.0
                        - 1.0;
                    if fill.iter().any(|p| p.contains(nx, ny)) {
                        inner_hits += 1;
                    } else if outline.iter().any(|p| p.contains(nx, ny)) {
                        ring_hits += 1;
                    }
                }
            }

            let covered = inner_hits + ring_hits;
            if covered == 0 {
                continue;
            }

            let ny = ((py as f32 + 0.5) / size as f32) * 2.0 - 1.0;
            let gradient = (ny + 1.0) * 0.5;
            let inner_color = mix(top, bottom, gradient);
            let ratio = inner_hits as f32 / covered as f32;
            let color = mix(accent, inner_color, ratio);

            let offset = (((py as usize) * (size as usize)) + px as usize) * 4;
            buffer[offset] = (color[0].clamp(0.0, 1.0) * 255.0).round() as u8;
            buffer[offset + 1] = (color[1].clamp(0.0, 1.0) * 255.0).round() as u8;
            buffer[offset + 2] = (color[2].clamp(0.0, 1.0) * 255.0).round() as u8;
            buffer[offset + 3] = ((covered as f32 / samples) * 255.0).round() as u8;
        }
    }

    let image = image::RgbaImage::from_raw(size, size, buffer)
        .ok_or("failed to allocate sticker image buffer")?;
    let mut cursor = std::io::Cursor::new(Vec::new());
    image
        .write_to(&mut cursor, image::ImageFormat::Png)
        .map_err(|e| format!("failed to encode sticker PNG: {}", e))?;
    Ok(cursor.into_inner())
}

/// Rasterise (or reuse) a built-in sticker and return its absolute path.
pub fn generate(spec: &StickerSpec) -> Result<PathBuf, String> {
    let path = sticker_dir()?.join(file_name_for(spec));
    if !path.exists() {
        let bytes = render_png(spec)?;
        std::fs::write(&path, bytes).map_err(|e| format!("failed to write sticker: {}", e))?;
    }
    Ok(path)
}

fn extension_of(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
}

/// Copy a user-supplied image into the sticker library.
pub fn import(source: &Path) -> Result<PathBuf, String> {
    if !source.exists() {
        return Err(format!("sticker source not found: {}", source.display()));
    }
    let extension = extension_of(source).ok_or("sticker file has no extension")?;
    if !IMAGE_EXTENSIONS.contains(&extension.as_str()) {
        return Err(format!(
            "unsupported sticker format '.{}' (supported: {})",
            extension,
            IMAGE_EXTENSIONS.join(", ")
        ));
    }

    let dir = sticker_dir()?;
    let stem = source
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("sticker")
        // Keep the name filesystem-safe and stable.
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect::<String>();

    let mut target = dir.join(format!("custom-{}.{}", stem, extension));
    let mut counter = 1;
    while target.exists() {
        target = dir.join(format!("custom-{}-{}.{}", stem, counter, extension));
        counter += 1;
    }

    std::fs::copy(source, &target)
        .map_err(|e| format!("failed to copy sticker into the library: {}", e))?;
    Ok(target)
}

/// Delete a sticker file. Only files inside the sticker directory are removed.
pub fn delete(path: &Path) -> Result<(), String> {
    let dir = sticker_dir()?;
    let canonical_dir = dir
        .canonicalize()
        .map_err(|e| format!("sticker dir unavailable: {}", e))?;
    let canonical_path = path
        .canonicalize()
        .map_err(|e| format!("sticker not found: {}", e))?;
    if !canonical_path.starts_with(&canonical_dir) {
        return Err("refusing to delete a file outside the sticker library".to_string());
    }
    std::fs::remove_file(&canonical_path).map_err(|e| format!("failed to delete sticker: {}", e))
}

fn entry_from_file(path: &Path) -> StickerEntry {
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("sticker");
    let stem = path
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or(file_name);
    let custom = file_name.starts_with("custom-");
    let shape = if custom {
        None
    } else {
        stem.strip_prefix("builtin-")
            .and_then(|rest| rest.split('-').next())
            .map(|s| s.to_string())
    };
    StickerEntry {
        id: stem.to_string(),
        name: if custom {
            stem.trim_start_matches("custom-").to_string()
        } else {
            shape
                .as_deref()
                .map(shape_label)
                .unwrap_or_else(|| "Sticker".to_string())
        },
        path: path.to_string_lossy().to_string(),
        kind: if custom { "custom" } else { "builtin" }.to_string(),
        shape,
        color: None,
    }
}

/// List the sticker library, generating the built-in catalog on first use.
pub fn list() -> Result<Vec<StickerEntry>, String> {
    for spec in builtin_specs() {
        generate(&spec)?;
    }

    let dir = sticker_dir()?;
    let mut entries: Vec<StickerEntry> = builtin_specs()
        .iter()
        .map(|spec| {
            let mut entry = entry_from_file(&dir.join(file_name_for(spec)));
            entry.color = Some(spec.color.clone());
            entry
        })
        .collect();

    let mut custom: Vec<StickerEntry> = std::fs::read_dir(&dir)
        .map_err(|e| format!("failed to read sticker dir: {}", e))?
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_file()
                && extension_of(path).is_some_and(|ext| IMAGE_EXTENSIONS.contains(&ext.as_str()))
                && path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("custom-"))
        })
        .map(|path| entry_from_file(&path))
        .collect();
    custom.sort_by(|a, b| a.name.cmp(&b.name));
    entries.extend(custom);

    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(shape: &str) -> StickerSpec {
        StickerSpec {
            shape: shape.to_string(),
            color: "#ff0000".to_string(),
            accent: None,
            size: 64,
        }
    }

    trait WithSize {
        fn with_size(self, size: u32) -> Self;
    }

    impl WithSize for StickerSpec {
        fn with_size(mut self, size: u32) -> Self {
            self.size = size;
            self
        }
    }

    #[test]
    fn renders_every_supported_shape() {
        for shape in supported_shapes() {
            let bytes = render_png(&spec(shape)).expect("shape should render");
            let image = image::load_from_memory(&bytes).expect("should decode PNG");
            assert_eq!(image.width(), 64);
            assert_eq!(image.height(), 64);
        }
    }

    #[test]
    fn sticker_has_transparent_corners_and_opaque_centre() -> Result<(), Box<dyn std::error::Error>>
    {
        let bytes = render_png(&spec("circle")).expect("render");
        let image = image::load_from_memory(&bytes)?.to_rgba8();
        assert_eq!(image.get_pixel(0, 0)[3], 0, "corner must be transparent");
        assert_eq!(image.get_pixel(32, 32)[3], 255, "centre must be opaque");
        Ok(())
    }

    #[test]
    fn unknown_shape_is_rejected() {
        let error = render_png(&spec("banana")).expect_err("unknown shape must fail");
        assert!(error.contains("unknown sticker shape"));
        assert!(error.contains("star"));
    }

    #[test]
    fn file_name_is_deterministic_and_size_clamped() {
        let mut small = spec("star");
        small.size = 4;
        let mut big = spec("star");
        big.size = 99_999;
        assert_eq!(
            file_name_for(&small),
            file_name_for(&spec("star").with_size(64))
        );
        assert!(file_name_for(&small).ends_with("64px.png"));
        assert!(file_name_for(&big).ends_with("2048px.png"));
        assert_eq!(file_name_for(&spec("star")), file_name_for(&spec("star")));
    }

    #[test]
    fn palette_parsing_handles_short_and_prefixed_hex() {
        assert!(parse_hex("#fff").is_some());
        assert!(parse_hex("112233").is_some());
        assert!(parse_hex("nope").is_none());
    }

    #[test]
    fn catalog_covers_every_shape() {
        let specs = builtin_specs();
        assert_eq!(specs.len(), supported_shapes().len());
        assert!(specs.iter().all(|s| s.accent.is_some()));
    }

    #[test]
    fn list_generates_the_builtin_catalog_on_disk() {
        let entries = list().expect("catalog should list");
        let builtins: Vec<_> = entries.iter().filter(|e| e.kind == "builtin").collect();
        assert_eq!(builtins.len(), supported_shapes().len());
        for entry in builtins {
            assert!(
                Path::new(&entry.path).exists(),
                "{} should exist on disk",
                entry.path
            );
            assert!(!entry.name.is_empty());
        }
    }
}
