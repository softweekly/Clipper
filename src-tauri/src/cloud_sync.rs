use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Supported cloud providers. Only `LocalDisk` is wired end-to-end today; it
/// acts like a remote provider but writes to a local folder. This keeps the
/// architecture provider-shaped so S3 / Dropbox / WebDAV can slot in later.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case", tag = "provider")]
pub enum CloudProvider {
    LocalDisk { folder: String },
}

/// A user's cloud-sync configuration. Stored as JSON next to the project file
/// in `~/.config/clipper/cloud-sync.json` (path resolved by `AppDirs`).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CloudSyncConfig {
    pub provider: Option<CloudProvider>,
    /// Per-project metadata: local path -> cloud id (usually the remote file name).
    pub project_ids: HashMap<String, String>,
    /// Unix timestamp of the last successful sync for a project.
    pub last_sync_at: HashMap<String, i64>,
}

/// Entry returned by `CloudStorage::list_projects`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudProjectEntry {
    pub id: String,
    pub name: String,
    pub updated_at: i64,
    pub size_bytes: u64,
}

/// Provider-agnostic cloud storage interface.
pub trait CloudStorage: Send + Sync {
    fn list_projects(&self) -> Result<Vec<CloudProjectEntry>, String>;
    fn upload_project(&self, id: &str, name: &str, data: &[u8]) -> Result<(), String>;
    fn download_project(&self, id: &str) -> Result<Vec<u8>, String>;
    fn delete_project(&self, id: &str) -> Result<(), String>;
}

/// Local-disk "provider": a folder containing `<id>.clipper` files and a
/// `<id>.meta.json` file for display metadata.
pub struct LocalDiskStorage {
    pub folder: PathBuf,
}

impl LocalDiskStorage {
    fn project_path(&self, id: &str) -> PathBuf {
        self.folder.join(format!("{}.clipper", id))
    }

    fn meta_path(&self, id: &str) -> PathBuf {
        self.folder.join(format!("{}.meta.json", id))
    }
}

impl CloudStorage for LocalDiskStorage {
    fn list_projects(&self) -> Result<Vec<CloudProjectEntry>, String> {
        let mut entries = Vec::new();
        if !self.folder.exists() {
            return Ok(entries);
        }
        for entry in std::fs::read_dir(&self.folder).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("clipper") {
                continue;
            }
            let id = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            let (name, updated_at, size_bytes) = 'from_meta: {
                let meta_path = self.meta_path(&id);
                if meta_path.exists() {
                    if let Ok(bytes) = std::fs::read(&meta_path) {
                        if let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                            break 'from_meta (
                                parsed["name"].as_str().unwrap_or(&id).to_string(),
                                parsed["updatedAt"].as_i64().unwrap_or(0),
                                parsed["sizeBytes"].as_u64().unwrap_or(0),
                            );
                        }
                    }
                }
                let metadata = entry.metadata().map_err(|e| e.to_string())?;
                (
                    id.clone(),
                    metadata
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_secs() as i64)
                        .unwrap_or(0),
                    metadata.len(),
                )
            };
            entries.push(CloudProjectEntry {
                id,
                name,
                updated_at,
                size_bytes,
            });
        }
        Ok(entries)
    }

    fn upload_project(&self, id: &str, name: &str, data: &[u8]) -> Result<(), String> {
        std::fs::create_dir_all(&self.folder).map_err(|e| e.to_string())?;
        std::fs::write(self.project_path(id), data).map_err(|e| e.to_string())?;
        let meta = serde_json::json!({
            "name": name,
            "updatedAt": unix_now(),
            "sizeBytes": data.len() as u64,
        });
        std::fs::write(self.meta_path(id), meta.to_string().into_bytes())
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    fn download_project(&self, id: &str) -> Result<Vec<u8>, String> {
        std::fs::read(self.project_path(id)).map_err(|e| e.to_string())
    }

    fn delete_project(&self, id: &str) -> Result<(), String> {
        let _ = std::fs::remove_file(self.project_path(id));
        let _ = std::fs::remove_file(self.meta_path(id));
        Ok(())
    }
}

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Build a concrete storage backend from a configured provider.
pub fn storage_from_provider(provider: &CloudProvider) -> Result<Box<dyn CloudStorage>, String> {
    match provider {
        CloudProvider::LocalDisk { folder } => Ok(Box::new(LocalDiskStorage {
            folder: PathBuf::from(folder),
        })),
    }
}

/// Read the cloud-sync config from disk, or return the default.
pub fn load_cloud_sync_config(path: &Path) -> CloudSyncConfig {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
        Err(_) => CloudSyncConfig::default(),
    }
}

/// Write the cloud-sync config to disk.
pub fn save_cloud_sync_config(path: &Path, config: &CloudSyncConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let data = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    std::fs::write(path, data.into_bytes()).map_err(|e| e.to_string())
}

/// Suggest a stable cloud id from a project name and path.
pub fn cloud_id_for_project(name: &str, local_path: &str) -> String {
    let slug = name
        .to_lowercase()
        .replace(|c: char| !c.is_alphanumeric(), "-")
        .replace("--", "-")
        .trim_matches('-')
        .to_string();
    let hash = format!("{:x}", crc32fast::hash(local_path.as_bytes()));
    if slug.is_empty() {
        hash
    } else {
        format!("{}-{}", slug, &hash[..8.min(hash.len())])
    }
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

    #[test]
    fn local_disk_storage_round_trips_project() {
        let dir = must(tempfile::tempdir().map_err(|e| e.to_string()));
        let storage = LocalDiskStorage {
            folder: dir.path().to_path_buf(),
        };

        let entries = must(storage.list_projects());
        assert!(entries.is_empty());

        must(storage.upload_project("proj-1", "My Video", b"hello project"));
        let entries = must(storage.list_projects());
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].id, "proj-1");
        assert_eq!(entries[0].name, "My Video");
        assert_eq!(entries[0].size_bytes, 13);
        assert!(entries[0].updated_at > 0);

        let data = must(storage.download_project("proj-1"));
        assert_eq!(data, b"hello project");

        must(storage.delete_project("proj-1"));
        let entries = must(storage.list_projects());
        assert!(entries.is_empty());
    }

    #[test]
    fn cloud_id_slugifies_and_hashes_path() {
        let id = cloud_id_for_project("My Great Video!", "/home/user/videos/great.clipper");
        assert!(id.starts_with("my-great-video-"));
        assert!(id.len() > "my-great-video-".len());
    }

    #[test]
    fn cloud_id_falls_back_to_hash_when_name_is_empty() {
        let id = cloud_id_for_project("!@#$%", "/path/to/project.clipper");
        assert!(!id.is_empty());
    }

    #[test]
    fn config_round_trips_through_file() {
        let dir = must(tempfile::tempdir().map_err(|e| e.to_string()));
        let path = dir.path().join("cloud-sync.json");
        let config = CloudSyncConfig {
            provider: Some(CloudProvider::LocalDisk {
                folder: "/tmp/cloud".to_string(),
            }),
            project_ids: {
                let mut m = HashMap::new();
                m.insert("/local/project.clipper".to_string(), "cloud-id".to_string());
                m
            },
            last_sync_at: {
                let mut m = HashMap::new();
                m.insert("/local/project.clipper".to_string(), 1234567890);
                m
            },
        };

        must(save_cloud_sync_config(&path, &config));
        let loaded = load_cloud_sync_config(&path);
        assert_eq!(loaded.provider, config.provider);
        assert_eq!(loaded.project_ids, config.project_ids);
        assert_eq!(loaded.last_sync_at, config.last_sync_at);
    }
}
