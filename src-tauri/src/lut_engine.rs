use serde::Serialize;
use std::path::PathBuf;

/// A bundled look, materialised as a `.cube` file in the cache directory.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltinLut {
    pub name: String,
    pub path: String,
}

const LOOKS: &[(&str, &str)] = &[
    ("Warm Gold", "warm"),
    ("Cool Teal", "cool"),
    ("Mono", "mono"),
    ("Faded", "faded"),
];

fn clamp(value: f64) -> f64 {
    value.clamp(0.0, 1.0)
}

/// Apply a named look to one normalized RGB triple.
fn apply_look(look: &str, r: f64, g: f64, b: f64) -> (f64, f64, f64) {
    match look {
        "warm" => (clamp(r * 1.08 + 0.02), clamp(g * 1.01), clamp(b * 0.92)),
        "cool" => (clamp(r * 0.92), clamp(g * 1.01), clamp(b * 1.08 + 0.02)),
        "mono" => {
            let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            (luma, luma, luma)
        }
        "faded" => (
            clamp(0.08 + r * 0.84),
            clamp(0.08 + g * 0.84),
            clamp(0.08 + b * 0.84),
        ),
        _ => (r, g, b),
    }
}

/// Build a 3D `.cube` LUT. Blue varies slowest, which is the format's order.
fn generate_cube(look: &str, size: usize) -> String {
    let mut out = String::new();
    out.push_str(&format!("TITLE \"{}\"\n", look));
    out.push_str(&format!("LUT_3D_SIZE {}\n", size));
    out.push_str("DOMAIN_MIN 0.0 0.0 0.0\nDOMAIN_MAX 1.0 1.0 1.0\n\n");

    let denominator = (size - 1).max(1) as f64;
    for blue in 0..size {
        for green in 0..size {
            for red in 0..size {
                let r = red as f64 / denominator;
                let g = green as f64 / denominator;
                let b = blue as f64 / denominator;
                let (out_r, out_g, out_b) = apply_look(look, r, g, b);
                out.push_str(&format!("{:.6} {:.6} {:.6}\n", out_r, out_g, out_b));
            }
        }
    }
    out
}

fn lut_dir() -> Result<PathBuf, String> {
    crate::media_engine::cache_subdir("luts")
}

/// Ensure the bundled `.cube` files exist and return their paths.
pub fn ensure_builtin_luts() -> Result<Vec<BuiltinLut>, String> {
    let dir = lut_dir()?;
    let mut luts = Vec::with_capacity(LOOKS.len());
    for (name, key) in LOOKS {
        let path = dir.join(format!("{}.cube", key));
        if !path.exists() {
            let content = generate_cube(key, 17);
            std::fs::write(&path, content)
                .map_err(|e| format!("could not write LUT {}: {}", key, e))?;
        }
        luts.push(BuiltinLut {
            name: (*name).to_string(),
            path: path.to_string_lossy().to_string(),
        });
    }
    Ok(luts)
}

#[cfg(test)]
mod tests {
    use super::{apply_look, generate_cube};

    #[test]
    fn cube_has_the_expected_header_and_sample_count() {
        let cube = generate_cube("warm", 3);
        assert!(cube.starts_with("TITLE \"warm\""));
        assert!(cube.contains("LUT_3D_SIZE 3"));
        let samples = cube
            .lines()
            .filter(|line| {
                line.chars()
                    .next()
                    .map(|c| c.is_ascii_digit() || c == '.' || c == '-')
                    .unwrap_or(false)
            })
            .count();
        assert_eq!(samples, 3 * 3 * 3);
    }

    #[test]
    fn identity_look_keeps_the_input() {
        assert_eq!(apply_look("none", 0.2, 0.4, 0.6), (0.2, 0.4, 0.6));
    }

    #[test]
    fn warm_boosts_red_and_cools_blue() {
        let (r, _, b) = apply_look("warm", 0.5, 0.5, 0.5);
        assert!(r > 0.5);
        assert!(b < 0.5);
    }

    #[test]
    fn mono_collapses_to_luma() {
        let (r, g, b) = apply_look("mono", 1.0, 0.0, 0.0);
        assert!((r - g).abs() < 1e-6);
        assert!((g - b).abs() < 1e-6);
        assert!(r > 0.2 && r < 0.3);
    }
}
