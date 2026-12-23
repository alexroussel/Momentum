//! Command-line control (ADR-040): `momentum start --intent "…" --duration 45`, `momentum status
//! --json`, `momentum pause`… The same `momentum` binary acts as a client when its first argument
//! is a command: it talks to the running instance over a loopback TCP socket whose port and a
//! random token are written to `control.json` in the app data folder (readable by the user only).

use crate::control;
use crate::presence;
use momentum_core::automation::{parse_cli, Action, CLI_COMMANDS};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const CONTROL_FILE: &str = "control.json";
const IDENTIFIER: &str = "app.momentum.desktop";
const MAX_REQUEST: u64 = 64 * 1024;

#[derive(Serialize, Deserialize)]
struct Endpoint {
    port: u16,
    token: String,
    pid: u32,
}

#[derive(Serialize, Deserialize)]
struct Request {
    token: String,
    args: Vec<String>,
}

#[derive(Serialize, Deserialize, Default)]
struct Response {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

// ---------------------------------------------------------------------------------------------
// Server (inside the running app)
// ---------------------------------------------------------------------------------------------

fn endpoint_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join(CONTROL_FILE))
}

/// Starts the control server on a background thread and publishes its endpoint.
pub fn serve(app: &AppHandle) -> std::io::Result<()> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let endpoint = Endpoint {
        port: listener.local_addr()?.port(),
        token: uuid::Uuid::new_v4().simple().to_string(),
        pid: std::process::id(),
    };
    let path = endpoint_path(app).ok_or_else(|| std::io::Error::other("no app data folder"))?;
    write_private(
        &path,
        &serde_json::to_vec(&endpoint).map_err(std::io::Error::other)?,
    )?;
    let token = endpoint.token;
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            if let Err(e) = handle(&app, stream, &token) {
                log::warn!("control connection: {e}");
            }
        }
    });
    Ok(())
}

fn write_private(path: &PathBuf, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(bytes)
}

/// Removes the endpoint file on quit so clients don't wait on a dead port.
pub fn cleanup(app: &AppHandle) {
    if let Some(path) = endpoint_path(app) {
        let _ = std::fs::remove_file(path);
    }
}

fn handle(app: &AppHandle, stream: TcpStream, token: &str) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    let mut line = String::new();
    BufReader::new((&stream).take(MAX_REQUEST)).read_line(&mut line)?;
    let mut quit = false;
    let response = match serde_json::from_str::<Request>(&line) {
        Ok(req) if constant_time_eq(req.token.as_bytes(), token.as_bytes()) => {
            match parse_cli(&req.args) {
                Ok((Action::Quit, _)) => {
                    quit = true;
                    Response {
                        ok: true,
                        ..Default::default()
                    }
                }
                Ok((action, _)) => match control::perform(app, action) {
                    Ok(status) => Response {
                        ok: true,
                        status: serde_json::to_value(status).ok(),
                        error: None,
                    },
                    Err(e) => Response {
                        error: Some(e),
                        ..Default::default()
                    },
                },
                Err(e) => Response {
                    error: Some(e.to_string()),
                    ..Default::default()
                },
            }
        }
        Ok(_) => Response {
            error: Some("invalid token".into()),
            ..Default::default()
        },
        Err(e) => Response {
            error: Some(format!("bad request: {e}")),
            ..Default::default()
        },
    };
    let mut out = serde_json::to_vec(&response).map_err(std::io::Error::other)?;
    out.push(b'\n');
    (&stream).write_all(&out)?;
    if quit {
        let app = app.clone();
        // Let the response reach the client first.
        app.clone()
            .run_on_main_thread(move || presence::quit(&app))
            .map_err(std::io::Error::other)?;
    }
    Ok(())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

// ---------------------------------------------------------------------------------------------
// Client (a `momentum <command>` invocation)
// ---------------------------------------------------------------------------------------------

const HELP: &str = "Momentum — control the running app from a terminal.

Usage: momentum <command> [options]

Commands:
  start [intention…]   Start a focus session
      -i, --intent <text>      Intention
      -d, --duration <time>    45, 45m, 1h30, 1:30 (default: your focus duration)
      -c, --category <name>    Category title (created if missing)
          --category-id <id>
      -n, --notes <text>       Prefill the reflection notes
  start-previous       Start a session like the last one
  pause                Pause the running session
  resume               Resume a paused session
  toggle               Pause, resume, or start the previous session when idle
  break                Start a break
  finish               Finish the focus session (or end the break)
  abandon              Abandon the focus session (undoable for 5 s in the app)
  status [--json]      Show the current session
  open | analytics | calendar | settings [section]
  mini                 Toggle the mini player
  quit                 Quit Momentum

Add --json to any command for machine-readable output.";

/// Runs as a CLI client when the first argument is a command; returns the exit code.
pub fn run_if_cli() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let first = args.first()?.to_ascii_lowercase();
    let help = matches!(first.as_str(), "help" | "--help" | "-h");
    // Flags (`--autostart`, macOS `-psn_…`) and `momentum://` URLs belong to the app itself;
    // any other bare word is a mistyped command, not a reason to open the window.
    if !help && (first.starts_with('-') || first.contains("://")) {
        return None;
    }
    if !help && !CLI_COMMANDS.contains(&first.as_str()) {
        attach_console();
        eprintln!(
            "momentum: unknown command `{first}`
Run `momentum help` for usage."
        );
        return Some(2);
    }
    attach_console();
    if help {
        println!("{HELP}");
        return Some(0);
    }
    let (action, json) = match parse_cli(&args) {
        Ok(parsed) => parsed,
        Err(e) => {
            eprintln!("momentum: {e}\nRun `momentum help` for usage.");
            return Some(2);
        }
    };
    let launch_if_needed = !matches!(action, Action::Status | Action::Quit);
    let response = match send(&args, launch_if_needed) {
        Ok(r) => r,
        Err(SendError::NotRunning) => {
            if json {
                println!(
                    "{}",
                    serde_json::json!({ "running": false, "appRunning": false })
                );
            } else {
                eprintln!("Momentum is not running.");
            }
            return Some(if matches!(action, Action::Status) {
                0
            } else {
                1
            });
        }
        Err(SendError::Io(e)) => {
            eprintln!("momentum: {e}");
            return Some(1);
        }
    };
    if json {
        println!("{}", serde_json::to_string(&response).unwrap_or_default());
    } else if let Some(err) = &response.error {
        eprintln!("momentum: {err}");
    } else if let Some(status) = &response.status {
        println!("{}", describe_status(status));
    }
    Some(if response.ok { 0 } else { 1 })
}

enum SendError {
    NotRunning,
    Io(std::io::Error),
}

fn client_endpoint() -> Option<Endpoint> {
    let path = data_dir()?.join(IDENTIFIER).join(CONTROL_FILE);
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

fn send(args: &[String], launch_if_needed: bool) -> Result<Response, SendError> {
    let mut stream = connect();
    if stream.is_none() && launch_if_needed {
        // Start the app, then wait for it to publish its endpoint.
        let exe = std::env::current_exe().map_err(SendError::Io)?;
        let _ = std::fs::remove_file(
            data_dir()
                .unwrap_or_default()
                .join(IDENTIFIER)
                .join(CONTROL_FILE),
        );
        launch_command(exe).spawn().map_err(SendError::Io)?;
        let deadline = Instant::now() + Duration::from_secs(15);
        while stream.is_none() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(250));
            stream = connect();
        }
    }
    let (mut stream, token) = stream.ok_or(SendError::NotRunning)?;
    let mut req = serde_json::to_vec(&Request {
        token,
        args: args.to_vec(),
    })
    .map_err(|e| SendError::Io(std::io::Error::other(e)))?;
    req.push(b'\n');
    stream.write_all(&req).map_err(SendError::Io)?;
    let mut line = String::new();
    BufReader::new(stream)
        .read_line(&mut line)
        .map_err(SendError::Io)?;
    serde_json::from_str(&line).map_err(|e| SendError::Io(std::io::Error::other(e)))
}

/// The command that starts the app. On macOS the CLI may be Homebrew's link to the executable:
/// open the app bundle it points into, as Finder would, so the app runs from its real path (which
/// updates and launch at login rely on) and outlives the terminal.
fn launch_command(exe: PathBuf) -> std::process::Command {
    #[cfg(target_os = "macos")]
    {
        let real = exe.canonicalize().unwrap_or_else(|_| exe.clone());
        let bundle = real
            .ancestors()
            .find(|p| p.extension().is_some_and(|e| e == "app"));
        if let Some(bundle) = bundle {
            let mut open = std::process::Command::new("/usr/bin/open");
            open.arg(bundle);
            return open;
        }
    }
    std::process::Command::new(exe)
}

fn connect() -> Option<(TcpStream, String)> {
    let ep = client_endpoint()?;
    let stream = TcpStream::connect_timeout(
        &(Ipv4Addr::LOCALHOST, ep.port).into(),
        Duration::from_secs(2),
    )
    .ok()?;
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .ok()?;
    Some((stream, ep.token))
}

/// The OS data folder Tauri's `app_data_dir` is based on (without needing a running app).
fn data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    return std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    return std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Application Support"));
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    return std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")));
}

fn describe_status(s: &serde_json::Value) -> String {
    let str_of = |k: &str| {
        s.get(k)
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_owned()
    };
    let today = format!(
        "{}/{} sessions today",
        s.get("focusSessionsToday")
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(0),
        s.get("dailyGoal")
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(0)
    );
    if !s
        .get("running")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
    {
        let phase = str_of("phase");
        let label = if phase == "reflection" {
            "Reflection"
        } else {
            "Idle"
        };
        return format!("{label} · {today}");
    }
    let remaining = s
        .get("remainingSec")
        .and_then(serde_json::Value::as_i64)
        .unwrap_or(0);
    let time = crate::tray::format_remaining(remaining * 1000);
    let kind = if str_of("kind") == "focus" {
        "Focus"
    } else {
        "Break"
    };
    let paused = if s
        .get("paused")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
    {
        " (paused)"
    } else {
        ""
    };
    let mut parts = vec![format!(
        "{kind}{paused} · {time} {}",
        if remaining < 0 { "over" } else { "left" }
    )];
    for k in ["intent", "category"] {
        let v = str_of(k);
        if !v.is_empty() {
            parts.push(v);
        }
    }
    parts.push(today);
    parts.join(" · ")
}

/// Windows GUI-subsystem binaries have no console: reuse the terminal that launched us.
#[allow(unsafe_code)]
fn attach_console() {
    #[cfg(windows)]
    // SAFETY: AttachConsole takes a plain process id constant and has no memory preconditions;
    // failure (no parent console) is harmless and ignored.
    unsafe {
        use windows_sys::Win32::System::Console::{AttachConsole, ATTACH_PARENT_PROCESS};
        AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_status_for_humans() {
        let running = serde_json::json!({
            "running": true, "phase": "focus", "paused": false, "kind": "focus",
            "intent": "Write", "category": "Writing", "remainingSec": 754,
            "focusSessionsToday": 3, "dailyGoal": 8
        });
        assert_eq!(
            describe_status(&running),
            "Focus · 12:34 left · Write · Writing · 3/8 sessions today"
        );
        let idle = serde_json::json!({"running": false, "phase": "idle", "focusSessionsToday": 0, "dailyGoal": 8});
        assert_eq!(describe_status(&idle), "Idle · 0/8 sessions today");
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }
}
