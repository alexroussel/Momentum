//! Site and app blockers (DESIGN §6.1–6.2, ADR-043..046).
//!
//! The timer decides *when* to block (focus → focus list, break → break list); this module turns
//! each timer snapshot into a [`SitePolicy`] pushed to paired browser extensions (`ws.rs`) and an
//! [`AppPolicy`] enforced by the foreground-app watcher (`apps.rs`).

pub mod apps;
pub mod ws;

use crate::events::BlockerChanged;
use crate::state::AppState;
use momentum_core::blocking::{
    app_patterns, site_patterns, AppAction, BlockEntry, BlockList, BlockMode, BlockerSettings,
    KEY_BLOCKER_SETTINGS,
};
use momentum_core::timer::{Phase, TimerSnapshot};
use momentum_core::SessionKind;
use momentum_store::{Pairing, Store};
use serde::Serialize;
use specta::Type;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_specta::Event;
use tokio::sync::watch;

/// Fixed loopback port the extension connects to (ADR-044).
pub const WS_PORT: u16 = 47_390;

/// What the browser extension enforces right now. Times are epoch milliseconds of the app's
/// clock (`server_now`), so the blocked page can count down without a round trip.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SitePolicy {
    /// Pages matching the rules are blocked now.
    pub active: bool,
    pub list: Option<BlockList>,
    pub mode: Option<BlockMode>,
    pub patterns: Vec<String>,
    pub intent: String,
    pub category_color: Option<String>,
    pub kind: Option<SessionKind>,
    pub paused: bool,
    #[specta(type = f64)]
    pub planned_ms: i64,
    /// Remaining at `server_now` (negative in overtime).
    #[specta(type = f64)]
    pub remaining_ms: i64,
    #[specta(type = f64)]
    pub server_now: i64,
    /// Blocking is lifted until then by the emergency button (the session is marked distracted).
    #[specta(type = Option<f64>)]
    pub emergency_until: Option<i64>,
    pub emergency_available: bool,
    pub emergency_minutes: u32,
}

/// What the foreground-app watcher enforces right now.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AppPolicy {
    pub active: bool,
    pub patterns: Vec<String>,
    pub action: Option<AppAction>,
    pub overlay: bool,
    pub intent: String,
}

#[derive(Debug, Clone)]
struct Emergency {
    run_id: String,
    until: i64,
}

/// A browser currently connected and authenticated.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedBrowser {
    pub pairing_id: String,
    pub browser: String,
    pub version: String,
}

/// Everything the Site / App blocker settings show.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BlockerStatus {
    pub settings: BlockerSettings,
    pub entries: Vec<BlockEntry>,
    pub pairings: Vec<Pairing>,
    pub connected: Vec<ConnectedBrowser>,
    /// Typed once in the extension to pair it (`ABCD-EFGH`).
    pub pairing_code: String,
    pub port: u16,
    /// The local server could not start (port taken…).
    pub server_error: Option<String>,
    pub apps: apps::AppSupport,
    pub policy: SitePolicy,
}

pub struct BlockerState {
    settings: Mutex<BlockerSettings>,
    entries: Mutex<Vec<BlockEntry>>,
    emergency: Mutex<Option<Emergency>>,
    /// Runs during which the emergency unblock was used (recorded as distracted).
    emergency_runs: Mutex<HashSet<String>>,
    site_tx: watch::Sender<SitePolicy>,
    app_policy: Mutex<AppPolicy>,
    pub(crate) pairing: Mutex<ws::PairingCode>,
    pub(crate) connected: Mutex<HashMap<u64, ConnectedBrowser>>,
    pub(crate) server_error: Mutex<Option<String>>,
}

impl BlockerState {
    pub fn load(store: &Store) -> Self {
        let settings: BlockerSettings = store
            .get_setting(KEY_BLOCKER_SETTINGS)
            .ok()
            .flatten()
            .unwrap_or_default();
        let entries = store.list_block_entries().unwrap_or_default();
        Self {
            settings: Mutex::new(settings.normalized()),
            entries: Mutex::new(entries),
            emergency: Mutex::new(None),
            emergency_runs: Mutex::new(HashSet::new()),
            site_tx: watch::Sender::new(SitePolicy::default()),
            app_policy: Mutex::new(AppPolicy::default()),
            pairing: Mutex::new(ws::PairingCode::new()),
            connected: Mutex::new(HashMap::new()),
            server_error: Mutex::new(None),
        }
    }

    pub fn subscribe(&self) -> watch::Receiver<SitePolicy> {
        self.site_tx.subscribe()
    }

    pub fn site_policy(&self) -> SitePolicy {
        self.site_tx.borrow().clone()
    }

    pub fn app_policy(&self) -> AppPolicy {
        self.app_policy
            .lock()
            .map(|p| p.clone())
            .unwrap_or_default()
    }

    pub fn settings(&self) -> BlockerSettings {
        self.settings.lock().map(|s| s.clone()).unwrap_or_default()
    }

    /// Whether the emergency unblock was used during this run (the session counts as distracted).
    pub fn emergency_used(&self, run_id: &str) -> bool {
        self.emergency_runs
            .lock()
            .map(|r| r.contains(run_id))
            .unwrap_or(false)
    }
}

/// Which list applies to the current phase, if any.
pub fn active_list(snap: &TimerSnapshot) -> Option<BlockList> {
    let phase = if snap.phase == Phase::Paused {
        snap.paused_from.unwrap_or(Phase::Focus)
    } else {
        snap.phase
    };
    match phase {
        Phase::Breathing | Phase::Focus | Phase::FocusOvertime => Some(BlockList::Focus),
        Phase::Break | Phase::BreakOvertime => Some(BlockList::Break),
        _ => None,
    }
}

/// Pure policy computation (unit-tested).
pub fn compute_policies(
    snap: &TimerSnapshot,
    settings: &BlockerSettings,
    entries: &[BlockEntry],
    category_color: Option<String>,
    emergency_until: Option<i64>,
) -> (SitePolicy, AppPolicy) {
    let list = active_list(snap);
    let run = snap.run.as_ref();
    let now = snap.now;
    let emergency_until = emergency_until.filter(|u| *u > now);
    let mode = list.map(|l| settings.sites_mode(l));
    let patterns = match (list, mode) {
        (Some(l), Some(m)) => site_patterns(entries, l, m),
        _ => Vec::new(),
    };
    let has_rules = mode == Some(BlockMode::Allow) || !patterns.is_empty();
    let blocking = settings.sites_enabled && list.is_some() && has_rules;
    let intent = run.map(|r| r.intent.clone()).unwrap_or_default();
    let site = SitePolicy {
        active: blocking && emergency_until.is_none(),
        list,
        mode,
        patterns,
        intent: intent.clone(),
        category_color,
        kind: run.map(|r| r.kind),
        paused: snap.phase == Phase::Paused,
        planned_ms: run.map_or(0, |r| r.planned_ms),
        remaining_ms: run.map_or(0, |r| r.planned_ms - r.elapsed_ms),
        server_now: now,
        emergency_until,
        emergency_available: blocking
            && settings.emergency_enabled
            && list == Some(BlockList::Focus)
            && emergency_until.is_none(),
        emergency_minutes: settings.emergency_minutes,
    };
    let app_list = list.filter(|_| settings.apps_enabled && emergency_until.is_none());
    let app_patterns = app_list
        .map(|l| app_patterns(entries, l))
        .unwrap_or_default();
    let app = AppPolicy {
        active: !app_patterns.is_empty(),
        patterns: app_patterns,
        action: Some(settings.app_action),
        overlay: settings.app_overlay,
        intent,
    };
    (site, app)
}

/// Recomputes and publishes the policies for this snapshot. Called by the engine inside its
/// lock, so it must not read the engine (it only takes the store and blocker locks).
pub fn publish(app: &AppHandle, snap: &TimerSnapshot) {
    let state = app.state::<AppState>();
    let blocker = &state.blocker;
    let settings = blocker.settings();
    let entries = blocker
        .entries
        .lock()
        .map(|e| e.clone())
        .unwrap_or_default();
    let category_color = snap
        .run
        .as_ref()
        .and_then(|r| r.category_id.clone())
        .and_then(|id| {
            let store = state.store.lock().ok()?;
            store
                .list_categories()
                .ok()?
                .into_iter()
                .find(|c| c.id == id)
                .map(|c| c.hex_color)
        });
    let emergency_until = blocker.emergency.lock().ok().and_then(|mut e| {
        let current = e.as_ref().is_some_and(|x| {
            x.until > snap.now && snap.run.as_ref().is_some_and(|r| r.id == x.run_id)
        });
        if !current {
            *e = None;
        }
        e.as_ref().map(|x| x.until)
    });
    let (site, apps) = compute_policies(snap, &settings, &entries, category_color, emergency_until);
    blocker.site_tx.send_if_modified(|current| {
        if policy_changed(current, &site) {
            *current = site;
            true
        } else {
            false
        }
    });
    if let Ok(mut p) = blocker.app_policy.lock() {
        *p = apps;
    };
}

/// Whether `next` differs from `current` beyond the clock moving on: `server_now` changes on
/// every snapshot, so the countdown is compared after projecting it to the new time.
fn policy_changed(current: &SitePolicy, next: &SitePolicy) -> bool {
    let same_rest = SitePolicy {
        server_now: current.server_now,
        remaining_ms: current.remaining_ms,
        ..next.clone()
    } == *current;
    let projected = if current.paused {
        current.remaining_ms
    } else {
        current.remaining_ms - (next.server_now - current.server_now)
    };
    !same_rest || (projected - next.remaining_ms).abs() > 1_000
}

/// Publishes from the engine's current snapshot (outside the engine lock).
pub fn refresh(app: &AppHandle) {
    let snap = app.state::<AppState>().engine.snapshot();
    publish(app, &snap);
    let _ = BlockerChanged.emit(app);
}

/// "Unblock for N minutes" from the blocked page: lifts blocking for the current focus run and
/// marks it distracted.
pub fn grant_emergency(app: &AppHandle) -> Result<i64, String> {
    let state = app.state::<AppState>();
    let policy = state.blocker.site_policy();
    if !policy.emergency_available {
        return Err("emergency unblock is not available now".into());
    }
    let snap = state.engine.snapshot();
    let run = snap.run.as_ref().ok_or("no session")?;
    let minutes = state.blocker.settings().emergency_minutes;
    let until = snap.now + i64::from(minutes) * 60_000;
    *state.blocker.emergency.lock().map_err(|e| e.to_string())? = Some(Emergency {
        run_id: run.id.clone(),
        until,
    });
    state
        .blocker
        .emergency_runs
        .lock()
        .map_err(|e| e.to_string())?
        .insert(run.id.clone());
    log::info!("emergency unblock for {minutes} min");
    refresh(app);
    // Block again when the time is up.
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let wait = u64::try_from(until - snap.now).unwrap_or(0) + 250;
        tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
        refresh(&handle);
    });
    Ok(until)
}

// ---------------------------------------------------------------------------------------------
// Settings & lists (commands)
// ---------------------------------------------------------------------------------------------

pub fn status(app: &AppHandle) -> Result<BlockerStatus, String> {
    let state = app.state::<AppState>();
    let blocker = &state.blocker;
    let (entries, pairings) = {
        let store = state.store.lock().map_err(|e| e.to_string())?;
        (
            store.list_block_entries().map_err(|e| e.to_string())?,
            store.list_pairings().map_err(|e| e.to_string())?,
        )
    };
    let mut connected: Vec<ConnectedBrowser> = blocker
        .connected
        .lock()
        .map(|c| c.values().cloned().collect())
        .unwrap_or_default();
    connected.sort_by(|a, b| a.browser.cmp(&b.browser));
    Ok(BlockerStatus {
        settings: blocker.settings(),
        entries,
        pairings,
        connected,
        pairing_code: blocker
            .pairing
            .lock()
            .map(|p| p.display())
            .unwrap_or_default(),
        port: WS_PORT,
        server_error: blocker.server_error.lock().ok().and_then(|e| e.clone()),
        apps: apps::support(),
        policy: blocker.site_policy(),
    })
}

pub fn save_settings(app: &AppHandle, settings: BlockerSettings) -> Result<(), String> {
    let settings = settings.normalized();
    let state = app.state::<AppState>();
    state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .set_setting(KEY_BLOCKER_SETTINGS, &settings)
        .map_err(|e| e.to_string())?;
    *state.blocker.settings.lock().map_err(|e| e.to_string())? = settings;
    refresh(app);
    Ok(())
}

/// Re-reads the lists after a change and republishes.
pub fn reload_entries(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let entries = state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .list_block_entries()
        .map_err(|e| e.to_string())?;
    *state.blocker.entries.lock().map_err(|e| e.to_string())? = entries;
    refresh(app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use momentum_core::blocking::BlockKind;
    use momentum_core::timer::RunSnapshot;

    fn snap(phase: Phase, kind: SessionKind) -> TimerSnapshot {
        TimerSnapshot {
            phase,
            paused_from: (phase == Phase::Paused).then_some(Phase::Focus),
            now: 1_000_000,
            run: Some(RunSnapshot {
                id: "run".into(),
                kind,
                intent: "Write the report".into(),
                category_id: None,
                planned_ms: 25 * 60_000,
                started_at: 0,
                breathing_started_at: None,
                paused_ms_closed: 0,
                paused_at: None,
                elapsed_ms: 60_000,
                ended_at: None,
            }),
            reflection_deadline: None,
            undo_expires_at: None,
            focus_streak: 0,
            next_break_kind: SessionKind::Break,
        }
    }

    fn entry(list: BlockList, kind: BlockKind, pattern: &str, mode: BlockMode) -> BlockEntry {
        BlockEntry {
            id: pattern.into(),
            list,
            kind,
            pattern: pattern.into(),
            mode,
        }
    }

    #[test]
    fn focus_blocks_the_focus_list_and_breaks_the_break_list() {
        let entries = vec![
            entry(
                BlockList::Focus,
                BlockKind::Site,
                "youtube.com",
                BlockMode::Block,
            ),
            entry(
                BlockList::Break,
                BlockKind::Site,
                "mail.google.com",
                BlockMode::Block,
            ),
            entry(
                BlockList::Focus,
                BlockKind::App,
                "Discord",
                BlockMode::Block,
            ),
        ];
        let settings = BlockerSettings {
            apps_enabled: true,
            ..BlockerSettings::default()
        };
        let (site, app) = compute_policies(
            &snap(Phase::Focus, SessionKind::Focus),
            &settings,
            &entries,
            None,
            None,
        );
        assert!(site.active);
        assert_eq!(site.patterns, ["youtube.com"]);
        assert_eq!(site.remaining_ms, 24 * 60_000);
        assert!(site.emergency_available);
        assert!(app.active);
        assert_eq!(app.patterns, ["Discord"]);

        let (site, app) = compute_policies(
            &snap(Phase::Break, SessionKind::Break),
            &settings,
            &entries,
            None,
            None,
        );
        assert_eq!(site.patterns, ["mail.google.com"]);
        assert!(!site.emergency_available);
        assert!(!app.active);
    }

    #[test]
    fn nothing_is_blocked_when_idle_disabled_empty_or_unblocked() {
        let entries = vec![entry(
            BlockList::Focus,
            BlockKind::Site,
            "youtube.com",
            BlockMode::Block,
        )];
        let settings = BlockerSettings::default();
        let idle = TimerSnapshot {
            phase: Phase::Idle,
            run: None,
            ..snap(Phase::Idle, SessionKind::Focus)
        };
        assert!(
            !compute_policies(&idle, &settings, &entries, None, None)
                .0
                .active
        );
        assert!(
            !compute_policies(
                &snap(Phase::Focus, SessionKind::Focus),
                &settings,
                &[],
                None,
                None
            )
            .0
            .active
        );
        let off = BlockerSettings {
            sites_enabled: false,
            ..BlockerSettings::default()
        };
        assert!(
            !compute_policies(
                &snap(Phase::Focus, SessionKind::Focus),
                &off,
                &entries,
                None,
                None
            )
            .0
            .active
        );
        let (site, _) = compute_policies(
            &snap(Phase::Focus, SessionKind::Focus),
            &settings,
            &entries,
            None,
            Some(2_000_000),
        );
        assert!(!site.active);
        assert_eq!(site.emergency_until, Some(2_000_000));
        // A paused focus session keeps blocking.
        assert!(
            compute_policies(
                &snap(Phase::Paused, SessionKind::Focus),
                &settings,
                &entries,
                None,
                None
            )
            .0
            .active
        );
    }

    #[test]
    fn allow_list_mode_blocks_with_no_entries() {
        let settings = BlockerSettings {
            focus_sites_mode: BlockMode::Allow,
            ..BlockerSettings::default()
        };
        let entries = vec![entry(
            BlockList::Focus,
            BlockKind::Site,
            "github.com",
            BlockMode::Allow,
        )];
        let (site, _) = compute_policies(
            &snap(Phase::Focus, SessionKind::Focus),
            &settings,
            &entries,
            None,
            None,
        );
        assert!(site.active);
        assert_eq!(site.mode, Some(BlockMode::Allow));
        assert_eq!(site.patterns, ["github.com"]);
    }
}
