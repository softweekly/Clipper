//! Motion graphics rendered by the HyperFrames CLI.
//!
//! HyperFrames renders video from HTML (a paused GSAP timeline per composition),
//! which makes it a good fit for short, motion-driven assets: lower thirds, title
//! cards and stat hits. Clipper keeps owning the edit; this module only produces
//! assets for the timeline.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

pub const HYPERFRAMES_VERSION: &str = "0.8.214";
const GSAP_SOURCE: &str = include_str!("../vendor/gsap.min.js");

pub(crate) fn gsap_source() -> &'static str {
    GSAP_SOURCE
}
const GSAP_MARKER: &str = "data-clipper-gsap";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateVariable {
    pub name: String,
    pub label: String,
    #[serde(default)]
    pub default_value: String,
    /// `text`, `color` or `number`.
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionGraphicTemplate {
    pub id: String,
    pub label: String,
    pub description: String,
    /// `motion` (a title-like graphic) or `overlay` (a full-frame texture).
    pub category: String,
    pub default_duration: f64,
    /// Optional preview thumbnail URL (imported Resolve templates carry one).
    #[serde(default)]
    pub preview: Option<String>,
    /// Backdrop the template is rendered on, and how it should be composited.
    pub default_background: String,
    pub blend_mode: String,
    /// Variables the template accepts (all optional; defaults are used).
    pub variables: Vec<TemplateVariable>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderedGraphic {
    pub path: String,
    pub template_id: String,
    pub width: u32,
    pub height: u32,
    pub duration: f64,
    /// Backdrop the graphic was rendered on (green means it should be keyed).
    pub background: String,
    /// Suggested compositing for the imported clip (normal/screen/multiply).
    pub blend_mode: String,
    /// Media copied next to the composition, by file name (`assets/<name>`).
    pub assets: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HyperframesStatus {
    pub available: bool,
    pub pinned_version: String,
    /// Node version reported by `node --version`, when present.
    pub node: Option<String>,
    /// CLI version reported by the pinned package, when it could be resolved.
    pub cli_version: Option<String>,
    pub reason: Option<String>,
}

fn variable(name: &str, label: &str, default_value: &str, kind: &str) -> TemplateVariable {
    TemplateVariable {
        name: name.to_string(),
        label: label.to_string(),
        default_value: default_value.to_string(),
        kind: kind.to_string(),
    }
}

/// The curated catalog. Deliberately small: each template is a maintained HTML
/// generator here rather than a registry block fetched at runtime.
pub fn templates() -> Vec<MotionGraphicTemplate> {
    let mut list = builtin_templates();
    list.extend(catalog_templates());
    list
}

/// Templates imported from the DaVinci Resolve pack (`resolve:<catalog id>`).
///
/// Kept separate from the hand-authored five so the built-in contract cannot
/// shift when the pack is re-ingested.
fn catalog_templates() -> Vec<MotionGraphicTemplate> {
    crate::resolve_catalog::catalog()
        .iter()
        .map(|entry| MotionGraphicTemplate {
            id: format!("resolve:{}", entry.id),
            // The Resolve category folder doubles as the picker's group label.
            category: entry.category.clone(),
            default_background: "#00ff00".to_string(),
            blend_mode: "normal".to_string(),
            label: entry.label.clone(),
            description: format!("{} · {} · {}", entry.category, entry.animation, entry.font),
            default_duration: 4.0,
            preview: Some(format!("/resolve-previews/{}.png", entry.id)),
            variables: vec![
                variable("text", "Text", &entry.copy, "text"),
                variable("accent", "Accent colour", "#ffffff", "color"),
                variable("text_color", "Text colour", "#ffffff", "color"),
                variable(
                    "background",
                    "Accent bar",
                    if entry.features.background { "1" } else { "0" },
                    "number",
                ),
            ],
        })
        .collect()
}

fn builtin_templates() -> Vec<MotionGraphicTemplate> {
    vec![
        MotionGraphicTemplate {
            id: "lower-third".to_string(),
            category: "motion".to_string(),
            default_background: "#00ff00".to_string(),
            blend_mode: "normal".to_string(),
            label: "Lower Third".to_string(),
            description: "Name and role slide in on an accent bar.".to_string(),
            preview: None,
            default_duration: 4.0,
            variables: vec![
                variable("name", "Name", "Jordan Smith", "text"),
                variable("role", "Role", "Director of Photography", "text"),
                variable("accent", "Accent colour", "#ffffff", "color"),
                variable("text_color", "Text colour", "#ffffff", "color"),
            ],
        },
        MotionGraphicTemplate {
            id: "title-card".to_string(),
            category: "motion".to_string(),
            default_background: "#00ff00".to_string(),
            blend_mode: "normal".to_string(),
            label: "Title Card".to_string(),
            description: "Centred title with a subtitle that fades in after it.".to_string(),
            preview: None,
            default_duration: 4.0,
            variables: vec![
                variable("title", "Title", "Episode 01", "text"),
                variable("subtitle", "Subtitle", "The new camera", "text"),
                variable("accent", "Accent colour", "#ffffff", "color"),
                variable("text_color", "Text colour", "#ffffff", "color"),
            ],
        },
        MotionGraphicTemplate {
            id: "stat-count-up".to_string(),
            category: "motion".to_string(),
            default_background: "#00ff00".to_string(),
            blend_mode: "normal".to_string(),
            label: "Stat Count-Up".to_string(),
            description: "A number counts up to the value with a supporting label.".to_string(),
            preview: None,
            default_duration: 3.5,
            variables: vec![
                variable("value", "Value", "45", "number"),
                variable("suffix", "Suffix", "%", "text"),
                variable("label", "Label", "faster exports", "text"),
                variable("accent", "Accent colour", "#ffffff", "color"),
                variable("text_color", "Text colour", "#ffffff", "color"),
            ],
        },
        MotionGraphicTemplate {
            id: "grain-overlay".to_string(),
            category: "overlay".to_string(),
            default_background: "#000000".to_string(),
            blend_mode: "screen".to_string(),
            label: "Film Grain".to_string(),
            description: "Animated grain texture to lay over footage (screen blend).".to_string(),
            preview: None,
            default_duration: 8.0,
            variables: vec![variable("opacity", "Opacity", "0.35", "number")],
        },
        MotionGraphicTemplate {
            id: "vignette".to_string(),
            category: "overlay".to_string(),
            default_background: "#ffffff".to_string(),
            blend_mode: "multiply".to_string(),
            label: "Vignette".to_string(),
            description: "Soft darkened edges to focus the frame (multiply blend).".to_string(),
            preview: None,
            default_duration: 8.0,
            variables: vec![variable("strength", "Strength", "0.55", "number")],
        },
    ]
}

pub fn find_template(id: &str) -> Option<MotionGraphicTemplate> {
    templates().into_iter().find(|template| template.id == id)
}

/// Replace `{{name}}` placeholders, HTML-escaping the values.
fn fill(template: &str, values: &[(String, String)]) -> String {
    let mut output = template.to_string();
    for (key, value) in values {
        output = output.replace(&format!("{{{{{}}}}}", key), value);
    }
    output
}

fn html_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn css_color(value: &str, fallback: &str) -> String {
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

fn number(value: &str, fallback: f64) -> String {
    value
        .trim()
        .parse::<f64>()
        .map(|parsed| format!("{}", parsed))
        .unwrap_or_else(|_| format!("{}", fallback))
}

fn variable_map(
    template: &MotionGraphicTemplate,
    provided: &std::collections::HashMap<String, String>,
) -> Vec<(String, String)> {
    let mut values: Vec<(String, String)> = Vec::new();
    for variable in &template.variables {
        let raw = provided
            .get(&variable.name)
            .cloned()
            .unwrap_or_else(|| variable.default_value.clone());
        let value = match variable.kind.as_str() {
            "color" => css_color(&raw, &variable.default_value),
            "number" => number(&raw, 0.0),
            _ => html_escape(&raw),
        };
        values.push((variable.name.clone(), value));
    }
    values
}

/// Build the composition HTML for a template.
///
/// Kept pure so the generated markup can be unit-tested without the CLI.
pub fn build_composition(
    template_id: &str,
    variables: &std::collections::HashMap<String, String>,
    duration: f64,
    width: u32,
    height: u32,
    background: &str,
) -> Result<String, String> {
    // Resolve-imported templates are generated from the catalog instead of a
    // hand-written body.
    if let Some(catalog_id) = template_id.strip_prefix("resolve:") {
        let with_background = variables
            .get("background")
            .map(|value| !(value == "0" || value.eq_ignore_ascii_case("false")));
        let built = crate::resolve_catalog::build(
            catalog_id,
            variables.get("text").map(String::as_str),
            variables.get("accent").map(String::as_str),
            variables.get("text_color").map(String::as_str),
            with_background,
            duration,
            width,
            height,
            background,
        )?;
        return Ok(built.html);
    }

    let template = find_template(template_id)
        .ok_or_else(|| format!("unknown motion graphic template '{}'", template_id))?;

    let duration = if duration.is_finite() && duration >= 0.5 {
        duration.min(15.0)
    } else {
        template.default_duration
    };
    let width = width.clamp(16, 4096);
    let height = height.clamp(16, 4096);
    let background = css_color(background, "#00ff00");
    let composition_id = format!("clipper-{}", template_id);

    let mut values = variable_map(&template, variables);
    values.push(("duration".to_string(), format!("{:.3}", duration)));
    values.push(("background".to_string(), background.clone()));
    values.push(("composition_id".to_string(), composition_id.clone()));

    let body = match template_id {
        "lower-third" => LOWER_THIRD_TEMPLATE,
        "title-card" => TITLE_CARD_TEMPLATE,
        "stat-count-up" => STAT_TEMPLATE,
        "grain-overlay" => GRAIN_TEMPLATE,
        "vignette" => VIGNETTE_TEMPLATE,
        other => return Err(format!("no composition for template '{}'", other)),
    };

    let html = fill(COMPOSITION_SHELL, &values);
    let html = html.replace("{{width}}", &width.to_string());
    let html = html.replace("{{height}}", &height.to_string());
    let html = html.replace("{{body}}", &fill(body, &values));

    // Sanity check catches a template that forgot a placeholder. The vendored
    // library is injected afterwards so its contents can never be mistaken for
    // an unresolved placeholder.
    if !html.contains("{{gsap_source}}") {
        return Err("internal error: the composition is missing its script slot".to_string());
    }
    if html.replace("{{gsap_source}}", "").contains("{{") {
        return Err(
            "internal error: an unresolved placeholder was left in the composition".to_string(),
        );
    }
    Ok(html.replace("{{gsap_source}}", GSAP_SOURCE))
}

const COMPOSITION_SHELL: &str = r##"<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width={{width}}, height={{height}}" />
    <script>{{gsap_source}}</script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: {{width}}px; height: {{height}}px; overflow: hidden; }
      #root { position: relative; width: {{width}}px; height: {{height}}px; overflow: hidden;
              font-family: "Segoe UI", Inter, system-ui, sans-serif; }
      #backdrop { position: absolute; inset: 0; background: {{background}}; }
      .stage { position: absolute; inset: 0; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="{{composition_id}}" data-start="0"
         data-duration="{{duration}}" data-width="{{width}}" data-height="{{height}}">
      <div id="backdrop" class="clip" data-start="0" data-duration="{{duration}}" data-track-index="0"></div>
      <div id="scene" class="clip stage" data-start="0" data-duration="{{duration}}" data-track-index="1">
        {{body}}
      </div>
    </div>
    <script>
      const tl = gsap.timeline({ paused: true });
      window.__timelines["{{composition_id}}"] = tl;
      buildTimeline(tl);
      tl.seek(0);
    </script>
  </body>
</html>
"##;

const LOWER_THIRD_TEMPLATE: &str = r##"
<div id="wrap">
  <div id="bar"></div>
  <div id="text">
    <div id="name">{{name}}</div>
    <div id="role">{{role}}</div>
  </div>
</div>
<style>
  #wrap { position: absolute; left: 96px; bottom: 132px; display: flex; align-items: stretch; gap: 0; }
  #bar { width: 10px; background: {{accent}}; border-radius: 6px; transform-origin: bottom center; }
  #text { padding-left: 22px; display: flex; flex-direction: column; justify-content: center; }
  #name { color: {{text_color}}; font-size: 62px; font-weight: 700; line-height: 1.02; }
  #role { color: {{text_color}}; opacity: 0.78; font-size: 30px; font-weight: 500; margin-top: 10px; }
</style>
<script>
  function buildTimeline(tl) {
    const hold = {{duration}};
    tl.fromTo("#bar", { scaleY: 0 }, { scaleY: 1, duration: 0.45, ease: "power3.out" }, 0);
    tl.fromTo("#text", { x: -40, autoAlpha: 0 }, { x: 0, autoAlpha: 1, duration: 0.5, ease: "power3.out" }, 0.12);
    tl.to("#text", { autoAlpha: 0, duration: 0.3, ease: "power2.in" }, Math.max(0.6, hold - 0.45));
    tl.to("#bar", { scaleY: 0, duration: 0.3, ease: "power2.in" }, Math.max(0.6, hold - 0.45));
  }
</script>
"##;

const TITLE_CARD_TEMPLATE: &str = r##"
<div id="center">
  <div id="title">{{title}}</div>
  <div id="subtitle">{{subtitle}}</div>
  <div id="rule"></div>
</div>
<style>
  #center { position: absolute; inset: 0; display: flex; flex-direction: column;
            align-items: center; justify-content: center; text-align: center; padding: 0 120px; }
  #title { color: {{text_color}}; font-size: 104px; font-weight: 800; letter-spacing: -0.02em; }
  #rule { width: 120px; height: 6px; background: {{accent}}; border-radius: 4px; margin: 28px 0; }
  #subtitle { color: {{text_color}}; opacity: 0.8; font-size: 38px; font-weight: 500; }
</style>
<script>
  function buildTimeline(tl) {
    const hold = {{duration}};
    tl.fromTo("#title", { autoAlpha: 0, scale: 0.94 }, { autoAlpha: 1, scale: 1, duration: 0.6, ease: "power3.out" }, 0);
    tl.fromTo("#rule", { scaleX: 0 }, { scaleX: 1, duration: 0.4, ease: "power3.out" }, 0.25);
    tl.fromTo("#subtitle", { autoAlpha: 0, y: 18 }, { autoAlpha: 1, y: 0, duration: 0.45, ease: "power3.out" }, 0.4);
    tl.to("#center", { autoAlpha: 0, duration: 0.35, ease: "power2.in" }, Math.max(0.6, hold - 0.4));
  }
</script>
"##;

const GRAIN_TEMPLATE: &str = r##"
<svg id="grain" width="100%" height="100%" preserveAspectRatio="none">
  <filter id="noise">
    <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="7" />
    <feColorMatrix type="saturate" values="0" />
  </filter>
  <rect width="100%" height="100%" filter="url(#noise)" />
</svg>
<style>
  #grain { position: absolute; inset: -12%; opacity: {{opacity}}; }
</style>
<script>
  function buildTimeline(tl) {
    // Deterministic drift: two fixed offsets, no randomness or clocks.
    tl.fromTo("#grain", { x: 0, y: 0 }, { x: 14, y: -10, duration: {{duration}}, ease: "none" }, 0);
  }
</script>
"##;

const VIGNETTE_TEMPLATE: &str = r##"
<div id="vignette"></div>
<style>
  #vignette {
    position: absolute; inset: 0;
    background: radial-gradient(ellipse at center,
      rgba(255, 255, 255, 0) 38%,
      rgba(0, 0, 0, {{strength}}) 100%);
  }
</style>
<script>
  function buildTimeline(tl) {
    const hold = {{duration}};
    tl.fromTo("#vignette", { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.5, ease: "power2.out" }, 0);
    tl.to("#vignette", { autoAlpha: 1, duration: Math.max(0.1, hold - 0.5) }, 0.5);
  }
</script>
"##;

const STAT_TEMPLATE: &str = r##"
<div id="center">
  <div id="row"><span id="number">0</span><span id="suffix">{{suffix}}</span></div>
  <div id="label">{{label}}</div>
</div>
<style>
  #center { position: absolute; inset: 0; display: flex; flex-direction: column;
            align-items: center; justify-content: center; text-align: center; }
  #row { display: flex; align-items: baseline; color: {{text_color}}; }
  #number { font-size: 190px; font-weight: 800; letter-spacing: -0.03em; color: {{accent}}; }
  #suffix { font-size: 96px; font-weight: 700; margin-left: 8px; }
  #label { color: {{text_color}}; opacity: 0.85; font-size: 40px; font-weight: 500; margin-top: 12px; }
</style>
<script>
  function buildTimeline(tl) {
    const hold = {{duration}};
    const target = {{value}};
    const counter = { value: 0 };
    const el = document.getElementById("number");
    tl.fromTo("#center", { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3, ease: "power2.out" }, 0);
    tl.to(counter, {
      value: target,
      duration: Math.max(0.6, Math.min(1.6, hold - 0.9)),
      ease: "power2.out",
      onUpdate: () => { el.textContent = String(Math.round(counter.value)); },
    }, 0.2);
    tl.fromTo("#label", { autoAlpha: 0, y: 14 }, { autoAlpha: 1, y: 0, duration: 0.4, ease: "power2.out" }, 0.6);
    tl.to("#center", { autoAlpha: 0, duration: 0.3, ease: "power2.in" }, Math.max(0.6, hold - 0.35));
  }
</script>
"##;

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

fn run_npx(args: &[String], cwd: &Path) -> std::io::Result<std::process::Output> {
    // On Windows `npx` is a .cmd shim, which `Command` cannot execute directly.
    #[cfg(target_os = "windows")]
    {
        let mut command = Command::new("cmd");
        command.arg("/C").arg("npx");
        command.args(args).current_dir(cwd);
        command.output()
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut command = Command::new("npx");
        command.args(args).current_dir(cwd);
        command.output()
    }
}

fn cli_args(args: &[&str]) -> Vec<String> {
    let mut all = vec![
        "--yes".to_string(),
        format!("hyperframes@{}", HYPERFRAMES_VERSION),
    ];
    all.extend(args.iter().map(|value| value.to_string()));
    all
}

/// Report whether motion graphics can be rendered here.
pub fn status() -> HyperframesStatus {
    let node = Command::new("node")
        .arg("--version")
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string());

    if node.is_none() {
        return HyperframesStatus {
            available: false,
            pinned_version: HYPERFRAMES_VERSION.to_string(),
            node: None,
            cli_version: None,
            reason: Some("Node.js is not installed or not on PATH".to_string()),
        };
    }

    // Resolving the pinned package proves both network access and the CLI.
    let version = run_npx(&cli_args(&["--version"]), &std::env::temp_dir())
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|value| !value.is_empty());

    HyperframesStatus {
        available: version.is_some(),
        pinned_version: HYPERFRAMES_VERSION.to_string(),
        node,
        cli_version: version.clone(),
        reason: if version.is_some() {
            None
        } else {
            Some(
                "could not run the pinned HyperFrames CLI (needs Node.js and network access the first time)"
                    .to_string(),
            )
        },
    }
}

fn project_dir() -> Result<PathBuf, String> {
    let dir = crate::media_engine::cache_subdir("hyperframes")?.join(format!("render-{}", uuid()));
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("could not create the render folder: {}", e))?;
    Ok(dir)
}

/// Render a motion graphic and return the produced file.
#[allow(clippy::too_many_arguments)]
pub fn render(
    template_id: &str,
    variables: std::collections::HashMap<String, String>,
    duration: f64,
    width: u32,
    height: u32,
    background: Option<&str>,
    quality: &str,
) -> Result<RenderedGraphic, String> {
    if let Some(catalog_id) = template_id.strip_prefix("resolve:") {
        return render_catalog(
            catalog_id, variables, duration, width, height, background, quality,
        );
    }

    let template = find_template(template_id)
        .ok_or_else(|| format!("unknown motion graphic template '{}'", template_id))?;

    // Overlays pick their own backdrop (black for grain, white for a vignette);
    // motion graphics default to green so they stay keyable.
    let background = background
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(&template.default_background)
        .to_string();

    let html = build_composition(
        template_id,
        &variables,
        duration,
        width,
        height,
        &background,
    )?;
    let effective_duration = if duration.is_finite() && duration >= 0.5 {
        duration.min(15.0)
    } else {
        template.default_duration
    };

    render_html(
        html,
        template_id,
        "graphic.mp4",
        effective_duration,
        width,
        height,
        background,
        template.blend_mode,
        quality,
        &[],
        &[],
    )
}

/// Render one Resolve-imported template, placing its embedded font next to the
/// composition so the CLI can serve it.
#[allow(clippy::too_many_arguments)]
fn render_catalog(
    id: &str,
    variables: std::collections::HashMap<String, String>,
    duration: f64,
    width: u32,
    height: u32,
    background: Option<&str>,
    quality: &str,
) -> Result<RenderedGraphic, String> {
    let background = background
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("#00ff00")
        .to_string();
    let with_background = variables
        .get("background")
        .map(|value| !(value == "0" || value.eq_ignore_ascii_case("false")));

    let built = crate::resolve_catalog::build(
        id,
        variables.get("text").map(String::as_str),
        variables.get("accent").map(String::as_str),
        variables.get("text_color").map(String::as_str),
        with_background,
        duration,
        width,
        height,
        &background,
    )?;

    let effective_duration = if duration.is_finite() && duration >= 0.5 {
        duration.min(30.0)
    } else {
        4.0
    };

    let extra_files: Vec<(String, Vec<u8>)> = built
        .font
        .map(|(name, bytes)| vec![(format!("assets/{}", name), bytes)])
        .unwrap_or_default();

    render_html(
        built.html,
        id,
        "graphic.mp4",
        effective_duration,
        width,
        height,
        background,
        "normal".to_string(),
        quality,
        &[],
        &extra_files,
    )
}

/// Write a composition into a throwaway project and render it with the CLI.
///
/// Shared by the template renderer and the caption renderer.
#[allow(clippy::too_many_arguments)]
fn render_html(
    html: String,
    label: &str,
    output_name: &str,
    duration: f64,
    width: u32,
    height: u32,
    background: String,
    blend_mode: String,
    quality: &str,
    assets: &[String],
    extra_files: &[(String, Vec<u8>)],
) -> Result<RenderedGraphic, String> {
    let project = project_dir()?;
    let copied_assets = copy_assets(&project, assets)?;

    // In-memory assets (embedded fonts) written at their project-relative path.
    for (relative, bytes) in extra_files {
        let target = project.join(relative);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("could not create {}: {}", parent.display(), e))?;
        }
        std::fs::write(&target, bytes)
            .map_err(|e| format!("could not write {}: {}", relative, e))?;
    }

    std::fs::write(project.join("index.html"), html)
        .map_err(|e| format!("could not write the composition: {}", e))?;
    std::fs::write(
        project.join("hyperframes.json"),
        r#"{
  "registry": "https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry",
  "paths": { "blocks": "compositions", "components": "compositions/components", "assets": "assets" }
}"#,
    )
    .map_err(|e| format!("could not write the project manifest: {}", e))?;

    let quality = if quality == "high" { "high" } else { "draft" };
    let output = project.join(output_name);
    let args = cli_args(&[
        "render",
        "--quality",
        quality,
        "--output",
        output.to_str().ok_or("invalid output path")?,
    ]);

    let result = run_npx(&args, &project)
        .map_err(|e| format!("could not run the HyperFrames CLI: {}", e))?;

    if !result.status.success() || !output.exists() {
        let stderr = String::from_utf8_lossy(&result.stderr);
        let stdout = String::from_utf8_lossy(&result.stdout);
        let detail = format!("{}{}", stdout, stderr);
        let detail = detail.trim();
        let detail = detail.chars().take(600).collect::<String>();
        return Err(format!(
            "HyperFrames could not render {}. {}",
            label,
            if detail.is_empty() {
                "No output was produced.".to_string()
            } else {
                detail
            }
        ));
    }

    Ok(RenderedGraphic {
        path: output.to_string_lossy().to_string(),
        template_id: label.to_string(),
        width: width.clamp(16, 4096),
        height: height.clamp(16, 4096),
        duration,
        background,
        blend_mode,
        assets: copied_assets,
    })
}

fn uuid() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

// ---------------------------------------------------------------------------
// Custom compositions
// ---------------------------------------------------------------------------

/// Guard rail: the composition is one self-contained HTML file.
const MAX_COMPOSITION_BYTES: usize = 400 * 1024;
/// Guard rail: media referenced by a composition.
const MAX_COMPOSITION_ASSETS: usize = 40;

/// Check that `html` is a composition the framework can actually drive.
pub fn validate_composition(html: &str) -> Result<(), String> {
    let trimmed = html.trim();
    if trimmed.is_empty() {
        return Err("the composition HTML is empty".to_string());
    }
    if trimmed.len() > MAX_COMPOSITION_BYTES {
        return Err(format!(
            "the composition HTML is too large ({} KB); keep it under {} KB",
            trimmed.len() / 1024,
            MAX_COMPOSITION_BYTES / 1024
        ));
    }
    for (needle, hint) in [
        (
            "data-composition-id",
            "a root element carrying data-composition-id",
        ),
        (
            "window.__timelines",
            "a paused timeline stored in window.__timelines[\"<id>\"]",
        ),
        ("<script", "an inline <script> that builds the timeline"),
    ] {
        if !trimmed.contains(needle) {
            return Err(format!(
                "the composition is missing {}. HyperFrames needs {}.",
                needle, hint
            ));
        }
    }
    Ok(())
}

/// Copy media into `<project>/assets` so the served composition can read it.
///
/// The CLI serves the project over http, so `file://` references are blocked;
/// assets must live next to the HTML and be referenced as `assets/<name>`.
fn copy_assets(project: &Path, assets: &[String]) -> Result<Vec<String>, String> {
    if assets.is_empty() {
        return Ok(Vec::new());
    }
    if assets.len() > MAX_COMPOSITION_ASSETS {
        return Err(format!(
            "too many assets ({}); a composition can reference at most {}",
            assets.len(),
            MAX_COMPOSITION_ASSETS
        ));
    }

    let dir = project.join("assets");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("could not create the assets folder: {}", e))?;

    let mut copied: Vec<String> = Vec::new();
    for asset in assets {
        let source = Path::new(asset.trim());
        if !source.is_file() {
            return Err(format!("the asset '{}' does not exist", asset));
        }
        let raw = source
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("")
            .trim();
        if raw.is_empty() {
            return Err(format!("'{}' has no usable file name", asset));
        }
        let safe: String = raw
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let safe = safe.trim().to_string();

        // Never overwrite a file that was already copied for this composition.
        let mut name = safe.clone();
        let mut counter = 1;
        while copied.iter().any(|existing| existing == &name) {
            let (stem, extension) = match safe.rsplit_once('.') {
                Some((stem, extension)) => (stem.to_string(), format!(".{}", extension)),
                None => (safe.clone(), String::new()),
            };
            name = format!("{}-{}{}", stem, counter, extension);
            counter += 1;
        }

        std::fs::copy(source, dir.join(&name))
            .map_err(|e| format!("could not copy '{}': {}", asset, e))?;
        copied.push(name);
    }

    Ok(copied)
}

/// Inline the vendored GSAP runtime so authored compositions need no network.
///
/// Skipped when the markup already brings a runtime (vendored file name or a CDN
/// URL), so a composition never loads GSAP twice.
fn inline_gsap(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    // Already carries a runtime: ours (marker), the vendored file, or a CDN copy.
    if lower.contains(GSAP_MARKER)
        || lower.contains("gsap.min.js")
        || lower.contains("cdn.jsdelivr.net")
        || lower.contains("unpkg.com")
    {
        return html.to_string();
    }

    let tag = format!(
        "<script {}>{}</script>
",
        GSAP_MARKER, GSAP_SOURCE
    );
    if let Some(index) = lower.find("</head>") {
        return format!("{}{}{}", &html[..index], tag, &html[index..]);
    }
    if let Some(index) = lower.find("<script") {
        return format!("{}{}{}", &html[..index], tag, &html[index..]);
    }
    format!("{}{}", tag, html)
}

/// Render a whole composition authored outside the template catalog.
///
/// The HTML is self-contained (text, SVG, canvas, CSS animation); media it needs
/// must be listed in `assets` and referenced as `assets/<name>`. This runs
/// locally-authored HTML, so the caller is responsible for what it passes.
#[allow(clippy::too_many_arguments)]
pub fn render_composition(
    html: &str,
    assets: &[String],
    duration: f64,
    width: u32,
    height: u32,
    quality: &str,
) -> Result<RenderedGraphic, String> {
    validate_composition(html)?;

    let duration = if duration.is_finite() && duration >= 1.0 {
        duration.min(600.0)
    } else {
        10.0
    };

    let html = inline_gsap(html);

    render_html(
        html,
        "composition",
        "composition.mp4",
        duration,
        width,
        height,
        // The composition paints its own backdrop; nothing to blend or key.
        String::new(),
        "normal".to_string(),
        quality,
        assets,
        &[],
    )
}

// ---------------------------------------------------------------------------
// Styled captions
// ---------------------------------------------------------------------------

/// A single timed caption line, in seconds.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptionCue {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

/// Guard rail: a composition is one HTML file with one clip per line.
const MAX_CAPTION_CUES: usize = 400;

fn caption_alignment(position: &str) -> &'static str {
    match position {
        "top" => "flex-start",
        "center" => "center",
        _ => "flex-end",
    }
}

/// Build a caption composition: one clip per line, absolutely timed.
///
/// Kept pure so timings, escaping and layout can be unit-tested without the CLI.
pub fn build_captions_composition(
    cues: &[CaptionCue],
    duration: f64,
    width: u32,
    height: u32,
    background: &str,
    position: &str,
    font_size: u32,
) -> Result<String, String> {
    let width = width.clamp(16, 4096);
    let height = height.clamp(16, 4096);
    let background = css_color(background, "#000000");
    let requested_duration = if duration.is_finite() && duration >= 1.0 {
        duration.min(600.0)
    } else {
        0.0
    };

    // Normalise the cues: drop empty/short lines and clamp them into the range.
    let mut prepared: Vec<(f64, f64, String)> = Vec::new();
    for cue in cues.iter().take(MAX_CAPTION_CUES) {
        let text = cue.text.trim();
        if text.is_empty() {
            continue;
        }
        let start = cue.start.max(0.0);
        let mut end = cue.end.max(start);
        if requested_duration > 0.0 {
            end = end.min(requested_duration);
        }
        if end - start < 0.12 {
            continue;
        }
        prepared.push((start, end, html_escape(text)));
    }

    if prepared.is_empty() {
        return Err("there are no caption lines to render".to_string());
    }

    let total = if requested_duration > 0.0 {
        requested_duration
    } else {
        let max_end = prepared
            .iter()
            .map(|(_, end, _)| *end)
            .fold(0.0_f64, f64::max);
        (max_end * 10.0).ceil() / 10.0
    };

    // Scale the type with the frame so 720p and 4K look the same.
    let scaled_font = ((font_size.clamp(16, 200) as f64) * (height as f64) / 1080.0).round();
    let font = scaled_font.clamp(14.0, 400.0);
    let align = caption_alignment(position);

    let mut clips = String::new();
    let mut animation = String::new();
    for (index, (start, end, text)) in prepared.iter().enumerate() {
        let length = (end - start).max(0.12);
        let track = 1 + (index % 2);
        clips.push_str(&format!(
            "<div id=\"cue{index}\" class=\"clip cue\" data-start=\"{start:.3}\" data-duration=\"{length:.3}\" data-track-index=\"{track}\">
<span>{text}</span>
</div>
",
            index = index,
            start = start,
            length = length,
            track = track,
            text = text
        ));

        animation.push_str(&format!(
            "tl.fromTo(\"#cue{index}\", {{ autoAlpha: 0, y: 12 }}, {{ autoAlpha: 1, y: 0, duration: 0.16, ease: \"power2.out\" }}, {start:.3});
",
            index = index,
            start = start
        ));
        if length > 0.35 {
            let out_at = (end - 0.12).max(start + 0.16);
            animation.push_str(&format!(
                "tl.to(\"#cue{index}\", {{ autoAlpha: 0, duration: 0.12, ease: \"power2.in\" }}, {out_at:.3});
",
                index = index,
                out_at = out_at
            ));
        }
    }

    let html = format!(
        r##"<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width={width}, height={height}" />
    <script>{gsap}</script>
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: {width}px; height: {height}px; overflow: hidden; }}
      #root {{ position: relative; width: {width}px; height: {height}px; overflow: hidden;
              font-family: "Segoe UI", Inter, system-ui, sans-serif; }}
      #backdrop {{ position: absolute; inset: 0; background: {background}; }}
      .cue {{ position: absolute; inset: 0; display: flex; justify-content: {align};
             align-items: center; padding: 0 7% 0 7%; }}
      .cue {{ padding-bottom: {bottom_pad}px; padding-top: {top_pad}px; }}
      .cue span {{ color: #ffffff; font-size: {font}px; font-weight: 700; line-height: 1.18;
                  text-align: center; letter-spacing: -0.01em;
                  text-shadow: 0 2px 10px rgba(0, 0, 0, 0.85), 0 0 2px rgba(0, 0, 0, 0.9);
                  max-width: 100%; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="clipper-captions" data-start="0"
         data-duration="{total:.3}" data-width="{width}" data-height="{height}">
      <div id="backdrop" class="clip" data-start="0" data-duration="{total:.3}" data-track-index="0"></div>
      {clips}
    </div>
    <script>
      const tl = gsap.timeline({{ paused: true }});
      window.__timelines["clipper-captions"] = tl;
{animation}
      tl.seek(0);
    </script>
  </body>
</html>
"##,
        width = width,
        height = height,
        gsap = GSAP_SOURCE,
        background = background,
        align = align,
        bottom_pad = (height / 12),
        top_pad = (height / 14),
        font = font,
        total = total,
        clips = clips,
        animation = animation,
    );

    Ok(html)
}

/// Render styled captions into a video overlay.
#[allow(clippy::too_many_arguments)]
pub fn render_captions(
    cues: &[CaptionCue],
    duration: f64,
    width: u32,
    height: u32,
    background: Option<&str>,
    position: &str,
    font_size: u32,
    quality: &str,
) -> Result<RenderedGraphic, String> {
    let background = background
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("#000000")
        .to_string();
    // White text on black is composited with `screen`; a green backdrop is keyed.
    let blend_mode = if background.eq_ignore_ascii_case("#00ff00") {
        "normal".to_string()
    } else {
        "screen".to_string()
    };

    let html = build_captions_composition(
        cues,
        duration,
        width,
        height,
        &background,
        position,
        font_size,
    )?;

    let total = if duration.is_finite() && duration >= 1.0 {
        duration.min(600.0)
    } else {
        let max_end = cues.iter().map(|cue| cue.end).fold(0.0_f64, f64::max);
        (max_end * 10.0).ceil() / 10.0
    };

    render_html(
        html,
        "captions",
        "captions.mp4",
        total,
        width,
        height,
        background,
        blend_mode,
        quality,
        &[],
        &[],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn catalog_ids_are_unique_and_renderable() {
        let templates = templates();
        assert!(templates.len() >= 3);

        let mut ids: Vec<&str> = templates.iter().map(|t| t.id.as_str()).collect();
        ids.sort_unstable();
        let unique = ids.len();
        ids.dedup();
        assert_eq!(ids.len(), unique, "duplicate template ids");

        for template in templates {
            let html = build_composition(
                &template.id,
                &HashMap::new(),
                template.default_duration,
                1920,
                1080,
                "#00ff00",
            )
            .unwrap_or_else(|error| panic!("{} failed: {}", template.id, error));
            assert!(
                html.contains("data-composition-id=\"clipper-"),
                "{}",
                template.id
            );
            assert!(html.contains("window.__timelines["), "{}", template.id);
            assert!(!html.contains("{{"), "{} left a placeholder", template.id);
        }
    }

    #[test]
    fn generated_html_uses_the_requested_size_duration_and_background() {
        let html = build_composition("title-card", &HashMap::new(), 3.0, 1080, 1920, "#000000")
            .expect("composition");

        assert!(html.contains("data-width=\"1080\""));
        assert!(html.contains("data-height=\"1920\""));
        assert!(html.contains("data-duration=\"3.000\""));
        assert!(html.contains("background: #000000"));
        assert_eq!(html.matches("class=\"clip").count(), 2);
    }

    #[test]
    fn variables_are_escaped_and_colours_validated() {
        let mut vars = HashMap::new();
        vars.insert("name".to_string(), "<script>alert(1)</script>".to_string());
        vars.insert("accent".to_string(), "javascript:evil".to_string());

        let html =
            build_composition("lower-third", &vars, 4.0, 1920, 1080, "#00ff00").expect("html");
        assert!(!html.contains("<script>alert(1)</script>"));
        assert!(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        // Invalid colours fall back to a keyable default (white, never green on
        // a green backdrop) — assert the bar background, not the text colour.
        assert!(html.contains("background: #ffffff"));
        assert!(!html.contains("javascript:evil"));
    }

    #[test]
    fn durations_are_clamped_to_a_sane_range() {
        let long = build_composition("title-card", &HashMap::new(), 600.0, 1920, 1080, "#00ff00")
            .expect("html");
        assert!(long.contains("data-duration=\"15.000\""));

        let tiny = build_composition("title-card", &HashMap::new(), 0.01, 1920, 1080, "#00ff00")
            .expect("html");
        // Falls back to the template default (4s).
        assert!(tiny.contains("data-duration=\"4.000\""));
    }

    #[test]
    fn overlay_templates_carry_their_own_backdrop_and_blend() {
        let grain = find_template("grain-overlay").expect("grain");
        assert_eq!(grain.category, "overlay");
        assert_eq!(grain.default_background, "#000000");
        assert_eq!(grain.blend_mode, "screen");

        let vignette = find_template("vignette").expect("vignette");
        assert_eq!(vignette.default_background, "#ffffff");
        assert_eq!(vignette.blend_mode, "multiply");

        // Motion graphics stay keyable.
        let lower = find_template("lower-third").expect("lower");
        assert_eq!(lower.category, "motion");
        assert_eq!(lower.default_background, "#00ff00");
        assert_eq!(lower.blend_mode, "normal");

        // Overlays render without text placeholders.
        let html = build_composition("grain-overlay", &HashMap::new(), 8.0, 1920, 1080, "#000000")
            .expect("grain html");
        assert!(html.contains("feTurbulence"));
        assert!(html.contains("background: #000000"));
    }

    const VALID_COMPOSITION: &str = r#"<!doctype html>
<html>
  <body>
    <div id="root" data-composition-id="promo" data-start="0" data-duration="5"
         data-width="1920" data-height="1080">hi</div>
    <script>
      const tl = gsap.timeline({ paused: true });
      window.__timelines["promo"] = tl;
    </script>
  </body>
</html>"#;

    #[test]
    fn compositions_are_validated_before_render() {
        assert!(validate_composition(VALID_COMPOSITION).is_ok());

        let empty = validate_composition("   ").expect_err("empty");
        assert!(empty.contains("empty"), "{}", empty);

        let no_root = validate_composition("<div><script>window.__timelines = {};</script></div>")
            .expect_err("no root");
        assert!(no_root.contains("data-composition-id"), "{}", no_root);

        let no_timeline =
            validate_composition("<div data-composition-id=\"x\"></div><script></script>")
                .expect_err("no timeline");
        assert!(
            no_timeline.contains("window.__timelines"),
            "{}",
            no_timeline
        );

        // Contains the other two markers, so the script check is the one that fires.
        let no_script = validate_composition(
            "<div data-composition-id=\"x\" data-note=\"window.__timelines\"></div>",
        )
        .expect_err("no script");
        assert!(no_script.contains("<script"), "{}", no_script);

        let huge = "a".repeat(MAX_COMPOSITION_BYTES + 1);
        let oversized = validate_composition(&huge).expect_err("too large");
        assert!(oversized.contains("too large"), "{}", oversized);
    }

    #[test]
    fn compositions_get_the_vendored_gsap_inlined_once() {
        // A stable fingerprint of the vendored file, not a full comparison.
        let runtime = GSAP_SOURCE.get(..40).expect("runtime prefix");

        // With a <head>, the runtime goes in just before it closes.
        let with_head = "<!doctype html><html><head><title>Promo</title></head>                         <body><div data-composition-id=\"p\"></div>                         <script>window.__timelines={}</script></body></html>";
        let injected = inline_gsap(with_head);
        assert!(injected.contains(runtime), "runtime injected");
        let runtime_at = injected.find(runtime).expect("runtime");
        let head_end = injected.find("</head>").expect("head");
        assert!(runtime_at < head_end, "runtime lands inside <head>");
        // And before the author's script, so `gsap` exists when it runs.
        assert!(runtime_at < injected.find("window.__timelines").expect("author script"));

        // No <head>: inject before the first script instead.
        let headless =
            "<div data-composition-id=\"x\"></div><script>window.__timelines={}</script>";
        let injected = inline_gsap(headless);
        assert!(injected.contains(runtime));
        assert!(injected.find(runtime).unwrap() < injected.find("window.__timelines").unwrap());

        // A composition that already ships a runtime is left untouched.
        let with_cdn = "<html><head><script src=\"https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js\"></script></head><body></body></html>";
        assert_eq!(inline_gsap(with_cdn), with_cdn);

        // Idempotent: running it twice does not stack runtimes.
        assert_eq!(inline_gsap(&injected), injected);
    }

    #[test]
    fn composition_assets_are_copied_next_to_the_html() {
        let root = std::env::temp_dir().join(format!("clipper-composition-{}", uuid()));
        let sources = root.join("sources");
        std::fs::create_dir_all(&sources).expect("sources");
        let first = sources.join("clip one.mp4");
        let second = sources.join("clip_one.mp4");
        std::fs::write(&first, b"a").expect("write");
        std::fs::write(&second, b"b").expect("write");

        let project = root.join("project");
        std::fs::create_dir_all(&project).expect("project");

        let copied = copy_assets(
            &project,
            &[
                first.to_string_lossy().to_string(),
                second.to_string_lossy().to_string(),
            ],
        )
        .expect("copied");

        assert_eq!(copied.len(), 2);
        assert!(copied[0].contains("clip one.mp4"));
        // The sanitised name collides, so the second copy is suffixed.
        assert_ne!(copied[0], copied[1]);
        for name in &copied {
            assert!(project.join("assets").join(name).is_file(), "{}", name);
        }

        // Missing sources are reported, not silently skipped.
        let missing = copy_assets(
            &project,
            &[root.join("nope.mp4").to_string_lossy().to_string()],
        )
        .expect_err("missing asset");
        assert!(missing.contains("does not exist"), "{}", missing);

        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn captions_render_one_clip_per_line_with_absolute_timing() {
        let cues = vec![
            CaptionCue {
                start: 0.5,
                end: 1.5,
                text: "First line".to_string(),
            },
            CaptionCue {
                start: 1.6,
                end: 3.0,
                text: "Second & <line>".to_string(),
            },
            // Too short: dropped.
            CaptionCue {
                start: 3.1,
                end: 3.15,
                text: "blink".to_string(),
            },
            // Empty: dropped.
            CaptionCue {
                start: 3.2,
                end: 4.0,
                text: "   ".to_string(),
            },
        ];

        let html = build_captions_composition(&cues, 4.0, 1920, 1080, "#000000", "bottom", 54)
            .expect("composition");

        assert_eq!(html.matches("class=\"clip cue\"").count(), 2);
        assert!(html.contains("data-start=\"0.500\""));
        assert!(html.contains("data-duration=\"1.000\""));
        assert!(html.contains("data-start=\"1.600\""));
        assert!(!html.contains("blink"));
        // Text is escaped.
        assert!(html.contains("Second &amp; &lt;line&gt;"));
        // Absolute timing, one paused timeline, no placeholders left.
        assert!(html.contains("}, 0.500);"));
        assert!(html.contains("window.__timelines[\"clipper-captions\"]"));
        assert!(!html.contains("{{"));
    }

    #[test]
    fn captions_alternate_tracks_and_scale_the_font() {
        let cues = vec![
            CaptionCue {
                start: 0.0,
                end: 1.0,
                text: "a".to_string(),
            },
            CaptionCue {
                start: 1.0,
                end: 2.0,
                text: "b".to_string(),
            },
            CaptionCue {
                start: 2.0,
                end: 3.0,
                text: "c".to_string(),
            },
        ];
        let html = build_captions_composition(&cues, 3.0, 1280, 720, "#000000", "center", 60)
            .expect("composition");

        // Overlapping neighbours never share a track.
        assert!(html.contains("data-track-index=\"1\""));
        assert!(html.contains("data-track-index=\"2\""));
        // 60px at 1080p scales to 40px at 720p.
        assert!(html.contains("font-size: 40px"));
        assert!(html.contains("justify-content: center"));
    }

    #[test]
    fn captions_reject_empty_input_and_clamp_position() {
        let error = build_captions_composition(&[], 4.0, 1920, 1080, "#000000", "bottom", 54)
            .expect_err("no cues");
        assert!(error.contains("no caption lines"), "{}", error);

        let cues = vec![CaptionCue {
            start: 0.0,
            end: 2.0,
            text: "x".to_string(),
        }];
        let top = build_captions_composition(&cues, 2.0, 1920, 1080, "#000000", "somewhere", 54)
            .expect("composition");
        // Unknown positions fall back to the bottom.
        assert!(top.contains("justify-content: flex-end"));
        // The green backdrop keeps captions keyable instead of blended.
        let green = build_captions_composition(&cues, 2.0, 1920, 1080, "#00ff00", "bottom", 54)
            .expect("composition");
        assert!(green.contains("background: #00ff00"));
    }

    #[test]
    fn gsap_is_inlined_and_the_cdn_is_not_used() {
        let html = build_composition("title-card", &HashMap::new(), 4.0, 1920, 1080, "#00ff00")
            .expect("composition");

        assert!(
            !html.contains("cdn.jsdelivr.net"),
            "compositions must not depend on a CDN"
        );
        assert!(
            html.contains("gsap.timeline"),
            "the runtime should be inlined"
        );
        assert!(
            html.len() > 60_000,
            "expected the inlined library, got {} bytes",
            html.len()
        );
    }

    #[test]
    fn unknown_template_is_rejected() {
        let error = build_composition("nope", &HashMap::new(), 4.0, 1920, 1080, "#00ff00")
            .expect_err("should fail");
        assert!(error.contains("unknown motion graphic template"));
    }

    #[test]
    fn numeric_variables_are_validated() {
        let mut vars = HashMap::new();
        vars.insert("value".to_string(), "abc".to_string());
        let html =
            build_composition("stat-count-up", &vars, 3.0, 1920, 1080, "#00ff00").expect("html");
        assert!(html.contains("const target = 0;"));
    }

    /// Opt-in end-to-end render of a template imported from the Resolve pack.
    /// Validates the catalog path, the embedded font asset and the CLI handoff.
    ///
    /// Run with:
    /// `cargo test --lib renders_an_imported_resolve_template -- --ignored --nocapture`
    #[test]
    #[ignore = "renders through the HyperFrames CLI (Node.js + network)"]
    fn renders_an_imported_resolve_template() {
        let mut vars = HashMap::new();
        vars.insert("text".to_string(), "Ada Lovelace".to_string());
        vars.insert("accent".to_string(), "#ffffff".to_string());

        let graphic = render(
            "resolve:04-lower-third-01",
            vars,
            2.0,
            1280,
            720,
            Some("#00ff00"),
            "draft",
        )
        .expect("imported template should render");

        let path = Path::new(&graphic.path);
        assert!(path.exists(), "output should exist at {}", graphic.path);
        let size = std::fs::metadata(path).expect("metadata").len();
        assert!(
            size > 5_000,
            "output should not be empty (was {} bytes)",
            size
        );
    }

    /// Renders a template whose Fusion spline became a custom GSAP ease, so the
    /// injected `__makeEase` JS is executed by a real browser.
    ///
    /// Run with:
    /// `cargo test --lib renders_a_curve_eased_template -- --ignored --nocapture`
    #[test]
    #[ignore = "renders through the HyperFrames CLI (Node.js + network)"]
    fn renders_a_curve_eased_template() {
        let mut vars = HashMap::new();
        vars.insert("text".to_string(), "Ada Lovelace".to_string());

        let graphic = render(
            "resolve:09-fadeindown",
            vars,
            2.0,
            1280,
            720,
            Some("#00ff00"),
            "draft",
        )
        .expect("curve-eased template should render");

        let path = Path::new(&graphic.path);
        assert!(path.exists(), "output should exist at {}", graphic.path);
        let size = std::fs::metadata(path).expect("metadata").len();
        assert!(
            size > 5_000,
            "a JS error would leave this empty ({size} bytes)"
        );
    }

    /// Opt-in end-to-end render: needs Node.js and network access for `npx`.
    ///
    /// Run with:
    /// `cargo test --lib hyperframes::tests::renders_a_lower_third -- --ignored --nocapture`
    #[test]
    #[ignore = "renders through the HyperFrames CLI (Node.js + network)"]
    fn renders_a_lower_third_through_the_cli() {
        let mut vars = HashMap::new();
        vars.insert("name".to_string(), "Ada Lovelace".to_string());
        vars.insert("role".to_string(), "Analyst".to_string());

        let graphic = render(
            "lower-third",
            vars,
            2.0,
            1280,
            720,
            Some("#00ff00"),
            "draft",
        )
        .expect("render should succeed");

        let path = Path::new(&graphic.path);
        assert!(path.exists(), "output should exist at {}", graphic.path);
        let size = std::fs::metadata(path).expect("metadata").len();
        assert!(
            size > 5_000,
            "output should not be empty (was {} bytes)",
            size
        );

        // The CLI writes real video: probe the duration with ffprobe.
        let probe = Command::new("ffprobe")
            .args([
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "csv=p=0",
                path.to_str().expect("path"),
            ])
            .output();
        if let Ok(probe) = probe {
            let text = String::from_utf8_lossy(&probe.stdout);
            let duration: f64 = text.trim().parse().unwrap_or(0.0);
            assert!(
                (duration - 2.0).abs() < 0.5,
                "expected a ~2s graphic, ffprobe reported {}",
                duration
            );
        }

        let _ = std::fs::remove_dir_all(path.parent().unwrap_or(Path::new(".")));
    }
}
