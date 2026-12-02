//! Typed commands for Settings › Integrations (phase 7). Anything that touches the network runs
//! on a blocking thread so the UI never freezes (sync commands run on the main thread).

use crate::commands::{err, CmdResult};
use crate::events::IntegrationsChanged;
use crate::integrations::{automations, calendars, secrets, slack, tasks, tracker};
use crate::state::AppState;
use momentum_core::integrations::{
    Account, AccountKind, AmbientSettings, AmbientTrack, Automation, AutomationEvent,
    AutomationKind, AutomationRun, AutomationSettings, CalendarSource, ExternalEvent, OAuthClients,
    SlackSettings, Task, TaskSettings, TrackerRule, TrackerSettings, KEY_AMBIENT_SETTINGS,
    KEY_AUTOMATION_SETTINGS, KEY_OAUTH_CLIENTS, KEY_SLACK_SETTINGS, KEY_TASK_SETTINGS,
    KEY_TRACKER_SETTINGS,
};
use momentum_core::timer::Millis;
use serde::Serialize;
use specta::Type;
use std::collections::HashMap;
use tauri::{AppHandle, Manager, State};
use tauri_specta::Event;

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptInfo {
    pub event: AutomationEvent,
    pub path: String,
}

/// Everything Settings › Integrations shows, in one read.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationsStatus {
    pub accounts: Vec<Account>,
    pub calendars: Vec<CalendarSource>,
    /// Last error per calendar / account / `markdown` / `things`.
    pub errors: HashMap<String, String>,
    pub oauth: OAuthClients,
    pub slack: SlackSettings,
    pub tasks: TaskSettings,
    /// Things 3 is macOS-only.
    pub things_available: bool,
    pub automations: AutomationSettings,
    pub scripts_dir: String,
    pub scripts: Vec<ScriptInfo>,
    pub webhooks: Vec<Automation>,
    pub tracker: TrackerSettings,
    pub tracker_rules: Vec<TrackerRule>,
    pub ambient: AmbientSettings,
    pub ambient_files: Vec<String>,
}

fn status(app: &AppHandle) -> CmdResult<IntegrationsStatus> {
    let state = app.state::<AppState>();
    let automation_settings = automations::settings(app);
    let scripts_dir = automations::scripts_dir(app, &automation_settings);
    let scripts = automations::existing_scripts(app)
        .into_iter()
        .map(|(event, path)| ScriptInfo { event, path })
        .collect();
    let store = state.store.lock().map_err(err)?;
    Ok(IntegrationsStatus {
        accounts: store.list_accounts().map_err(err)?,
        calendars: store.list_calendar_sources().map_err(err)?,
        errors: state.integrations.errors(),
        oauth: store
            .get_setting::<OAuthClients>(KEY_OAUTH_CLIENTS)
            .ok()
            .flatten()
            .unwrap_or_default(),
        slack: store
            .get_setting::<SlackSettings>(KEY_SLACK_SETTINGS)
            .ok()
            .flatten()
            .unwrap_or_default()
            .normalized(),
        tasks: store
            .get_setting::<TaskSettings>(KEY_TASK_SETTINGS)
            .ok()
            .flatten()
            .unwrap_or_default(),
        things_available: cfg!(target_os = "macos"),
        automations: automation_settings,
        scripts_dir: scripts_dir.to_string_lossy().into_owned(),
        scripts,
        webhooks: store
            .list_automations()
            .map_err(err)?
            .into_iter()
            .filter(|a| a.kind == AutomationKind::Webhook)
            .collect(),
        tracker: store
            .get_setting::<TrackerSettings>(KEY_TRACKER_SETTINGS)
            .ok()
            .flatten()
            .unwrap_or_default()
            .normalized(),
        tracker_rules: store.list_tracker_rules().map_err(err)?,
        ambient: state.ambient.settings(),
        ambient_files: state
            .ambient
            .sounds_dir()
            .map(|d| crate::ambient::list_files(&d))
            .unwrap_or_default(),
    })
}

fn changed(app: &AppHandle) -> CmdResult<IntegrationsStatus> {
    let _ = IntegrationsChanged.emit(app);
    status(app)
}

fn save_setting<T: Serialize>(app: &AppHandle, key: &str, value: &T) -> CmdResult<()> {
    app.state::<AppState>()
        .store
        .lock()
        .map_err(err)?
        .set_setting(key, value)
        .map_err(err)
}

#[tauri::command]
#[specta::specta]
pub fn get_integrations(app: AppHandle) -> CmdResult<IntegrationsStatus> {
    status(&app)
}

// ---- Calendars ----------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub fn set_oauth_clients(app: AppHandle, clients: OAuthClients) -> CmdResult<IntegrationsStatus> {
    let clients = OAuthClients {
        google_client_id: clients.google_client_id.trim().to_owned(),
        google_client_secret: clients.google_client_secret.trim().to_owned(),
        microsoft_client_id: clients.microsoft_client_id.trim().to_owned(),
    };
    save_setting(&app, KEY_OAUTH_CLIENTS, &clients)?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub async fn add_ics_calendar(
    app: AppHandle,
    url: String,
    name: String,
) -> CmdResult<IntegrationsStatus> {
    let handle = app.clone();
    blocking(move || calendars::add_ics(&handle, &url, &name)).await?;
    changed(&app)
}

/// Browser sign-in (waits for the redirect, up to 5 minutes).
#[tauri::command]
#[specta::specta]
pub async fn connect_calendar_account(
    app: AppHandle,
    kind: AccountKind,
) -> CmdResult<IntegrationsStatus> {
    let handle = app.clone();
    blocking(move || calendars::connect(&handle, kind)).await?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub async fn account_calendars(
    app: AppHandle,
    account_id: String,
) -> CmdResult<Vec<calendars::RemoteCalendar>> {
    blocking(move || {
        let account = find_account(&app, &account_id)?;
        calendars::remote_calendars(&app, &account)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub fn add_account_calendar(
    app: AppHandle,
    account_id: String,
    calendar: calendars::RemoteCalendar,
) -> CmdResult<IntegrationsStatus> {
    let account = find_account(&app, &account_id)?;
    calendars::add_remote(&app, &account, &calendar)?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub fn update_calendar_source(
    app: AppHandle,
    state: State<'_, AppState>,
    source: CalendarSource,
) -> CmdResult<IntegrationsStatus> {
    state
        .store
        .lock()
        .map_err(err)?
        .update_calendar_source(&source)
        .map_err(err)?;
    clear_event_cache(&state);
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub fn delete_calendar_source(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<IntegrationsStatus> {
    state
        .store
        .lock()
        .map_err(err)?
        .delete_calendar_source(&id)
        .map_err(err)?;
    state.integrations.clear_error(&id);
    clear_event_cache(&state);
    changed(&app)
}

fn clear_event_cache(state: &AppState) {
    if let Ok(mut c) = state.integrations.events.lock() {
        c.clear();
    }
}

#[tauri::command]
#[specta::specta]
pub async fn test_calendar(app: AppHandle, id: String) -> CmdResult<u32> {
    let handle = app.clone();
    let result = blocking(move || calendars::test(&handle, &id)).await;
    let _ = IntegrationsChanged.emit(&app);
    result.map(|n| u32::try_from(n).unwrap_or(u32::MAX))
}

/// Events of the enabled calendars between two instants (cached a few minutes).
#[tauri::command]
#[specta::specta]
pub async fn external_events(app: AppHandle, from: f64, to: f64) -> CmdResult<Vec<ExternalEvent>> {
    #[allow(clippy::cast_possible_truncation)]
    let (from, to) = (from as Millis, to as Millis);
    blocking(move || Ok(calendars::events(&app, from, to))).await
}

#[tauri::command]
#[specta::specta]
pub async fn export_calendar(app: AppHandle, path: String) -> CmdResult<u32> {
    blocking(move || calendars::export_ics(&app, std::path::Path::new(&path)))
        .await
        .map(|n| u32::try_from(n).unwrap_or(u32::MAX))
}

// ---- Accounts -----------------------------------------------------------------------------

fn find_account(app: &AppHandle, id: &str) -> CmdResult<Account> {
    app.state::<AppState>()
        .store
        .lock()
        .map_err(err)?
        .account(id)
        .map_err(err)?
        .ok_or_else(|| "unknown account".to_owned())
}

/// Disconnects an account: its secret, its calendars and cached tasks go with it.
#[tauri::command]
#[specta::specta]
pub fn remove_account(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<IntegrationsStatus> {
    let account = find_account(&app, &id)?;
    secrets::delete(&account);
    {
        let store = state.store.lock().map_err(err)?;
        store.delete_calendar_sources_of(&id).map_err(err)?;
        store.delete_account(&id).map_err(err)?;
    }
    state.integrations.clear_error(&id);
    clear_event_cache(&state);
    tasks::invalidate(&app);
    changed(&app)
}

// ---- Slack --------------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub async fn connect_slack(app: AppHandle, token: String) -> CmdResult<IntegrationsStatus> {
    let handle = app.clone();
    blocking(move || slack::connect(&handle, &token)).await?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub async fn test_slack(app: AppHandle, account_id: String) -> CmdResult<String> {
    blocking(move || slack::test(&app, &account_id)).await
}

#[tauri::command]
#[specta::specta]
pub fn set_slack_settings(
    app: AppHandle,
    settings: SlackSettings,
) -> CmdResult<IntegrationsStatus> {
    save_setting(&app, KEY_SLACK_SETTINGS, &settings.normalized())?;
    changed(&app)
}

// ---- To-dos -------------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub async fn connect_task_account(
    app: AppHandle,
    kind: AccountKind,
    token: String,
) -> CmdResult<IntegrationsStatus> {
    let handle = app.clone();
    blocking(move || tasks::connect(&handle, kind, &token)).await?;
    changed(&app)
}

/// `source` is an account id, `markdown` or `things`; returns the number of open tasks.
#[tauri::command]
#[specta::specta]
pub async fn test_task_source(app: AppHandle, source: String) -> CmdResult<u32> {
    let handle = app.clone();
    let result = blocking(move || tasks::test(&handle, &source)).await;
    let _ = IntegrationsChanged.emit(&app);
    result.map(|n| u32::try_from(n).unwrap_or(u32::MAX))
}

#[tauri::command]
#[specta::specta]
pub fn set_task_settings(app: AppHandle, settings: TaskSettings) -> CmdResult<IntegrationsStatus> {
    let settings = TaskSettings {
        markdown_path: settings
            .markdown_path
            .map(|p| p.trim().to_owned())
            .filter(|p| !p.is_empty()),
        ..settings
    };
    save_setting(&app, KEY_TASK_SETTINGS, &settings)?;
    tasks::invalidate(&app);
    changed(&app)
}

/// Open tasks matching the intent being typed (from a cache refreshed in the background).
#[tauri::command]
#[specta::specta]
pub fn task_suggestions(app: AppHandle, query: String) -> Vec<Task> {
    tasks::suggestions(&app, &query, 6)
}

// ---- Automations --------------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub fn set_automation_settings(
    app: AppHandle,
    settings: AutomationSettings,
) -> CmdResult<IntegrationsStatus> {
    save_setting(&app, KEY_AUTOMATION_SETTINGS, &settings.normalized())?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub fn add_webhook(
    app: AppHandle,
    state: State<'_, AppState>,
    event: AutomationEvent,
    url: String,
) -> CmdResult<IntegrationsStatus> {
    let url = url.trim();
    if !automations::valid_webhook(url) {
        return Err("enter an http:// or https:// address".into());
    }
    state
        .store
        .lock()
        .map_err(err)?
        .add_automation(event, AutomationKind::Webhook, url)
        .map_err(err)?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub fn set_automation_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> CmdResult<IntegrationsStatus> {
    state
        .store
        .lock()
        .map_err(err)?
        .set_automation_enabled(&id, enabled)
        .map_err(err)?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub fn delete_automation(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<IntegrationsStatus> {
    state
        .store
        .lock()
        .map_err(err)?
        .delete_automation(&id)
        .map_err(err)?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub fn automation_runs(state: State<'_, AppState>) -> CmdResult<Vec<AutomationRun>> {
    state
        .store
        .lock()
        .map_err(err)?
        .list_automation_runs(50)
        .map_err(err)
}

/// Runs the script and webhooks of one event with sample values; returns how many ran.
#[tauri::command]
#[specta::specta]
pub async fn test_automation(app: AppHandle, event: AutomationEvent) -> CmdResult<u32> {
    blocking(move || Ok(automations::test(&app, event)))
        .await
        .map(|n| u32::try_from(n).unwrap_or(u32::MAX))
}

#[tauri::command]
#[specta::specta]
pub fn write_automation_template(
    app: AppHandle,
    event: AutomationEvent,
    template: automations::Template,
    arg: String,
) -> CmdResult<IntegrationsStatus> {
    automations::write_template(&app, event, template, &arg)?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub fn open_scripts_folder(app: AppHandle) -> CmdResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let settings = automations::settings(&app);
    let dir = automations::scripts_dir(&app, &settings);
    std::fs::create_dir_all(&dir).map_err(err)?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(err)
}

// ---- Window tracker -----------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub fn set_tracker_settings(
    app: AppHandle,
    settings: TrackerSettings,
) -> CmdResult<IntegrationsStatus> {
    save_setting(&app, KEY_TRACKER_SETTINGS, &settings.normalized())?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub fn add_tracker_rule(
    app: AppHandle,
    state: State<'_, AppState>,
    keyword: String,
    category_id: Option<String>,
) -> CmdResult<IntegrationsStatus> {
    let keyword = keyword.trim();
    if keyword.chars().count() < 2 {
        return Err("use a keyword of at least 2 characters".into());
    }
    state
        .store
        .lock()
        .map_err(err)?
        .add_tracker_rule(keyword, category_id.as_deref())
        .map_err(err)?;
    changed(&app)
}

#[tauri::command]
#[specta::specta]
pub fn delete_tracker_rule(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> CmdResult<IntegrationsStatus> {
    state
        .store
        .lock()
        .map_err(err)?
        .delete_tracker_rule(&id)
        .map_err(err)?;
    changed(&app)
}

/// What the prompt window shows (`None` once answered or expired).
#[tauri::command]
#[specta::specta]
pub fn tracker_prompt(app: AppHandle) -> Option<tracker::TrackerPrompt> {
    tracker::current(&app)
}

#[tauri::command]
#[specta::specta]
pub fn respond_tracker_prompt(app: AppHandle, start: bool) -> CmdResult<()> {
    tracker::respond(&app, start)
}

/// Settings › Window tracker › "Test": shows the prompt for a keyword.
#[tauri::command]
#[specta::specta]
pub fn test_tracker_prompt(app: AppHandle, keyword: String, category_id: Option<String>) {
    tracker::show(
        &app,
        tracker::TrackerPrompt {
            keyword,
            category_id,
            window: String::new(),
        },
    );
}

// ---- Ambient sounds -----------------------------------------------------------------------

#[tauri::command]
#[specta::specta]
pub fn set_ambient_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AmbientSettings,
) -> CmdResult<IntegrationsStatus> {
    let settings = settings.normalized();
    save_setting(&app, KEY_AMBIENT_SETTINGS, &settings)?;
    state.ambient.set_settings(settings);
    changed(&app)
}

/// Plays a track now whatever the phase (Settings), `None` to stop the preview.
#[tauri::command]
#[specta::specta]
pub fn preview_ambient(state: State<'_, AppState>, track: Option<AmbientTrack>) {
    state.ambient.preview(track);
}

/// Checks that a file decodes and copies it into the app's sounds folder.
#[tauri::command]
#[specta::specta]
pub async fn import_ambient_sound(app: AppHandle, path: String) -> CmdResult<String> {
    let dir = app
        .state::<AppState>()
        .ambient
        .sounds_dir()
        .ok_or("no sounds folder")?;
    let name =
        blocking(move || crate::ambient::import_file(&dir, std::path::Path::new(&path))).await?;
    let _ = IntegrationsChanged.emit(&app);
    Ok(format!("file:{name}"))
}

#[tauri::command]
#[specta::specta]
pub fn delete_ambient_sound(app: AppHandle, name: String) -> CmdResult<IntegrationsStatus> {
    let state = app.state::<AppState>();
    let dir = state.ambient.sounds_dir().ok_or("no sounds folder")?;
    let name = name.strip_prefix("file:").unwrap_or(&name);
    if name.contains(['/', '\\']) || name.starts_with('.') {
        return Err("invalid name".into());
    }
    std::fs::remove_file(dir.join(name)).map_err(err)?;
    changed(&app)
}
