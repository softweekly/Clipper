//! Self-review of a cut against the brief.
//!
//! The Director assembles an edit, then asks this rubric to look at it before
//! presenting anything. Findings come back with evidence and *executable* fix
//! steps, so "Apply" in the chat is a plain tool call rather than another model
//! round-trip.

use crate::blueprint::BlueprintStep;
use serde::{Deserialize, Serialize};

/// Where in the timeline a finding points.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TimeRange {
    pub start: f64,
    pub end: f64,
}

/// One problem found in the cut.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CritiqueFinding {
    pub id: String,
    /// `story` | `picture` | `audio` | `captions` | `consistency`.
    pub area: String,
    /// `high` | `medium` | `low`.
    pub severity: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<TimeRange>,
    #[serde(default)]
    pub clip_ids: Vec<String>,
    /// What in the project proves it (a gap, a duration, a caption count, …).
    pub evidence: String,
    /// Tool calls that fix it, in order.
    #[serde(default)]
    pub suggested_tool_calls: Vec<BlueprintStep>,
}

/// The whole review.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CritiqueReport {
    /// Readiness score, 0-100.
    pub score: u32,
    pub summary: String,
    #[serde(default)]
    pub findings: Vec<CritiqueFinding>,
}

const AREAS: [&str; 5] = ["story", "picture", "audio", "captions", "consistency"];
const SEVERITIES: [&str; 3] = ["high", "medium", "low"];

/// Build the review prompt.
///
/// The rubric is the release checklist the Director is already held to, phrased
/// as things that can be *checked against the project state* — no vibes, no
/// guessing about content that is not in the context.
pub fn build_critique_prompt(brief: &str, project_context: &str, include_frames: bool) -> String {
    let frames_note = if include_frames {
        "Captured stills are attached. Use them only for claims about the picture (exposure, framing, subject, on-screen text); everything else must come from the project state."
    } else {
        "No stills are attached, so do not make claims about what any shot looks like."
    };

    format!(
        r#"You are the AI Director reviewing your own cut for Clipper before showing it to the user.

ORIGINAL BRIEF:
{brief}

CURRENT PROJECT STATE (JSON):
{project_context}

{frames_note}

Review the cut against this rubric and report only defects you can prove from the state above:
1. story — is there a hook in the first 3 seconds, a clear middle, a resolved ending? Does the order serve the brief?
1b. pacing — when the state carries `pacing_deviation`, it lists planned-vs-measured intensity mismatches (negative = calmer than planned). Report **at most one** pacing finding, for the largest sustained mismatch, quoting both numbers as evidence. A cut that lands within 0.25 everywhere has no pacing problem.
2. picture — gaps or black runs, overlapping clips on one track, clips shorter than 0.4s or longer than the brief's pacing implies, unmotivated transitions.
3. audio — muted or soloed tracks that should not be, voice/music competing, clips with volume 0, no audio at all on a talking-head cut.
4. captions — missing coverage for spoken content, cues longer than 8s, cues outside the project duration.
5. consistency — assets or references used against the brief, mixed looks, missing title/outro when the brief asks for one.

Rules:
- Every finding needs `evidence` quoting the concrete numbers or ids from the state. If you cannot point at something, do not report it.
- `severity`: high = the export would look broken; medium = clearly wrong but watchable; low = polish.
- `suggestedToolCalls` must be executable tool calls using the real clip/asset/track ids from the state (move_clip, trim_clip, remove_clip, split_clip, add_transition, set_track_state, set_clip_properties, apply_audio_preset, set_captions, …). Leave it empty when the fix is a judgement call the user should make.
- `at` is a timeline range in seconds when the finding points at a moment.
- `score` is 0-100 readiness. Be honest: a cut with a gap or silent dialogue is below 60.
- Report at most 8 findings, most severe first. An empty list is a valid answer for a clean cut.
- `pacing_measured` is the real curve; never recompute or guess it. If it is null there is nothing to compare.

Respond with a single JSON object and nothing else:
{{
  "score": 0,
  "summary": "one or two sentences for the user",
  "findings": [
    {{
      "id": "F1",
      "area": "story|picture|audio|captions|consistency",
      "severity": "high|medium|low",
      "at": {{ "start": 0.0, "end": 0.0 }},
      "clipIds": ["clip id"],
      "evidence": "what in the state proves it",
      "suggestedToolCalls": [{{ "tool": "trim_clip", "args": {{ "clip_id": "…", "edge": "end", "seconds": 1 }} }}]
    }}
  ]
}}"#,
        brief = brief,
        project_context = project_context,
        frames_note = frames_note
    )
}

/// Pull the outermost JSON object out of a model reply.
///
/// Models wrap JSON in fences or add a sentence before it; slicing between the
/// first `{` and the last `}` recovers the payload without guessing.
fn extract_json_object(raw: &str) -> &str {
    let trimmed = raw.trim();
    match (trimmed.find('{'), trimmed.rfind('}')) {
        (Some(start), Some(end)) if end > start => &trimmed[start..=end],
        _ => trimmed,
    }
}

/// Parse and normalise a review reply.
pub fn parse_critique_response(raw: &str) -> Result<CritiqueReport, String> {
    let body = extract_json_object(raw);
    let mut report: CritiqueReport =
        serde_json::from_str(body).map_err(|e| format!("failed to parse critique: {e}"))?;

    report.score = report.score.min(100);
    report.findings.truncate(8);
    for (index, finding) in report.findings.iter_mut().enumerate() {
        finding.area = finding.area.trim().to_ascii_lowercase();
        if !AREAS.contains(&finding.area.as_str()) {
            finding.area = "picture".to_string();
        }
        finding.severity = finding.severity.trim().to_ascii_lowercase();
        if !SEVERITIES.contains(&finding.severity.as_str()) {
            finding.severity = "medium".to_string();
        }
        if finding.id.trim().is_empty() {
            finding.id = format!("F{}", index + 1);
        }
    }
    Ok(report)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_clean_reply() {
        let raw = r#"{
            "score": 42,
            "summary": "The cut has a gap at 4s and the dialogue track is muted.",
            "findings": [
                {
                    "id": "F1",
                    "area": "picture",
                    "severity": "high",
                    "at": { "start": 4.0, "end": 6.0 },
                    "clipIds": ["clip-2"],
                    "evidence": "clip-2 starts at 6.0s but clip-1 ends at 4.0s",
                    "suggestedToolCalls": [
                        { "tool": "move_clip", "args": { "clip_id": "clip-2", "start_time": 4.0 } }
                    ]
                }
            ]
        }"#;

        let report = parse_critique_response(raw).expect("parse");
        assert_eq!(report.score, 42);
        assert_eq!(report.findings.len(), 1);
        assert_eq!(report.findings[0].severity, "high");
        assert_eq!(report.findings[0].suggested_tool_calls[0].tool, "move_clip");
    }

    #[test]
    fn tolerates_fences_and_leading_prose() {
        let raw = "Here is the review:\n```json\n{\"score\": 80, \"summary\": \"ok\", \"findings\": []}\n```\nHope that helps.";
        let report = parse_critique_response(raw).expect("parse");
        assert_eq!(report.score, 80);
        assert!(report.findings.is_empty());
    }

    #[test]
    fn clamps_score_and_normalises_unknown_fields() {
        let raw = r#"{
            "score": 250,
            "summary": "s",
            "findings": [{ "id": "F9", "area": "Vibes", "severity": "catastrophic", "evidence": "x" }]
        }"#;
        let report = parse_critique_response(raw).expect("parse");
        assert_eq!(report.score, 100);
        assert_eq!(report.findings[0].area, "picture");
        assert_eq!(report.findings[0].severity, "medium");
    }

    #[test]
    fn caps_the_finding_list() {
        let findings: Vec<String> = (0..12)
            .map(|index| {
                format!(
                    "{{\"id\":\"F{index}\",\"area\":\"story\",\"severity\":\"low\",\"evidence\":\"e\"}}"
                )
            })
            .collect();
        let raw = format!(
            "{{\"score\": 50, \"summary\": \"s\", \"findings\": [{}]}}",
            findings.join(",")
        );
        let report = parse_critique_response(&raw).expect("parse");
        assert_eq!(report.findings.len(), 8);
    }

    #[test]
    fn rejects_a_payload_that_is_not_a_review() {
        assert!(parse_critique_response("no json here").is_err());
    }

    #[test]
    fn prompt_includes_the_brief_and_the_frame_rule() {
        let prompt = build_critique_prompt("a 30s reel", "{}", false);
        assert!(prompt.contains("a 30s reel"));
        assert!(prompt.contains("do not make claims about what any shot looks like"));

        let with_frames = build_critique_prompt("a 30s reel", "{}", true);
        assert!(with_frames.contains("Captured stills are attached"));
    }
}
