pub use crate::blueprint::{ReferenceAsset, ReferenceKind};
use crate::media_engine::ensure_app_dirs;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const REFERENCES_DIR: &str = "References";
const REFERENCES_FILE: &str = "references.json";

#[derive(Debug, Default, Serialize, Deserialize)]
struct ReferencesFile {
    references: Vec<ReferenceAsset>,
}

/// Manager for the project's reference bank: style notes, reference images,
/// and reference videos that the AI Director should keep consistent across
/// scenes and generations.
#[derive(Debug, Clone)]
pub struct ReferenceBank {
    base_dir: PathBuf,
}

impl ReferenceBank {
    /// Create a manager that stores references next to the media pool.
    pub fn new() -> Result<Self, String> {
        let dirs = ensure_app_dirs()?;
        let base = Path::new(&dirs.media_pool)
            .parent()
            .ok_or("media pool has no parent folder")?
            .to_path_buf();
        Ok(Self::with_base_dir(base))
    }

    /// Create a manager rooted at `base/References`. Useful in tests.
    pub fn with_base_dir(base_dir: PathBuf) -> Self {
        Self { base_dir }
    }

    fn references_dir(&self) -> Result<PathBuf, String> {
        let path = self.base_dir.join(REFERENCES_DIR);
        std::fs::create_dir_all(&path)
            .map_err(|e| format!("could not create references dir: {e}"))?;
        Ok(path)
    }

    fn index_path(&self) -> Result<PathBuf, String> {
        Ok(self.references_dir()?.join(REFERENCES_FILE))
    }

    fn load_index(&self) -> Result<ReferencesFile, String> {
        let path = self.index_path()?;
        if !path.exists() {
            return Ok(ReferencesFile::default());
        }
        let text = std::fs::read_to_string(&path)
            .map_err(|e| format!("could not read references: {e}"))?;
        serde_json::from_str(&text).map_err(|e| format!("references file is corrupted: {e}"))
    }

    fn save_index(&self, file: &ReferencesFile) -> Result<(), String> {
        let path = self.index_path()?;
        let text = serde_json::to_string_pretty(file)
            .map_err(|e| format!("could not serialize references: {e}"))?;
        std::fs::write(&path, text).map_err(|e| format!("could not write references: {e}"))?;
        Ok(())
    }

    fn slugify(input: &str) -> String {
        input
            .to_ascii_lowercase()
            .replace(|c: char| !c.is_alphanumeric(), "-")
            .replace("--", "-")
            .trim_matches('-')
            .to_string()
    }

    fn next_id() -> String {
        format!("ref-{}", uuid())
    }

    /// Duration in seconds from an ffprobe metadata blob, if it reports one.
    ///
    /// Split out so it can be tested with a fixture — probing real media needs
    /// FFmpeg and a usable file.
    fn duration_from_metadata(metadata: &serde_json::Value) -> Option<f64> {
        let raw = metadata.get("format")?.get("duration")?;
        let seconds = match raw {
            serde_json::Value::String(text) => text.parse::<f64>().ok(),
            serde_json::Value::Number(number) => number.as_f64(),
            _ => None,
        }?;
        if seconds.is_finite() && seconds > 0.0 {
            Some(seconds)
        } else {
            None
        }
    }

    /// Add a reference asset. If `source_path` is provided and the file exists,
    /// it is copied into the managed references folder so the original can be
    /// moved or deleted without breaking the project.
    pub fn add_reference(
        &self,
        name: Option<String>,
        description: String,
        kind: ReferenceKind,
        source_path: Option<String>,
    ) -> Result<ReferenceAsset, String> {
        if description.trim().is_empty() {
            return Err("reference description is required".to_string());
        }

        let stored_path = if let Some(src) = source_path {
            let src_path = Path::new(&src);
            if !src_path.is_file() {
                return Err(format!("source file not found: {src}"));
            }
            let ext = src_path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let base = name.as_deref().unwrap_or("reference");
            let target_dir = self.references_dir()?;
            let target = target_dir.join(format!("{}-{}.{}", Self::slugify(base), uuid(), ext));
            std::fs::copy(src_path, &target)
                .map_err(|e| format!("could not copy reference file: {e}"))?;
            Some(target.to_string_lossy().to_string())
        } else {
            None
        };

        let mut file = self.load_index()?;
        // Probe the stored copy (not the original) so the duration belongs to the
        // file this reference actually points at. A failure is not fatal: the
        // reference is still usable, consumers just fall back to frame zero.
        let duration = stored_path.as_deref().and_then(|path| {
            crate::media_engine::MediaEngine::get_metadata(Path::new(path))
                .ok()
                .and_then(|metadata| Self::duration_from_metadata(&metadata))
        });
        let reference = ReferenceAsset {
            id: Self::next_id(),
            name,
            path: stored_path,
            kind,
            description,
            duration,
        };
        file.references.push(reference.clone());
        self.save_index(&file)?;
        Ok(reference)
    }

    /// Remove a reference by id. The copied file (if any) is deleted along
    /// with the index entry.
    pub fn remove_reference(&self, id: &str) -> Result<(), String> {
        let mut file = self.load_index()?;
        let position = file
            .references
            .iter()
            .position(|r| r.id == id)
            .ok_or_else(|| format!("reference '{id}' not found"))?;
        let removed = file.references.remove(position);
        if let Some(path) = removed.path {
            let _ = std::fs::remove_file(path);
        }
        self.save_index(&file)
    }

    /// Return all stored references.
    pub fn list_references(&self) -> Result<Vec<ReferenceAsset>, String> {
        Ok(self.load_index()?.references)
    }
}

fn uuid() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    format!(
        "{:08x}-{:04x}-{:04x}-{:04x}-{:012x}",
        u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
        u16::from_le_bytes([bytes[4], bytes[5]]),
        u16::from_le_bytes([bytes[6], bytes[7]]),
        u16::from_le_bytes([bytes[8], bytes[9]]),
        u64::from_le_bytes([
            bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15], 0, 0,
        ]) & 0x0000_ffff_ffff_ffff
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn make_bank() -> Result<(ReferenceBank, PathBuf), Box<dyn std::error::Error>> {
        let dir = std::env::temp_dir().join(format!("clipper-ref-test-{}", uuid()));
        std::fs::create_dir_all(&dir)?;
        Ok((ReferenceBank::with_base_dir(dir.clone()), dir))
    }

    fn temp_file(
        dir: &Path,
        name: &str,
        content: &str,
    ) -> Result<PathBuf, Box<dyn std::error::Error>> {
        let path = dir.join(name);
        let mut file = std::fs::File::create(&path)?;
        file.write_all(content.as_bytes())?;
        Ok(path)
    }

    #[test]
    fn rejects_empty_description() -> Result<(), Box<dyn std::error::Error>> {
        let (bank, _dir) = make_bank()?;
        assert!(bank
            .add_reference(None, "   ".to_string(), ReferenceKind::Style, None)
            .is_err());
        Ok(())
    }

    #[test]
    fn style_reference_round_trips() -> Result<(), Box<dyn std::error::Error>> {
        let (bank, _dir) = make_bank()?;
        let reference = bank.add_reference(
            Some("Mood".to_string()),
            "Warm sunset color grade, handheld documentary feel".to_string(),
            ReferenceKind::Style,
            None,
        )?;
        assert!(reference.path.is_none());
        assert_eq!(reference.kind, ReferenceKind::Style);

        let list = bank.list_references()?;
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, reference.id);

        bank.remove_reference(&reference.id)?;
        assert!(bank.list_references()?.is_empty());
        Ok(())
    }

    #[test]
    fn file_reference_is_copied() -> Result<(), Box<dyn std::error::Error>> {
        let (bank, dir) = make_bank()?;
        let source = temp_file(
            &dir,
            "source.png",
            "fake image bytes (tests do not read pixels)",
        )?;

        let reference = bank.add_reference(
            Some("Logo".to_string()),
            "Brand logo on transparent background".to_string(),
            ReferenceKind::Image,
            Some(source.to_string_lossy().to_string()),
        )?;

        assert!(reference.path.is_some());
        let path = reference.path.as_ref().ok_or("missing reference path")?;
        assert!(Path::new(path).exists());
        assert_eq!(reference.kind, ReferenceKind::Image);

        bank.remove_reference(&reference.id)?;
        assert!(!Path::new(path).exists());
        assert!(bank.list_references()?.is_empty());
        Ok(())
    }

    #[test]
    fn unknown_reference_remove_fails() -> Result<(), Box<dyn std::error::Error>> {
        let (bank, _dir) = make_bank()?;
        assert!(bank.remove_reference("ref-missing").is_err());
        Ok(())
    }
}

#[cfg(test)]
mod duration_tests {
    use super::ReferenceBank;
    use serde_json::json;

    #[test]
    fn reads_a_string_duration() {
        // ffprobe emits durations as strings.
        let metadata = json!({ "format": { "duration": "12.500000" } });
        assert_eq!(ReferenceBank::duration_from_metadata(&metadata), Some(12.5));
    }

    #[test]
    fn reads_a_numeric_duration() {
        let metadata = json!({ "format": { "duration": 4.25 } });
        assert_eq!(ReferenceBank::duration_from_metadata(&metadata), Some(4.25));
    }

    #[test]
    fn ignores_missing_or_unusable_durations() {
        assert_eq!(ReferenceBank::duration_from_metadata(&json!({})), None);
        assert_eq!(
            ReferenceBank::duration_from_metadata(&json!({ "format": {} })),
            None
        );
        assert_eq!(
            ReferenceBank::duration_from_metadata(&json!({ "format": { "duration": "N/A" } })),
            None
        );
        assert_eq!(
            ReferenceBank::duration_from_metadata(&json!({ "format": { "duration": "0" } })),
            None,
            "a zero duration is not useful for sampling"
        );
        assert_eq!(
            ReferenceBank::duration_from_metadata(&json!({ "format": { "duration": "-3" } })),
            None
        );
    }
}
