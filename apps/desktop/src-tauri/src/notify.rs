//! Native notifications for timer milestones. "Went too long" alerts are always shown; the others
//! only when the main window is not focused (the UI already shows them).

use crate::i18n::t;
use momentum_core::timer::{TimerEvent, TimerSnapshot};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

pub fn for_event(app: &AppHandle, event: TimerEvent, snapshot: &TimerSnapshot) {
    let intent = snapshot
        .run
        .as_ref()
        .map(|r| r.intent.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| t("notifications.noIntent", &[]));
    let (key, always) = match event {
        TimerEvent::SessionPlannedReached => ("notifications.sessionPlannedReached", false),
        TimerEvent::SessionWentTooLong => ("notifications.sessionWentTooLong", true),
        TimerEvent::BreakPlannedReached => ("notifications.breakPlannedReached", false),
        TimerEvent::BreakWentTooLong => ("notifications.breakWentTooLong", true),
        TimerEvent::PreEndWarning => ("notifications.preEndWarning", false),
        _ => return,
    };
    if !always && main_window_focused(app) {
        return;
    }
    let result = app
        .notification()
        .builder()
        .title(t(&format!("{key}.title"), &[]))
        .body(t(&format!("{key}.body"), &[("intent", &intent)]))
        .show();
    if let Err(e) = result {
        log::warn!("notification failed: {e}");
    }
}

fn main_window_focused(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_focused().ok())
        .unwrap_or(false)
}
