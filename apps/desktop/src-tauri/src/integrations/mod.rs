//! Integrations (DESIGN §6.3 – §6.7): calendars, Slack, to-dos, automations and the window
//! tracker. Each one is optional, has a "Test" action and reports errors per source/account.

pub mod automations;
pub mod calendars;
pub mod http;
pub mod oauth;
pub mod secrets;
pub mod slack;
pub mod tasks;
pub mod tracker;

use momentum_core::integrations::ExternalEvent;
use momentum_core::timer::{Millis, SessionRecord, TimerEvent, TimerSnapshot};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Instant;
use tauri::AppHandle;

type EventKey = (String, Millis, Millis);

/// Caches and transient state shared by the integrations.
pub struct Integrations {
    /// ICS feeds by URL.
    pub ics: Mutex<HashMap<String, (Instant, String)>>,
    /// Events per (source, from, to).
    pub events: Mutex<HashMap<EventKey, (Instant, Vec<ExternalEvent>)>>,
    /// Last error per calendar / account / `markdown` / `things` id, shown in Settings.
    pub errors: Mutex<HashMap<String, String>>,
    pub tasks: Mutex<tasks::TaskCache>,
    /// The focus run Slack currently shows (`Some("")` until the first snapshot).
    pub slack_run: Mutex<Option<String>>,
    pub prompt: Mutex<Option<tracker::TrackerPrompt>>,
}

impl Default for Integrations {
    fn default() -> Self {
        Self {
            ics: Mutex::default(),
            events: Mutex::default(),
            errors: Mutex::default(),
            tasks: Mutex::default(),
            slack_run: Mutex::new(Some(String::new())),
            prompt: Mutex::default(),
        }
    }
}

impl Integrations {
    pub fn set_error(&self, id: &str, error: &str) {
        if let Ok(mut e) = self.errors.lock() {
            e.insert(id.to_owned(), error.to_owned());
        }
    }

    pub fn clear_error(&self, id: &str) {
        if let Ok(mut e) = self.errors.lock() {
            e.remove(id);
        }
    }

    pub fn errors(&self) -> HashMap<String, String> {
        self.errors.lock().map(|e| e.clone()).unwrap_or_default()
    }
}

/// Every timer snapshot (from the engine commit: must not read the engine).
pub fn on_snapshot(app: &AppHandle, snap: &TimerSnapshot) {
    slack::on_snapshot(app, snap);
}

/// Timer events (same constraint).
pub fn on_event(app: &AppHandle, event: TimerEvent, snap: &TimerSnapshot) {
    automations::on_event(app, event, snap);
}

/// A session was recorded (same constraint): calendars and task completion, on threads.
pub fn on_record(app: &AppHandle, record: &SessionRecord) {
    calendars::write_session(app, record);
    tasks::on_record(app, record);
}
