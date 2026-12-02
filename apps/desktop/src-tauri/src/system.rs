//! System-presence settings (DESIGN §4.7, §4.8 "General", "Keyboard shortcuts", "Menu bar & Dock",
//! "Window"): stored as one JSON setting and applied to the OS on launch and on every change.

use serde::{Deserialize, Serialize};
use specta::Type;

pub const KEY_SYSTEM_SETTINGS: &str = "system.settings";

/// Global shortcuts in `tauri-plugin-global-shortcut` syntax (`CommandOrControl+Alt+P`);
/// `None` = not bound.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", default)]
pub struct Shortcuts {
    pub toggle_pause: Option<String>,
    pub finish: Option<String>,
    pub start_break: Option<String>,
    pub start_previous: Option<String>,
    pub toggle_window: Option<String>,
    pub toggle_mini: Option<String>,
}

impl Default for Shortcuts {
    fn default() -> Self {
        let s = |k: &str| Some(format!("CommandOrControl+Alt+{k}"));
        Self {
            toggle_pause: s("P"),
            finish: s("F"),
            start_break: s("B"),
            start_previous: s("R"),
            toggle_window: s("O"),
            toggle_mini: s("M"),
        }
    }
}

impl Shortcuts {
    /// `(id, accelerator)` pairs for the bound shortcuts; ids match `Action`s in `control.rs`.
    pub fn bound(&self) -> Vec<(&'static str, &str)> {
        [
            ("togglePause", &self.toggle_pause),
            ("finish", &self.finish),
            ("startBreak", &self.start_break),
            ("startPrevious", &self.start_previous),
            ("toggleWindow", &self.toggle_window),
            ("toggleMini", &self.toggle_mini),
        ]
        .into_iter()
        .filter_map(|(id, s)| {
            s.as_deref()
                .filter(|s| !s.trim().is_empty())
                .map(|s| (id, s))
        })
        .collect()
    }
}

/// Do Not Disturb templates (ADR-041): best effort per OS, never a core promise.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", default)]
pub struct DndSettings {
    pub enabled: bool,
    /// macOS: names of Shortcuts (Shortcuts.app) to run when focus starts / ends.
    pub mac_on_shortcut: String,
    pub mac_off_shortcut: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", default)]
pub struct SystemSettings {
    /// Launch at login (mirrors the OS registration made by `tauri-plugin-autostart`).
    pub launch_at_login: bool,
    /// When launched at login, stay in the tray instead of opening the window.
    pub start_hidden: bool,
    /// Closing the main window hides it to the tray (the timer keeps running).
    pub close_to_tray: bool,
    /// macOS: show the remaining time as text next to the menu bar icon.
    pub menu_bar_text: bool,
    /// Hide the Dock icon (macOS) / taskbar button (Windows, Linux).
    pub hide_dock_icon: bool,
    /// During focus, hide the main window (out of the taskbar and Alt-Tab) until the reflection.
    pub hide_during_focus: bool,
    /// Open the mini player when a focus session starts.
    pub mini_on_focus: bool,
    /// Mini player opacity, 40–100 %.
    pub mini_opacity: u8,
    pub shortcuts: Shortcuts,
    pub dnd: DndSettings,
}

impl Default for SystemSettings {
    fn default() -> Self {
        Self {
            launch_at_login: false,
            start_hidden: true,
            close_to_tray: true,
            menu_bar_text: true,
            hide_dock_icon: false,
            hide_during_focus: false,
            mini_on_focus: false,
            mini_opacity: 100,
            shortcuts: Shortcuts::default(),
            dnd: DndSettings::default(),
        }
    }
}

impl SystemSettings {
    pub fn normalized(mut self) -> Self {
        self.mini_opacity = self.mini_opacity.clamp(40, 100);
        for s in [
            &mut self.shortcuts.toggle_pause,
            &mut self.shortcuts.finish,
            &mut self.shortcuts.start_break,
            &mut self.shortcuts.start_previous,
            &mut self.shortcuts.toggle_window,
            &mut self.shortcuts.toggle_mini,
        ] {
            if s.as_deref().is_some_and(|v| v.trim().is_empty()) {
                *s = None;
            }
        }
        self.dnd.mac_on_shortcut = self.dnd.mac_on_shortcut.trim().to_owned();
        self.dnd.mac_off_shortcut = self.dnd.mac_off_shortcut.trim().to_owned();
        self
    }
}

/// Result of applying settings: what the OS refused (shortcut conflicts, autostart errors).
#[derive(Debug, Clone, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatus {
    pub settings: SystemSettings,
    /// Shortcut id → error (already taken by another app, invalid accelerator, …).
    pub shortcut_errors: Vec<ShortcutError>,
    pub autostart_error: Option<String>,
    /// Whether this OS supports an automatic Do Not Disturb template.
    pub dnd_supported: bool,
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutError {
    pub id: String,
    pub error: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_json_falls_back_to_defaults() {
        let s: SystemSettings =
            serde_json::from_str(r#"{"miniOpacity": 10, "shortcuts": {"finish": " "}}"#).unwrap();
        let s = s.normalized();
        assert_eq!(s.mini_opacity, 40);
        assert!(s.close_to_tray);
        assert_eq!(s.shortcuts.finish, None);
        // A partially written shortcuts object keeps the other defaults.
        assert_eq!(
            s.shortcuts.toggle_pause.as_deref(),
            Some("CommandOrControl+Alt+P")
        );
        assert_eq!(s.shortcuts.bound().len(), 5);
    }
}
