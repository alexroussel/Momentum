//! Tray / menu bar presence (DESIGN §4.7): an icon drawn at runtime (a ring that empties in the
//! category color), a tooltip, the remaining time as menu bar text on macOS (option), and a menu
//! that drives the timer without opening the window.

use crate::control;
use crate::i18n::t;
use crate::state::AppState;
use momentum_core::automation::{Action, View};
use momentum_core::timer::{Phase, TimerSnapshot};
use momentum_core::SessionKind;
use std::sync::Mutex;
use std::time::Duration;
use tauri::image::Image;
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

const ICON_SIZE: u32 = 32;
const IDLE_COLOR: [u8; 3] = [0xE5, 0x48, 0x4D];
const BREAK_COLOR: [u8; 3] = [0x5B, 0xA4, 0xCF];

pub struct Tray {
    icon: TrayIcon,
    status: MenuItem<Wry>,
    intent: MenuItem<Wry>,
    toggle: MenuItem<Wry>,
    finish: MenuItem<Wry>,
    start_break: MenuItem<Wry>,
    previous: MenuItem<Wry>,
    open: MenuItem<Wry>,
    mini: MenuItem<Wry>,
    settings: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    last: Mutex<Rendered>,
}

#[derive(Default, PartialEq, Clone)]
struct Rendered {
    icon: Option<IconKey>,
    labels: Vec<String>,
    title: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// Icon
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IconStyle {
    Idle,
    Running,
    Paused,
    Overtime,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct IconKey {
    style: IconStyle,
    color: [u8; 3],
    /// Remaining fraction in 1/60 steps (the icon changes at most 60 times per session).
    step: u8,
}

/// Renders the tray icon as RGBA: a track ring, the remaining arc (clockwise from 12 o'clock) in
/// `color`, and a center mark (dot when running/overtime, two bars when paused). 4×4 supersampled.
pub fn render_icon(size: u32, remaining: f32, color: [u8; 3], style: IconStyle) -> Vec<u8> {
    let s = size as f32;
    let c = s / 2.0;
    let r_out = s * 0.47;
    let r_in = s * 0.31;
    let remaining = remaining.clamp(0.0, 1.0);
    let arc_full = matches!(style, IconStyle::Idle | IconStyle::Overtime);
    let mut px = vec![0u8; (size * size * 4) as usize];
    const N: u32 = 4;
    for y in 0..size {
        for x in 0..size {
            let (mut arc, mut track, mut mark) = (0u32, 0u32, 0u32);
            for sy in 0..N {
                for sx in 0..N {
                    let fx = x as f32 + (sx as f32 + 0.5) / N as f32 - c;
                    let fy = y as f32 + (sy as f32 + 0.5) / N as f32 - c;
                    let d = (fx * fx + fy * fy).sqrt();
                    if d >= r_in && d <= r_out {
                        // Angle clockwise from 12 o'clock, 0..1.
                        let a = (fx.atan2(-fy) / std::f32::consts::TAU).rem_euclid(1.0);
                        if arc_full || a <= remaining {
                            arc += 1;
                        } else {
                            track += 1;
                        }
                    } else if d < r_in * 0.62 {
                        let inside = match style {
                            IconStyle::Running | IconStyle::Overtime => d < r_in * 0.42,
                            IconStyle::Paused => {
                                fy.abs() < r_in * 0.48
                                    && (fx.abs() > r_in * 0.12 && fx.abs() < r_in * 0.42)
                            }
                            IconStyle::Idle => false,
                        };
                        if inside {
                            mark += 1;
                        }
                    }
                }
            }
            let total = (N * N) as f32;
            let i = ((y * size + x) * 4) as usize;
            let arc_a = arc as f32 / total;
            let mark_a = mark as f32 / total;
            let track_a = track as f32 / total * 0.35;
            let a = (arc_a + mark_a + track_a).min(1.0);
            if a <= 0.0 {
                continue;
            }
            let dim = if style == IconStyle::Paused {
                0.65
            } else {
                1.0
            };
            let mix = |ch: usize| {
                let col = f32::from(color[ch]) * dim;
                let grey = 150.0;
                ((col * (arc_a + mark_a) + grey * track_a) / a).round() as u8
            };
            px[i] = mix(0);
            px[i + 1] = mix(1);
            px[i + 2] = mix(2);
            px[i + 3] = (a * 255.0).round() as u8;
        }
    }
    px
}

fn hex_rgb(hex: &str) -> Option<[u8; 3]> {
    let h = hex.trim_start_matches('#');
    if h.len() != 6 {
        return None;
    }
    let p = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some([p(0)?, p(2)?, p(4)?])
}

// ---------------------------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------------------------

/// `27:14`, `1:02:03`; overtime as `+3:10`.
pub fn format_remaining(remaining_ms: i64) -> String {
    let over = remaining_ms < 0;
    // Round up while counting down so "0:00" only shows at the very end.
    let secs = if over {
        (-remaining_ms) / 1000
    } else {
        (remaining_ms + 999) / 1000
    };
    let (h, m, s) = (secs / 3600, (secs / 60) % 60, secs % 60);
    let body = if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    };
    if over {
        format!("+{body}")
    } else {
        body
    }
}

struct TrayView {
    style: IconStyle,
    color: [u8; 3],
    remaining: f32,
    status: String,
    intent: String,
    tooltip: String,
    title: Option<String>,
    toggle: (String, bool),
    finish: (String, bool),
    start_break: bool,
    previous: bool,
}

fn effective_phase(snap: &TimerSnapshot) -> Phase {
    if snap.phase == Phase::Paused {
        snap.paused_from.unwrap_or(Phase::Focus)
    } else {
        snap.phase
    }
}

fn describe(app: &AppHandle, snap: &TimerSnapshot) -> TrayView {
    let state = app.state::<AppState>();
    let run = snap.run.as_ref().filter(|_| snap.phase != Phase::Idle);
    let category = run.and_then(|r| r.category_id.clone()).and_then(|id| {
        state
            .store
            .lock()
            .ok()?
            .list_categories()
            .ok()?
            .into_iter()
            .find(|c| c.id == id)
    });
    let phase = effective_phase(snap);
    let is_break = matches!(phase, Phase::Break | Phase::BreakOvertime)
        || run.is_some_and(|r| r.kind != SessionKind::Focus);
    let color = if is_break {
        BREAK_COLOR
    } else {
        category
            .as_ref()
            .and_then(|c| hex_rgb(&c.hex_color))
            .unwrap_or(IDLE_COLOR)
    };
    let paused = snap.phase == Phase::Paused;
    let remaining_ms = run.map_or(0, |r| r.planned_ms - r.elapsed_ms);
    let left = format_remaining(remaining_ms);
    let intent = run
        .map(|r| r.intent.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| t("timer.noIntent", &[]));
    let cat_name = category
        .as_ref()
        .map_or_else(|| t("calendar.noCategory", &[]), |c| c.title.clone());

    let (style, status) = match snap.phase {
        Phase::Idle => (IconStyle::Idle, t("tray.idle", &[])),
        Phase::Breathing => (IconStyle::Running, t("tray.breathing", &[])),
        Phase::Reflection => (IconStyle::Idle, t("tray.reflection", &[])),
        _ if remaining_ms < 0 => (
            if paused {
                IconStyle::Paused
            } else {
                IconStyle::Overtime
            },
            t("tray.overtime", &[("time", &left)]),
        ),
        _ if is_break => (
            if paused {
                IconStyle::Paused
            } else {
                IconStyle::Running
            },
            t(
                if paused {
                    "tray.breakPaused"
                } else {
                    "tray.breakLeft"
                },
                &[("time", &left)],
            ),
        ),
        _ => (
            if paused {
                IconStyle::Paused
            } else {
                IconStyle::Running
            },
            t(
                if paused {
                    "tray.focusPaused"
                } else {
                    "tray.focusLeft"
                },
                &[("category", &cat_name), ("time", &left)],
            ),
        ),
    };
    let running = matches!(
        snap.phase,
        Phase::Focus | Phase::FocusOvertime | Phase::Break | Phase::BreakOvertime | Phase::Paused
    );
    let show_title = cfg!(target_os = "macos")
        && running
        && state
            .system
            .lock()
            .map(|s| s.menu_bar_text)
            .unwrap_or(false);
    let remaining = run.filter(|r| r.planned_ms > 0).map_or(1.0, |r| {
        (remaining_ms as f32 / r.planned_ms as f32).clamp(0.0, 1.0)
    });
    TrayView {
        style,
        color,
        remaining,
        tooltip: if running {
            format!("{intent} — {status}")
        } else {
            format!("Momentum — {status}")
        },
        title: show_title.then(|| left.clone()),
        intent: if running || snap.phase == Phase::Reflection {
            intent
        } else {
            String::new()
        },
        status,
        toggle: match snap.phase {
            Phase::Idle => (t("tray.start", &[]), true),
            Phase::Paused => (t("timer.resume", &[]), true),
            Phase::Breathing => (t("breathing.skip", &[]), true),
            Phase::Reflection => (t("timer.pause", &[]), false),
            _ => (t("timer.pause", &[]), true),
        },
        finish: if is_break {
            (t("tray.endBreak", &[]), running)
        } else {
            (
                t("timer.finish", &[]),
                running || snap.phase == Phase::Breathing,
            )
        },
        start_break: !is_break && snap.phase != Phase::Breathing,
        previous: snap.phase == Phase::Idle,
    }
}

// ---------------------------------------------------------------------------------------------
// Setup and refresh
// ---------------------------------------------------------------------------------------------

pub fn is_available(app: &AppHandle) -> bool {
    app.try_state::<Tray>().is_some()
}

fn accel(app: &AppHandle, pick: fn(&crate::system::Shortcuts) -> Option<String>) -> Option<String> {
    app.state::<AppState>()
        .system
        .lock()
        .ok()
        .and_then(|s| pick(&s.shortcuts))
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: String, accel: Option<String>| {
        MenuItem::with_id(app, id, text, true, accel.as_deref())
    };
    let status = MenuItem::with_id(app, "status", "Momentum", false, None::<&str>)?;
    let intent = MenuItem::with_id(app, "intent", "", false, None::<&str>)?;
    let toggle = item(
        "toggle",
        t("tray.start", &[]),
        accel(app, |s| s.toggle_pause.clone()),
    )?;
    let finish = item(
        "finish",
        t("timer.finish", &[]),
        accel(app, |s| s.finish.clone()),
    )?;
    let start_break = item(
        "break",
        t("timer.takeBreak", &[]),
        accel(app, |s| s.start_break.clone()),
    )?;
    let previous = item(
        "previous",
        t("tray.startPrevious", &[]),
        accel(app, |s| s.start_previous.clone()),
    )?;
    let open = item(
        "open",
        t("tray.open", &[]),
        accel(app, |s| s.toggle_window.clone()),
    )?;
    let mini = item(
        "mini",
        t("toolbar.miniPlayer", &[]),
        accel(app, |s| s.toggle_mini.clone()),
    )?;
    let settings = item("settings", t("tray.settings", &[]), None)?;
    let quit = item("quit", t("tray.quit", &[]), None)?;
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &intent,
            &PredefinedMenuItem::separator(app)?,
            &toggle,
            &finish,
            &start_break,
            &previous,
            &PredefinedMenuItem::separator(app)?,
            &open,
            &mini,
            &settings,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let rgba = render_icon(ICON_SIZE, 1.0, IDLE_COLOR, IconStyle::Idle);
    let icon = TrayIconBuilder::with_id("momentum")
        .icon(Image::new_owned(rgba, ICON_SIZE, ICON_SIZE))
        .tooltip("Momentum")
        .menu(&menu)
        // macOS opens the menu on click (menu bar convention); elsewhere a click shows the window.
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(on_menu_event)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if !cfg!(target_os = "macos") {
                    crate::presence::toggle_main(tray.app_handle());
                }
            }
        })
        .build(app)?;
    app.manage(Tray {
        icon,
        status,
        intent,
        toggle,
        finish,
        start_break,
        previous,
        open,
        mini,
        settings,
        quit,
        last: Mutex::new(Rendered::default()),
    });
    refresh(app, true);
    spawn_ticker(app.clone());
    Ok(())
}

fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    let action = match event.id().as_ref() {
        "toggle" => Action::TogglePause,
        "finish" => Action::Finish,
        "break" => Action::Break,
        "previous" => Action::StartPrevious,
        "open" => Action::Open { target: View::Main },
        "mini" => Action::ToggleMini,
        "settings" => Action::Open {
            target: View::Settings(None),
        },
        "quit" => Action::Quit,
        _ => return,
    };
    if let Err(e) = control::perform(app, action) {
        log::info!("tray: {e}");
    }
}

/// Refreshes from the engine's current snapshot (must not be called while holding the engine lock).
pub fn refresh(app: &AppHandle, force: bool) {
    if !is_available(app) {
        return;
    }
    let snap = app.state::<AppState>().engine.snapshot();
    update(app, &snap, force);
}

/// Updates icon, labels, tooltip and title when they changed.
pub fn update(app: &AppHandle, snap: &TimerSnapshot, force: bool) {
    let Some(tray) = app.try_state::<Tray>() else {
        return;
    };
    let v = describe(app, snap);
    let key = IconKey {
        style: v.style,
        color: v.color,
        step: (v.remaining * 60.0).round() as u8,
    };
    let labels = vec![
        v.status.clone(),
        v.intent.clone(),
        v.toggle.0.clone(),
        v.finish.0.clone(),
        format!(
            "{}{}{}{}{}",
            v.toggle.1, v.finish.1, v.start_break, v.previous, v.tooltip
        ),
        t("tray.open", &[]),
    ];
    let Ok(mut last) = tray.last.lock() else {
        return;
    };
    if force || last.icon != Some(key) {
        let rgba = render_icon(ICON_SIZE, v.remaining, v.color, v.style);
        let _ = tray
            .icon
            .set_icon(Some(Image::new_owned(rgba, ICON_SIZE, ICON_SIZE)));
        last.icon = Some(key);
    }
    if force || last.labels != labels {
        let _ = tray.status.set_text(&v.status);
        let _ = tray.intent.set_text(&v.intent);
        let _ = tray.intent.set_enabled(false);
        let _ = tray.toggle.set_text(&v.toggle.0);
        let _ = tray.toggle.set_enabled(v.toggle.1);
        let _ = tray.finish.set_text(&v.finish.0);
        let _ = tray.finish.set_enabled(v.finish.1);
        let _ = tray.start_break.set_enabled(v.start_break);
        let _ = tray.previous.set_enabled(v.previous);
        let _ = tray.icon.set_tooltip(Some(&v.tooltip));
        if force {
            // Language may have changed: re-translate the static items too.
            let _ = tray.start_break.set_text(t("timer.takeBreak", &[]));
            let _ = tray.previous.set_text(t("tray.startPrevious", &[]));
            let _ = tray.open.set_text(t("tray.open", &[]));
            let _ = tray.mini.set_text(t("toolbar.miniPlayer", &[]));
            let _ = tray.settings.set_text(t("tray.settings", &[]));
            let _ = tray.quit.set_text(t("tray.quit", &[]));
        }
        last.labels = labels;
    }
    if force || last.title != v.title {
        #[cfg(target_os = "macos")]
        let _ = tray.icon.set_title(v.title.as_deref());
        last.title = v.title;
    }
}

/// Re-renders every second while a session runs (labels and the macOS title tick per second;
/// the icon itself only changes per 1/60th) and every 10 s otherwise.
fn spawn_ticker(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let running = {
                let snap = app.state::<AppState>().engine.snapshot();
                matches!(
                    snap.phase,
                    Phase::Focus | Phase::FocusOvertime | Phase::Break | Phase::BreakOvertime
                )
            };
            tokio::time::sleep(Duration::from_secs(if running { 1 } else { 10 })).await;
            refresh(&app, false);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alpha_at(px: &[u8], size: u32, x: u32, y: u32) -> u8 {
        px[((y * size + x) * 4 + 3) as usize]
    }

    #[test]
    fn ring_empties_clockwise_from_the_top() {
        let size = 32;
        // A quarter left: the top-right of the ring is drawn in full color, the left side is track.
        let px = render_icon(size, 0.25, [255, 0, 0], IconStyle::Running);
        let right = (size / 2 + 6, size / 2 - 10);
        assert!(
            alpha_at(&px, size, right.0, right.1) > 200,
            "top-right should be the arc"
        );
        let left = (size / 2 - 12, size / 2);
        let track_alpha = alpha_at(&px, size, left.0, left.1);
        assert!(
            track_alpha > 0 && track_alpha < 120,
            "left should be the faint track: {track_alpha}"
        );
        // Corners stay transparent.
        assert_eq!(alpha_at(&px, size, 0, 0), 0);
    }

    #[test]
    fn formats_remaining_time() {
        assert_eq!(format_remaining(25 * 60_000), "25:00");
        assert_eq!(format_remaining(25 * 60_000 - 1), "25:00");
        assert_eq!(format_remaining(61_000), "1:01");
        assert_eq!(format_remaining(3_723_000), "1:02:03");
        assert_eq!(format_remaining(-190_000), "+3:10");
        assert_eq!(hex_rgb("#E5484D"), Some([0xE5, 0x48, 0x4D]));
        assert_eq!(hex_rgb("nope"), None);
    }
}
