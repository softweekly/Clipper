//! DaVinci Resolve template catalog imported by `scripts/ingest_resolve_templates.py`.
//!
//! The ingest script parses Fusion `.setting` files into a JSON catalog of the
//! things Clipper can reproduce: the text node's font/weight/size, the layout
//! hint from the template's category, the bundled preview, and a classified
//! motion intent. This module turns a catalog entry into a HyperFrames
//! composition (one paused GSAP timeline) and carries the matching font bytes
//! so a render never depends on a system font being installed.
//!
//! Fusion's node graph is not executed; the animation kind is inferred from the
//! template name (see the ingest script) and refined by the extracted curve.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;

/// Parsed from the generated catalog, so it is always in sync with the pack.
const CATALOG_JSON: &str = include_str!("../../src/lib/resolveCatalog.json");
/// Family -> weight -> file name, written by the ingest script.
const FONT_MANIFEST_JSON: &str = include_str!("../assets/fonts/manifest.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogFeatures {
    pub background: bool,
    pub shadow: bool,
    pub glow: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogTemplate {
    pub id: String,
    pub label: String,
    pub category: String,
    /// `fade`, `fade_up`, `overshoot`, `typewriter`, `zoom`, `reveal`, …
    pub animation: String,
    pub copy: String,
    pub font: String,
    pub style: String,
    pub weight: u32,
    pub size: f64,
    pub size_pt: f64,
    pub relative_size: f64,
    pub justify: String,
    /// Text fill colour read from the source node's RGB channels, when present.
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub scale: f64,
    #[serde(default)]
    pub curve_points: Vec<Vec<f64>>,
    /// Normalised cubic-bezier segmentation of the source spline (`[x, y]`
    /// points, four per segment). Empty when no curve could be resolved.
    #[serde(default)]
    pub ease_segments: Vec<Vec<Vec<f64>>>,
    pub features: CatalogFeatures,
    #[serde(default)]
    pub preview: Option<String>,
    #[serde(default)]
    pub source: String,
}

/// The catalog is static per build; parse once.
pub fn catalog() -> &'static [CatalogTemplate] {
    static CATALOG: OnceLock<Vec<CatalogTemplate>> = OnceLock::new();
    CATALOG.get_or_init(
        || match serde_json::from_str::<Vec<CatalogTemplate>>(CATALOG_JSON) {
            Ok(entries) => entries,
            Err(error) => {
                eprintln!(
                    "resolve catalog: could not parse the embedded catalog: {}",
                    error
                );
                Vec::new()
            }
        },
    )
}

pub fn find(id: &str) -> Option<&'static CatalogTemplate> {
    catalog().iter().find(|template| template.id == id)
}

/// Distinct category labels, in catalog order.
pub fn categories() -> Vec<String> {
    let mut seen = Vec::new();
    for template in catalog() {
        if !seen.contains(&template.category) {
            seen.push(template.category.clone());
        }
    }
    seen
}

fn font_manifest() -> &'static HashMap<String, HashMap<String, String>> {
    static MANIFEST: OnceLock<HashMap<String, HashMap<String, String>>> = OnceLock::new();
    MANIFEST.get_or_init(|| {
        serde_json::from_str(FONT_MANIFEST_JSON).unwrap_or_else(|error| {
            eprintln!(
                "resolve catalog: could not parse the font manifest: {}",
                error
            );
            HashMap::new()
        })
    })
}

/// Resolve a family/weight to the embedded font file (name + bytes).
pub fn font_asset(family: &str, weight: u32) -> Option<(String, &'static [u8])> {
    let family_entry = font_manifest().get(family)?;
    let name = family_entry
        .get(&weight.to_string())
        .or_else(|| family_entry.get("default"))
        .or_else(|| {
            family_entry
                .iter()
                .find(|(key, _)| key.as_str() != "default")
                .map(|(_, v)| v)
        })?;
    let bytes = font_bytes(name)?;
    Some((name.clone(), bytes))
}

/// Every font the ingest script copied, by file name. `include_bytes!` keeps the
/// render independent of the machine's installed fonts.
fn font_bytes(name: &str) -> Option<&'static [u8]> {
    let bytes: &'static [u8] = match name {
        "Poppins-300.ttf" => &include_bytes!("../assets/fonts/Poppins-300.ttf")[..],
        "Poppins-400.ttf" => &include_bytes!("../assets/fonts/Poppins-400.ttf")[..],
        "Poppins-500.ttf" => &include_bytes!("../assets/fonts/Poppins-500.ttf")[..],
        "Poppins-600.ttf" => &include_bytes!("../assets/fonts/Poppins-600.ttf")[..],
        "Poppins-700.ttf" => &include_bytes!("../assets/fonts/Poppins-700.ttf")[..],
        "Poppins-800.ttf" => &include_bytes!("../assets/fonts/Poppins-800.ttf")[..],
        "Poppins-900.ttf" => &include_bytes!("../assets/fonts/Poppins-900.ttf")[..],
        "Lato-400.ttf" => &include_bytes!("../assets/fonts/Lato-400.ttf")[..],
        "Lato-700.ttf" => &include_bytes!("../assets/fonts/Lato-700.ttf")[..],
        "Roboto-400.ttf" => &include_bytes!("../assets/fonts/Roboto-400.ttf")[..],
        "Monoton-400.ttf" => &include_bytes!("../assets/fonts/Monoton-400.ttf")[..],
        "ChivoMono-400.ttf" => &include_bytes!("../assets/fonts/ChivoMono-400.ttf")[..],
        "ChivoMono-700.ttf" => &include_bytes!("../assets/fonts/ChivoMono-700.ttf")[..],
        "BasementGrotesque-900.otf" => {
            &include_bytes!("../assets/fonts/BasementGrotesque-900.otf")[..]
        }
        _ => return None,
    };
    Some(bytes)
}

/// A built composition plus the font file the renderer must place next to it.
#[derive(Debug, Clone)]
pub struct BuiltCatalog {
    pub html: String,
    /// `(assets/fonts/<name>, bytes)` — written into the render project.
    pub font: Option<(String, Vec<u8>)>,
}

fn html_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

/// Lower thirds, locations and date stamps sit low; titles and quotes sit
/// centre. Derived from the pack's category folders.
pub fn placement(category: &str) -> &'static str {
    let lowered = category.to_lowercase();
    let lower = lowered.contains("lower third")
        || lowered.contains("social media")
        || lowered.contains("location")
        || lowered.contains("time & date");
    if lower {
        "lower"
    } else {
        "center"
    }
}

fn uses_letters(animation: &str) -> bool {
    matches!(animation, "typewriter" | "letter_spin" | "letter_stretch")
}

/// Render `text` as one `<span class="ch">` per character for stagger effects.
fn letter_markup(text: &str) -> String {
    let mut out = String::new();
    for ch in text.chars() {
        if ch == ' ' {
            out.push(' ');
        } else if ch == '\n' {
            out.push_str("<br />");
        } else {
            out.push_str("<span class=\"ch\">");
            out.push_str(&html_escape(&ch.to_string()));
            out.push_str("</span>");
        }
    }
    out
}

fn timeline_body(animation: &str) -> &'static str {
    match animation {
        "fade_down" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, y: -70 }, { autoAlpha: 1, y: 0, duration: 0.7, ease: {{EASE}} }, 0);"#
        }
        "fade_up" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, y: 70 }, { autoAlpha: 1, y: 0, duration: 0.7, ease: {{EASE}} }, 0);"#
        }
        "fade_left" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, x: -90 }, { autoAlpha: 1, x: 0, duration: 0.7, ease: {{EASE}} }, 0);"#
        }
        "fade_right" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, x: 90 }, { autoAlpha: 1, x: 0, duration: 0.7, ease: {{EASE}} }, 0);"#
        }
        "overshoot" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, y: 60, scale: 0.82 }, { autoAlpha: 1, y: 0, scale: 1, duration: 0.7, ease: {{EASE}} }, 0);"#
        }
        "zoom" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, scale: 0.55 }, { autoAlpha: 1, scale: 1, duration: 0.65, ease: {{EASE}} }, 0);"#
        }
        "rotate" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, rotation: -14 }, { autoAlpha: 1, rotation: 0, duration: 0.65, ease: {{EASE}} }, 0);"#
        }
        "roll" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, y: 130, rotation: 9 }, { autoAlpha: 1, y: 0, rotation: 0, duration: 0.75, ease: {{EASE}} }, 0);"#
        }
        "flip" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, rotationY: -90, transformPerspective: 900 }, { autoAlpha: 1, rotationY: 0, duration: 0.7, ease: {{EASE}} }, 0);"#
        }
        "focus" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0, filter: "blur(14px)" }, { autoAlpha: 1, filter: "blur(0px)", duration: 0.75, ease: {{EASE}} }, 0);"#
        }
        "wiggle" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.4, ease: "power2.out" }, 0);
    tl.to('#wrap', { rotation: 1.6, duration: 0.12, yoyo: true, repeat: 5, ease: "sine.inOut" }, 0.3);
    tl.to('#wrap', { rotation: 0, duration: 0.12, ease: "sine.inOut" }, 1.02);"#
        }
        "flicker" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.04 }, 0);
    tl.to('#wrap', { autoAlpha: 0.2, duration: 0.04 }, 0.16);
    tl.to('#wrap', { autoAlpha: 1, duration: 0.04 }, 0.26);
    tl.to('#wrap', { autoAlpha: 0.35, duration: 0.04 }, 0.4);
    tl.to('#wrap', { autoAlpha: 1, duration: 0.04 }, 0.52);
    tl.to('#wrap', { autoAlpha: 0.15, duration: 0.03 }, 0.66);
    tl.to('#wrap', { autoAlpha: 1, duration: 0.05 }, 0.78);"#
        }
        "slide_offscreen" => {
            r#"tl.fromTo('#wrap', { xPercent: -130, autoAlpha: 0 }, { xPercent: 0, autoAlpha: 1, duration: 0.75, ease: {{EASE}} }, 0);"#
        }
        "reveal" => {
            r#"tl.fromTo('#wrap', { autoAlpha: 1, clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", duration: 0.85, ease: {{EASE}} }, 0);"#
        }
        "typewriter" => {
            r#"tl.fromTo('#wrap .ch', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.02, stagger: {{stagger}}, ease: "none" }, 0);"#
        }
        "letter_spin" => {
            r#"tl.fromTo('#wrap .ch', { autoAlpha: 0, rotationY: -90 }, { autoAlpha: 1, rotationY: 0, duration: 0.32, stagger: {{stagger}}, ease: "power2.out" }, 0);"#
        }
        "letter_stretch" => {
            r#"tl.fromTo('#wrap .ch', { autoAlpha: 0, scaleX: 0 }, { autoAlpha: 1, scaleX: 1, duration: 0.28, stagger: {{stagger}}, ease: "power2.out" }, 0);"#
        }
        // "fade" and anything unrecognised.
        _ => {
            r#"tl.fromTo('#wrap', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.6, ease: {{EASE}} }, 0);"#
        }
    }
}

/// Whether this animation class drives a single movement tween that can take a
/// curve-derived ease. Stagger and step animations keep their own timing.
fn uses_curve_ease(animation: &str) -> bool {
    !matches!(
        animation,
        "typewriter" | "letter_spin" | "letter_stretch" | "flicker" | "wiggle"
    )
}

/// The ease used when no Fusion curve was resolved for a template.
fn default_ease(animation: &str) -> &'static str {
    match animation {
        "overshoot" => "back.out(2.2)",
        "reveal" => "power3.inOut",
        "slide_offscreen" => "power4.out",
        "focus" => "power2.out",
        "typewriter" => "none",
        "letter_spin" | "letter_stretch" => "power2.out",
        _ => "power3.out",
    }
}

/// A JS ease factory: evaluates a normalised cubic-bezier easing curve that was
/// derived from the original Fusion spline. Bisects on x for the given progress.
const EASE_FACTORY_JS: &str = r#"function __makeEase(segs){return function(p){if(p<=0)return 0;if(p>=1)return 1;var seg=segs[segs.length-1];for(var i=0;i<segs.length;i++){if(p<=segs[i][3][0]+1e-9){seg=segs[i];break;}}var x0=seg[0][0],y0=seg[0][1],c1=seg[1],c2=seg[2],x3=seg[3][0],y3=seg[3][1];var lo=0,hi=1,t=0.5;for(var k=0;k<24;k++){t=(lo+hi)/2;var mt=1-t;var x=mt*mt*mt*x0+3*mt*mt*t*c1[0]+3*mt*t*t*c2[0]+t*t*t*x3;if(x<p)lo=t;else hi=t;}var m=1-t;return m*m*m*y0+3*m*m*t*c1[1]+3*m*t*t*c2[1]+t*t*t*y3;};}"#;

/// Build the composition HTML and the font asset a renderer must place beside it.
#[allow(clippy::too_many_arguments)]
pub fn build(
    id: &str,
    text: Option<&str>,
    accent: Option<&str>,
    text_color: Option<&str>,
    with_background: Option<bool>,
    duration: f64,
    width: u32,
    height: u32,
    backdrop: &str,
) -> Result<BuiltCatalog, String> {
    let template = find(id).ok_or_else(|| format!("unknown Resolve template '{}'", id))?;

    let duration = if duration.is_finite() && duration >= 0.5 {
        duration.min(30.0)
    } else {
        4.0
    };
    let width = width.clamp(16, 4096);
    let height = height.clamp(16, 4096);
    let backdrop = sanitize_hex(backdrop, "#00ff00");

    let copy = text
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(&template.copy);
    // White keeps the bar clear of the green key backdrop (#22c55e sits inside
    // the 0.3 chroma-key threshold and would be erased with the background).
    let accent = sanitize_hex(accent.unwrap_or("#ffffff"), "#ffffff");
    // Fall back to the colour the source template actually used, but never emit
    // a fill that the chroma key would erase along with the backdrop.
    let requested_text = text_color
        .map(str::to_string)
        .or_else(|| template.color.clone())
        .unwrap_or_else(|| "#ffffff".to_string());
    let text_color = if too_close_to_key(&requested_text, &backdrop) {
        "#ffffff".to_string()
    } else {
        sanitize_hex(&requested_text, "#ffffff")
    };
    let show_bar = with_background.unwrap_or(template.features.background);

    // Fusion's `Size` is relative to frame height; scale with the render height
    // so 720p and 4K look the same.
    let font_px = (template.size_pt * (height as f64) / 1080.0).clamp(8.0, 500.0);
    let family = template.font.replace('\'', "");
    let weight = template.weight;
    let animation = template.animation.as_str();
    let place = placement(&template.category);

    let font = font_asset(&template.font, template.weight);
    let font_face = match &font {
        Some((name, _)) => format!(
            "@font-face {{ font-family: '{family}'; src: url('assets/fonts/{name}'); font-weight: {weight}; font-style: normal; font-display: block; }}",
            family = family,
            name = name,
            weight = weight
        ),
        None => String::new(),
    };

    let text_inner = if uses_letters(animation) {
        letter_markup(copy)
    } else {
        html_escape(copy)
    };

    // Layout: a bar behind a lower third, or bare centred text.
    let (scene_css, wrap_css) = match place {
        "lower" if show_bar => (
            "align-items: flex-end; justify-content: flex-start; padding: 0 8% 13% 8%;",
            "display: flex; align-items: stretch; gap: 0;",
        ),
        "lower" => (
            "align-items: flex-end; justify-content: flex-start; padding: 0 8% 13% 8%;",
            "display: flex; align-items: center;",
        ),
        _ => (
            "align-items: center; justify-content: center; padding: 0 8%;",
            "display: flex; align-items: center; justify-content: center; text-align: center;",
        ),
    };

    let bar = if show_bar && place == "lower" {
        "<div id=\"bar\"></div><div id=\"pad\"></div>".to_string()
    } else {
        String::new()
    };

    let bar_css = if show_bar && place == "lower" {
        format!(
            "#bar {{ width: 10px; min-height: {h}px; background: {accent}; border-radius: 6px; transform-origin: bottom center; }}\n      #pad {{ width: 22px; }}",
            h = (font_px * 1.6).round(),
            accent = accent
        )
    } else {
        String::new()
    };

    let stagger = if uses_letters(animation) {
        let chars = copy.chars().count().max(1) as f64;
        // Finish the stagger within ~45% of the clip.
        let window = (duration * 0.45).max(0.4);
        format!("{:.4}", (window / chars).clamp(0.015, 0.08))
    } else {
        "0.03".to_string()
    };

    let shadow = if template.features.shadow {
        "text-shadow: 0 2px 10px rgba(0,0,0,0.65);".to_string()
    } else {
        String::new()
    };
    let glow = if template.features.glow {
        format!("filter: drop-shadow(0 0 18px {});", accent)
    } else {
        String::new()
    };

    // A Fusion spline, when resolved, overrides the per-class default ease for
    // the primary movement tween so the motion matches the original template.
    let has_ease = uses_curve_ease(animation) && !template.ease_segments.is_empty();
    let (ease_setup, ease_expr) = if has_ease {
        let json =
            serde_json::to_string(&template.ease_segments).unwrap_or_else(|_| "[]".to_string());
        (
            format!(
                "{}\n      const __ease = __makeEase({});",
                EASE_FACTORY_JS, json
            ),
            "__ease".to_string(),
        )
    } else {
        (String::new(), format!("\"{}\"", default_ease(animation)))
    };

    let body = timeline_body(animation)
        .replace("{{stagger}}", &stagger)
        .replace("{{EASE}}", &ease_expr);
    let align = match template.justify.as_str() {
        "left" => "left",
        "right" => "right",
        _ => "center",
    };

    let html = format!(
        r##"<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width={width}, height={height}" />
    <script>{{{{gsap_source}}}}</script>
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      {font_face}
      html, body {{ width: {width}px; height: {height}px; overflow: hidden; background: transparent; }}
      #root {{ position: relative; width: {width}px; height: {height}px; overflow: hidden;
              font-family: '{family}', "Segoe UI", Inter, system-ui, sans-serif; }}
      #backdrop {{ position: absolute; inset: 0; background: {backdrop}; }}
      #scene {{ position: absolute; inset: 0; display: flex; {scene_css} }}
      #wrap {{ {wrap_css} }}
      #text {{ color: {text_color}; font-size: {font_px}px; font-weight: {weight};
              line-height: 1.08; text-align: {align}; letter-spacing: -0.01em; {shadow} {glow} }}
      #text .ch {{ display: inline-block; }}
      {bar_css}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="clipper-resolve-{id}" data-start="0"
         data-duration="{duration:.3}" data-width="{width}" data-height="{height}">
      <div id="backdrop" class="clip" data-start="0" data-duration="{duration:.3}" data-track-index="0"></div>
      <div id="scene" class="clip" data-start="0" data-duration="{duration:.3}" data-track-index="1">
        <div id="wrap">{bar}<div id="text">{text_inner}</div></div>
      </div>
    </div>
    <script>
      {ease_setup}
      const tl = gsap.timeline({{ paused: true }});
      window.__timelines["clipper-resolve-{id}"] = tl;
      {body}
      {bar_in}
      tl.to('#wrap', {{ autoAlpha: 0, duration: 0.35, ease: "power2.in" }}, Math.max(0.5, {duration:.3} - 0.5));
      {bar_out}
      tl.seek(0);
    </script>
  </body>
</html>
"##,
        width = width,
        height = height,
        font_face = font_face,
        backdrop = backdrop,
        family = family,
        weight = weight,
        font_px = font_px.round(),
        text_color = text_color,
        scene_css = scene_css,
        wrap_css = wrap_css,
        align = align,
        shadow = shadow,
        glow = glow,
        bar_css = bar_css,
        bar = bar,
        text_inner = text_inner,
        body = body,
        ease_setup = ease_setup,
        duration = duration,
        id = id,
        bar_in = if show_bar && place == "lower" {
            r#"tl.fromTo('#bar', { scaleY: 0 }, { scaleY: 1, duration: 0.45, ease: "power3.out" }, 0);"#
        } else {
            ""
        },
        bar_out = if show_bar && place == "lower" {
            format!(
                "tl.to(\"#bar\", {{ scaleY: 0, duration: 0.3, ease: \"power2.in\" }}, Math.max(0.5, {:.3} - 0.5));",
                duration
            )
        } else {
            String::new()
        },
    );

    let html = html.replace("{{gsap_source}}", crate::hyperframes::gsap_source());

    Ok(BuiltCatalog {
        html,
        font: font.map(|(name, bytes)| (format!("fonts/{}", name), bytes.to_vec())),
    })
}

fn sanitize_hex(value: &str, fallback: &str) -> String {
    let trimmed = value.trim();
    let valid = trimmed.starts_with('#')
        && matches!(trimmed.len(), 4 | 7)
        && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit());
    if valid {
        trimmed.to_string()
    } else {
        fallback.to_string()
    }
}

/// Parse `#rgb` or `#rrggbb` into 0..=255 triples.
fn hex_rgb(value: &str) -> Option<(i32, i32, i32)> {
    let hex = value.trim().trim_start_matches('#');
    let expand = |c: char| -> Option<i32> { c.to_digit(16).map(|d| d as i32) };
    match hex.len() {
        3 => {
            let mut channels = [0i32; 3];
            for (index, (_, ch)) in hex.char_indices().enumerate() {
                let digit = expand(ch)?;
                channels[index] = digit * 17;
            }
            Some((channels[0], channels[1], channels[2]))
        }
        6 => {
            let mut channels = [0i32; 3];
            for (index, pair) in hex.as_bytes().chunks(2).enumerate() {
                let text = std::str::from_utf8(pair).ok()?;
                channels[index] = i32::from_str_radix(text, 16).ok()?;
            }
            Some((channels[0], channels[1], channels[2]))
        }
        _ => None,
    }
}

/// True when `colour` would be swallowed by the chroma key against `backdrop`.
///
/// Mirrors the frontend key (0.3 similarity) closely enough to catch the case
/// that matters: a fill that renders invisibly after keying.
fn too_close_to_key(colour: &str, backdrop: &str) -> bool {
    let (Some((r1, g1, b1)), Some((r2, g2, b2))) = (hex_rgb(colour), hex_rgb(backdrop)) else {
        return false;
    };
    let dr = f64::from(r1 - r2);
    let dg = f64::from(g1 - g2);
    let db = f64::from(b1 - b2);
    let distance = (dr * dr + dg * dg + db * db).sqrt() / ((255.0_f64 * 255.0 * 3.0).sqrt());
    distance < 0.3
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_is_populated_and_ids_are_unique() {
        let entries = catalog();
        assert!(
            entries.len() > 100,
            "expected the imported catalog, got {}",
            entries.len()
        );
        let mut ids: Vec<&str> = entries.iter().map(|t| t.id.as_str()).collect();
        ids.sort_unstable();
        let unique = ids.len();
        ids.dedup();
        assert_eq!(ids.len(), unique, "duplicate catalog ids");
        assert!(!categories().is_empty());
    }

    #[test]
    fn every_entry_builds_a_valid_composition() {
        for template in catalog() {
            let built = build(
                &template.id,
                None,
                None,
                None,
                None,
                4.0,
                1920,
                1080,
                "#00ff00",
            )
            .unwrap_or_else(|error| panic!("{} failed: {}", template.id, error));

            assert!(
                built.html.contains(&format!(
                    "data-composition-id=\"clipper-resolve-{}\"",
                    template.id
                )),
                "{}",
                template.id
            );
            assert!(
                built.html.contains("window.__timelines["),
                "{}",
                template.id
            );
            assert!(
                !built.html.contains("{{"),
                "{} left a placeholder",
                template.id
            );
            // The font must be embedded so the render is machine-independent.
            assert!(
                built.html.contains("@font-face"),
                "{} has no embedded font",
                template.id
            );
            assert!(built.font.is_some(), "{} has no font asset", template.id);
        }
    }

    #[test]
    fn text_and_colours_are_escaped_and_validated() {
        // A lower third always draws the accent bar, so the fallback colour is
        // observable in the generated CSS.
        let lower = find("04-lower-third-01")
            .unwrap_or_else(|| panic!("expected the imported lower-third template"));
        assert!(lower.features.background, "fixture should have a bar");

        let built = build(
            &lower.id,
            Some("<script>alert(1)</script>"),
            Some("javascript:evil"),
            Some("#ff0000"),
            Some(true),
            3.0,
            1280,
            720,
            "#00ff00",
        )
        .unwrap_or_else(|error| panic!("{} failed: {}", lower.id, error));

        assert!(!built.html.contains("<script>alert(1)</script>"));
        assert!(built.html.contains("&lt;script&gt;"));
        // Invalid accent falls back to a keyable white bar; the valid text colour
        // is kept.
        assert!(
            built.html.contains("background: #ffffff"),
            "accent should fall back to white"
        );
        assert!(built.html.contains("#ff0000"));
    }

    #[test]
    fn letters_are_split_only_for_stagger_animations() {
        assert!(uses_letters("typewriter"));
        assert!(uses_letters("letter_spin"));
        assert!(!uses_letters("fade"));
        assert!(letter_markup("Hi there").contains("<span class=\"ch\">H</span>"));
    }

    #[test]
    fn resolved_curves_drive_a_custom_ease() {
        // `exclusion` has a resolved Fusion spline and a single movement tween.
        let template = find("exclusion").unwrap_or_else(|| panic!("expected 'exclusion'"));
        assert!(
            !template.ease_segments.is_empty(),
            "fixture needs an ease curve"
        );
        assert!(uses_curve_ease(&template.animation));

        let built = build(
            &template.id,
            None,
            None,
            None,
            None,
            4.0,
            1920,
            1080,
            "#00ff00",
        )
        .unwrap_or_else(|error| panic!("{} failed: {}", template.id, error));

        assert!(built.html.contains("__makeEase"), "ease factory missing");
        assert!(
            built.html.contains("const __ease = __makeEase("),
            "ease not bound"
        );
        // The movement tween consumes the curve, not a named GSAP ease.
        assert!(built.html.contains("ease: __ease"), "curve not applied");
        assert!(!built.html.contains("{{EASE}}"), "marker left unresolved");
    }

    #[test]
    fn stagger_animations_ignore_the_curve_ease() {
        // Letter animations keep their own per-character timing.
        assert!(!uses_curve_ease("typewriter"));
        assert!(!uses_curve_ease("letter_spin"));

        let template =
            find("09-letter-by-letter").unwrap_or_else(|| panic!("expected '09-letter-by-letter'"));
        let built = build(
            &template.id,
            None,
            None,
            None,
            None,
            4.0,
            1280,
            720,
            "#00ff00",
        )
        .unwrap_or_else(|error| panic!("{} failed: {}", template.id, error));

        assert!(
            !built.html.contains("const __ease"),
            "stagger must not bind __ease"
        );
        assert!(!built.html.contains("{{EASE}}"), "marker left unresolved");
    }

    #[test]
    fn templates_without_a_curve_use_the_class_default_ease() {
        // A template with no resolved spline still renders a named GSAP ease.
        let without = catalog()
            .iter()
            .find(|t| t.ease_segments.is_empty() && uses_curve_ease(&t.animation))
            .unwrap_or_else(|| panic!("expected a curve-less movement template"));

        let built = build(
            &without.id,
            None,
            None,
            None,
            None,
            4.0,
            1280,
            720,
            "#00ff00",
        )
        .unwrap_or_else(|error| panic!("{} failed: {}", without.id, error));

        assert!(
            !built.html.contains("const __ease"),
            "no curve, no custom ease"
        );
        assert!(
            built
                .html
                .contains(&format!("ease: \"{}\"", default_ease(&without.animation))),
            "{} should fall back to its class default",
            without.id
        );
    }

    #[test]
    fn ease_factory_is_well_formed_js() {
        assert!(EASE_FACTORY_JS.contains("function __makeEase(segs)"));
        assert!(EASE_FACTORY_JS.contains("return function(p)"));
        assert!(EASE_FACTORY_JS.ends_with('}'));
    }

    #[test]
    fn hex_colours_parse_in_both_forms() {
        assert_eq!(hex_rgb("#fff"), Some((255, 255, 255)));
        assert_eq!(hex_rgb("#000000"), Some((0, 0, 0)));
        assert_eq!(hex_rgb("#d21900"), Some((210, 25, 0)));
        assert_eq!(hex_rgb("nope"), None);
    }

    #[test]
    fn fills_that_the_key_would_erase_are_detected() {
        // The accent-bar bug: mid-green vanished against a green key.
        assert!(too_close_to_key("#22c55e", "#00ff00"));
        assert!(too_close_to_key("#00ff00", "#00ff00"));
        // White and red survive the key.
        assert!(!too_close_to_key("#ffffff", "#00ff00"));
        assert!(!too_close_to_key("#d21900", "#00ff00"));
    }

    #[test]
    fn source_text_colour_is_used_but_never_keyed_away() {
        // `10-outline` uses a red fill from its RGB channels.
        let outline = find("10-outline").unwrap_or_else(|| panic!("expected '10-outline'"));
        assert_eq!(outline.color.as_deref(), Some("#d21900"));

        let built = build(
            &outline.id,
            None,
            None,
            None,
            None,
            4.0,
            1280,
            720,
            "#00ff00",
        )
        .unwrap_or_else(|error| panic!("{} failed: {}", outline.id, error));
        assert!(
            built.html.contains("#d21900"),
            "source colour should be kept"
        );

        // A green fill on a green backdrop would be invisible, so it becomes white.
        let built = build(
            &outline.id,
            None,
            None,
            Some("#22c55e"),
            None,
            4.0,
            1280,
            720,
            "#00ff00",
        )
        .unwrap_or_else(|error| panic!("{} failed: {}", outline.id, error));
        assert!(
            !built.html.contains("#22c55e"),
            "keyed fill must be replaced"
        );
        assert!(built.html.contains("#ffffff"));
    }

    #[test]
    fn unknown_ids_are_rejected() {
        let error = build("nope", None, None, None, None, 4.0, 1920, 1080, "#00ff00")
            .expect_err("should fail");
        assert!(error.contains("unknown Resolve template"), "{}", error);
    }

    #[test]
    fn lower_thirds_place_low_and_quotes_centre() {
        assert_eq!(placement("04. Lower Thirds"), "lower");
        assert_eq!(placement("07. Quotes"), "center");
    }
}
