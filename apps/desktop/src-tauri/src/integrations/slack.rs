//! Slack (DESIGN §6.5, ADR-049): during focus, every connected workspace shows a status
//! ("Focusing until 16:27") and snoozes notifications; the previous status comes back when focus
//! stops for any reason (finish, abandon, break, quit then relaunch).

use super::http::{self, agent, HttpError};
use super::secrets::{self, Secret};
use crate::state::AppState;
use momentum_core::integrations::{
    slack_status_text, Account, AccountKind, SlackSettings, KEY_SLACK_SETTINGS,
};
use momentum_core::timer::{Phase, TimerSnapshot};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use tauri::{AppHandle, Manager};

const API: &str = "https://slack.com/api";
/// Statuses to put back, persisted so a crash mid-focus still restores them.
const KEY_SAVED: &str = "slack.saved";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct SavedStatus {
    text: String,
    emoji: String,
    expiration: i64,
}

/// Whether the run is in a phase where Slack should show "focusing".
fn focusing(snap: &TimerSnapshot) -> Option<&str> {
    let phase = if snap.phase == Phase::Paused {
        snap.paused_from.unwrap_or(Phase::Focus)
    } else {
        snap.phase
    };
    matches!(phase, Phase::Focus | Phase::FocusOvertime)
        .then(|| snap.run.as_ref().map(|r| r.id.as_str()))
        .flatten()
}

fn call(token: &str, method: &str, body: Option<Value>) -> Result<Value, String> {
    let url = format!("{API}/{method}");
    let req = agent()
        .post(&url)
        .header("Authorization", &format!("Bearer {token}"));
    let resp = match body {
        Some(b) => req.send_json(&b),
        None => req.send_empty(),
    }
    .map_err(|e| HttpError::from(e).to_string())?;
    let json = http::read(resp).map_err(|e| e.to_string())?;
    if json["ok"].as_bool() == Some(true) {
        return Ok(json);
    }
    let error = json["error"].as_str().unwrap_or("unknown_error");
    Err(match error {
        "invalid_auth" | "not_authed" | "token_revoked" | "account_inactive" => {
            "Slack refused the token, reconnect this workspace".into()
        }
        "missing_scope" => format!(
            "the token lacks the scope {}",
            json["needed"].as_str().unwrap_or("users.profile:write")
        ),
        other => format!("Slack: {other}"),
    })
}

/// Checks a user token (`xoxp-…`) and stores the workspace.
pub fn connect(app: &AppHandle, token: &str) -> Result<Account, String> {
    let token = token.trim();
    if !token.starts_with("xoxp-") {
        return Err("paste a user token (it starts with xoxp-)".into());
    }
    let who = call(token, "auth.test", None)?;
    // Reading the current status is needed to restore it.
    call(token, "users.profile.get", None)?;
    let label = who["team"].as_str().unwrap_or("Slack").to_owned();
    let state = app.state::<AppState>();
    let account = state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .upsert_account(AccountKind::Slack, &label)
        .map_err(|e| e.to_string())?;
    secrets::save(
        &account,
        &Secret {
            token: token.to_owned(),
            ..Secret::default()
        },
    )?;
    Ok(account)
}

/// Settings › "Test": token, scopes and the current status.
pub fn test(app: &AppHandle, account_id: &str) -> Result<String, String> {
    let account = account(app, account_id)?;
    let token = secrets::load(&account)?.token;
    let who = call(&token, "auth.test", None)?;
    let profile = call(&token, "users.profile.get", None)?;
    let status = profile["profile"]["status_text"].as_str().unwrap_or("");
    Ok(format!(
        "{} @ {}{}",
        who["user"].as_str().unwrap_or("?"),
        who["team"].as_str().unwrap_or("?"),
        if status.is_empty() {
            String::new()
        } else {
            format!(" — “{status}”")
        }
    ))
}

fn account(app: &AppHandle, id: &str) -> Result<Account, String> {
    app.state::<AppState>()
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .account(id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "unknown account".into())
}

fn slack_accounts(app: &AppHandle) -> Vec<Account> {
    app.state::<AppState>()
        .store
        .lock()
        .ok()
        .and_then(|s| s.list_accounts().ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|a| a.kind == AccountKind::Slack)
        .collect()
}

/// Called with every timer snapshot (under the engine lock: never reads the engine, network
/// calls run on a thread).
pub fn on_snapshot(app: &AppHandle, snap: &TimerSnapshot) {
    let state = app.state::<AppState>();
    let run = focusing(snap).map(str::to_owned);
    let Ok(mut active) = state.integrations.slack_run.lock() else {
        return;
    };
    if *active == run {
        return;
    }
    // Starts as `Some("")` so the first snapshot after launch either restores statuses left
    // by a crash or (re)applies the focus status.
    *active = run.clone();
    drop(active);
    let app = app.clone();
    if run.is_some() {
        let remaining = snap
            .run
            .as_ref()
            .map_or(0, |r| (r.planned_ms - r.elapsed_ms).max(60_000));
        let until = snap.now + remaining;
        let intent = snap
            .run
            .as_ref()
            .map(|r| r.intent.clone())
            .unwrap_or_default();
        std::thread::spawn(move || start_focus(&app, &intent, until));
    } else {
        std::thread::spawn(move || restore(&app));
    }
}

fn settings(app: &AppHandle) -> SlackSettings {
    app.state::<AppState>()
        .store
        .lock()
        .ok()
        .and_then(|s| {
            s.get_setting::<SlackSettings>(KEY_SLACK_SETTINGS)
                .ok()
                .flatten()
        })
        .unwrap_or_default()
        .normalized()
}

fn saved(app: &AppHandle) -> HashMap<String, SavedStatus> {
    app.state::<AppState>()
        .store
        .lock()
        .ok()
        .and_then(|s| s.get_setting(KEY_SAVED).ok().flatten())
        .unwrap_or_default()
}

fn set_saved(app: &AppHandle, map: &HashMap<String, SavedStatus>) {
    if let Ok(store) = app.state::<AppState>().store.lock() {
        let _ = store.set_setting(KEY_SAVED, map);
    }
}

fn start_focus(app: &AppHandle, intent: &str, until: i64) {
    let settings = settings(app);
    if !settings.enabled {
        return;
    }
    let time = jiff::Timestamp::from_millisecond(until)
        .map(|t| {
            t.to_zoned_datetime(jiff::tz::TimeZone::system())
                .strftime("%H:%M")
                .to_string()
        })
        .unwrap_or_default();
    let base = crate::i18n::t("integrations.slackStatus", &[("time", &time)]);
    let text = slack_status_text(&base, intent, settings.share_intent);
    let minutes = ((until - crate::engine::now_ms()) / 60_000).clamp(1, 24 * 60);
    let mut saved = saved(app);
    for account in slack_accounts(app) {
        let result = (|| -> Result<(), String> {
            let token = secrets::load(&account)?.token;
            // Keep the user's own status (not ours, if a previous run never restored it).
            if !saved.contains_key(&account.id) {
                let p = call(&token, "users.profile.get", None)?;
                saved.insert(
                    account.id.clone(),
                    SavedStatus {
                        text: p["profile"]["status_text"].as_str().unwrap_or("").into(),
                        emoji: p["profile"]["status_emoji"].as_str().unwrap_or("").into(),
                        expiration: p["profile"]["status_expiration"].as_i64().unwrap_or(0),
                    },
                );
                set_saved(app, &saved);
            }
            call(
                &token,
                "users.profile.set",
                Some(json!({ "profile": {
                    "status_text": text,
                    "status_emoji": settings.emoji,
                    "status_expiration": until / 1000,
                }})),
            )?;
            if settings.snooze {
                call(
                    &token,
                    &format!("dnd.setSnooze?num_minutes={minutes}"),
                    None,
                )?;
            }
            Ok(())
        })();
        report(app, &account, result);
    }
}

/// Puts back the saved statuses and ends the snooze.
pub fn restore(app: &AppHandle) {
    let mut saved = saved(app);
    if saved.is_empty() {
        return;
    }
    let snooze = settings(app).snooze;
    for account in slack_accounts(app) {
        let Some(previous) = saved.get(&account.id).cloned() else {
            continue;
        };
        let result = (|| -> Result<(), String> {
            let token = secrets::load(&account)?.token;
            // An expired status stays cleared.
            let expired =
                previous.expiration > 0 && previous.expiration * 1000 < crate::engine::now_ms();
            call(
                &token,
                "users.profile.set",
                Some(json!({ "profile": {
                    "status_text": if expired { "" } else { previous.text.as_str() },
                    "status_emoji": if expired { "" } else { previous.emoji.as_str() },
                    "status_expiration": if expired { 0 } else { previous.expiration },
                }})),
            )?;
            if snooze {
                // Fails harmlessly when no snooze is active.
                let _ = call(&token, "dnd.endSnooze", None);
            }
            Ok(())
        })();
        if result.is_ok() {
            saved.remove(&account.id);
        }
        report(app, &account, result);
    }
    // Accounts removed meanwhile can't be restored any more.
    let known: Vec<String> = slack_accounts(app).into_iter().map(|a| a.id).collect();
    saved.retain(|id, _| known.contains(id));
    set_saved(app, &saved);
}

fn report(app: &AppHandle, account: &Account, result: Result<(), String>) {
    let state = app.state::<AppState>();
    match result {
        Ok(()) => state.integrations.clear_error(&account.id),
        Err(e) => {
            log::warn!("slack {}: {e}", account.label);
            state.integrations.set_error(&account.id, &e);
        }
    }
}
