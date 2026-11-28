//! Persistent memory for the AI Director.
//!
//! This module stores cross-session facts, preferences, and patterns that help the
//! Director feel consistent across projects. It is intentionally separate from the
//! per-project state and from the lesson manager (which records explicit corrections).
//!
//! The memory is stored as a JSON file in the app config directory and is loaded into
//! the Director's prompt context on every chat and blueprint request.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

use crate::lesson_manager::Lesson;

/// One piece of Director memory.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MemoryEntry {
    pub id: String,
    pub category: String,
    pub key: String,
    pub value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// The full memory document.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DirectorMemory {
    pub version: u32,
    pub entries: Vec<MemoryEntry>,
}

/// Categories of memory used by the Director.
pub const CATEGORY_PREFERENCE: &str = "preference";
pub const CATEGORY_FACT: &str = "fact";
pub const CATEGORY_PATTERN: &str = "pattern";
pub const CATEGORY_LESSON: &str = "lesson";

/// Persistent storage for Director memory.
pub struct DirectorMemoryStore {
    storage_path: PathBuf,
}

impl DirectorMemoryStore {
    pub fn try_new(app_handle: &AppHandle) -> Result<Self, String> {
        let config_dir = app_handle
            .path()
            .app_config_dir()
            .map_err(|e| format!("failed to get app config dir: {e}"))?;
        let storage_path = config_dir.join("director_memory.json");
        Ok(Self { storage_path })
    }

    /// Return the path where memory is stored (useful for tests and diagnostics).
    pub fn path(&self) -> &PathBuf {
        &self.storage_path
    }

    /// Load the memory document, creating an empty one if it does not exist.
    pub fn load(&self) -> DirectorMemory {
        if !self.storage_path.exists() {
            return DirectorMemory {
                version: 1,
                entries: Vec::new(),
            };
        }

        let data = fs::read_to_string(&self.storage_path).unwrap_or_default();
        serde_json::from_str(&data).unwrap_or_else(|_| DirectorMemory {
            version: 1,
            entries: Vec::new(),
        })
    }

    /// Replace the entire memory document.
    pub fn save(&self, memory: &DirectorMemory) -> Result<(), String> {
        let parent = self.storage_path.parent().ok_or("invalid storage path")?;
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;

        let data = serde_json::to_string_pretty(memory).map_err(|e| e.to_string())?;
        fs::write(&self.storage_path, data).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Get a single entry by category and key.
    pub fn get(&self, category: &str, key: &str) -> Option<MemoryEntry> {
        let memory = self.load();
        memory
            .entries
            .into_iter()
            .find(|e| e.category == category && e.key == key)
    }

    /// Upsert an entry. If an entry with the same category and key exists, it is replaced.
    pub fn set(
        &self,
        category: &str,
        key: &str,
        value: &str,
        context: Option<&str>,
        source: Option<&str>,
    ) -> Result<MemoryEntry, String> {
        let mut memory = self.load();
        let now = rfc3339_now();

        if let Some(existing) = memory
            .entries
            .iter_mut()
            .find(|e| e.category == category && e.key == key)
        {
            existing.value = value.to_string();
            existing.context = context.map(|s| s.to_string());
            existing.source = source.map(|s| s.to_string());
            existing.updated_at = now.clone();
            let entry = existing.clone();
            self.save(&memory)?;
            return Ok(entry);
        }

        let entry = MemoryEntry {
            id: random_id(),
            category: category.to_string(),
            key: key.to_string(),
            value: value.to_string(),
            context: context.map(|s| s.to_string()),
            source: source.map(|s| s.to_string()),
            created_at: now.clone(),
            updated_at: now,
        };
        memory.entries.push(entry.clone());
        self.save(&memory)?;
        Ok(entry)
    }

    /// Delete an entry by id.
    pub fn delete(&self, id: &str) -> Result<bool, String> {
        let mut memory = self.load();
        let original_len = memory.entries.len();
        memory.entries.retain(|e| e.id != id);
        if memory.entries.len() != original_len {
            self.save(&memory)?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// Delete all entries in a category.
    pub fn clear_category(&self, category: &str) -> Result<usize, String> {
        let mut memory = self.load();
        let before = memory.entries.len();
        memory.entries.retain(|e| e.category != category);
        let removed = before - memory.entries.len();
        if removed > 0 {
            self.save(&memory)?;
        }
        Ok(removed)
    }

    /// Find entries relevant to a prompt, ranked by simple word overlap.
    pub fn find_relevant(&self, prompt: &str, limit: usize) -> Vec<MemoryEntry> {
        let memory = self.load();
        let mut scored: Vec<(f32, MemoryEntry)> = memory
            .entries
            .into_iter()
            .map(|e| {
                let score = relevance_score(prompt, &e);
                (score, e)
            })
            .filter(|(score, _)| *score > 0.1)
            .collect();

        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        scored.into_iter().take(limit).map(|(_, e)| e).collect()
    }

    /// Import lessons from the lesson manager so the Director can see them as memory.
    pub fn import_lessons(&self, lessons: &[Lesson]) -> Result<usize, String> {
        let mut memory = self.load();
        let now = rfc3339_now();
        let mut added = 0;

        for lesson in lessons {
            let key = format!(
                "lesson_{}",
                slugify(&lesson.prompt.chars().take(40).collect::<String>())
            );
            if memory
                .entries
                .iter()
                .any(|e| e.category == CATEGORY_LESSON && e.key == key)
            {
                continue;
            }

            memory.entries.push(MemoryEntry {
                id: random_id(),
                category: CATEGORY_LESSON.to_string(),
                key,
                value: lesson.lesson.clone(),
                context: Some(format!(
                    "Wrong action: {}. Corrected action: {}.",
                    lesson.wrong_action, lesson.corrected_action
                )),
                source: Some("reflection".to_string()),
                created_at: now.clone(),
                updated_at: now.clone(),
            });
            added += 1;
        }

        if added > 0 {
            self.save(&memory)?;
        }
        Ok(added)
    }
}

/// Compute a simple relevance score between a prompt and a memory entry.
fn relevance_score(prompt: &str, entry: &MemoryEntry) -> f32 {
    let prompt_words: HashMap<String, usize> = word_counts(prompt);
    let entry_text = format!(
        "{} {} {} {}",
        entry.category,
        entry.key,
        entry.value,
        entry.context.as_deref().unwrap_or("")
    );
    let entry_words: HashMap<String, usize> = word_counts(&entry_text);

    if prompt_words.is_empty() || entry_words.is_empty() {
        return 0.0;
    }

    let mut matches = 0usize;
    for (word, count) in &prompt_words {
        matches += (*count).min(entry_words.get(word).copied().unwrap_or(0));
    }

    let denominator = prompt_words.len().max(entry_words.len()).max(1);
    matches as f32 / denominator as f32
}

fn word_counts(text: &str) -> HashMap<String, usize> {
    let mut counts = HashMap::new();
    for word in text
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty() && s.len() > 2)
    {
        *counts.entry(word.to_string()).or_insert(0) += 1;
    }
    counts
}

fn slugify(text: &str) -> String {
    text.to_lowercase()
        .replace(|c: char| !c.is_alphanumeric(), "_")
        .trim_matches('_')
        .to_string()
}

fn rfc3339_now() -> String {
    let now = SystemTime::now();
    let since_epoch = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    let secs = since_epoch.as_secs();
    // Format as RFC 3339 UTC manually since chrono is not a dependency.
    let days = secs / 86_400;
    let mut year = 1970;
    let mut remaining_days = days as i64;
    loop {
        let days_in_year = if is_leap_year(year) { 366 } else { 365 };
        if remaining_days < days_in_year {
            break;
        }
        remaining_days -= days_in_year;
        year += 1;
    }
    let month_lengths = if is_leap_year(year) {
        [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    } else {
        [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    };
    let mut month = 1;
    let mut day = remaining_days + 1;
    for (idx, len) in month_lengths.iter().enumerate() {
        if day <= *len as i64 {
            month = (idx + 1) as i32;
            break;
        }
        day -= *len as i64;
    }
    let day_secs = (secs % 86_400) as i64;
    let hour = day_secs / 3600;
    let minute = (day_secs % 3600) / 60;
    let second = day_secs % 60;
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        year, month, day, hour, minute, second
    )
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn random_id() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn must<T, E: std::fmt::Display>(result: Result<T, E>) -> T {
        match result {
            Ok(value) => value,
            Err(error) => panic!("{error}"),
        }
    }

    fn temp_store() -> DirectorMemoryStore {
        let tmp = std::env::temp_dir().join(format!("clipper_memory_test_{}.json", random_id()));
        DirectorMemoryStore { storage_path: tmp }
    }

    #[test]
    fn load_returns_empty_when_missing() {
        let store = temp_store();
        let memory = store.load();
        assert_eq!(memory.version, 1);
        assert!(memory.entries.is_empty());
    }

    #[test]
    fn set_and_get_entry() {
        let store = temp_store();
        let entry = must(store.set(
            CATEGORY_PREFERENCE,
            "brand_color",
            "#E04E39",
            None,
            Some("user"),
        ));
        assert_eq!(entry.category, CATEGORY_PREFERENCE);
        assert_eq!(entry.key, "brand_color");
        assert_eq!(entry.value, "#E04E39");

        let loaded = store.get(CATEGORY_PREFERENCE, "brand_color");
        assert!(loaded.is_some());
        assert_eq!(loaded.map(|e| e.value).unwrap_or_default(), "#E04E39");
    }

    #[test]
    fn set_updates_existing_entry() {
        let store = temp_store();
        must(store.set(CATEGORY_PREFERENCE, "voice", "Kevin", None, None));
        let updated = must(store.set(
            CATEGORY_PREFERENCE,
            "voice",
            "Rachel",
            Some("narration voice"),
            None,
        ));
        assert_eq!(updated.value, "Rachel");

        let memory = store.load();
        assert_eq!(memory.entries.len(), 1);
        assert_eq!(
            memory.entries[0].context.as_deref(),
            Some("narration voice")
        );
    }

    #[test]
    fn delete_existing_entry() {
        let store = temp_store();
        let entry = must(store.set(CATEGORY_FACT, "host", "Ada", None, None));
        assert!(must(store.delete(&entry.id)));
        assert!(store.get(CATEGORY_FACT, "host").is_none());
    }

    #[test]
    fn delete_missing_entry_returns_false() {
        let store = temp_store();
        assert!(!must(store.delete("nonexistent-id")));
    }

    #[test]
    fn find_relevant_ranks_by_overlap() {
        let store = temp_store();
        must(store.set(CATEGORY_PREFERENCE, "pacing", "fast cuts", None, None));
        must(store.set(CATEGORY_PREFERENCE, "brand_color", "#E04E39", None, None));
        must(store.set(
            CATEGORY_PATTERN,
            "intro",
            "always start with logo",
            None,
            None,
        ));

        let relevant = store.find_relevant("make this edit fast paced", 5);
        assert!(!relevant.is_empty());
        assert_eq!(relevant[0].key, "pacing");
    }

    #[test]
    fn import_lessons_adds_lesson_entries() {
        let store = temp_store();
        let lessons = vec![Lesson {
            prompt: "shorten this clip".to_string(),
            wrong_action: "trimmed the end".to_string(),
            corrected_action: "trimmed the start".to_string(),
            lesson: "When the user says 'shorten this', ask which edge.".to_string(),
        }];
        let added = must(store.import_lessons(&lessons));
        assert_eq!(added, 1);

        let memory = store.load();
        assert_eq!(memory.entries.len(), 1);
        assert_eq!(memory.entries[0].category, CATEGORY_LESSON);
    }

    #[test]
    fn import_lessons_is_idempotent() {
        let store = temp_store();
        let lessons = vec![Lesson {
            prompt: "shorten this clip".to_string(),
            wrong_action: "trimmed the end".to_string(),
            corrected_action: "trimmed the start".to_string(),
            lesson: "When the user says 'shorten this', ask which edge.".to_string(),
        }];
        assert_eq!(must(store.import_lessons(&lessons)), 1);
        assert_eq!(must(store.import_lessons(&lessons)), 0);
    }

    #[test]
    fn clear_category_removes_only_that_category() {
        let store = temp_store();
        must(store.set(CATEGORY_PREFERENCE, "a", "1", None, None));
        must(store.set(CATEGORY_FACT, "b", "2", None, None));
        let removed = must(store.clear_category(CATEGORY_PREFERENCE));
        assert_eq!(removed, 1);
        assert!(store.get(CATEGORY_PREFERENCE, "a").is_none());
        assert!(store.get(CATEGORY_FACT, "b").is_some());
    }

    #[test]
    fn rfc3339_now_is_valid_format() {
        let ts = rfc3339_now();
        // Should look like 2026-11-13T12:00:00Z
        assert_eq!(ts.len(), 20);
        assert!(ts.ends_with('Z'));
    }
}
