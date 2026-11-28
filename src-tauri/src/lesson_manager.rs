use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Lesson {
    pub prompt: String,
    pub wrong_action: String,
    pub corrected_action: String,
    pub lesson: String,
}

pub struct LessonManager {
    storage_path: PathBuf,
}

impl LessonManager {
    pub fn new(app_handle: &AppHandle) -> Self {
        let storage_path = app_handle
            .path()
            .app_config_dir()
            .expect("failed to get app config dir")
            .join("director_lessons.json");

        Self { storage_path }
    }

    pub fn load_lessons(&self) -> Vec<Lesson> {
        if !self.storage_path.exists() {
            return Vec::new();
        }

        let data = fs::read_to_string(&self.storage_path).unwrap_or_default();
        serde_json::from_str(&data).unwrap_or_default()
    }

    pub fn save_lesson(&self, lesson: Lesson) -> Result<(), String> {
        let mut lessons = self.load_lessons();
        lessons.push(lesson);

        let data = serde_json::to_string_pretty(&lessons).map_err(|e| e.to_string())?;
        fs::write(&self.storage_path, data).map_err(|e| e.to_string())?;

        Ok(())
    }

    pub fn find_relevant_lessons(&self, prompt: &str, limit: usize) -> Vec<Lesson> {
        let lessons = self.load_lessons();
        let mut scored: Vec<(f32, Lesson)> = lessons
            .into_iter()
            .map(|l| {
                let score = self.calculate_relevance(&l.prompt, prompt);
                (score, l)
            })
            .filter(|(score, _)| *score > 0.2) // Simple threshold
            .collect();

        scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
        scored.into_iter().take(limit).map(|(_, l)| l).collect()
    }

    fn calculate_relevance(&self, s1: &str, s2: &str) -> f32 {
        let s1 = s1.to_lowercase();
        let s2 = s2.to_lowercase();

        if s1 == s2 {
            return 1.0;
        }

        let words1: Vec<&str> = s1.split_whitespace().collect();
        let words2: Vec<&str> = s2.split_whitespace().collect();

        let matches = words1.iter().filter(|w| words2.contains(w)).count();
        matches as f32 / words1.len().max(1) as f32
    }
}
