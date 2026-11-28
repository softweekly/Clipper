//! Append-only edit log used to learn the user's editorial taste.
//!
//! Every mutating action the app performs — by the user or by the AI Director —
//! lands here with the actor, the tool, the arguments, and the clips it touched.
//! Undo records which event it reversed, which is what makes "you keep
//! reverting fast cuts" a fact rather than a guess.
//!
//! One JSONL file per project, capped so a long session cannot grow without
//! bound. Nothing here reads the project itself; the frontend owns the state and
//! only ships finished events.

use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

/// Events kept per project. Older lines are dropped when the cap is exceeded.
pub const MAX_EVENTS: usize = 500;

/// Root of the history tree (`<app data>/clipper/history`).
pub fn history_root() -> Result<PathBuf, String> {
    let base = dirs::data_local_dir().ok_or("could not resolve a data folder")?;
    Ok(base.join("clipper").join("history"))
}

/// Keep a project id from escaping its directory.
fn safe_id(project_id: &str) -> String {
    let cleaned: String = project_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "project".to_string()
    } else {
        cleaned
    }
}

fn events_path_under(base: &Path, project_id: &str) -> PathBuf {
    base.join(safe_id(project_id)).join("edits.jsonl")
}

/// Append events and prune the file back to [`MAX_EVENTS`].
///
/// Returns the number of events written. A corrupt line is ignored rather than
/// failing the append: losing one historical event must never break an edit.
pub fn append_under(base: &Path, project_id: &str, events: &[Value]) -> Result<usize, String> {
    if events.is_empty() {
        return Ok(0);
    }
    let path = events_path_under(base, project_id);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
    }

    let mut lines: Vec<String> = read_lines(&path)?;
    for event in events {
        lines.push(serde_json::to_string(event).map_err(|e| format!("bad event: {e}"))?);
    }
    let truncated = lines.len() > MAX_EVENTS;
    if truncated {
        let keep = lines.split_off(lines.len() - MAX_EVENTS);
        lines = keep;
    }

    // Rewrite when pruning, append otherwise so the common path stays cheap.
    if truncated || !path.exists() {
        let body = format!("{}\n", lines.join("\n"));
        fs::write(&path, body).map_err(|e| format!("could not write {}: {e}", path.display()))?;
    } else {
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .map_err(|e| format!("could not open {}: {e}", path.display()))?;
        let mut body = String::new();
        for event in events {
            body.push_str(&serde_json::to_string(event).map_err(|e| format!("bad event: {e}"))?);
            body.push('\n');
        }
        file.write_all(body.as_bytes())
            .map_err(|e| format!("could not append to {}: {e}", path.display()))?;
    }

    Ok(events.len())
}

/// Most recent events, oldest first.
pub fn read_under(base: &Path, project_id: &str, limit: usize) -> Result<Vec<Value>, String> {
    let path = events_path_under(base, project_id);
    let lines = read_lines(&path)?;
    let start = lines.len().saturating_sub(limit.max(1));
    Ok(lines[start..]
        .iter()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .collect())
}

fn read_lines(path: &Path) -> Result<Vec<String>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let body =
        fs::read_to_string(path).map_err(|e| format!("could not read {}: {e}", path.display()))?;
    Ok(body
        .lines()
        .map(|line| line.trim())
        .filter(|line| !line.is_empty())
        .map(|line| line.to_string())
        .collect())
}

/// Append to the real history root.
pub fn append_events(project_id: &str, events: &[Value]) -> Result<usize, String> {
    append_under(&history_root()?, project_id, events)
}

/// Read from the real history root.
pub fn read_events(project_id: &str, limit: usize) -> Result<Vec<Value>, String> {
    read_under(&history_root()?, project_id, limit)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_base() -> tempfile::TempDir {
        tempfile::tempdir().expect("temp dir")
    }

    #[test]
    fn appends_and_reads_back_in_order() {
        let dir = temp_base();
        append_under(dir.path(), "p1", &[json!({"id": "a"}), json!({"id": "b"})]).expect("append");
        let events = read_under(dir.path(), "p1", 10).expect("read");
        assert_eq!(events.len(), 2);
        assert_eq!(events[0]["id"], "a");
        assert_eq!(events[1]["id"], "b");
    }

    #[test]
    fn prunes_to_the_cap() {
        let dir = temp_base();
        let batch: Vec<Value> = (0..MAX_EVENTS + 25)
            .map(|index| json!({ "id": index }))
            .collect();
        append_under(dir.path(), "p1", &batch).expect("append");
        let events = read_under(dir.path(), "p1", MAX_EVENTS * 2).expect("read");
        assert_eq!(events.len(), MAX_EVENTS);
        // The newest event survives, the oldest are dropped.
        assert_eq!(events.last().expect("last")["id"], json!(MAX_EVENTS + 24));
    }

    #[test]
    fn keeps_projects_apart() {
        let dir = temp_base();
        append_under(dir.path(), "alpha", &[json!({"id": "a"})]).expect("append");
        append_under(dir.path(), "beta", &[json!({"id": "b"})]).expect("append");
        assert_eq!(read_under(dir.path(), "alpha", 10).expect("read").len(), 1);
        assert_eq!(read_under(dir.path(), "beta", 10).expect("read").len(), 1);
    }

    #[test]
    fn sanitises_project_ids() {
        let dir = temp_base();
        append_under(dir.path(), "../../escape", &[json!({"id": "x"})]).expect("append");
        let entries: Vec<_> = fs::read_dir(dir.path())
            .expect("dir")
            .filter_map(|entry| entry.ok())
            .collect();
        assert_eq!(entries.len(), 1);
        // Dots and separators are flattened, so the id stays one directory.
        let name = entries[0].file_name().to_string_lossy().to_string();
        assert_eq!(name, "------escape");
        assert!(dir.path().join(&name).is_dir());
    }

    #[test]
    fn reads_a_missing_file_as_empty() {
        let dir = temp_base();
        assert!(read_under(dir.path(), "never", 10)
            .expect("read")
            .is_empty());
    }
}
