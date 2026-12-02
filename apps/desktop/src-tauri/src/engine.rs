//! Drives the pure timer state machine: applies commands, sleeps until the next deadline,
//! persists the timer after every change and dispatches effects (ADR-002).

use crate::audio::Sound;
use crate::events::{SessionsChanged, TimerChanged, TimerEventFired};
use crate::notify;
use crate::state::AppState;
use momentum_core::timer::{
    Command, Effect, Millis, Timer, TimerConfig, TimerEvent, TimerSnapshot,
};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_specta::Event;
use tokio::sync::Notify;

/// Safety re-check period: covers OS sleep/resume and wall-clock changes, which monotonic
/// timers don't observe.
const MAX_SLEEP: Duration = Duration::from_secs(30);

pub fn now_ms() -> Millis {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| Millis::try_from(d.as_millis()).unwrap_or(Millis::MAX))
        .unwrap_or(0)
}

pub struct Engine {
    inner: Mutex<Inner>,
    wake: Notify,
}

struct Inner {
    timer: Timer,
    config: TimerConfig,
}

impl Engine {
    pub fn new(timer: Timer, config: TimerConfig) -> Self {
        Self {
            inner: Mutex::new(Inner { timer, config }),
            wake: Notify::new(),
        }
    }

    pub fn snapshot(&self) -> TimerSnapshot {
        let inner = self.lock();
        inner.timer.snapshot(now_ms(), &inner.config)
    }

    pub fn config(&self) -> TimerConfig {
        self.lock().config.clone()
    }

    pub fn set_config(&self, app: &AppHandle, config: TimerConfig) {
        let mut inner = self.lock();
        inner.config = config;
        let effects = {
            let Inner { timer, config } = &mut *inner;
            timer.tick(now_ms(), config)
        };
        self.commit(app, &inner, effects);
    }

    pub fn command(&self, app: &AppHandle, command: Command) -> Result<TimerSnapshot, String> {
        let mut inner = self.lock();
        let now = now_ms();
        let effects = {
            let Inner { timer, config } = &mut *inner;
            timer
                .apply(command, now, config)
                .map_err(|e| e.to_string())?
        };
        Ok(self.commit(app, &inner, effects))
    }

    pub fn tick(&self, app: &AppHandle) {
        let mut inner = self.lock();
        let effects = {
            let Inner { timer, config } = &mut *inner;
            timer.tick(now_ms(), config)
        };
        // Ticks with no effect don't change anything observable: skip the write.
        if !effects.is_empty() {
            self.commit(app, &inner, effects);
        }
    }

    fn wait_duration(&self) -> Duration {
        let inner = self.lock();
        let now = now_ms();
        inner
            .timer
            .next_deadline(now, &inner.config)
            .map(|d| Duration::from_millis(u64::try_from((d - now).max(0)).unwrap_or(0)))
            .unwrap_or(MAX_SLEEP)
            .min(MAX_SLEEP)
    }

    /// Persists the timer, handles effects, notifies the UI and re-arms the deadline loop.
    fn commit(&self, app: &AppHandle, inner: &Inner, effects: Vec<Effect>) -> TimerSnapshot {
        let state = app.state::<AppState>();
        let snapshot = inner.timer.snapshot(now_ms(), &inner.config);
        let mut sessions_changed = false;
        let mut recorded = Vec::new();
        if let Ok(mut store) = state.store.lock() {
            if let Err(e) = store.save_timer(&inner.timer) {
                log::error!("failed to persist timer: {e}");
            }
            for effect in &effects {
                if let Effect::Record(record) = effect {
                    // The emergency unblock was used: the session counts as distracted unless
                    // the user picked a mood in the reflection (ADR-046).
                    let mut record = record.clone();
                    if record.mood.is_none() && state.blocker.emergency_used(&record.id.to_string())
                    {
                        record.mood = Some(momentum_core::Mood::Distracted);
                    }
                    let record = &record;
                    match store.insert_session(record) {
                        Ok(()) => {
                            sessions_changed = true;
                            recorded.push(record.clone());
                        }
                        Err(e) => log::error!("failed to record session {}: {e}", record.id),
                    }
                }
            }
        }
        let _ = TimerChanged(snapshot.clone()).emit(app);
        crate::blocker::publish(app, &snapshot);
        crate::integrations::on_snapshot(app, &snapshot);
        state.ambient.on_snapshot(&snapshot);
        // After the store lock is released: these read the store (on their own threads).
        for record in &recorded {
            crate::integrations::on_record(app, record);
        }
        // Called on the main thread (sync commands, tray menu, shortcuts, URLs), Tauri runs this
        // closure inline — still under the engine lock — so it must not read the engine again.
        let handle = app.clone();
        let snap = snapshot.clone();
        let _ = app.run_on_main_thread(move || crate::tray::update(&handle, &snap, false));
        if sessions_changed {
            let _ = SessionsChanged.emit(app);
        }
        for effect in effects {
            if let Effect::Event(event) = effect {
                let _ = TimerEventFired { event }.emit(app);
                react(app, event, &snapshot);
                crate::integrations::on_event(app, event, &snapshot);
            }
        }
        self.wake.notify_one();
        snapshot
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        // A panic while holding the lock must not brick the timer: recover the data.
        self.inner.lock().unwrap_or_else(|p| p.into_inner())
    }
}

/// Sounds and system notifications for timer events.
fn react(app: &AppHandle, event: TimerEvent, snapshot: &TimerSnapshot) {
    let state = app.state::<AppState>();
    let sound = match event {
        TimerEvent::SessionStart | TimerEvent::BreakStart => Some(Sound::Start),
        TimerEvent::SessionPlannedReached => Some(Sound::End),
        TimerEvent::BreakPlannedReached => Some(Sound::BreakEnd),
        TimerEvent::SessionWentTooLong | TimerEvent::BreakWentTooLong => Some(Sound::TooLong),
        TimerEvent::PresenceChime => Some(Sound::Presence),
        TimerEvent::PreEndWarning => Some(Sound::Warning),
        _ => None,
    };
    if let Some(sound) = sound {
        state.play_sound(sound);
    }
    notify::for_event(app, event, snapshot);
    // Window changes are posted to the main thread. From the main thread Tauri runs them inline,
    // under the engine lock, so `on_timer_event` must never read the engine.
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || crate::presence::on_timer_event(&handle, event));
}

/// Background task: sleep until the next deadline (or a wake-up), then tick.
pub fn spawn_loop(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let state = app.state::<AppState>();
            let wait = state.engine.wait_duration();
            tokio::select! {
                () = tokio::time::sleep(wait) => {}
                () = state.engine.wake.notified() => {}
            }
            state.engine.tick(&app);
        }
    });
}
