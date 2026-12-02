//! Window tracker (DESIGN §6.7, ADR-051): while no session runs, a window whose title or app
//! name contains a configured keyword brings up a small "Start a session on …?" prompt (at most
//! once per keyword per cooldown). Desktop notifications can't carry a Start button on every
//! OS, so the prompt is a tiny always-on-top window of our own.

use crate::state::AppState;
use momentum_core::automation::{Action, StartParams};
use momentum_core::integrations::{match_window, TrackerSettings, KEY_TRACKER_SETTINGS};
use momentum_core::timer::Phase;
use serde::Serialize;
use specta::Type;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "prompt";
const POLL: Duration = Duration::from_secs(4);
const PROMPT_FOR: Duration = Duration::from_secs(20);
const WIDTH: f64 = 360.0;
const HEIGHT: f64 = 96.0;

static GENERATION: AtomicU64 = AtomicU64::new(0);

/// What the prompt window shows.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct TrackerPrompt {
    pub keyword: String,
    pub category_id: Option<String>,
    /// The window title that matched.
    pub window: String,
}

pub fn spawn(app: &AppHandle) {
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("window-tracker".into())
        .spawn(move || {
            let own_pid = std::process::id();
            let mut last: HashMap<String, Instant> = HashMap::new();
            loop {
                std::thread::sleep(POLL);
                let state = app.state::<AppState>();
                let (settings, rules) = {
                    let Ok(store) = state.store.lock() else {
                        continue;
                    };
                    let settings: TrackerSettings = store
                        .get_setting(KEY_TRACKER_SETTINGS)
                        .ok()
                        .flatten()
                        .unwrap_or_default();
                    if !settings.enabled {
                        continue;
                    }
                    (settings, store.list_tracker_rules().unwrap_or_default())
                };
                if rules.is_empty() || state.engine.snapshot().phase != Phase::Idle {
                    continue;
                }
                if state.integrations.prompt.lock().is_ok_and(|p| p.is_some()) {
                    continue;
                }
                let Some(fg) = crate::blocker::apps::foreground() else {
                    continue;
                };
                if fg.pid == own_pid {
                    continue;
                }
                let app_name = format!("{} {}", fg.identity.name, fg.identity.exe);
                let Some(rule) = match_window(&rules, &fg.title, &app_name) else {
                    continue;
                };
                let cooldown = Duration::from_secs(u64::from(settings.cooldown_min.max(1)) * 60);
                if last.get(&rule.id).is_some_and(|t| t.elapsed() < cooldown) {
                    continue;
                }
                last.insert(rule.id.clone(), Instant::now());
                show(
                    &app,
                    TrackerPrompt {
                        keyword: rule.keyword.clone(),
                        category_id: rule.category_id.clone(),
                        window: fg.title.chars().take(120).collect(),
                    },
                );
            }
        });
    if let Err(e) = spawned {
        log::warn!("window tracker: could not start: {e}");
    }
}

/// Shows the prompt (also used by Settings › "Test").
pub fn show(app: &AppHandle, prompt: TrackerPrompt) {
    if let Ok(mut p) = app.state::<AppState>().integrations.prompt.lock() {
        *p = Some(prompt);
    }
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = handle.get_webview_window(LABEL) {
            let _ = w.emit("prompt-refresh", ());
            let _ = w.show();
            return;
        }
        let mut builder =
            WebviewWindowBuilder::new(&handle, LABEL, WebviewUrl::App("index.html".into()))
                .title("Momentum")
                .inner_size(WIDTH, HEIGHT)
                .resizable(false)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .focused(false);
        if let Ok(Some(monitor)) = handle.primary_monitor() {
            let scale = monitor.scale_factor();
            let size = monitor.size().to_logical::<f64>(scale);
            let pos = monitor.position().to_logical::<f64>(scale);
            builder = builder.position(pos.x + size.width - WIDTH - 24.0, pos.y + 48.0);
        }
        if let Err(e) = builder.build() {
            log::warn!("window tracker: could not show the prompt: {e}");
        }
    });
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(PROMPT_FOR).await;
        if GENERATION.load(Ordering::SeqCst) == generation {
            close(&handle);
        }
    });
}

pub fn current(app: &AppHandle) -> Option<TrackerPrompt> {
    app.state::<AppState>()
        .integrations
        .prompt
        .lock()
        .ok()
        .and_then(|p| p.clone())
}

/// The prompt's buttons.
pub fn respond(app: &AppHandle, start: bool) -> Result<(), String> {
    let prompt = current(app);
    close(app);
    if let (true, Some(p)) = (start, prompt) {
        crate::control::perform(
            app,
            Action::Start(StartParams {
                intent: Some(p.keyword),
                category_id: p.category_id,
                ..StartParams::default()
            }),
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn close(app: &AppHandle) {
    if let Ok(mut p) = app.state::<AppState>().integrations.prompt.lock() {
        *p = None;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = handle.get_webview_window(LABEL) {
            let _ = w.close();
        }
    });
}
