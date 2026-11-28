//! Turn "the user undid that" into candidate preferences.
//!
//! The edit log records who did what and which edit each undo reversed. This
//! module looks for patterns across those reversals — three reverted speed-ups
//! is a taste, one is a mood — and proposes *candidates*. Nothing here writes
//! memory: the user accepts or dismisses each one in the Director memory dialog.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One proposed memory entry, with the evidence that produced it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCandidate {
    /// Stable id so a dismissal survives new evidence.
    pub id: String,
    pub category: String,
    pub key: String,
    /// The sentence that would be stored.
    pub value: String,
    /// Human-readable evidence summary.
    pub context: String,
    /// How many reversals supported it.
    pub count: u32,
    /// 0..1, derived from the count.
    pub confidence: f64,
    /// A few example events, newest first.
    pub event_ids: Vec<String>,
    pub tools: Vec<String>,
}

/// How many example event ids to carry per candidate.
const MAX_EVIDENCE: usize = 5;
/// Count at which confidence reaches 1.
const CONFIDENT_AT: f64 = 5.0;

/// What one reverted Director edit says about taste.
struct Pattern {
    id: &'static str,
    key: &'static str,
    value: &'static str,
    /// Short "what was reverted" phrase used in the evidence line.
    subject: &'static str,
}

fn number(value: &Value, key: &str) -> Option<f64> {
    value.get(key).and_then(Value::as_f64)
}

fn args_of(event: &Value) -> Option<&Value> {
    event.get("args").filter(|args| args.is_object())
}

/// Map a reverted tool call to a taste pattern, when the direction is meaningful.
fn classify(event: &Value) -> Option<Pattern> {
    let tool = event.get("tool")?.as_str()?;
    let args = args_of(event);

    match tool {
        "trim_clip" => {
            let seconds = args.and_then(|a| number(a, "seconds")).unwrap_or(0.0);
            if seconds > 0.0 {
                Some(Pattern {
                    id: "trim_shorter",
                    key: "editing.trim_length",
                    value: "Keep takes longer than the Director tends to cut them — trims that shortened clips were reverted.",
                    subject: "shortening trims",
                })
            } else if seconds < 0.0 {
                Some(Pattern {
                    id: "trim_longer",
                    key: "editing.trim_length",
                    value: "Cut tighter than the Director tends to — trims that extended clips were reverted.",
                    subject: "lengthening trims",
                })
            } else {
                None
            }
        }
        "set_clip_properties" => {
            let speed = args.and_then(|a| number(a, "speed"));
            match speed {
                Some(rate) if rate > 1.05 => Some(Pattern {
                    id: "speed_up",
                    key: "editing.speed",
                    value: "Prefer natural playback speed — speed-ups were reverted.",
                    subject: "speed-ups",
                }),
                Some(rate) if rate < 0.95 => Some(Pattern {
                    id: "slow_motion",
                    key: "editing.speed",
                    value: "Prefer real-time footage — slow motion was reverted.",
                    subject: "slow motion",
                }),
                _ => None,
            }
        }
        "add_transition" => Some(Pattern {
            id: "transitions",
            key: "editing.transitions",
            value: "Prefer hard cuts — added transitions were reverted.",
            subject: "added transitions",
        }),
        "split_clip" => Some(Pattern {
            id: "splits",
            key: "editing.cutting",
            value: "Prefer fewer cuts inside a take — splits were reverted.",
            subject: "clip splits",
        }),
        "auto_color" | "match_color" => Some(Pattern {
            id: "grade",
            key: "editing.color",
            value: "Prefer the original grade — automatic colour changes were reverted.",
            subject: "automatic colour",
        }),
        "apply_audio_preset" => Some(Pattern {
            id: "audio_presets",
            key: "editing.audio",
            value: "Prefer untouched clip audio — audio presets were reverted.",
            subject: "audio presets",
        }),
        "add_sticker" | "add_text_clip" | "apply_template" | "render_motion_graphic" => {
            Some(Pattern {
                id: "graphics",
                key: "editing.graphics",
                value: "Use fewer on-screen graphics — titles, stickers or overlays were reverted.",
                subject: "graphics",
            })
        }
        "remove_clip" => Some(Pattern {
            id: "removals",
            key: "editing.removals",
            value: "Do not delete clips without asking — removals were reverted.",
            subject: "clip removals",
        }),
        "move_clip" => Some(Pattern {
            id: "moves",
            key: "editing.order",
            value: "Do not reorder clips without asking — moves were reverted.",
            subject: "clip moves",
        }),
        _ => None,
    }
}

/// Analyse the edit log and propose memory candidates.
///
/// A candidate needs `min_count` reversals of the *same* pattern, all of them
/// user undos of Director edits. Anything else is noise.
pub fn analyze_reversals(events: &[Value], min_count: u32) -> Vec<MemoryCandidate> {
    let threshold = min_count.max(1);

    // id → event, so an undo's `reverted.eventId` can be resolved.
    let by_id: std::collections::HashMap<&str, &Value> = events
        .iter()
        .filter_map(|event| {
            event
                .get("id")
                .and_then(Value::as_str)
                .map(|id| (id, event))
        })
        .collect();

    struct Accum {
        pattern_id: String,
        key: String,
        value: String,
        subject: String,
        event_ids: Vec<String>,
        tools: std::collections::BTreeSet<String>,
        count: u32,
    }

    let mut seen_undo_for: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut accum: Vec<Accum> = Vec::new();

    for event in events {
        if event.get("tool").and_then(Value::as_str) != Some("undo") {
            continue;
        }
        if event.get("actor").and_then(Value::as_str) != Some("user") {
            continue;
        }
        let reverted = event.get("reverted");
        let target_id = reverted
            .and_then(|r| r.get("eventId"))
            .and_then(Value::as_str);
        let Some(target_id) = target_id else { continue };
        // One undo per original edit, even if the log is noisy.
        if !seen_undo_for.insert(target_id.to_string()) {
            continue;
        }

        let Some(original) = by_id.get(target_id) else {
            continue;
        };
        if original.get("actor").and_then(Value::as_str) != Some("director") {
            continue;
        }
        let Some(pattern) = classify(original) else {
            continue;
        };

        let tool = original
            .get("tool")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();

        match accum
            .iter_mut()
            .find(|entry| entry.pattern_id == pattern.id)
        {
            Some(entry) => {
                entry.count += 1;
                if entry.event_ids.len() < MAX_EVIDENCE {
                    entry.event_ids.push(target_id.to_string());
                }
                if !tool.is_empty() {
                    entry.tools.insert(tool);
                }
            }
            None => {
                let mut tools = std::collections::BTreeSet::new();
                if !tool.is_empty() {
                    tools.insert(tool);
                }
                accum.push(Accum {
                    pattern_id: pattern.id.to_string(),
                    key: pattern.key.to_string(),
                    value: pattern.value.to_string(),
                    subject: pattern.subject.to_string(),
                    event_ids: vec![target_id.to_string()],
                    tools,
                    count: 1,
                });
            }
        }
    }

    let mut candidates: Vec<MemoryCandidate> = accum
        .into_iter()
        .filter(|entry| entry.count >= threshold)
        .map(|entry| MemoryCandidate {
            id: format!("reversal:{}", entry.pattern_id),
            category: "preference".to_string(),
            key: entry.key,
            value: entry.value,
            context: format!(
                "You reverted the Director's {} {} time{}.",
                entry.subject,
                entry.count,
                if entry.count == 1 { "" } else { "s" }
            ),
            count: entry.count,
            confidence: (entry.count as f64 / CONFIDENT_AT).min(1.0),
            event_ids: entry.event_ids,
            tools: entry.tools.into_iter().collect(),
        })
        .collect();

    // Most-supported first, then alphabetical so the order is stable.
    candidates.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.id.cmp(&b.id)));
    candidates
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use serde_json::json;

    fn director_edit(id: &str, tool: &str, args: Value) -> Value {
        json!({ "id": id, "actor": "director", "tool": tool, "args": args })
    }

    fn user_undo(reverted_id: &str) -> Value {
        json!({
            "id": format!("undo-{reverted_id}"),
            "actor": "user",
            "tool": "undo",
            "reverted": { "eventId": reverted_id, "tool": "x" }
        })
    }

    #[test]
    fn needs_the_threshold_before_proposing_anything() {
        let events = vec![
            director_edit("e1", "add_transition", json!({})),
            user_undo("e1"),
            director_edit("e2", "add_transition", json!({})),
            user_undo("e2"),
        ];
        assert!(analyze_reversals(&events, 3).is_empty());

        let events = vec![
            director_edit("e1", "add_transition", json!({})),
            user_undo("e1"),
            director_edit("e2", "add_transition", json!({})),
            user_undo("e2"),
            director_edit("e3", "add_transition", json!({})),
            user_undo("e3"),
        ];
        let candidates = analyze_reversals(&events, 3);
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].count, 3);
        assert_eq!(candidates[0].key, "editing.transitions");
        assert_eq!(candidates[0].category, "preference");
        assert!(candidates[0].value.contains("hard cuts"));
    }

    #[test]
    fn ignores_undoes_of_the_users_own_edits() {
        let mut own = director_edit("e1", "trim_clip", json!({ "seconds": 2.0 }));
        own["actor"] = json!("user");
        let events = vec![own.clone(), own.clone(), own, user_undo("e1")];
        assert!(analyze_reversals(&events, 1).is_empty());
    }

    #[test]
    fn reads_trim_direction() {
        let events = vec![
            director_edit("a", "trim_clip", json!({ "seconds": 1.5 })),
            user_undo("a"),
            director_edit("b", "trim_clip", json!({ "seconds": -1.0 })),
            user_undo("b"),
        ];
        let candidates = analyze_reversals(&events, 1);
        let ids: Vec<&str> = candidates.iter().map(|c| c.id.as_str()).collect();
        assert!(ids.contains(&"reversal:trim_shorter"));
        assert!(ids.contains(&"reversal:trim_longer"));
    }

    #[test]
    fn does_not_double_count_one_undo() {
        let events = vec![
            director_edit("e1", "auto_color", json!({})),
            user_undo("e1"),
            user_undo("e1"),
            user_undo("e1"),
        ];
        let candidates = analyze_reversals(&events, 1);
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].count, 1);
    }

    #[test]
    fn sorts_by_support_and_carries_evidence() {
        let mut events = Vec::new();
        for index in 0..4 {
            let id = format!("g{index}");
            events.push(director_edit(&id, "auto_color", json!({})));
            events.push(user_undo(&id));
        }
        for index in 0..2 {
            let id = format!("s{index}");
            events.push(director_edit(&id, "split_clip", json!({})));
            events.push(user_undo(&id));
        }

        let candidates = analyze_reversals(&events, 2);
        assert_eq!(candidates.len(), 2);
        assert_eq!(candidates[0].key, "editing.color");
        assert_eq!(candidates[0].count, 4);
        assert_eq!(candidates[0].event_ids.len(), 4);
        assert!((candidates[0].confidence - 0.8).abs() < 1e-9);
        assert_eq!(candidates[1].key, "editing.cutting");
    }

    #[test]
    fn caps_evidence_ids_but_keeps_the_count() {
        let mut events = Vec::new();
        for index in 0..9 {
            let id = format!("t{index}");
            events.push(director_edit(&id, "add_transition", json!({})));
            events.push(user_undo(&id));
        }
        let candidate = &analyze_reversals(&events, 1)[0];
        assert_eq!(candidate.count, 9);
        assert_eq!(candidate.event_ids.len(), MAX_EVIDENCE);
        assert_eq!(candidate.confidence, 1.0);
    }

    #[test]
    fn unknown_tools_are_ignored() {
        let events = vec![
            director_edit("e1", "some_future_tool", json!({})),
            user_undo("e1"),
        ];
        assert!(analyze_reversals(&events, 1).is_empty());
    }

    #[test]
    fn redos_and_director_undos_do_not_count() {
        let events = vec![
            director_edit("e1", "add_transition", json!({})),
            json!({ "id": "u1", "actor": "director", "tool": "undo",
                    "reverted": { "eventId": "e1", "tool": "add_transition" } }),
            json!({ "id": "r1", "actor": "user", "tool": "redo" }),
        ];
        assert!(analyze_reversals(&events, 1).is_empty());
    }
}
