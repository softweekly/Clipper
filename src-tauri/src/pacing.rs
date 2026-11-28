//! Emotional pacing plans.
//!
//! The Director plans an intensity arc before assembling and the app measures
//! the real one afterwards (`src/lib/pacing.ts`). The model writes the *intent*;
//! the measurement stays deterministic and local.

use serde::{Deserialize, Serialize};

/// One sample of the planned curve. `t` is seconds, `v` is 0..1.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PacingPoint {
    pub t: f64,
    pub v: f64,
}

/// One planned scene.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PacingScene {
    pub index: u32,
    pub intent: String,
    /// 0..1, how intense this scene should feel.
    pub target_intensity: f64,
    pub target_duration_sec: f64,
}

/// The whole arc.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PacingPlan {
    /// Human-readable arc, e.g. "calm → build → peak → resolve".
    pub arc: String,
    #[serde(default)]
    pub curve: Vec<PacingPoint>,
    #[serde(default)]
    pub scenes: Vec<PacingScene>,
}

const MAX_POINTS: usize = 200;
const MAX_SCENES: usize = 20;

/// Build the planning prompt.
pub fn build_pacing_prompt(brief: &str, project_context: &str, duration: f64) -> String {
    format!(
        r#"You are the AI Director for Clipper planning the emotional arc of an edit.

BRIEF:
{brief}

CURRENT PROJECT STATE (JSON):
{project_context}

Plan the intensity arc over about {duration:.0} seconds, whatever the brief asks for.
Intensity is 0 (calm, long takes, few cuts) to 1 (urgent, short takes, cut on every beat).

Rules:
- `arc` is one short line naming the shape, e.g. "calm → build → peak → resolve".
- `curve` samples the planned intensity over time: 6-20 points, increasing `t`, `v` in 0..1. The first point sits at t=0 and the last at or near the target duration.
- `scenes` describe the beats that produce that curve: `intent` is a short phrase ("hook", "proof", "payoff"), `targetIntensity` 0..1, `targetDurationSec` in seconds.
- Fit the brief's platform: a 30s reel peaks early, a 10-minute explainer builds slowly.
- Do not mention tools or files.

Respond with a single JSON object and nothing else:
{{
  "arc": "calm → build → peak → resolve",
  "curve": [{{ "t": 0.0, "v": 0.2 }}, {{ "t": 15.0, "v": 0.9 }}],
  "scenes": [{{ "index": 0, "intent": "hook", "targetIntensity": 0.7, "targetDurationSec": 3.0 }}]
}}"#,
        brief = brief,
        project_context = project_context,
        duration = if duration > 0.0 { duration } else { 30.0 }
    )
}

fn extract_json_object(raw: &str) -> &str {
    let trimmed = raw.trim();
    match (trimmed.find('{'), trimmed.rfind('}')) {
        (Some(start), Some(end)) if end > start => &trimmed[start..=end],
        _ => trimmed,
    }
}

/// Parse and normalise a plan: clamp intensities, order the curve, cap sizes.
pub fn parse_pacing_response(raw: &str) -> Result<PacingPlan, String> {
    let body = extract_json_object(raw);
    let mut plan: PacingPlan =
        serde_json::from_str(body).map_err(|e| format!("failed to parse pacing plan: {e}"))?;

    plan.curve
        .sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap_or(std::cmp::Ordering::Equal));
    plan.curve.truncate(MAX_POINTS);
    for point in &mut plan.curve {
        point.v = point.v.clamp(0.0, 1.0);
        point.t = point.t.max(0.0);
    }

    plan.scenes.truncate(MAX_SCENES);
    for (index, scene) in plan.scenes.iter_mut().enumerate() {
        if scene.intent.trim().is_empty() {
            scene.intent = "scene".to_string();
        } else {
            scene.intent = scene.intent.trim().to_string();
        }
        scene.target_intensity = scene.target_intensity.clamp(0.0, 1.0);
        scene.target_duration_sec = scene.target_duration_sec.max(0.1);
        // A model that forgets the index still gets a usable plan.
        if scene.index == 0 && index > 0 {
            scene.index = index as u32;
        }
    }
    if plan.arc.trim().is_empty() {
        plan.arc = "build → peak → resolve".to_string();
    } else {
        plan.arc = plan.arc.trim().to_string();
    }

    Ok(plan)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_normalises_a_plan() {
        let raw = r#"{
            "arc": "  build → peak  ",
            "curve": [{ "t": 10, "v": 1.4 }, { "t": 0, "v": -0.2 }],
            "scenes": [
                { "index": 0, "intent": " hook ", "targetIntensity": 2, "targetDurationSec": 0 },
                { "index": 1, "intent": "", "targetIntensity": 0.5, "targetDurationSec": 4 }
            ]
        }"#;
        let plan = parse_pacing_response(raw).expect("parse");
        assert_eq!(plan.arc, "build → peak");
        // Curve is ordered and clamped.
        assert_eq!(plan.curve[0].t, 0.0);
        assert_eq!(plan.curve[0].v, 0.0);
        assert_eq!(plan.curve[1].v, 1.0);
        assert_eq!(plan.scenes[0].intent, "hook");
        assert_eq!(plan.scenes[0].target_intensity, 1.0);
        assert!(plan.scenes[0].target_duration_sec >= 0.1);
        assert_eq!(plan.scenes[1].intent, "scene");
    }

    #[test]
    fn tolerates_fences_and_prose() {
        let raw = "Plan:\n```json\n{\"arc\":\"a\",\"curve\":[],\"scenes\":[]}\n```";
        let plan = parse_pacing_response(raw).expect("parse");
        assert_eq!(plan.arc, "a");
    }

    #[test]
    fn fills_a_missing_arc() {
        let plan =
            parse_pacing_response("{\"arc\":\"  \",\"curve\":[],\"scenes\":[]}").expect("parse");
        assert_eq!(plan.arc, "build → peak → resolve");
    }

    #[test]
    fn caps_the_plan_size() {
        let curve: Vec<String> = (0..250)
            .map(|i| format!("{{\"t\":{i},\"v\":0.5}}"))
            .collect();
        let scenes: Vec<String> = (0..30)
            .map(|i| format!("{{\"index\":{i},\"intent\":\"s\",\"targetIntensity\":0.5,\"targetDurationSec\":1}}"))
            .collect();
        let raw = format!(
            "{{\"arc\":\"a\",\"curve\":[{}],\"scenes\":[{}]}}",
            curve.join(","),
            scenes.join(",")
        );
        let plan = parse_pacing_response(&raw).expect("parse");
        assert_eq!(plan.curve.len(), MAX_POINTS);
        assert_eq!(plan.scenes.len(), MAX_SCENES);
    }

    #[test]
    fn rejects_a_payload_that_is_not_a_plan() {
        assert!(parse_pacing_response("nothing here").is_err());
    }

    #[test]
    fn prompt_states_the_duration_and_the_arc_rule() {
        let prompt = build_pacing_prompt("a reel", "{}", 30.0);
        assert!(prompt.contains("about 30 seconds"));
        assert!(prompt.contains("calm → build → peak → resolve"));
        // A missing duration falls back to a sane default.
        assert!(build_pacing_prompt("x", "{}", 0.0).contains("about 30 seconds"));
    }
}
