//! To-do sources (DESIGN §6.6, ADR-050): Todoist, Linear, GitHub issues, a local Markdown file
//! and Things 3 (macOS). Open tasks are cached and offered in the intention suggestions; a task a
//! session was started from can be completed when that session ends.

use super::http::{self, agent, HttpError};
use super::secrets::{self, Secret};
use crate::state::AppState;
use momentum_core::integrations::{
    check_markdown_task, filter_tasks, markdown_tasks, parse_task_ref, task_ref, Account,
    AccountKind, Task, TaskSettings, TaskSource, KEY_TASK_SETTINGS,
};
use momentum_core::timer::SessionRecord;
use momentum_core::{SessionKind, SessionResult};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// Suggestions use the cache and refresh it in the background when older than this.
const TTL: Duration = Duration::from_secs(120);
const TODOIST: &str = "https://api.todoist.com/api/v1";
const LINEAR: &str = "https://api.linear.app/graphql";
const GITHUB: &str = "https://api.github.com";

#[derive(Default)]
pub struct TaskCache {
    pub tasks: Vec<Task>,
    pub fetched: Option<Instant>,
    pub refreshing: bool,
}

/// Up to `limit` cached tasks matching the query; kicks a refresh when the cache is stale.
pub fn suggestions(app: &AppHandle, query: &str, limit: usize) -> Vec<Task> {
    let state = app.state::<AppState>();
    let Ok(mut cache) = state.integrations.tasks.lock() else {
        return Vec::new();
    };
    let stale = cache.fetched.is_none_or(|t| t.elapsed() > TTL);
    if stale && !cache.refreshing {
        cache.refreshing = true;
        let app = app.clone();
        std::thread::spawn(move || refresh(&app));
    }
    filter_tasks(&cache.tasks, query, limit)
        .into_iter()
        .cloned()
        .collect()
}

/// Reloads every source (errors are kept per source for Settings).
pub fn refresh(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (accounts, settings) = sources(app);
    let mut tasks = Vec::new();
    for account in &accounts {
        match fetch_account(account) {
            Ok(mut t) => {
                state.integrations.clear_error(&account.id);
                tasks.append(&mut t);
            }
            Err(e) => {
                log::warn!("tasks {}: {e}", account.label);
                state.integrations.set_error(&account.id, &e);
            }
        }
    }
    if let Some(path) = &settings.markdown_path {
        match markdown(path) {
            Ok(mut t) => {
                state.integrations.clear_error("markdown");
                tasks.append(&mut t);
            }
            Err(e) => state.integrations.set_error("markdown", &e),
        }
    }
    if settings.things_enabled {
        match things::today() {
            Ok(mut t) => {
                state.integrations.clear_error("things");
                tasks.append(&mut t);
            }
            Err(e) => state.integrations.set_error("things", &e),
        }
    }
    if let Ok(mut cache) = state.integrations.tasks.lock() {
        cache.tasks = tasks;
        cache.fetched = Some(Instant::now());
        cache.refreshing = false;
    };
}

fn sources(app: &AppHandle) -> (Vec<Account>, TaskSettings) {
    let state = app.state::<AppState>();
    let Ok(store) = state.store.lock() else {
        return (Vec::new(), TaskSettings::default());
    };
    let accounts = store
        .list_accounts()
        .unwrap_or_default()
        .into_iter()
        .filter(|a| {
            matches!(
                a.kind,
                AccountKind::Todoist | AccountKind::Linear | AccountKind::Github
            )
        })
        .collect();
    let settings = store
        .get_setting(KEY_TASK_SETTINGS)
        .ok()
        .flatten()
        .unwrap_or_default();
    (accounts, settings)
}

fn fetch_account(account: &Account) -> Result<Vec<Task>, String> {
    let token = secrets::load(account)?.token;
    match account.kind {
        AccountKind::Todoist => todoist(&account.id, &token),
        AccountKind::Linear => linear(&account.id, &token),
        AccountKind::Github => github(&account.id, &token),
        _ => Ok(Vec::new()),
    }
}

/// Checks a token, names the account after its owner and stores it.
pub fn connect(app: &AppHandle, kind: AccountKind, token: &str) -> Result<Account, String> {
    let token = token.trim();
    if token.is_empty() {
        return Err("paste a token first".into());
    }
    let label = match kind {
        AccountKind::Todoist => {
            let json = request("GET", &format!("{TODOIST}/user"), &bearer(token), None)?;
            json["email"]
                .as_str()
                .or_else(|| json["full_name"].as_str())
                .unwrap_or("Todoist")
                .to_owned()
        }
        AccountKind::Linear => {
            let json = linear_query(token, "{ viewer { name email } }", json!({}))?;
            json["viewer"]["email"]
                .as_str()
                .or_else(|| json["viewer"]["name"].as_str())
                .unwrap_or("Linear")
                .to_owned()
        }
        AccountKind::Github => {
            let json = request(
                "GET",
                &format!("{GITHUB}/user"),
                &github_headers(token),
                None,
            )?;
            json["login"].as_str().unwrap_or("GitHub").to_owned()
        }
        _ => return Err("not a task account".into()),
    };
    let state = app.state::<AppState>();
    let account = state
        .store
        .lock()
        .map_err(|e| e.to_string())?
        .upsert_account(kind, &label)
        .map_err(|e| e.to_string())?;
    secrets::save(
        &account,
        &Secret {
            token: token.to_owned(),
            ..Secret::default()
        },
    )?;
    invalidate(app);
    Ok(account)
}

pub fn invalidate(app: &AppHandle) {
    if let Ok(mut cache) = app.state::<AppState>().integrations.tasks.lock() {
        cache.fetched = None;
    }
}

/// Settings › "Test" for an account or for `markdown` / `things`: the number of open tasks.
pub fn test(app: &AppHandle, source: &str) -> Result<usize, String> {
    let (accounts, settings) = sources(app);
    let result = match source {
        "markdown" => settings
            .markdown_path
            .as_deref()
            .ok_or_else(|| "choose a file first".to_owned())
            .and_then(markdown),
        "things" => things::today(),
        id => accounts
            .iter()
            .find(|a| a.id == id)
            .ok_or_else(|| "unknown account".to_owned())
            .and_then(fetch_account),
    };
    let state = app.state::<AppState>();
    match &result {
        Ok(_) => state.integrations.clear_error(source),
        Err(e) => state.integrations.set_error(source, e),
    }
    invalidate(app);
    result.map(|t| t.len())
}

/// Completes the task a finished session was started from, if the user asked for it.
pub fn on_record(app: &AppHandle, record: &SessionRecord) {
    let Some(reference) = record.source_task_ref.clone() else {
        return;
    };
    if record.kind != SessionKind::Focus
        || !matches!(
            record.result,
            SessionResult::FullFocus | SessionResult::PartialFocus
        )
    {
        return;
    }
    let (accounts, settings) = sources(app);
    if !settings.complete_on_finish {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let result = complete(&accounts, &settings, &reference);
        if let Err(e) = &result {
            log::warn!("could not complete task {reference}: {e}");
            if let Some((source, account, _)) = parse_task_ref(&reference) {
                let key = match source {
                    TaskSource::Markdown | TaskSource::Things => source.as_str(),
                    _ => account,
                };
                app.state::<AppState>().integrations.set_error(key, e);
            }
        }
        invalidate(&app);
    });
}

fn complete(accounts: &[Account], settings: &TaskSettings, reference: &str) -> Result<(), String> {
    let (source, account_id, id) = parse_task_ref(reference).ok_or("unknown task")?;
    let token = || -> Result<String, String> {
        let account = accounts
            .iter()
            .find(|a| a.id == account_id)
            .ok_or("the account was removed")?;
        Ok(secrets::load(account)?.token)
    };
    match source {
        TaskSource::Todoist => request(
            "POST",
            &format!("{TODOIST}/tasks/{id}/close"),
            &bearer(&token()?),
            None,
        )
        .map(|_| ()),
        TaskSource::Linear => {
            let token = token()?;
            let data = linear_query(
                &token,
                "query($id: String!) { issue(id: $id) { team { states(filter: { type: { eq: \"completed\" } }) { nodes { id } } } } }",
                json!({ "id": id }),
            )?;
            let state = data["issue"]["team"]["states"]["nodes"][0]["id"]
                .as_str()
                .ok_or("this team has no completed state")?;
            linear_query(
                &token,
                "mutation($id: String!, $state: String!) { issueUpdate(id: $id, input: { stateId: $state }) { success } }",
                json!({ "id": id, "state": state }),
            )
            .map(|_| ())
        }
        TaskSource::Github => {
            let (repo, number) = id.rsplit_once('#').ok_or("bad issue reference")?;
            request(
                "PATCH",
                &format!("{GITHUB}/repos/{repo}/issues/{number}"),
                &github_headers(&token()?),
                Some(json!({ "state": "closed", "state_reason": "completed" })),
            )
            .map(|_| ())
        }
        TaskSource::Markdown => {
            let path = settings
                .markdown_path
                .as_deref()
                .ok_or("no file configured")?;
            let (line, hash) = id.split_once('-').ok_or("bad task reference")?;
            let line: usize = line.parse().map_err(|_| "bad task reference")?;
            let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
            let title = markdown_tasks(&text)
                .into_iter()
                .find(|(l, t)| *l == line && short_hash(t) == hash)
                .map(|(_, t)| t)
                .ok_or("the task changed in the file; not checked")?;
            let updated = check_markdown_task(&text, line, &title).ok_or("the task changed")?;
            std::fs::write(path, updated).map_err(|e| e.to_string())
        }
        TaskSource::Things => things::complete(id),
    }
}

// ---- HTTP helpers -------------------------------------------------------------------------

fn bearer(token: &str) -> Vec<(&'static str, String)> {
    vec![("Authorization", format!("Bearer {token}"))]
}

fn github_headers(token: &str) -> Vec<(&'static str, String)> {
    vec![
        ("Authorization", format!("Bearer {token}")),
        ("Accept", "application/vnd.github+json".into()),
        ("X-GitHub-Api-Version", "2022-11-28".into()),
    ]
}

fn request(
    method: &str,
    url: &str,
    headers: &[(&'static str, String)],
    body: Option<Value>,
) -> Result<Value, String> {
    let a = agent();
    let resp = match method {
        "GET" => {
            let mut r = a.get(url);
            for (k, v) in headers {
                r = r.header(*k, v);
            }
            r.call()
        }
        _ => {
            let mut r = if method == "PATCH" {
                a.patch(url)
            } else {
                a.post(url)
            };
            for (k, v) in headers {
                r = r.header(*k, v);
            }
            match body {
                Some(b) => r.send_json(&b),
                None => r.send_empty(),
            }
        }
    }
    .map_err(|e| HttpError::from(e).to_string())?;
    http::read(resp).map_err(|e| e.to_string())
}

fn todoist(account: &str, token: &str) -> Result<Vec<Task>, String> {
    let projects = request(
        "GET",
        &format!("{TODOIST}/projects?limit=200"),
        &bearer(token),
        None,
    )?;
    let project_name = |id: &str| -> String {
        projects["results"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|p| p["id"].as_str() == Some(id))
            .and_then(|p| p["name"].as_str())
            .unwrap_or("Todoist")
            .to_owned()
    };
    let mut out = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..5 {
        let url = match &cursor {
            Some(c) => format!("{TODOIST}/tasks?limit=200&cursor={}", http::encode(c)),
            None => format!("{TODOIST}/tasks?limit=200"),
        };
        let page = request("GET", &url, &bearer(token), None)?;
        for t in page["results"].as_array().into_iter().flatten() {
            let (Some(id), Some(title)) = (t["id"].as_str(), t["content"].as_str()) else {
                continue;
            };
            out.push(Task {
                reference: task_ref(TaskSource::Todoist, account, id),
                source: TaskSource::Todoist,
                title: title.to_owned(),
                context: project_name(t["project_id"].as_str().unwrap_or_default()),
                url: Some(format!("https://app.todoist.com/app/task/{id}")),
            });
        }
        cursor = page["next_cursor"].as_str().map(str::to_owned);
        if cursor.is_none() {
            break;
        }
    }
    Ok(out)
}

fn linear_query(token: &str, query: &str, variables: Value) -> Result<Value, String> {
    // Personal API keys go in the header as is; OAuth tokens would need "Bearer".
    let json = request(
        "POST",
        LINEAR,
        &[("Authorization", token.to_owned())],
        Some(json!({ "query": query, "variables": variables })),
    )?;
    if let Some(err) = json["errors"][0]["message"].as_str() {
        return Err(format!("Linear: {err}"));
    }
    Ok(json["data"].clone())
}

fn linear(account: &str, token: &str) -> Result<Vec<Task>, String> {
    let data = linear_query(
        token,
        "{ viewer { assignedIssues(first: 100, filter: { state: { type: { nin: [\"completed\", \"canceled\"] } } }) { nodes { id identifier title url team { name } } } } }",
        json!({}),
    )?;
    Ok(data["viewer"]["assignedIssues"]["nodes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|i| {
            Some(Task {
                reference: task_ref(TaskSource::Linear, account, i["id"].as_str()?),
                source: TaskSource::Linear,
                title: format!(
                    "{} {}",
                    i["identifier"].as_str().unwrap_or_default(),
                    i["title"].as_str()?
                )
                .trim()
                .to_owned(),
                context: i["team"]["name"].as_str().unwrap_or("Linear").to_owned(),
                url: i["url"].as_str().map(str::to_owned),
            })
        })
        .collect())
}

fn github(account: &str, token: &str) -> Result<Vec<Task>, String> {
    let json = request(
        "GET",
        &format!("{GITHUB}/issues?filter=assigned&state=open&per_page=100"),
        &github_headers(token),
        None,
    )?;
    Ok(json
        .as_array()
        .into_iter()
        .flatten()
        // The issues endpoint also returns pull requests.
        .filter(|i| i.get("pull_request").is_none())
        .filter_map(|i| {
            let repo = i["repository"]["full_name"].as_str()?;
            let number = i["number"].as_u64()?;
            Some(Task {
                reference: task_ref(TaskSource::Github, account, &format!("{repo}#{number}")),
                source: TaskSource::Github,
                title: i["title"].as_str()?.to_owned(),
                context: format!("{repo}#{number}"),
                url: i["html_url"].as_str().map(str::to_owned),
            })
        })
        .collect())
}

fn short_hash(s: &str) -> String {
    Sha256::digest(s.as_bytes())
        .iter()
        .take(4)
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn markdown(path: &str) -> Result<Vec<Task>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("cannot read {path}: {e}"))?;
    let name = std::path::Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(markdown_tasks(&text)
        .into_iter()
        .map(|(line, title)| Task {
            reference: task_ref(
                TaskSource::Markdown,
                "file",
                &format!("{line}-{}", short_hash(&title)),
            ),
            source: TaskSource::Markdown,
            title,
            context: name.clone(),
            url: None,
        })
        .collect())
}

/// Things 3 through JavaScript for Automation (`osascript -l JavaScript`), macOS only.
mod things {
    use momentum_core::integrations::Task;

    #[cfg(target_os = "macos")]
    fn jxa(script: &str) -> Result<String, String> {
        let out = std::process::Command::new("osascript")
            .args(["-l", "JavaScript", "-e", script])
            .output()
            .map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
        } else {
            let err = String::from_utf8_lossy(&out.stderr);
            Err(if err.contains("-1743") {
                "allow Momentum to control Things in System Settings › Privacy › Automation".into()
            } else {
                format!("Things: {}", err.trim())
            })
        }
    }

    #[cfg(target_os = "macos")]
    pub fn today() -> Result<Vec<Task>, String> {
        use momentum_core::integrations::{task_ref, TaskSource};
        // Only when Things is running: never launch it behind the user's back.
        let json = jxa(r#"const t = Application("Things3");
               t.running() ? JSON.stringify(t.lists.byName("Today").toDos().map(x => ({ id: x.id(), name: x.name() }))) : "[]""#)?;
        let items: Vec<serde_json::Value> =
            serde_json::from_str(&json).map_err(|e| e.to_string())?;
        Ok(items
            .into_iter()
            .filter_map(|i| {
                Some(Task {
                    reference: task_ref(TaskSource::Things, "local", i["id"].as_str()?),
                    source: TaskSource::Things,
                    title: i["name"].as_str()?.to_owned(),
                    context: "Things · Today".into(),
                    url: Some(format!("things:///show?id={}", i["id"].as_str()?)),
                })
            })
            .collect())
    }

    #[cfg(target_os = "macos")]
    pub fn complete(id: &str) -> Result<(), String> {
        let id = serde_json::to_string(id).map_err(|e| e.to_string())?;
        jxa(&format!(
            r#"Application("Things3").toDos.byId({id}).status = "completed"; "ok""#
        ))
        .map(|_| ())
    }

    #[cfg(not(target_os = "macos"))]
    pub fn today() -> Result<Vec<Task>, String> {
        Err("Things 3 is only available on macOS".into())
    }

    #[cfg(not(target_os = "macos"))]
    pub fn complete(_id: &str) -> Result<(), String> {
        Err("Things 3 is only available on macOS".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_tasks_get_stable_references() {
        let dir = tempdir();
        let path = dir.join("todo.md");
        std::fs::write(&path, "- [ ] Write report\n- [x] Old\n- [ ] Call Bob\n").unwrap();
        let p = path.to_string_lossy().into_owned();
        let tasks = markdown(&p).unwrap();
        assert_eq!(tasks.len(), 2);
        assert_eq!(tasks[1].context, "todo.md");
        let settings = TaskSettings {
            markdown_path: Some(p.clone()),
            ..TaskSettings::default()
        };
        complete(&[], &settings, &tasks[1].reference).unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "- [ ] Write report\n- [x] Old\n- [x] Call Bob\n"
        );
        // Already done (or edited): refused rather than checking another line.
        assert!(complete(&[], &settings, &tasks[1].reference).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    fn tempdir() -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("momentum-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }
}
