//! Auto-update (ADR-053): signed updates from the latest GitHub Release (`latest.json`,
//! minisign signature checked against the public key embedded in `tauri.conf.json`).
//! Checked in the background a minute after launch and then every 6 hours (opt-out in
//! Settings › About); installing always waits for the user ("Restart to update").

use crate::events::UpdateAvailable;
use crate::state::AppState;
use serde::Serialize;
use specta::Type;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tauri_specta::Event;

pub const KEY_AUTO_UPDATE: &str = "updates.autoCheck";
const FIRST_CHECK: Duration = Duration::from_secs(60);
const EVERY: Duration = Duration::from_secs(6 * 3600);

/// A newer version announced by the release feed.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    /// Release notes (Markdown).
    pub notes: Option<String>,
}

#[derive(Default)]
pub struct UpdateState {
    pending: Mutex<Option<Update>>,
}

impl From<&Update> for UpdateInfo {
    fn from(u: &Update) -> Self {
        Self {
            version: u.version.clone(),
            current_version: u.current_version.clone(),
            notes: u.body.clone().filter(|b| !b.trim().is_empty()),
        }
    }
}

pub fn auto_check_enabled(app: &AppHandle) -> bool {
    app.state::<AppState>()
        .store
        .lock()
        .ok()
        .and_then(|s| s.get_setting::<bool>(KEY_AUTO_UPDATE).ok().flatten())
        .unwrap_or(true)
}

/// Asks the release feed; remembers the update so `install` can apply it.
pub async fn check(app: &AppHandle) -> Result<Option<UpdateInfo>, String> {
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| format!("could not check for updates: {e}"))?;
    let info = update.as_ref().map(UpdateInfo::from);
    if let Ok(mut p) = app.state::<UpdateState>().pending.lock() {
        *p = update;
    }
    Ok(info)
}

/// Downloads, verifies and installs the pending update, then restarts.
pub async fn install(app: &AppHandle) -> Result<(), String> {
    let update = match app
        .state::<UpdateState>()
        .pending
        .lock()
        .ok()
        .and_then(|p| p.clone())
    {
        Some(u) => u,
        None => {
            check(app).await?;
            app.state::<UpdateState>()
                .pending
                .lock()
                .ok()
                .and_then(|p| p.clone())
                .ok_or("Momentum is up to date")?
        }
    };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| format!("the update could not be installed: {e}"))?;
    app.restart();
}

/// Background checks (release builds only: dev builds have no matching release).
pub fn spawn(app: &AppHandle) {
    if cfg!(debug_assertions) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        loop {
            if auto_check_enabled(&app) {
                match check(&app).await {
                    Ok(Some(info)) => {
                        let _ = UpdateAvailable(info).emit(&app);
                    }
                    Ok(None) => {}
                    Err(e) => log::info!("{e}"),
                }
            }
            tokio::time::sleep(EVERY).await;
        }
    });
}
