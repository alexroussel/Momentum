//! Database backups: a daily automatic copy (rotation of 7), manual copies, restore.

use crate::state::AppState;
use serde::Serialize;
use specta::Type;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

const AUTO_PREFIX: &str = "auto-";
const MANUAL_PREFIX: &str = "manual-";
const EXT: &str = ".sqlite3";
const KEEP_AUTO: usize = 7;
const AUTO_EVERY: Duration = Duration::from_secs(20 * 3600);

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub name: String,
    #[specta(type = i32)]
    pub created_at: i64,
    #[specta(type = i32)]
    pub size_bytes: i64,
    pub automatic: bool,
}

pub fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn stamp() -> String {
    jiff::ZonedDateTime::now()
        .strftime("%Y%m%d-%H%M%S")
        .to_string()
}

fn modified_ms(path: &Path) -> i64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// Backups in the folder, newest first.
pub fn list(app: &AppHandle) -> Result<Vec<BackupInfo>, String> {
    let mut out: Vec<BackupInfo> = std::fs::read_dir(dir(app)?)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let automatic = name.starts_with(AUTO_PREFIX);
            if !name.ends_with(EXT) || !(automatic || name.starts_with(MANUAL_PREFIX)) {
                return None;
            }
            let path = entry.path();
            Some(BackupInfo {
                created_at: modified_ms(&path),
                size_bytes: entry
                    .metadata()
                    .map_or(0, |m| i64::try_from(m.len()).unwrap_or(0)),
                automatic,
                name,
            })
        })
        .collect();
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.name.cmp(&a.name)));
    Ok(out)
}

fn create(app: &AppHandle, state: &AppState, prefix: &str) -> Result<BackupInfo, String> {
    let name = format!("{prefix}{}{EXT}", stamp());
    let path = dir(app)?.join(&name);
    if path.exists() {
        return Err("a backup was just made, try again in a second".into());
    }
    state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .backup_to(&path)
        .map_err(|e| e.to_string())?;
    list(app)?
        .into_iter()
        .find(|b| b.name == name)
        .ok_or_else(|| "backup not found after writing it".into())
}

pub fn backup_now(app: &AppHandle, state: &AppState) -> Result<BackupInfo, String> {
    create(app, state, MANUAL_PREFIX)
}

/// Makes the daily automatic backup if the last one is old enough, then keeps the newest 7.
pub fn auto_backup(app: &AppHandle, state: &AppState) -> Result<(), String> {
    let backups = list(app)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX));
    let latest_auto = backups.iter().find(|b| b.automatic).map(|b| b.created_at);
    if latest_auto.is_none_or(|t| now - t >= AUTO_EVERY.as_millis() as i64) {
        create(app, state, AUTO_PREFIX)?;
    }
    let dir = dir(app)?;
    for old in list(app)?
        .into_iter()
        .filter(|b| b.automatic)
        .skip(KEEP_AUTO)
    {
        let _ = std::fs::remove_file(dir.join(old.name));
    }
    Ok(())
}

/// Restores a backup by name (only files from the backups folder). A safety copy of the current
/// database is made first so a restore can itself be undone.
pub fn restore(app: &AppHandle, state: &AppState, name: &str) -> Result<(), String> {
    if name.contains(['/', '\\']) || name.contains("..") || !name.ends_with(EXT) {
        return Err("invalid backup name".into());
    }
    let path = dir(app)?.join(name);
    if !path.is_file() {
        return Err("backup not found".into());
    }
    create(app, state, MANUAL_PREFIX)?;
    state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .restore_from(&path)
        .map_err(|e| e.to_string())
}
