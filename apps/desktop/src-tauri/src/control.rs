//! Executes high-level actions (`momentum_core::automation::Action`) for the tray, global
//! shortcuts, the `momentum://` URL scheme and the CLI — everything that controls Momentum
//! without its main window (phase 5 acceptance criterion).

use crate::commands::{err, next_palette_color, today_bounds, CmdResult};
use crate::events::Navigate;
use crate::presence;
use crate::state::AppState;
use momentum_core::automation::{Action, StartParams, View};
use momentum_core::timer::{Command, Phase, StartRequest, TimerSnapshot};
use momentum_core::CategoryStatus;
use momentum_core::SessionKind;
use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_specta::Event;

/// What `momentum status --json` prints.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// A session is being timed (breathing, focus, break, paused); false when idle or reflecting.
    pub running: bool,
    pub phase: Phase,
    pub paused: bool,
    pub kind: Option<SessionKind>,
    pub intent: Option<String>,
    pub category: Option<String>,
    pub category_color: Option<String>,
    pub planned_sec: Option<i64>,
    pub elapsed_sec: Option<i64>,
    /// Negative in overtime.
    pub remaining_sec: Option<i64>,
    pub focus_sessions_today: i64,
    pub daily_goal: u32,
}

/// Runs an action and returns the resulting status.
pub fn perform(app: &AppHandle, action: Action) -> CmdResult<Status> {
    let state = app.state::<AppState>();
    match action {
        Action::Start(params) => start(app, params)?,
        Action::StartPrevious => start_previous(app)?,
        Action::TogglePause => {
            let snap = state.engine.snapshot();
            match snap.phase {
                Phase::Idle => start(app, StartParams::default())?,
                Phase::Paused => timer(app, Command::Resume)?,
                Phase::Focus | Phase::FocusOvertime | Phase::Break | Phase::BreakOvertime => {
                    timer(app, Command::Pause)?;
                }
                Phase::Breathing => timer(app, Command::SkipBreathing)?,
                Phase::Reflection => presence::show_main(app),
            }
        }
        // Idempotent for scripts: pausing a paused session or resuming a running one is a no-op.
        Action::Pause => match state.engine.snapshot().phase {
            Phase::Paused => {}
            Phase::Breathing => {
                timer(app, Command::SkipBreathing)?;
                timer(app, Command::Pause)?;
            }
            _ => timer(app, Command::Pause)?,
        },
        Action::Resume => match state.engine.snapshot().phase {
            Phase::Focus | Phase::FocusOvertime | Phase::Break | Phase::BreakOvertime => {}
            Phase::Breathing => timer(app, Command::SkipBreathing)?,
            _ => timer(app, Command::Resume)?,
        },
        Action::Break => {
            let snap = state.engine.snapshot();
            if snap.phase == Phase::Idle {
                let planned_sec = state.engine.config().break_default_sec;
                timer(
                    app,
                    Command::Start(StartRequest {
                        kind: SessionKind::Break,
                        intent: String::new(),
                        category_id: None,
                        planned_sec,
                        source_task_ref: None,
                    }),
                )?;
            } else {
                timer(app, Command::StartBreak)?;
            }
        }
        Action::Finish => {
            let snap = state.engine.snapshot();
            if is_break(&snap) {
                timer(app, Command::EndBreak)?;
            } else {
                timer(app, Command::Finish)?;
            }
        }
        Action::Abandon => timer(app, Command::Abandon)?,
        Action::Open { target } => open(app, target),
        Action::ToggleWindow => presence::toggle_main(app),
        Action::ToggleMini => presence::toggle_mini(app),
        Action::Status => {}
        Action::Quit => presence::quit(app),
    }
    status(app)
}

fn is_break(snap: &TimerSnapshot) -> bool {
    let phase = if snap.phase == Phase::Paused {
        snap.paused_from.unwrap_or(Phase::Focus)
    } else {
        snap.phase
    };
    matches!(phase, Phase::Break | Phase::BreakOvertime)
}

fn timer(app: &AppHandle, command: Command) -> CmdResult<()> {
    app.state::<AppState>()
        .engine
        .command(app, command)
        .map(|_| ())
}

pub fn open(app: &AppHandle, target: View) {
    presence::show_main(app);
    let _ = Navigate { target }.emit(app);
}

/// Resolves the category: explicit id, else a title (created if missing), else the first active one.
fn resolve_category(app: &AppHandle, params: &StartParams) -> CmdResult<Option<String>> {
    let state = app.state::<AppState>();
    let store = state.store.lock().map_err(err)?;
    let categories = store.list_categories().map_err(err)?;
    if let Some(id) = &params.category_id {
        if categories.iter().any(|c| &c.id == id) {
            return Ok(Some(id.clone()));
        }
        return Err(format!("unknown category id: {id}"));
    }
    if let Some(name) = &params.category_name {
        if let Some(c) = categories
            .iter()
            .find(|c| c.title.eq_ignore_ascii_case(name.trim()))
        {
            return Ok(Some(c.id.clone()));
        }
        let color = next_palette_color(&store)?;
        return Ok(Some(store.insert_category(name, &color).map_err(err)?.id));
    }
    Ok(categories
        .iter()
        .find(|c| c.status == CategoryStatus::Active)
        .map(|c| c.id.clone()))
}

fn start(app: &AppHandle, params: StartParams) -> CmdResult<()> {
    let state = app.state::<AppState>();
    let category_id = resolve_category(app, &params)?;
    let planned_sec = params
        .duration_min
        .map_or_else(|| state.engine.config().focus_default_sec, |m| m * 60);
    let snap = state.engine.command(
        app,
        Command::Start(StartRequest {
            kind: SessionKind::Focus,
            intent: params.intent.clone().unwrap_or_default(),
            category_id,
            planned_sec,
            source_task_ref: None,
        }),
    )?;
    if let (Some(notes), Some(run)) = (params.notes, snap.run) {
        *state.pending_notes.lock().map_err(err)? = Some((run.id, notes));
    }
    Ok(())
}

fn start_previous(app: &AppHandle) -> CmdResult<()> {
    let last = {
        let state = app.state::<AppState>();
        let store = state.store.lock().map_err(err)?;
        store.last_focus_session().map_err(err)?
    };
    let Some(last) = last else {
        return start(app, StartParams::default());
    };
    let state = app.state::<AppState>();
    state.engine.command(
        app,
        Command::Start(StartRequest {
            kind: SessionKind::Focus,
            intent: last.intent,
            category_id: last.category_id,
            planned_sec: u32::try_from(last.planned_sec)
                .unwrap_or(state.engine.config().focus_default_sec),
            source_task_ref: None,
        }),
    )?;
    Ok(())
}

pub fn status(app: &AppHandle) -> CmdResult<Status> {
    let state = app.state::<AppState>();
    let snap = state.engine.snapshot();
    let config = state.engine.config();
    let (from, to) = today_bounds()?;
    let store = state.store.lock().map_err(err)?;
    let today = store.count_focus_sessions(from, to).map_err(err)?;
    let category = snap
        .run
        .as_ref()
        .and_then(|r| r.category_id.as_ref())
        .and_then(|id| {
            store
                .list_categories()
                .ok()?
                .into_iter()
                .find(|c| &c.id == id)
        });
    let run = snap.run.as_ref().filter(|_| snap.phase != Phase::Idle);
    Ok(Status {
        running: run.is_some() && snap.phase != Phase::Reflection,
        phase: snap.phase,
        paused: snap.phase == Phase::Paused,
        kind: run.map(|r| r.kind),
        intent: run.map(|r| r.intent.clone()),
        category: category.as_ref().map(|c| c.title.clone()),
        category_color: category.map(|c| c.hex_color),
        planned_sec: run.map(|r| r.planned_ms / 1000),
        elapsed_sec: run.map(|r| r.elapsed_ms / 1000),
        remaining_sec: run.map(|r| (r.planned_ms - r.elapsed_ms) / 1000),
        focus_sessions_today: today,
        daily_goal: config.daily_goal,
    })
}

/// Handles a `momentum://` URL from the OS (deep link or second-instance argument).
pub fn handle_url(app: &AppHandle, url: &str) {
    match momentum_core::automation::parse_url(url) {
        Ok(action) => {
            // OS links can come from any web page: they may pick an existing category but never
            // create one (the CLI, the Developer tester and Shortcuts-by-CLI still can).
            let action = match action {
                Action::Start(mut params) => {
                    if let Some(name) = params.category_name.take() {
                        let state = app.state::<AppState>();
                        let exists = state
                            .store
                            .lock()
                            .ok()
                            .and_then(|s| s.list_categories().ok())
                            .is_some_and(|cats| {
                                cats.iter()
                                    .any(|c| c.title.eq_ignore_ascii_case(name.trim()))
                            });
                        if exists {
                            params.category_name = Some(name);
                        }
                    }
                    Action::Start(params)
                }
                other => other,
            };
            if let Err(e) = perform(app, action) {
                log::warn!("{url}: {e}");
            }
        }
        Err(e) => log::warn!("ignoring URL {url}: {e}"),
    }
}
