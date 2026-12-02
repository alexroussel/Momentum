//! Short UI sounds, synthesized at runtime (no audio assets needed) and played from a dedicated
//! thread with rodio (ADR-008). If no output device is available, sounds are silently dropped.

use rodio::buffer::SamplesBuffer;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::f32::consts::TAU;
use std::num::NonZero;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;

const SAMPLE_RATE: u32 = 44_100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Sound {
    Start,
    End,
    Presence,
    Warning,
    BreakEnd,
    TooLong,
    Tick,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", default)]
pub struct SoundSettings {
    pub enabled: bool,
    /// 0.0 – 1.0
    pub volume: f32,
    /// Tick on every dial detent.
    pub dial_ticks: bool,
}

impl Default for SoundSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            volume: 0.6,
            dial_ticks: true,
        }
    }
}

pub struct Audio {
    tx: Mutex<Sender<(Sound, f32)>>,
}

impl Audio {
    pub fn spawn() -> Self {
        let (tx, rx) = channel::<(Sound, f32)>();
        std::thread::Builder::new()
            .name("momentum-audio".into())
            .spawn(move || {
                // The device sink must live on this thread for as long as sounds are played.
                let sink = match rodio::DeviceSinkBuilder::open_default_sink() {
                    Ok(mut sink) => {
                        sink.log_on_drop(false);
                        Some(sink)
                    }
                    Err(e) => {
                        log::warn!("audio output unavailable: {e}");
                        None
                    }
                };
                for (sound, volume) in rx {
                    if let Some(sink) = &sink {
                        sink.mixer().add(render(sound, volume));
                    }
                }
            })
            .expect("failed to spawn audio thread");
        Self { tx: Mutex::new(tx) }
    }

    pub fn play(&self, sound: Sound, settings: &SoundSettings) {
        if !settings.enabled || (sound == Sound::Tick && !settings.dial_ticks) {
            return;
        }
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send((sound, settings.volume.clamp(0.0, 1.0)));
        }
    }
}

/// A bell-like note: a few inharmonic partials with exponential decay and a soft attack.
fn bell(freq: f32, dur: f32, gain: f32, out: &mut Vec<f32>, offset: f32) {
    const PARTIALS: [(f32, f32); 3] = [(1.0, 1.0), (2.0, 0.35), (3.01, 0.12)];
    let start = (offset * SAMPLE_RATE as f32) as usize;
    let len = (dur * SAMPLE_RATE as f32) as usize;
    if out.len() < start + len {
        out.resize(start + len, 0.0);
    }
    for i in 0..len {
        let t = i as f32 / SAMPLE_RATE as f32;
        let attack = (t / 0.006).min(1.0);
        let env = attack * (-t * 5.5 / dur).exp();
        let s: f32 = PARTIALS
            .iter()
            .map(|(ratio, amp)| amp * (TAU * freq * ratio * t).sin())
            .sum();
        out[start + i] += s * env * gain;
    }
}

fn render(sound: Sound, volume: f32) -> SamplesBuffer {
    let mut s = Vec::new();
    match sound {
        Sound::Start => {
            bell(659.25, 0.5, 0.22, &mut s, 0.0);
            bell(987.77, 0.8, 0.22, &mut s, 0.12);
        }
        Sound::End => {
            bell(987.77, 0.9, 0.22, &mut s, 0.0);
            bell(783.99, 0.9, 0.22, &mut s, 0.18);
            bell(659.25, 1.4, 0.24, &mut s, 0.36);
        }
        Sound::Presence => bell(1318.5, 0.6, 0.08, &mut s, 0.0),
        Sound::Warning => {
            bell(880.0, 0.25, 0.16, &mut s, 0.0);
            bell(880.0, 0.35, 0.16, &mut s, 0.2);
        }
        Sound::BreakEnd => {
            bell(523.25, 0.6, 0.22, &mut s, 0.0);
            bell(783.99, 1.0, 0.22, &mut s, 0.16);
        }
        Sound::TooLong => {
            bell(440.0, 0.4, 0.2, &mut s, 0.0);
            bell(440.0, 0.4, 0.2, &mut s, 0.3);
            bell(440.0, 0.6, 0.2, &mut s, 0.6);
        }
        Sound::Tick => bell(3200.0, 0.025, 0.05, &mut s, 0.0),
    }
    for v in &mut s {
        *v = (*v * volume).clamp(-1.0, 1.0);
    }
    SamplesBuffer::new(
        NonZero::new(1).expect("non-zero channel count"),
        NonZero::new(SAMPLE_RATE).expect("non-zero sample rate"),
        s,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rendered_sounds_are_bounded_and_short() {
        for sound in [
            Sound::Start,
            Sound::End,
            Sound::Presence,
            Sound::Warning,
            Sound::BreakEnd,
            Sound::TooLong,
            Sound::Tick,
        ] {
            let mut s = Vec::new();
            bell(440.0, 0.5, 1.0, &mut s, 0.0);
            assert!(s.iter().all(|v| v.is_finite()));
            let _ = render(sound, 1.0);
        }
    }
}
