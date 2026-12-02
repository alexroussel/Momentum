//! Windows and OS integration around the timer (phase 5): main window show/hide, the mini
//! player, close-to-tray, Dock/taskbar visibility, launch at login, global shortcuts, and the
//! focus hooks (hide during focus, mini player on focus, Do Not Disturb).

use crate::state::AppState;
use crate::system::{ShortcutError, SystemSettings, SystemStatus, KEY_SYSTEM_SETTINGS};
use crate::{control, dnd, tray};
use momentum_core::automation::Action;
use momentum_core::timer::TimerEvent;
use std::str::FromStr;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub const MINI_LABEL: &str = "mini";
const MINI_WIDTH: f64 = 272.0;
const MINI_HEIGHT: f64 = 64.0;

// ---------------------------------------------------------------------------------------------
// Main window
// ---------------------------------------------------------------------------------------------

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn hide_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
}

pub fn toggle_main(app: &AppHandle) {
    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    let visible = w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false);
    if visible && w.is_focused().unwrap_or(false) {
        let _ = w.hide();
    } else {
        show_main(app);
    }
}

/// Quits for real (the close button only hides to the tray when that option is on).
pub fn quit(app: &AppHandle) {
    app.state::<AppState>()
        .quitting
        .store(true, Ordering::SeqCst);
    crate::cli::cleanup(app);
    app.exit(0);
}

/// Close requested on the main window: hide to the tray instead of quitting when enabled.
pub fn on_main_close_requested(app: &AppHandle, api: &tauri::CloseRequestApi) {
    let state = app.state::<AppState>();
    if state.quitting.load(Ordering::SeqCst) || state.smoke_test {
        return;
    }
    let close_to_tray = state.system.lock().map(|s| s.close_to_tray).unwrap_or(true);
    if close_to_tray && tray::is_available(app) {
        api.prevent_close();
        hide_main(app);
    } else {
        crate::cli::cleanup(app);
    }
}

// ---------------------------------------------------------------------------------------------
// Mini player
// ---------------------------------------------------------------------------------------------

pub fn open_mini(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MINI_LABEL) {
        let _ = w.show();
        return;
    }
    let mut builder =
        WebviewWindowBuilder::new(app, MINI_LABEL, WebviewUrl::App("index.html".into()))
            .title("Momentum")
            .inner_size(MINI_WIDTH, MINI_HEIGHT)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible_on_all_workspaces(true)
            .focused(false);
    // First run: top-right corner of the primary monitor (window-state restores it afterwards).
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let size = monitor.size().to_logical::<f64>(scale);
        let pos = monitor.position().to_logical::<f64>(scale);
        builder = builder.position(pos.x + size.width - MINI_WIDTH - 24.0, pos.y + 48.0);
    }
    if let Err(e) = builder.build() {
        log::warn!("could not open the mini player: {e}");
    }
}

pub fn close_mini(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MINI_LABEL) {
        let _ = w.close();
    }
    app.state::<AppState>()
        .auto_mini
        .store(false, Ordering::SeqCst);
}

pub fn toggle_mini(app: &AppHandle) {
    if app.get_webview_window(MINI_LABEL).is_some() {
        close_mini(app);
    } else {
        open_mini(app);
    }
}

// ---------------------------------------------------------------------------------------------
// Focus hooks
// ---------------------------------------------------------------------------------------------

/// Reacts to timer events with the system-presence options.
pub fn on_timer_event(app: &AppHandle, event: TimerEvent) {
    let state = app.state::<AppState>();
    let settings = match state.system.lock() {
        Ok(s) => s.clone(),
        Err(_) => return,
    };
    match event {
        TimerEvent::SessionStart => {
            if settings.mini_on_focus && app.get_webview_window(MINI_LABEL).is_none() {
                open_mini(app);
                state.auto_mini.store(true, Ordering::SeqCst);
            }
            if settings.hide_during_focus {
                hide_main(app);
            }
            if settings.dnd.enabled {
                dnd::set(&settings.dnd, true);
            }
        }
        // The reflection needs the window; Do Not Disturb ends with the focus session.
        TimerEvent::ReflectionStart | TimerEvent::SessionEnd | TimerEvent::StopWorking => {
            if event == TimerEvent::ReflectionStart && settings.hide_during_focus {
                show_main(app);
            }
            if event == TimerEvent::ReflectionStart && state.auto_mini.load(Ordering::SeqCst) {
                close_mini(app);
            }
            if settings.dnd.enabled {
                dnd::set(&settings.dnd, false);
            }
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

/// Stores and applies new settings; returns what the OS accepted.
pub fn save_settings(app: &AppHandle, settings: SystemSettings) -> Result<SystemStatus, String> {
    let settings = settings.normalized();
    let state = app.state::<AppState>();
    state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .set_setting(KEY_SYSTEM_SETTINGS, &settings)
        .map_err(|e| e.to_string())?;
    *state.system.lock().map_err(|e| e.to_string())? = settings;
    Ok(apply(app))
}

static LAST_STATUS: std::sync::Mutex<Option<SystemStatus>> = std::sync::Mutex::new(None);

/// The settings with what the OS accepted at the last `apply`.
pub fn apply_status(app: &AppHandle) -> SystemStatus {
    if let Some(status) = LAST_STATUS.lock().ok().and_then(|s| s.clone()) {
        return status;
    }
    SystemStatus {
        settings: app
            .state::<AppState>()
            .system
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default(),
        dnd_supported: dnd::supported(),
        ..Default::default()
    }
}

/// Applies the current settings to the OS (Dock icon, autostart, shortcuts, tray).
pub fn apply(app: &AppHandle) -> SystemStatus {
    let status = apply_inner(app);
    if let Ok(mut last) = LAST_STATUS.lock() {
        *last = Some(status.clone());
    }
    status
}

fn apply_inner(app: &AppHandle) -> SystemStatus {
    let state = app.state::<AppState>();
    let mut settings = state.system.lock().map(|s| s.clone()).unwrap_or_default();
    let mut status = SystemStatus {
        dnd_supported: dnd::supported(),
        ..Default::default()
    };
    if state.smoke_test {
        status.settings = settings;
        return status;
    }

    apply_dock_icon(app, settings.hide_dock_icon && tray::is_available(app));

    // Launch at login: the OS registration is the truth; report failures instead of lying.
    let autolaunch = app.autolaunch();
    let enabled = autolaunch.is_enabled().unwrap_or(false);
    if settings.launch_at_login != enabled {
        let result = if settings.launch_at_login {
            autolaunch.enable()
        } else {
            autolaunch.disable()
        };
        if let Err(e) = result {
            status.autostart_error = Some(e.to_string());
            settings.launch_at_login = enabled;
        }
    }

    status.shortcut_errors = register_shortcuts(app, &settings);
    tray::refresh(app, true);
    status.settings = settings;
    status
}

fn apply_dock_icon(app: &AppHandle, hide: bool) {
    #[cfg(target_os = "macos")]
    {
        let policy = if hide {
            tauri::ActivationPolicy::Accessory
        } else {
            tauri::ActivationPolicy::Regular
        };
        let _ = app.set_activation_policy(policy);
    }
    #[cfg(not(target_os = "macos"))]
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_skip_taskbar(hide);
    }
}

fn shortcut_action(id: &str) -> Option<Action> {
    Some(match id {
        "togglePause" => Action::TogglePause,
        "finish" => Action::Finish,
        "startBreak" => Action::Break,
        "startPrevious" => Action::StartPrevious,
        "toggleWindow" => Action::ToggleWindow,
        "toggleMini" => Action::ToggleMini,
        _ => return None,
    })
}

fn register_shortcuts(app: &AppHandle, settings: &SystemSettings) -> Vec<ShortcutError> {
    let gs = app.global_shortcut();
    if let Err(e) = gs.unregister_all() {
        log::warn!("could not clear global shortcuts: {e}");
    }
    let mut errors = Vec::new();
    for (id, accel) in settings.shortcuts.bound() {
        let Some(action) = shortcut_action(id) else {
            continue;
        };
        let result = Shortcut::from_str(accel)
            .map_err(|e| e.to_string())
            .and_then(|sc| {
                gs.on_shortcut(sc, move |app, _, event| {
                    if event.state == ShortcutState::Pressed {
                        if let Err(e) = control::perform(app, action.clone()) {
                            log::info!("shortcut: {e}");
                        }
                    }
                })
                .map_err(|e| e.to_string())
            });
        if let Err(error) = result {
            errors.push(ShortcutError {
                id: id.to_owned(),
                error,
            });
        }
    }
    errors
}
