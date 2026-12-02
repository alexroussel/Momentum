//! Automations (DESIGN §6.4, ADR-050): a scripts folder with one optional script per event,
//! webhooks per event (JSON POST), a run log, a "Test" button and templates that write a
//! ready-to-edit script for common actions.

use super::http::{self, agent};
use crate::events::IntegrationsChanged;
use crate::state::AppState;
use momentum_core::integrations::{
    script_names, truncate_output, AutomationContext, AutomationEvent, AutomationKind,
    AutomationRun, AutomationSettings, KEY_AUTOMATION_SETTINGS,
};
use momentum_core::new_id;
use momentum_core::timer::{TimerEvent, TimerSnapshot};
use serde::Deserialize;
use specta::Type;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tauri_specta::Event;

pub fn settings(app: &AppHandle) -> AutomationSettings {
    app.state::<AppState>()
        .store
        .lock()
        .ok()
        .and_then(|s| {
            s.get_setting::<AutomationSettings>(KEY_AUTOMATION_SETTINGS)
                .ok()
                .flatten()
        })
        .unwrap_or_default()
        .normalized()
}

/// The scripts folder (created on demand).
pub fn scripts_dir(app: &AppHandle, settings: &AutomationSettings) -> PathBuf {
    settings.scripts_dir.as_ref().map_or_else(
        || {
            app.path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir())
                .join("scripts")
        },
        PathBuf::from,
    )
}

/// Builds the context of a timer event from the snapshot (category looked up in the store).
fn context(
    app: &AppHandle,
    event: AutomationEvent,
    snap: &TimerSnapshot,
    test: bool,
) -> AutomationContext {
    let run = snap.run.as_ref();
    let (category, color) = run
        .and_then(|r| r.category_id.as_deref())
        .and_then(|id| {
            let state = app.state::<AppState>();
            let store = state.store.lock().ok()?;
            store
                .list_categories()
                .ok()?
                .into_iter()
                .find(|c| c.id == id)
                .map(|c| (c.title, c.hex_color))
        })
        .unwrap_or_default();
    AutomationContext {
        event,
        intent: run.map(|r| r.intent.clone()).unwrap_or_default(),
        category,
        category_color: color,
        duration_sec: run.map_or(0, |r| r.planned_ms / 1000),
        elapsed_sec: run.map_or(0, |r| r.elapsed_ms / 1000),
        session_id: run.map(|r| r.id.clone()).unwrap_or_default(),
        at: snap.now,
        test,
    }
}

/// Timer event → scripts and webhooks, off the engine lock.
pub fn on_event(app: &AppHandle, event: TimerEvent, snap: &TimerSnapshot) {
    let Some(event) = AutomationEvent::from_timer(event) else {
        return;
    };
    let app = app.clone();
    let snap = snap.clone();
    std::thread::spawn(move || {
        let ctx = context(&app, event, &snap, false);
        run_all(&app, &ctx);
    });
}

/// Settings › "Test" for one event: runs its script and webhooks with sample values.
pub fn test(app: &AppHandle, event: AutomationEvent) -> usize {
    let ctx = AutomationContext {
        event,
        intent: crate::i18n::t("integrations.testIntent", &[]),
        category: "Test".into(),
        category_color: "#E5484D".into(),
        duration_sec: 1500,
        elapsed_sec: 0,
        session_id: "test".into(),
        at: crate::engine::now_ms(),
        test: true,
    };
    run_all(app, &ctx)
}

/// Runs what is configured for the event; returns how many actions ran.
fn run_all(app: &AppHandle, ctx: &AutomationContext) -> usize {
    let settings = settings(app);
    let mut ran = 0;
    if settings.scripts_enabled {
        let dir = scripts_dir(app, &settings);
        if let Some(script) = script_names(ctx.event)
            .into_iter()
            .map(|n| dir.join(n))
            .find(|p| p.is_file())
        {
            let run = run_script(
                &script,
                ctx,
                Duration::from_secs(u64::from(settings.timeout_sec)),
            );
            log(app, None, &run);
            ran += 1;
        }
    }
    let hooks: Vec<_> = app
        .state::<AppState>()
        .store
        .lock()
        .ok()
        .and_then(|s| s.list_automations().ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|a| a.enabled && a.event == ctx.event && a.kind == AutomationKind::Webhook)
        .collect();
    for hook in hooks {
        let run = run_webhook(&hook.target, ctx);
        log(app, Some(&hook.id), &run);
        ran += 1;
    }
    ran
}

fn log(app: &AppHandle, automation_id: Option<&str>, run: &AutomationRun) {
    if !run.ok {
        log::warn!(
            "automation {} {}: {}",
            run.event,
            run.target,
            run.output.lines().next().unwrap_or("")
        );
    }
    if let Ok(store) = app.state::<AppState>().store.lock() {
        if let Err(e) = store.log_automation_run(automation_id, run) {
            log::warn!("could not log the automation run: {e}");
        }
    }
    let _ = IntegrationsChanged.emit(app);
}

fn command_for(script: &Path) -> Command {
    let ext = script
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let mut cmd = match ext.as_str() {
        "ps1" => {
            let mut c = Command::new("powershell");
            c.args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(script);
            c
        }
        "bat" | "cmd" => {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(script);
            c
        }
        "scpt" | "applescript" => {
            let mut c = Command::new("osascript");
            c.arg(script);
            c
        }
        _ => {
            let mut c = Command::new("sh");
            c.arg(script);
            c
        }
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: no console flashing on every event.
        cmd.creation_flags(0x0800_0000);
    }
    if let Some(dir) = script.parent() {
        cmd.current_dir(dir);
    }
    cmd
}

fn run_script(script: &Path, ctx: &AutomationContext, timeout: Duration) -> AutomationRun {
    let started = Instant::now();
    let mut run = AutomationRun {
        id: new_id().to_string(),
        event: ctx.event.as_str().into(),
        target: script.to_string_lossy().into_owned(),
        started_at: crate::engine::now_ms(),
        duration_ms: None,
        exit_code: None,
        ok: false,
        output: String::new(),
    };
    let mut cmd = command_for(script);
    cmd.envs(ctx.env())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            run.output = format!("could not start: {e}");
            return run;
        }
    };
    // Drain both pipes on threads so a chatty script can't block on a full pipe.
    let drain = |pipe: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut p) = pipe {
                let _ = p.by_ref().take(64 * 1024).read_to_end(&mut buf);
                let _ = std::io::copy(&mut p, &mut std::io::sink());
            }
            String::from_utf8_lossy(&buf).into_owned()
        })
    };
    let out = drain(
        child
            .stdout
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    );
    let err = drain(
        child
            .stderr
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    );
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if started.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => break None,
        }
    };
    let mut output = out.join().unwrap_or_default();
    let stderr = err.join().unwrap_or_default();
    if !stderr.trim().is_empty() {
        output.push_str(&stderr);
    }
    run.duration_ms = u32::try_from(started.elapsed().as_millis()).ok();
    match status {
        Some(s) => {
            run.exit_code = s.code();
            run.ok = s.success();
        }
        None => output.push_str(&format!(
            "\nstopped after {} s (timeout)",
            timeout.as_secs()
        )),
    }
    run.output = truncate_output(output.trim());
    run
}

fn run_webhook(url: &str, ctx: &AutomationContext) -> AutomationRun {
    let started = Instant::now();
    let mut run = AutomationRun {
        id: new_id().to_string(),
        event: ctx.event.as_str().into(),
        target: url.to_owned(),
        started_at: crate::engine::now_ms(),
        duration_ms: None,
        exit_code: None,
        ok: false,
        output: String::new(),
    };
    let result = agent()
        .post(url)
        .config()
        .timeout_global(Some(Duration::from_secs(10)))
        .build()
        .send_json(ctx);
    run.duration_ms = u32::try_from(started.elapsed().as_millis()).ok();
    match result {
        Ok(mut resp) => {
            let status = resp.status().as_u16();
            run.exit_code = Some(i32::from(status));
            run.ok = (200..300).contains(&status);
            let body = resp
                .body_mut()
                .with_config()
                .limit(64 * 1024)
                .read_to_string()
                .unwrap_or_default();
            run.output = truncate_output(&format!("HTTP {status}\n{}", body.trim()));
        }
        Err(e) => run.output = http::HttpError::from(e).to_string(),
    }
    run
}

/// Accepts only http(s) URLs for webhooks.
pub fn valid_webhook(url: &str) -> bool {
    let u = url.trim().to_ascii_lowercase();
    (u.starts_with("https://") || u.starts_with("http://")) && u.len() > 10 && !u.contains(' ')
}

// ---- Templates --------------------------------------------------------------------------

/// Ready-made scripts (written to the scripts folder so they can be read and edited).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Template {
    /// Quit an app by name.
    QuitApp,
    /// Open an app by name.
    OpenApp,
    /// Open a Spotify URI (playlist, album…).
    Spotify,
    /// Turn Do Not Disturb / Focus on or off.
    DoNotDisturbOn,
    DoNotDisturbOff,
}

/// The script text for a template on this OS.
pub fn template_script(template: Template, arg: &str) -> Result<(String, &'static str), String> {
    let arg = arg.trim();
    let needs_arg = matches!(
        template,
        Template::QuitApp | Template::OpenApp | Template::Spotify
    );
    if needs_arg && arg.is_empty() {
        return Err("this template needs an app name or a URI".into());
    }
    if arg.contains(['"', '\'', '`', '$', '\n', '\r', ';', '&', '|']) {
        return Err("remove quotes and special characters from the name".into());
    }
    let header = "Momentum automation template — edit freely.";
    Ok(if cfg!(windows) {
        let body = match template {
            Template::QuitApp => format!(
                "Get-Process -Name \"{arg}\" -ErrorAction SilentlyContinue | ForEach-Object {{ $_.CloseMainWindow() | Out-Null }}"
            ),
            Template::OpenApp => format!("Start-Process \"{arg}\""),
            Template::Spotify => format!("Start-Process \"{arg}\""),
            Template::DoNotDisturbOn | Template::DoNotDisturbOff => {
                "# Windows has no public API to toggle Do Not Disturb.\n# Open the settings instead:\nStart-Process \"ms-settings:notifications\"".into()
            }
        };
        (format!("# {header}\n# Variables: $env:MOMENTUM_EVENT, $env:MOMENTUM_INTENT, $env:MOMENTUM_DURATION_SEC…\n{body}\n"), "ps1")
    } else if cfg!(target_os = "macos") {
        let body = match template {
            Template::QuitApp => format!("osascript -e 'tell application \"{arg}\" to quit'"),
            Template::OpenApp => format!("open -a \"{arg}\""),
            Template::Spotify => format!("open \"{arg}\""),
            Template::DoNotDisturbOn => "# Runs a Shortcut named \"Focus on\" (create it in the Shortcuts app).\nshortcuts run \"Focus on\"".into(),
            Template::DoNotDisturbOff => "shortcuts run \"Focus off\"".into(),
        };
        (format!("#!/bin/sh\n# {header}\n# Variables: $MOMENTUM_EVENT, $MOMENTUM_INTENT, $MOMENTUM_DURATION_SEC…\n{body}\n"), "sh")
    } else {
        let body = match template {
            Template::QuitApp => format!("pkill -x \"{arg}\" || true"),
            Template::OpenApp => format!("nohup \"{arg}\" >/dev/null 2>&1 &"),
            Template::Spotify => format!("xdg-open \"{arg}\""),
            Template::DoNotDisturbOn => {
                "gsettings set org.gnome.desktop.notifications show-banners false".into()
            }
            Template::DoNotDisturbOff => {
                "gsettings set org.gnome.desktop.notifications show-banners true".into()
            }
        };
        (format!("#!/bin/sh\n# {header}\n# Variables: $MOMENTUM_EVENT, $MOMENTUM_INTENT, $MOMENTUM_DURATION_SEC…\n{body}\n"), "sh")
    })
}

/// Writes the template as `<event>.<ext>`; never overwrites an existing script.
pub fn write_template(
    app: &AppHandle,
    event: AutomationEvent,
    template: Template,
    arg: &str,
) -> Result<String, String> {
    let (text, ext) = template_script(template, arg)?;
    let settings = settings(app);
    let dir = scripts_dir(app, &settings);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if let Some(existing) = script_names(event)
        .into_iter()
        .map(|n| dir.join(n))
        .find(|p| p.exists())
    {
        return Err(format!(
            "{} already exists; edit it or delete it first",
            existing.display()
        ));
    }
    let path = dir.join(format!("{}.{ext}", event.as_str()));
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755));
    }
    Ok(path.to_string_lossy().into_owned())
}

/// Which events have a script in the folder (for Settings).
pub fn existing_scripts(app: &AppHandle) -> Vec<(AutomationEvent, String)> {
    let settings = settings(app);
    let dir = scripts_dir(app, &settings);
    AutomationEvent::ALL
        .into_iter()
        .filter_map(|e| {
            script_names(e)
                .into_iter()
                .map(|n| dir.join(n))
                .find(|p| p.is_file())
                .map(|p| (e, p.to_string_lossy().into_owned()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx() -> AutomationContext {
        AutomationContext {
            event: AutomationEvent::SessionStart,
            intent: "Write the report".into(),
            category: "Work".into(),
            category_color: "#E5484D".into(),
            duration_sec: 1500,
            elapsed_sec: 0,
            session_id: "s1".into(),
            at: 0,
            test: true,
        }
    }

    fn tempdir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("momentum-auto-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn scripts_get_the_environment_output_and_a_timeout() {
        let dir = tempdir();
        let (ok, slow) = if cfg!(windows) {
            (
                ("ok.bat", "@echo %MOMENTUM_EVENT% %MOMENTUM_INTENT% %MOMENTUM_DURATION_SEC%\r\n@exit /b 3\r\n"),
                ("slow.bat", "@ping -n 6 127.0.0.1 >nul\r\n"),
            )
        } else {
            (
                (
                    "ok.sh",
                    "echo \"$MOMENTUM_EVENT $MOMENTUM_INTENT $MOMENTUM_DURATION_SEC\"\nexit 3\n",
                ),
                ("slow.sh", "sleep 5\n"),
            )
        };
        std::fs::write(dir.join(ok.0), ok.1).unwrap();
        std::fs::write(dir.join(slow.0), slow.1).unwrap();
        let run = run_script(&dir.join(ok.0), &ctx(), Duration::from_secs(20));
        assert_eq!(run.exit_code, Some(3));
        assert!(!run.ok);
        assert_eq!(run.output.trim(), "session_start Write the report 1500");
        let run = run_script(&dir.join(slow.0), &ctx(), Duration::from_millis(500));
        assert!(!run.ok);
        assert!(run.output.contains("timeout"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn templates_reject_injection_and_need_their_argument() {
        assert!(template_script(Template::QuitApp, "").is_err());
        assert!(template_script(Template::QuitApp, "Slack\"; rm -rf ~").is_err());
        let (text, ext) = template_script(Template::QuitApp, "Slack").unwrap();
        assert!(text.contains("Slack"));
        assert!(["ps1", "sh"].contains(&ext));
        assert!(valid_webhook("https://hooks.example.com/x"));
        assert!(!valid_webhook("file:///etc/passwd"));
    }
}
