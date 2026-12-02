//! External calendars (DESIGN §6.3, ADR-047): ICS subscriptions, Google Calendar and Outlook /
//! Microsoft 365 — read for the day timeline, optionally written (one event per finished focus
//! session). All calls block: run them off the main thread.

use super::http::{self, agent, encode, HttpError};
use super::oauth::{self, Client, Provider};
use super::{secrets, Integrations};
use crate::state::AppState;
use jiff::tz::TimeZone;
use momentum_core::ical;
use momentum_core::integrations::{
    normalize_ics_url, Account, AccountKind, CalendarKind, CalendarSource, ExternalEvent,
    OAuthClients, KEY_OAUTH_CLIENTS,
};
use momentum_core::timer::{Millis, SessionRecord};
use momentum_core::{SessionKind, SessionResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use specta::Type;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const ICS_TTL: Duration = Duration::from_secs(15 * 60);
const EVENTS_TTL: Duration = Duration::from_secs(5 * 60);
const GOOGLE: &str = "https://www.googleapis.com/calendar/v3";
const GRAPH: &str = "https://graph.microsoft.com/v1.0";

/// A calendar of a connected account, offered in Settings › Calendars.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCalendar {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub primary: bool,
    pub can_write: bool,
}

fn provider(kind: AccountKind) -> Option<Provider> {
    match kind {
        AccountKind::Google => Some(Provider::Google),
        AccountKind::Outlook => Some(Provider::Microsoft),
        _ => None,
    }
}

pub fn oauth_client(app: &AppHandle, kind: AccountKind) -> Result<Client, String> {
    let state = app.state::<AppState>();
    let clients: OAuthClients = state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .get_setting(KEY_OAUTH_CLIENTS)
        .map_err(|e| e.to_string())?
        .unwrap_or_default();
    let provider = provider(kind).ok_or("not an OAuth account")?;
    Ok(match provider {
        Provider::Google => Client {
            provider,
            id: clients.google_client_id,
            secret: Some(clients.google_client_secret),
        },
        Provider::Microsoft => Client {
            provider,
            id: clients.microsoft_client_id,
            secret: None,
        },
    })
}

/// A valid access token for an OAuth account (refreshed and re-saved when needed).
pub fn access_token(app: &AppHandle, account: &Account) -> Result<String, String> {
    let secret = secrets::load(account)?;
    if provider(account.kind).is_none() {
        return Ok(secret.token);
    }
    let client = oauth_client(app, account.kind)?;
    match oauth::ensure_fresh(&client, &secret)? {
        Some(fresh) => {
            secrets::save(account, &fresh)?;
            Ok(fresh.token)
        }
        None => Ok(secret.token),
    }
}

/// Browser sign-in, then the account is stored and its main calendar added.
pub fn connect(app: &AppHandle, kind: AccountKind) -> Result<Account, String> {
    let client = oauth_client(app, kind)?;
    let opener = app.clone();
    let secret = oauth::authorize(&client, move |url| {
        use tauri_plugin_opener::OpenerExt;
        opener
            .opener()
            .open_url(url, None::<&str>)
            .map_err(|e| format!("could not open the browser: {e}"))
    })?;
    let label = account_label(kind, &secret.token)?;
    let state = app.state::<AppState>();
    let account = state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .upsert_account(kind, &label)
        .map_err(|e| e.to_string())?;
    secrets::save(&account, &secret)?;
    if let Ok(calendars) = remote_calendars(app, &account) {
        if let Some(main) = calendars.iter().find(|c| c.primary) {
            let _ = add_remote(app, &account, main);
        }
    }
    Ok(account)
}

fn account_label(kind: AccountKind, token: &str) -> Result<String, String> {
    let (url, keys): (&str, &[&str]) = match kind {
        AccountKind::Google => (
            "https://openidconnect.googleapis.com/v1/userinfo",
            &["email", "name"],
        ),
        _ => (
            "https://graph.microsoft.com/v1.0/me",
            &["mail", "userPrincipalName", "displayName"],
        ),
    };
    let json = get(url, token)?;
    Ok(keys
        .iter()
        .find_map(|k| json[*k].as_str().filter(|s| !s.is_empty()))
        .unwrap_or("account")
        .to_owned())
}

fn get(url: &str, token: &str) -> Result<Value, String> {
    let resp = agent()
        .get(url)
        .header("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| HttpError::from(e).to_string())?;
    http::read(resp).map_err(|e| e.to_string())
}

pub fn remote_calendars(app: &AppHandle, account: &Account) -> Result<Vec<RemoteCalendar>, String> {
    let token = access_token(app, account)?;
    match account.kind {
        AccountKind::Google => {
            let json = get(
                &format!("{GOOGLE}/users/me/calendarList?maxResults=250"),
                &token,
            )?;
            Ok(json["items"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|c| RemoteCalendar {
                    id: c["id"].as_str().unwrap_or_default().to_owned(),
                    name: c["summaryOverride"]
                        .as_str()
                        .or_else(|| c["summary"].as_str())
                        .unwrap_or_default()
                        .to_owned(),
                    color: c["backgroundColor"].as_str().map(str::to_owned),
                    primary: c["primary"].as_bool().unwrap_or(false),
                    can_write: matches!(c["accessRole"].as_str(), Some("owner" | "writer")),
                })
                .filter(|c| !c.id.is_empty())
                .collect())
        }
        AccountKind::Outlook => {
            let json = get(&format!("{GRAPH}/me/calendars?$top=100"), &token)?;
            Ok(json["value"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|c| RemoteCalendar {
                    id: c["id"].as_str().unwrap_or_default().to_owned(),
                    name: c["name"].as_str().unwrap_or_default().to_owned(),
                    color: c["hexColor"]
                        .as_str()
                        .filter(|s| s.starts_with('#'))
                        .map(str::to_owned),
                    primary: c["isDefaultCalendar"].as_bool().unwrap_or(false),
                    can_write: c["canEdit"].as_bool().unwrap_or(false),
                })
                .filter(|c| !c.id.is_empty())
                .collect())
        }
        _ => Err("not a calendar account".into()),
    }
}

pub fn add_remote(
    app: &AppHandle,
    account: &Account,
    calendar: &RemoteCalendar,
) -> Result<CalendarSource, String> {
    let kind = match account.kind {
        AccountKind::Google => CalendarKind::Google,
        _ => CalendarKind::Outlook,
    };
    let state = app.state::<AppState>();
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store
        .add_calendar_source(
            kind,
            &calendar.name,
            calendar.color.as_deref(),
            &format!("{}/{}", account.id, calendar.id),
        )
        .map_err(|e| e.to_string())
}

pub fn add_ics(app: &AppHandle, url: &str, name: &str) -> Result<CalendarSource, String> {
    let url = normalize_ics_url(url).ok_or("enter an https:// or webcal:// address")?;
    // Fetch once so a wrong address fails here, with a clear message.
    let text = fetch_ics(&url)?;
    let name = if name.trim().is_empty() {
        calendar_name(&text).unwrap_or_else(|| "Calendar".into())
    } else {
        name.trim().to_owned()
    };
    let state = app.state::<AppState>();
    state
        .integrations
        .ics
        .lock()
        .map_err(|e| e.to_string())?
        .insert(url.clone(), (Instant::now(), text));
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store
        .add_calendar_source(CalendarKind::Ics, &name, None, &url)
        .map_err(|e| e.to_string())
}

fn calendar_name(text: &str) -> Option<String> {
    text.lines()
        .find_map(|l| l.strip_prefix("X-WR-CALNAME:"))
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
}

fn fetch_ics(url: &str) -> Result<String, String> {
    let resp = agent()
        .get(url)
        .call()
        .map_err(|e| HttpError::from(e).to_string())?;
    let text = http::read_text(resp).map_err(|e| e.to_string())?;
    if !text.contains("BEGIN:VCALENDAR") {
        return Err("this address does not return an iCalendar (.ics) feed".into());
    }
    Ok(text)
}

/// Events of every enabled calendar overlapping `[from, to)`. Failing calendars are skipped
/// and their error is kept for Settings.
pub fn events(app: &AppHandle, from: Millis, to: Millis) -> Vec<ExternalEvent> {
    let state = app.state::<AppState>();
    let sources = state
        .store
        .lock()
        .ok()
        .and_then(|s| s.list_calendar_sources().ok())
        .unwrap_or_default();
    let mut out = Vec::new();
    for source in sources.iter().filter(|s| s.enabled) {
        let key = (source.id.clone(), from, to);
        let cached = state.integrations.events.lock().ok().and_then(|c| {
            c.get(&key)
                .filter(|(at, _)| at.elapsed() < EVENTS_TTL)
                .cloned()
        });
        let events = match cached {
            Some((_, events)) => events,
            None => match source_events(app, &state.integrations, source, from, to) {
                Ok(events) => {
                    state.integrations.clear_error(&source.id);
                    if let Ok(mut c) = state.integrations.events.lock() {
                        if c.len() > 200 {
                            c.clear();
                        }
                        c.insert(key, (Instant::now(), events.clone()));
                    }
                    events
                }
                Err(e) => {
                    log::warn!("calendar {}: {e}", source.name);
                    state.integrations.set_error(&source.id, &e);
                    Vec::new()
                }
            },
        };
        out.extend(events);
    }
    out.sort_by_key(|e| (e.start, e.end));
    out
}

pub fn source_events(
    app: &AppHandle,
    integrations: &Integrations,
    source: &CalendarSource,
    from: Millis,
    to: Millis,
) -> Result<Vec<ExternalEvent>, String> {
    let local = TimeZone::system();
    let event = |id: String, title: String, location: String, start, end, all_day| ExternalEvent {
        id: format!("{}:{id}", source.id),
        source_id: source.id.clone(),
        title,
        location,
        start,
        end,
        all_day,
        color: source.color.clone(),
    };
    match source.kind {
        CalendarKind::Ics => {
            let cached = integrations.ics.lock().ok().and_then(|c| {
                c.get(&source.url_or_account)
                    .filter(|(at, _)| at.elapsed() < ICS_TTL)
                    .map(|(_, t)| t.clone())
            });
            let text = match cached {
                Some(t) => t,
                None => {
                    let t = fetch_ics(&source.url_or_account)?;
                    if let Ok(mut c) = integrations.ics.lock() {
                        c.insert(source.url_or_account.clone(), (Instant::now(), t.clone()));
                    }
                    t
                }
            };
            Ok(ical::occurrences(&text, from, to, &local)
                .map_err(|e| e.to_string())?
                .into_iter()
                .map(|o| {
                    event(
                        format!("{}:{}", o.uid, o.start),
                        o.summary,
                        o.location,
                        o.start,
                        o.end,
                        o.all_day,
                    )
                })
                .collect())
        }
        CalendarKind::Google | CalendarKind::Outlook => {
            let (account_id, calendar_id) = source
                .account_calendar()
                .ok_or("this calendar has no account")?;
            let account = account_of(app, account_id)?;
            let token = access_token(app, &account)?;
            let raw = if source.kind == CalendarKind::Google {
                google_events(&token, calendar_id, from, to, &local)?
            } else {
                outlook_events(&token, calendar_id, from, to, &local)?
            };
            Ok(raw
                .into_iter()
                .map(|(id, title, location, start, end, all_day)| {
                    event(id, title, location, start, end, all_day)
                })
                .collect())
        }
    }
}

type RawEvent = (String, String, String, Millis, Millis, bool);

fn account_of(app: &AppHandle, id: &str) -> Result<Account, String> {
    let state = app.state::<AppState>();
    let store = state.store.lock().map_err(|e| e.to_string())?;
    store
        .account(id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "the account of this calendar was removed".into())
}

fn rfc3339(ms: Millis) -> String {
    jiff::Timestamp::from_millisecond(ms)
        .map(|t| t.to_string())
        .unwrap_or_default()
}

fn local_midnight(date: &str, tz: &TimeZone) -> Option<Millis> {
    let d: jiff::civil::Date = date.get(..10)?.parse().ok()?;
    tz.to_timestamp(d.to_datetime(jiff::civil::Time::midnight()))
        .ok()
        .map(jiff::Timestamp::as_millisecond)
}

fn google_events(
    token: &str,
    calendar: &str,
    from: Millis,
    to: Millis,
    local: &TimeZone,
) -> Result<Vec<RawEvent>, String> {
    let url = format!(
        "{GOOGLE}/calendars/{}/events?{}",
        encode(calendar),
        http::query(&[
            ("timeMin", &rfc3339(from)),
            ("timeMax", &rfc3339(to)),
            ("singleEvents", "true"),
            ("orderBy", "startTime"),
            ("maxResults", "250"),
        ])
    );
    let json = get(&url, token)?;
    let mut out = Vec::new();
    for e in json["items"].as_array().into_iter().flatten() {
        if e["status"].as_str() == Some("cancelled") {
            continue;
        }
        let time = |v: &Value| -> Option<(Millis, bool)> {
            if let Some(dt) = v["dateTime"].as_str() {
                Some((dt.parse::<jiff::Timestamp>().ok()?.as_millisecond(), false))
            } else {
                Some((local_midnight(v["date"].as_str()?, local)?, true))
            }
        };
        let (Some((start, all_day)), Some((end, _))) = (time(&e["start"]), time(&e["end"])) else {
            continue;
        };
        out.push((
            e["id"].as_str().unwrap_or_default().to_owned(),
            e["summary"].as_str().unwrap_or_default().to_owned(),
            e["location"].as_str().unwrap_or_default().to_owned(),
            start,
            end,
            all_day,
        ));
    }
    Ok(out)
}

fn outlook_events(
    token: &str,
    calendar: &str,
    from: Millis,
    to: Millis,
    local: &TimeZone,
) -> Result<Vec<RawEvent>, String> {
    let url = format!(
        "{GRAPH}/me/calendars/{}/calendarView?{}",
        encode(calendar),
        http::query(&[
            ("startDateTime", &rfc3339(from)),
            ("endDateTime", &rfc3339(to)),
            ("$top", "250"),
            (
                "$select",
                "id,subject,start,end,isAllDay,location,isCancelled"
            ),
        ])
    );
    let resp = agent()
        .get(&url)
        .header("Authorization", &format!("Bearer {token}"))
        .header("Prefer", "outlook.timezone=\"UTC\"")
        .call()
        .map_err(|e| HttpError::from(e).to_string())?;
    let json = http::read(resp).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for e in json["value"].as_array().into_iter().flatten() {
        if e["isCancelled"].as_bool() == Some(true) {
            continue;
        }
        let all_day = e["isAllDay"].as_bool().unwrap_or(false);
        let time = |v: &Value| -> Option<Millis> {
            let s = v["dateTime"].as_str()?;
            if all_day {
                return local_midnight(s, local);
            }
            let dt: jiff::civil::DateTime = s.parse().ok()?;
            TimeZone::UTC
                .to_timestamp(dt)
                .ok()
                .map(jiff::Timestamp::as_millisecond)
        };
        let (Some(start), Some(end)) = (time(&e["start"]), time(&e["end"])) else {
            continue;
        };
        out.push((
            e["id"].as_str().unwrap_or_default().to_owned(),
            e["subject"].as_str().unwrap_or_default().to_owned(),
            e["location"]["displayName"]
                .as_str()
                .unwrap_or_default()
                .to_owned(),
            start,
            end,
            all_day,
        ));
    }
    Ok(out)
}

/// Settings › "Test": reads the next 7 days.
pub fn test(app: &AppHandle, source_id: &str) -> Result<usize, String> {
    let state = app.state::<AppState>();
    let source = state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .list_calendar_sources()
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|s| s.id == source_id)
        .ok_or("unknown calendar")?;
    if source.kind == CalendarKind::Ics {
        if let Ok(mut c) = state.integrations.ics.lock() {
            c.remove(&source.url_or_account);
        }
    }
    let now = crate::engine::now_ms();
    let result = source_events(app, &state.integrations, &source, now, now + 7 * 86_400_000);
    match &result {
        Ok(_) => state.integrations.clear_error(&source.id),
        Err(e) => state.integrations.set_error(&source.id, e),
    }
    if let Ok(mut c) = state.integrations.events.lock() {
        c.clear();
    }
    result.map(|e| e.len())
}

/// Writes a finished focus session to every calendar that asks for it (ADR-047).
pub fn write_session(app: &AppHandle, record: &SessionRecord) {
    if record.kind != SessionKind::Focus || record.result == SessionResult::Abandoned {
        return;
    }
    let state = app.state::<AppState>();
    let (sources, category) = {
        let Ok(store) = state.store.lock() else {
            return;
        };
        let sources: Vec<CalendarSource> = store
            .list_calendar_sources()
            .unwrap_or_default()
            .into_iter()
            .filter(|s| s.enabled && s.write_enabled && s.kind != CalendarKind::Ics)
            .filter(|s| s.category_id.is_none() || s.category_id == record.category_id)
            .collect();
        let category = record.category_id.as_deref().and_then(|id| {
            store
                .list_categories()
                .ok()?
                .into_iter()
                .find(|c| c.id == id)
                .map(|c| c.title)
        });
        (sources, category)
    };
    if sources.is_empty() {
        return;
    }
    let title = if record.intent.trim().is_empty() {
        crate::i18n::t("integrations.focusEventTitle", &[])
    } else {
        record.intent.trim().to_owned()
    };
    let mut description = category.map(|c| format!("{c}\n")).unwrap_or_default();
    description.push_str(&record.notes_md);
    let record = record.clone();
    let app = app.clone();
    std::thread::spawn(move || {
        for source in sources {
            let result = (|| -> Result<(), String> {
                let (account_id, calendar_id) = source.account_calendar().ok_or("no account")?;
                let account = account_of(&app, account_id)?;
                let token = access_token(&app, &account)?;
                let (url, body) = if source.kind == CalendarKind::Google {
                    (
                        format!("{GOOGLE}/calendars/{}/events", encode(calendar_id)),
                        json!({
                            "summary": title,
                            "description": description,
                            "start": { "dateTime": rfc3339(record.started_at) },
                            "end": { "dateTime": rfc3339(record.ended_at) },
                            "transparency": "opaque",
                        }),
                    )
                } else {
                    let utc = |ms| {
                        jiff::Timestamp::from_millisecond(ms)
                            .map(|t| t.strftime("%Y-%m-%dT%H:%M:%S").to_string())
                            .unwrap_or_default()
                    };
                    (
                        format!("{GRAPH}/me/calendars/{}/events", encode(calendar_id)),
                        json!({
                            "subject": title,
                            "body": { "contentType": "text", "content": description },
                            "start": { "dateTime": utc(record.started_at), "timeZone": "UTC" },
                            "end": { "dateTime": utc(record.ended_at), "timeZone": "UTC" },
                            "showAs": "busy",
                        }),
                    )
                };
                let resp = agent()
                    .post(&url)
                    .header("Authorization", &format!("Bearer {token}"))
                    .send_json(&body)
                    .map_err(|e| HttpError::from(e).to_string())?;
                http::read(resp).map(|_| ()).map_err(|e| e.to_string())
            })();
            let state = app.state::<AppState>();
            match result {
                Ok(()) => state.integrations.clear_error(&source.id),
                Err(e) => {
                    log::warn!("calendar {}: could not write the session: {e}", source.name);
                    state.integrations.set_error(&source.id, &e);
                }
            }
        }
        if let Ok(mut c) = app.state::<AppState>().integrations.events.lock() {
            c.clear();
        }
    });
}

/// Every focus session as an `.ics` file (Settings › Calendars › Export).
pub fn export_ics(app: &AppHandle, path: &std::path::Path) -> Result<usize, String> {
    let state = app.state::<AppState>();
    let (sessions, categories) = {
        let store = state.store.lock().map_err(|e| e.to_string())?;
        (
            store
                .list_sessions(0, i64::MAX / 4)
                .map_err(|e| e.to_string())?,
            store.list_categories().map_err(|e| e.to_string())?,
        )
    };
    let focus: Vec<_> = sessions
        .iter()
        .filter(|s| s.kind == SessionKind::Focus && s.ended_at > s.started_at)
        .collect();
    let uids: Vec<String> = focus.iter().map(|s| format!("{}@momentum", s.id)).collect();
    let fallback = crate::i18n::t("integrations.focusEventTitle", &[]);
    let text = ical::write_calendar(
        "Momentum",
        focus.iter().zip(&uids).map(|(s, uid)| ical::ExportEvent {
            uid,
            summary: if s.intent.trim().is_empty() {
                &fallback
            } else {
                &s.intent
            },
            description: &s.notes_md,
            category: s
                .category_id
                .as_deref()
                .and_then(|id| categories.iter().find(|c| c.id == id))
                .map(|c| c.title.as_str()),
            start: s.started_at,
            end: s.ended_at,
        }),
    );
    std::fs::write(path, text).map_err(|e| e.to_string())?;
    Ok(focus.len())
}
