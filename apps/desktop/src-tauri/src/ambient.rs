//! Ambient sounds (DESIGN §6.8, ADR-052): one track per phase (focus, overtime, break, break
//! overtime) with its own volume and a crossfade between them. Built-in ambiences are generated
//! in real time (no audio assets, nothing to license); users can import their own files.
//! The output stream only exists while something plays, so an idle app never keeps the audio
//! device (and the machine) awake.

use momentum_core::integrations::{AmbientSettings, AmbientTrack};
use momentum_core::timer::{Phase, TimerSnapshot};
use rodio::Source;
use std::collections::HashMap;
use std::f32::consts::TAU;
use std::num::NonZero;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const RATE: u32 = 44_100;
const RATE_F: f32 = RATE as f32;
/// Imported files are decoded into memory; longer ones are cut.
const MAX_FILE_SECONDS: usize = 10 * 60;

/// What the mixer should play now.
#[derive(Debug, Clone, PartialEq)]
struct Target {
    sound: String,
    volume: f32,
    fade_sec: f32,
}

struct Shared {
    target: Mutex<Target>,
    generation: AtomicU64,
    /// Set by the source when it has faded out to silence and ended.
    finished: AtomicBool,
    files: Mutex<HashMap<String, Arc<Vec<f32>>>>,
}

pub struct Ambient {
    shared: Arc<Shared>,
    settings: Mutex<AmbientSettings>,
    phase: Mutex<(Phase, Option<Phase>)>,
    preview: Mutex<Option<AmbientTrack>>,
    sounds_dir: Mutex<Option<PathBuf>>,
    wake: Mutex<Sender<()>>,
}

impl Ambient {
    pub fn spawn(settings: AmbientSettings) -> Self {
        let shared = Arc::new(Shared {
            target: Mutex::new(Target {
                sound: String::new(),
                volume: 0.0,
                fade_sec: 1.0,
            }),
            generation: AtomicU64::new(0),
            finished: AtomicBool::new(true),
            files: Mutex::new(HashMap::new()),
        });
        let (tx, rx) = channel::<()>();
        let thread_shared = shared.clone();
        let spawned = std::thread::Builder::new()
            .name("momentum-ambient".into())
            .spawn(move || {
                let mut sink: Option<rodio::stream::MixerDeviceSink> = None;
                loop {
                    let woke = rx.recv_timeout(Duration::from_secs(2));
                    if matches!(woke, Err(std::sync::mpsc::RecvTimeoutError::Disconnected)) {
                        break;
                    }
                    let wants_sound = thread_shared
                        .target
                        .lock()
                        .is_ok_and(|t| !t.sound.is_empty() && t.volume > 0.0);
                    if wants_sound && thread_shared.finished.load(Ordering::SeqCst) {
                        // (Re)start the stream with a fresh mixer source.
                        sink = None;
                        match rodio::DeviceSinkBuilder::open_default_sink() {
                            Ok(mut s) => {
                                s.log_on_drop(false);
                                thread_shared.finished.store(false, Ordering::SeqCst);
                                s.mixer().add(Mix::new(thread_shared.clone()));
                                sink = Some(s);
                            }
                            Err(e) => log::warn!("ambient: audio output unavailable: {e}"),
                        }
                    } else if !wants_sound && thread_shared.finished.load(Ordering::SeqCst) {
                        sink = None;
                    }
                }
                drop(sink);
            });
        if let Err(e) = spawned {
            log::warn!("ambient: could not start: {e}");
        }
        Self {
            shared,
            settings: Mutex::new(settings.normalized()),
            phase: Mutex::new((Phase::Idle, None)),
            preview: Mutex::new(None),
            sounds_dir: Mutex::new(None),
            wake: Mutex::new(tx),
        }
    }

    pub fn set_sounds_dir(&self, dir: PathBuf) {
        if let Ok(mut d) = self.sounds_dir.lock() {
            *d = Some(dir);
        }
    }

    pub fn sounds_dir(&self) -> Option<PathBuf> {
        self.sounds_dir.lock().ok().and_then(|d| d.clone())
    }

    pub fn settings(&self) -> AmbientSettings {
        self.settings.lock().map(|s| s.clone()).unwrap_or_default()
    }

    pub fn set_settings(&self, settings: AmbientSettings) {
        if let Ok(mut s) = self.settings.lock() {
            *s = settings.normalized();
        }
        self.apply();
    }

    /// From the engine commit: cheap, never blocks on audio.
    pub fn on_snapshot(&self, snap: &TimerSnapshot) {
        if let Ok(mut p) = self.phase.lock() {
            if *p == (snap.phase, snap.paused_from) {
                return;
            }
            *p = (snap.phase, snap.paused_from);
        }
        self.apply();
    }

    /// Plays a track regardless of the phase (Settings › preview), `None` to stop.
    pub fn preview(&self, track: Option<AmbientTrack>) {
        if let Ok(mut p) = self.preview.lock() {
            *p = track;
        }
        self.apply();
    }

    fn apply(&self) {
        let settings = self.settings();
        let track = self
            .preview
            .lock()
            .ok()
            .and_then(|p| p.clone())
            .or_else(|| {
                if !settings.enabled {
                    return None;
                }
                let (phase, _) = self.phase.lock().ok().map(|p| *p)?;
                Some(match phase {
                    Phase::Breathing | Phase::Focus => settings.focus.clone(),
                    Phase::FocusOvertime => settings.overtime.clone(),
                    Phase::Break => settings.break_.clone(),
                    Phase::BreakOvertime => settings.break_overtime.clone(),
                    // Paused, reflection, idle: silence.
                    _ => return None,
                })
            })
            .unwrap_or_default();
        let master = if self.preview.lock().is_ok_and(|p| p.is_some()) {
            1.0
        } else {
            settings.master
        };
        if let Some(name) = track.sound.strip_prefix("file:") {
            self.ensure_file(name);
        }
        let target = Target {
            sound: track.sound,
            volume: (track.volume * master).clamp(0.0, 1.0),
            fade_sec: settings.crossfade_sec.max(0.05),
        };
        if let Ok(mut t) = self.shared.target.lock() {
            if *t != target {
                *t = target;
                self.shared.generation.fetch_add(1, Ordering::SeqCst);
            }
        }
        if let Ok(tx) = self.wake.lock() {
            let _ = tx.send(());
        }
    }

    /// Decodes an imported file in the background, then re-applies the target.
    fn ensure_file(&self, name: &str) {
        let loaded = self.shared.files.lock().is_ok_and(|f| f.contains_key(name));
        let Some(dir) = self.sounds_dir() else { return };
        if loaded {
            return;
        }
        let shared = self.shared.clone();
        let name = name.to_owned();
        std::thread::spawn(move || match decode(&dir.join(&name)) {
            Ok(samples) => {
                if let Ok(mut f) = shared.files.lock() {
                    f.insert(name, Arc::new(samples));
                }
                shared.generation.fetch_add(1, Ordering::SeqCst);
            }
            Err(e) => log::warn!("ambient: cannot play {name}: {e}"),
        });
    }
}

/// Any supported file → interleaved stereo at 44.1 kHz.
pub fn decode(path: &Path) -> Result<Vec<f32>, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let decoder = rodio::Decoder::try_from(file).map_err(|e| e.to_string())?;
    let channels = usize::from(decoder.channels().get());
    let rate = decoder.sample_rate().get();
    let max = MAX_FILE_SECONDS * rate as usize * channels;
    let raw: Vec<f32> = decoder.take(max).collect();
    if raw.is_empty() {
        return Err("the file has no audio".into());
    }
    let frames = raw.len() / channels;
    let stereo: Vec<(f32, f32)> = (0..frames)
        .map(|i| {
            let l = raw[i * channels];
            let r = if channels > 1 {
                raw[i * channels + 1]
            } else {
                l
            };
            (l, r)
        })
        .collect();
    let ratio = rate as f32 / RATE_F;
    let out_frames = ((frames as f32) / ratio) as usize;
    let mut out = Vec::with_capacity(out_frames * 2);
    for i in 0..out_frames {
        let pos = i as f32 * ratio;
        let a = pos.floor() as usize;
        let b = (a + 1).min(frames - 1);
        let t = pos - a as f32;
        out.push(stereo[a].0 + (stereo[b].0 - stereo[a].0) * t);
        out.push(stereo[a].1 + (stereo[b].1 - stereo[a].1) * t);
    }
    Ok(out)
}

// ---------------------------------------------------------------------------------------------
// Mixer source: current voice + the previous one fading out.
// ---------------------------------------------------------------------------------------------

struct Voice {
    gen: Generator,
    volume: f32,
    /// Smoothed gain (follows `volume` to avoid clicks on volume changes).
    gain: f32,
}

struct Mix {
    shared: Arc<Shared>,
    generation: u64,
    current: Voice,
    previous: Option<Voice>,
    fade: f32,
    fade_step: f32,
    right: Option<f32>,
    counter: u32,
}

impl Mix {
    fn new(shared: Arc<Shared>) -> Self {
        let mut m = Self {
            shared,
            generation: u64::MAX,
            current: Voice {
                gen: Generator::Silence,
                volume: 0.0,
                gain: 0.0,
            },
            previous: None,
            fade: 1.0,
            fade_step: 1.0,
            right: None,
            counter: 0,
        };
        m.sync();
        m
    }

    /// Picks up a new target (sound change → crossfade, volume change → smooth).
    fn sync(&mut self) {
        let generation = self.shared.generation.load(Ordering::SeqCst);
        if generation == self.generation {
            return;
        }
        self.generation = generation;
        let Some(target) = self.shared.target.lock().ok().map(|t| t.clone()) else {
            return;
        };
        let gen = Generator::new(&target.sound, &self.shared);
        if gen.id() == self.current.gen.id() && !matches!(gen, Generator::File { .. }) {
            self.current.volume = target.volume;
            return;
        }
        let old = std::mem::replace(
            &mut self.current,
            Voice {
                gen,
                volume: target.volume,
                gain: 0.0,
            },
        );
        self.previous = Some(old);
        self.fade = 0.0;
        self.fade_step = 1.0 / (target.fade_sec * RATE_F);
    }

    fn frame(&mut self) -> Option<(f32, f32)> {
        self.counter = self.counter.wrapping_add(1);
        if self.counter.is_multiple_of(512) {
            self.sync();
        }
        let smooth = |v: &mut Voice| v.gain += (v.volume - v.gain) * 0.0005;
        smooth(&mut self.current);
        let (cl, cr) = self.current.gen.next();
        let mut l = cl * self.current.gain * self.fade;
        let mut r = cr * self.current.gain * self.fade;
        if let Some(prev) = self.previous.as_mut() {
            let (pl, pr) = prev.gen.next();
            let out = 1.0 - self.fade;
            l += pl * prev.gain * out;
            r += pr * prev.gain * out;
        }
        if self.fade < 1.0 {
            self.fade = (self.fade + self.fade_step).min(1.0);
            if self.fade >= 1.0 {
                self.previous = None;
            }
        }
        // Faded out to silence: end, so the stream can close.
        if self.previous.is_none()
            && matches!(self.current.gen, Generator::Silence)
            && self.current.gain < 1e-4
        {
            self.shared.finished.store(true, Ordering::SeqCst);
            return None;
        }
        Some((l.clamp(-1.0, 1.0), r.clamp(-1.0, 1.0)))
    }
}

impl Iterator for Mix {
    type Item = f32;

    fn next(&mut self) -> Option<f32> {
        if let Some(r) = self.right.take() {
            return Some(r);
        }
        let (l, r) = self.frame()?;
        self.right = Some(r);
        Some(l)
    }
}

impl Source for Mix {
    fn current_span_len(&self) -> Option<usize> {
        None
    }
    fn channels(&self) -> rodio::ChannelCount {
        NonZero::new(2).expect("non-zero")
    }
    fn sample_rate(&self) -> rodio::SampleRate {
        NonZero::new(RATE).expect("non-zero")
    }
    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

// ---------------------------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------------------------

/// Small, fast PRNG (xorshift32): plenty for noise.
#[derive(Clone)]
struct Rng(u32);

impl Rng {
    fn new(seed: u32) -> Self {
        Self(seed.max(1))
    }
    fn next_u32(&mut self) -> u32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        x
    }
    /// Uniform in [-1, 1).
    fn noise(&mut self) -> f32 {
        (self.next_u32() as f32 / u32::MAX as f32) * 2.0 - 1.0
    }
    /// Uniform in [0, 1).
    fn unit(&mut self) -> f32 {
        self.next_u32() as f32 / (u32::MAX as f32 + 1.0)
    }
}

/// Paul Kellet's economy pink-noise filter.
#[derive(Clone, Default)]
struct Pink([f32; 3]);

impl Pink {
    fn next(&mut self, white: f32) -> f32 {
        let b = &mut self.0;
        b[0] = 0.99765 * b[0] + white * 0.099_046;
        b[1] = 0.963 * b[1] + white * 0.296_516_4;
        b[2] = 0.57 * b[2] + white * 1.052_691_3;
        (b[0] + b[1] + b[2] + white * 0.1848) * 0.11
    }
}

#[derive(Clone, Default)]
struct Brown(f32);

impl Brown {
    fn next(&mut self, white: f32) -> f32 {
        self.0 = (self.0 + 0.02 * white) / 1.02;
        self.0 * 3.5
    }
}

/// RBJ band-pass biquad (constant 0 dB peak gain).
#[derive(Clone)]
struct BandPass {
    b0: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    x: [f32; 2],
    y: [f32; 2],
}

impl BandPass {
    fn new(freq: f32, q: f32) -> Self {
        let w = TAU * freq / RATE_F;
        let alpha = w.sin() / (2.0 * q);
        let a0 = 1.0 + alpha;
        Self {
            b0: alpha / a0,
            b2: -alpha / a0,
            a1: -2.0 * w.cos() / a0,
            a2: (1.0 - alpha) / a0,
            x: [0.0; 2],
            y: [0.0; 2],
        }
    }
    fn next(&mut self, v: f32) -> f32 {
        let out = self.b0 * v + self.b2 * self.x[1] - self.a1 * self.y[0] - self.a2 * self.y[1];
        self.x = [v, self.x[0]];
        self.y = [out, self.y[0]];
        out
    }
}

/// A short decaying event (rain drop, cup clink, bird note).
#[derive(Clone)]
struct Blip {
    t: f32,
    len: f32,
    freq: f32,
    sweep: f32,
    amp: f32,
    pan: f32,
    phase: f32,
}

#[derive(Clone)]
enum Generator {
    Silence,
    White(Rng),
    Pink(Rng, Pink, Pink),
    Brown(Rng, Brown, Brown),
    Rain {
        rng: Rng,
        bed: (Pink, Pink),
        hp: (f32, f32),
        drops: Vec<Blip>,
    },
    Waves {
        rng: Rng,
        bed: (Brown, Brown),
        t: f32,
        period: f32,
    },
    Forest {
        rng: Rng,
        wind: (Brown, Brown),
        t: f32,
        birds: Vec<Blip>,
        next_song: f32,
    },
    Cafe {
        rng: Rng,
        murmur: (Pink, Pink, BandPass, BandPass),
        rumble: Brown,
        level: f32,
        level_target: f32,
        clinks: Vec<Blip>,
    },
    File {
        name: String,
        samples: Arc<Vec<f32>>,
        pos: usize,
    },
}

impl Generator {
    fn new(sound: &str, shared: &Shared) -> Self {
        let seed = 0x9E37_79B9 ^ (shared.generation.load(Ordering::SeqCst) as u32);
        let rng = Rng::new(seed);
        match sound {
            "white" => Self::White(rng),
            "pink" => Self::Pink(rng, Pink::default(), Pink::default()),
            "brown" => Self::Brown(rng, Brown::default(), Brown::default()),
            "rain" => Self::Rain {
                rng,
                bed: (Pink::default(), Pink::default()),
                hp: (0.0, 0.0),
                drops: Vec::new(),
            },
            "waves" => Self::Waves {
                rng,
                bed: (Brown::default(), Brown::default()),
                t: 0.0,
                period: 9.0,
            },
            "forest" => Self::Forest {
                rng,
                wind: (Brown::default(), Brown::default()),
                t: 0.0,
                birds: Vec::new(),
                next_song: 1.5,
            },
            "cafe" => Self::Cafe {
                rng,
                murmur: (
                    Pink::default(),
                    Pink::default(),
                    BandPass::new(650.0, 0.8),
                    BandPass::new(700.0, 0.8),
                ),
                rumble: Brown::default(),
                level: 0.5,
                level_target: 0.5,
                clinks: Vec::new(),
            },
            s => match s.strip_prefix("file:").and_then(|name| {
                let files = shared.files.lock().ok()?;
                Some((name.to_owned(), files.get(name)?.clone()))
            }) {
                Some((name, samples)) => Self::File {
                    name,
                    samples,
                    pos: 0,
                },
                None => Self::Silence,
            },
        }
    }

    fn id(&self) -> String {
        match self {
            Self::Silence => String::new(),
            Self::White(..) => "white".into(),
            Self::Pink(..) => "pink".into(),
            Self::Brown(..) => "brown".into(),
            Self::Rain { .. } => "rain".into(),
            Self::Waves { .. } => "waves".into(),
            Self::Forest { .. } => "forest".into(),
            Self::Cafe { .. } => "cafe".into(),
            Self::File { name, .. } => format!("file:{name}"),
        }
    }

    fn next(&mut self) -> (f32, f32) {
        const DT: f32 = 1.0 / RATE_F;
        match self {
            Self::Silence => (0.0, 0.0),
            Self::White(rng) => (rng.noise() * 0.2, rng.noise() * 0.2),
            Self::Pink(rng, a, b) => (a.next(rng.noise()) * 1.6, b.next(rng.noise()) * 1.6),
            Self::Brown(rng, a, b) => (a.next(rng.noise()), b.next(rng.noise())),
            Self::Rain {
                rng,
                bed,
                hp,
                drops,
            } => {
                // A hiss bed (high-passed pink noise) plus scattered drops.
                let (l, r) = (bed.0.next(rng.noise()), bed.1.next(rng.noise()));
                let hl = l - hp.0;
                let hr = r - hp.1;
                hp.0 += (l - hp.0) * 0.08;
                hp.1 += (r - hp.1) * 0.08;
                if rng.unit() < 0.0009 && drops.len() < 24 {
                    drops.push(Blip {
                        t: 0.0,
                        len: 0.004 + rng.unit() * 0.012,
                        freq: 0.0,
                        sweep: 0.0,
                        amp: 0.05 + rng.unit() * 0.25,
                        pan: rng.unit(),
                        phase: 0.0,
                    });
                }
                let (mut dl, mut dr) = (0.0, 0.0);
                drops.retain_mut(|d| {
                    d.t += DT;
                    let v = rng.noise() * d.amp * (-d.t / d.len).exp();
                    dl += v * (1.0 - d.pan);
                    dr += v * d.pan;
                    d.t < d.len * 6.0
                });
                (hl * 1.4 + dl, hr * 1.4 + dr)
            }
            Self::Waves {
                rng,
                bed,
                t,
                period,
            } => {
                // Swells: brown noise under a slow, slightly irregular envelope.
                *t += DT;
                if *t > *period {
                    *t -= *period;
                    *period = 7.0 + rng.unit() * 5.0;
                }
                let x = *t / *period;
                let swell = |p: f32| 0.15 + 0.85 * (0.5 - 0.5 * (TAU * p).cos()).powf(1.6);
                let (l, r) = (bed.0.next(rng.noise()), bed.1.next(rng.noise()));
                (l * swell(x), r * swell((x + 0.04) % 1.0))
            }
            Self::Forest {
                rng,
                wind,
                t,
                birds,
                next_song,
            } => {
                *t += DT;
                let gust = 0.35 + 0.25 * (TAU * *t / 13.0).sin() + 0.1 * (TAU * *t / 4.7).sin();
                let (wl, wr) = (wind.0.next(rng.noise()), wind.1.next(rng.noise()));
                *next_song -= DT;
                if *next_song <= 0.0 {
                    // A short song: 2–5 rising chirps.
                    let base = 2200.0 + rng.unit() * 2300.0;
                    let pan = rng.unit();
                    let notes = 2 + (rng.next_u32() % 4) as usize;
                    for i in 0..notes {
                        birds.push(Blip {
                            t: -(i as f32) * (0.09 + rng.unit() * 0.05),
                            len: 0.06 + rng.unit() * 0.05,
                            freq: base * (1.0 + rng.unit() * 0.15),
                            sweep: 0.25 + rng.unit() * 0.35,
                            amp: 0.035 + rng.unit() * 0.03,
                            pan,
                            phase: 0.0,
                        });
                    }
                    *next_song = 1.5 + rng.unit() * 4.0;
                }
                let (mut bl, mut br) = (0.0, 0.0);
                birds.retain_mut(|b| {
                    b.t += DT;
                    if b.t < 0.0 {
                        return true;
                    }
                    let p = b.t / b.len;
                    let f = b.freq * (1.0 + b.sweep * p) + 120.0 * (TAU * 28.0 * b.t).sin();
                    b.phase = (b.phase + TAU * f * DT) % TAU;
                    let v = b.phase.sin() * b.amp * (std::f32::consts::PI * p.min(1.0)).sin();
                    bl += v * (1.0 - b.pan);
                    br += v * b.pan;
                    p < 1.0
                });
                (wl * gust * 0.6 + bl, wr * gust * 0.6 + br)
            }
            Self::Cafe {
                rng,
                murmur,
                rumble,
                level,
                level_target,
                clinks,
            } => {
                // Band-limited murmur whose loudness wanders like conversations, a room
                // rumble, and the odd cup or spoon.
                if rng.unit() < 4.0 / RATE_F {
                    *level_target = 0.3 + rng.unit() * 0.7;
                }
                *level += (*level_target - *level) * 0.0002;
                let (ml, mr) = (
                    murmur.2.next(murmur.0.next(rng.noise())),
                    murmur.3.next(murmur.1.next(rng.noise())),
                );
                let room = rumble.next(rng.noise()) * 0.35;
                if rng.unit() < 0.3 / RATE_F {
                    clinks.push(Blip {
                        t: 0.0,
                        len: 0.12 + rng.unit() * 0.1,
                        freq: 2600.0 + rng.unit() * 1800.0,
                        sweep: 0.0,
                        amp: 0.02 + rng.unit() * 0.03,
                        pan: rng.unit(),
                        phase: 0.0,
                    });
                }
                let (mut cl, mut cr) = (0.0, 0.0);
                clinks.retain_mut(|c| {
                    c.t += DT;
                    c.phase = (c.phase + TAU * c.freq * DT) % TAU;
                    let v = (c.phase.sin() + 0.4 * (c.phase * 2.76).sin())
                        * c.amp
                        * (-c.t / (c.len / 5.0)).exp();
                    cl += v * (1.0 - c.pan);
                    cr += v * c.pan;
                    c.t < c.len
                });
                (ml * 2.2 * *level + room + cl, mr * 2.2 * *level + room + cr)
            }
            Self::File { samples, pos, .. } => {
                if samples.len() < 2 {
                    return (0.0, 0.0);
                }
                if *pos + 1 >= samples.len() {
                    *pos = 0;
                }
                let frame = (samples[*pos], samples[*pos + 1]);
                *pos += 2;
                frame
            }
        }
    }
}

/// Imported sounds in the app's `sounds` folder.
pub fn list_files(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_file())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| {
            let l = n.to_ascii_lowercase();
            [".mp3", ".wav", ".flac", ".ogg", ".oga"]
                .iter()
                .any(|ext| l.ends_with(ext))
        })
        .collect();
    names.sort();
    names
}

/// Copies a file into the sounds folder after checking it decodes; returns its name.
pub fn import_file(dir: &Path, source: &Path) -> Result<String, String> {
    decode(source).map_err(|e| format!("this file can't be played: {e}"))?;
    let name: String = source
        .file_name()
        .ok_or("no file name")?
        .to_string_lossy()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || " ._-()".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::copy(source, dir.join(&name)).map_err(|e| e.to_string())?;
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shared() -> Shared {
        Shared {
            target: Mutex::new(Target {
                sound: String::new(),
                volume: 0.0,
                fade_sec: 1.0,
            }),
            generation: AtomicU64::new(1),
            finished: AtomicBool::new(false),
            files: Mutex::new(HashMap::new()),
        }
    }

    #[test]
    fn every_builtin_ambience_is_audible_bounded_and_not_dc() {
        let s = shared();
        for name in momentum_core::integrations::AMBIENT_BUILTIN {
            let mut g = Generator::new(name, &s);
            assert_eq!(g.id(), name);
            let n = RATE as usize * 3;
            let (mut sum, mut sq, mut peak) = (0.0f64, 0.0f64, 0.0f32);
            for _ in 0..n {
                let (l, r) = g.next();
                assert!(l.is_finite() && r.is_finite(), "{name}");
                sum += f64::from(l);
                sq += f64::from(l * l);
                peak = peak.max(l.abs()).max(r.abs());
            }
            let rms = (sq / n as f64).sqrt();
            let mean = sum / n as f64;
            assert!(rms > 0.01, "{name} too quiet: {rms}");
            assert!(peak < 1.5, "{name} too loud: {peak}");
            assert!(mean.abs() < rms, "{name} has a DC offset");
        }
    }

    #[test]
    fn mixer_crossfades_then_ends_after_fading_to_silence() {
        let s = Arc::new(shared());
        *s.target.lock().unwrap() = Target {
            sound: "pink".into(),
            volume: 0.8,
            fade_sec: 0.05,
        };
        s.generation.fetch_add(1, Ordering::SeqCst);
        let mut mix = Mix::new(s.clone());
        let loud: f32 = (0..RATE * 2).filter_map(|_| mix.next()).map(f32::abs).sum();
        assert!(loud > 0.0);
        *s.target.lock().unwrap() = Target {
            sound: String::new(),
            volume: 0.0,
            fade_sec: 0.05,
        };
        s.generation.fetch_add(1, Ordering::SeqCst);
        let mut produced = 0;
        while mix.next().is_some() {
            produced += 1;
            assert!(produced < RATE as usize * 60, "never ended");
        }
        assert!(s.finished.load(Ordering::SeqCst));
    }
}
