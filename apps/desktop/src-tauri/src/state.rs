use crate::audio::{Audio, Sound, SoundSettings};
use crate::engine::Engine;
use momentum_core::timer::{Timer, TimerConfig};
use momentum_store::{Store, DB_FILE_NAME};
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
}

impl AppState {
    pub fn init(app: &AppHandle, smoke_test: bool) -> Result<Self, Box<dyn std::error::Error>> {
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
        Ok(Self {
            store: Mutex::new(store),
            engine: Engine::new(timer, config),
            audio: Audio::spawn(),
            sounds: Mutex::new(sounds),
            smoke_test,
            vibrancy: Mutex::new(false),
        })
    }

    pub fn play_sound(&self, sound: Sound) {
        if let Ok(settings) = self.sounds.lock() {
            self.audio.play(sound, &settings);
        }
    }
}
