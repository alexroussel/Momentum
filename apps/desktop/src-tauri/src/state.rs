use crate::ambient::Ambient;
use crate::audio::{Audio, Sound, SoundSettings};
use crate::blocker::BlockerState;
use crate::engine::Engine;
use crate::integrations::Integrations;
use crate::system::{SystemSettings, KEY_SYSTEM_SETTINGS};
use momentum_core::integrations::{AmbientSettings, KEY_AMBIENT_SETTINGS};
use momentum_core::timer::{Timer, TimerConfig};
use momentum_store::{Store, DB_FILE_NAME};
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

pub const KEY_TIMER_CONFIG: &str = "timer.config";
pub const KEY_SOUND_SETTINGS: &str = "sounds.settings";

/// Process-wide state managed by Tauri. Lock order: `engine` before `store`.
pub struct AppState {
    pub store: Mutex<Store>,
    pub engine: Engine,
    pub audio: Audio,
    pub sounds: Mutex<SoundSettings>,
    pub smoke_test: bool,
    /// Whether a native window material (Mica / vibrancy) was applied.
    pub vibrancy: Mutex<bool>,
    /// Tray, shortcuts, mini player, autostart and Do Not Disturb options.
    pub system: Mutex<SystemSettings>,
    /// Notes passed with `momentum://start?notes=` / `--notes`, keyed by run id, for the reflection.
    pub pending_notes: Mutex<Option<(String, String)>>,
    /// The mini player was opened automatically for this focus session (closed at the reflection).
    pub auto_mini: AtomicBool,
    /// Set by "Quit" so the close-to-tray handler lets the window close.
    pub quitting: AtomicBool,
    /// Site and app blockers.
    pub blocker: BlockerState,
    /// Calendars, Slack, to-dos, automations and window tracker caches.
    pub integrations: Integrations,
    pub ambient: Ambient,
}

impl AppState {
    pub fn init(app: &AppHandle, smoke_test: bool) -> Result<Self, Box<dyn std::error::Error>> {
        if smoke_test {
            // Never touch the real OS keychain from the smoke test.
            crate::integrations::secrets::use_memory_store();
        }
        let store = if smoke_test {
            Store::open_in_memory()?
        } else {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            Store::open(&dir.join(DB_FILE_NAME))?
        };
        let config: TimerConfig = store.get_setting(KEY_TIMER_CONFIG)?.unwrap_or_default();
        let sounds: SoundSettings = store.get_setting(KEY_SOUND_SETTINGS)?.unwrap_or_default();
        let timer: Timer = store.load_timer()?.unwrap_or_default();
        let system: SystemSettings = store
            .get_setting::<SystemSettings>(KEY_SYSTEM_SETTINGS)
            .ok()
            .flatten()
            .unwrap_or_default()
            .normalized();
        let blocker = BlockerState::load(&store);
        let ambient_settings: AmbientSettings = store
            .get_setting(KEY_AMBIENT_SETTINGS)
            .ok()
            .flatten()
            .unwrap_or_default();
        let ambient = Ambient::spawn(ambient_settings);
        if let Ok(dir) = app.path().app_data_dir() {
            ambient.set_sounds_dir(dir.join("sounds"));
        }
        Ok(Self {
            blocker,
            store: Mutex::new(store),
            engine: Engine::new(timer, config),
            audio: Audio::spawn(),
            sounds: Mutex::new(sounds),
            smoke_test,
            vibrancy: Mutex::new(false),
            system: Mutex::new(system),
            pending_notes: Mutex::new(None),
            auto_mini: AtomicBool::new(false),
            quitting: AtomicBool::new(false),
            integrations: Integrations::default(),
            ambient,
        })
    }

    pub fn play_sound(&self, sound: Sound) {
        if let Ok(settings) = self.sounds.lock() {
            self.audio.play(sound, &settings);
        }
    }
}
