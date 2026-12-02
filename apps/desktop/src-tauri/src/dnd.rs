//! Do Not Disturb templates (PLAN R7, ADR-041). No OS offers a public, reliable toggle, so this is
//! best effort and runs in the background (never blocks the timer):
//! - macOS: runs the user's Shortcuts (`shortcuts run "<name>"`), e.g. one that turns a Focus on.
//! - Linux (GNOME): `gsettings set org.gnome.desktop.notifications show-banners false|true`.
//! - Windows: no public API for Focus Assist / Do Not Disturb — not supported (the settings page
//!   offers to open the system notification settings instead).

use crate::system::DndSettings;

pub fn supported() -> bool {
    cfg!(any(target_os = "macos", target_os = "linux"))
}

/// Turns Do Not Disturb on (`true`) or off.
pub fn set(settings: &DndSettings, on: bool) {
    let Some((program, args)) = command(settings, on) else {
        return;
    };
    std::thread::spawn(
        move || match std::process::Command::new(&program).args(&args).status() {
            Ok(s) if s.success() => {}
            Ok(s) => log::warn!("do not disturb: {program} exited with {s}"),
            Err(e) => log::warn!("do not disturb: could not run {program}: {e}"),
        },
    );
}

#[cfg(target_os = "macos")]
fn command(settings: &DndSettings, on: bool) -> Option<(String, Vec<String>)> {
    let name = if on {
        &settings.mac_on_shortcut
    } else {
        &settings.mac_off_shortcut
    };
    (!name.is_empty()).then(|| ("shortcuts".to_owned(), vec!["run".to_owned(), name.clone()]))
}

#[cfg(target_os = "linux")]
fn command(_settings: &DndSettings, on: bool) -> Option<(String, Vec<String>)> {
    Some((
        "gsettings".to_owned(),
        vec![
            "set".into(),
            "org.gnome.desktop.notifications".into(),
            "show-banners".into(),
            (if on { "false" } else { "true" }).into(),
        ],
    ))
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn command(_settings: &DndSettings, _on: bool) -> Option<(String, Vec<String>)> {
    None
}

/// Opens the OS notification / Focus settings (the manual fallback, mainly for Windows).
pub fn open_system_settings() {
    #[cfg(target_os = "windows")]
    let cmd = ("explorer", vec!["ms-settings:notifications"]);
    #[cfg(target_os = "macos")]
    let cmd = (
        "open",
        vec!["x-apple.systempreferences:com.apple.Focus-Settings.extension"],
    );
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let cmd = ("gnome-control-center", vec!["notifications"]);
    if let Err(e) = std::process::Command::new(cmd.0).args(&cmd.1).spawn() {
        log::warn!("could not open the system notification settings: {e}");
    }
}
