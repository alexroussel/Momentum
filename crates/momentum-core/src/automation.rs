//! High-level actions shared by every way of controlling Momentum without its main window:
//! the tray / menu bar, global shortcuts, the `momentum://` URL scheme and the CLI.
//! This module only parses; the app executes (`apps/desktop/src-tauri/src/control.rs`).

use serde::{Deserialize, Serialize};

/// Where to bring the user when an action opens the main window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "view", content = "section")]
pub enum View {
    Main,
    Analytics,
    Calendar,
    /// A settings section slug (`general`, `shortcuts`, …); `None` = the first section.
    Settings(Option<String>),
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct StartParams {
    pub intent: Option<String>,
    /// Planned minutes; `None` = the default focus duration.
    pub duration_min: Option<u32>,
    pub category_id: Option<String>,
    /// Matched case-insensitively against category titles (created if missing).
    pub category_name: Option<String>,
    /// Prefills the reflection notes.
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum Action {
    Start(StartParams),
    StartPrevious,
    /// Idle → start a session; running → pause; paused → resume.
    TogglePause,
    Pause,
    Resume,
    /// Start a break (validating the reflection or recording the focus session first).
    Break,
    /// Finish the focus session (→ reflection) or end the break.
    Finish,
    Abandon,
    Open {
        target: View,
    },
    ToggleWindow,
    ToggleMini,
    Status,
    Quit,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ParseError {
    #[error("not a momentum:// URL")]
    Scheme,
    #[error("unknown command: {0}")]
    Unknown(String),
    #[error("invalid duration: {0}")]
    Duration(String),
    #[error("missing value for {0}")]
    MissingValue(String),
}

/// Parses "45", "45m", "1h30", "1h 30m", "1:30", "90min" into minutes (1 ..= 1440).
pub fn parse_duration_min(s: &str) -> Option<u32> {
    let s = s.trim().to_ascii_lowercase().replace(' ', "");
    if s.is_empty() {
        return None;
    }
    let minutes = if let Some((h, m)) = s.split_once(':') {
        h.parse::<u32>().ok()? * 60 + m.parse::<u32>().ok()?
    } else if let Some((h, rest)) = s.split_once('h') {
        let m = rest.trim_end_matches("min").trim_end_matches('m');
        h.parse::<u32>().ok()? * 60
            + if m.is_empty() {
                0
            } else {
                m.parse::<u32>().ok()?
            }
    } else {
        s.trim_end_matches("min")
            .trim_end_matches('m')
            .parse::<u32>()
            .ok()?
    };
    (1..=1440).contains(&minutes).then_some(minutes)
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
                match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    Some(b) => {
                        out.push(b);
                        i += 2;
                    }
                    None => out.push(b'%'),
                }
            }
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Longest intention, category name and notes accepted from a link or the command line.
pub const MAX_INTENT_CHARS: usize = 200;
pub const MAX_CATEGORY_CHARS: usize = 64;
pub const MAX_NOTES_CHARS: usize = 10_000;

fn truncate_chars(s: Option<String>, max: usize) -> Option<String> {
    s.map(|s| match s.char_indices().nth(max) {
        Some((i, _)) => s[..i].trim_end().to_owned(),
        None => s,
    })
}

impl StartParams {
    /// Caps free text so a link cannot stuff megabytes into the database.
    pub fn bounded(self) -> Self {
        Self {
            intent: truncate_chars(self.intent, MAX_INTENT_CHARS),
            category_name: truncate_chars(self.category_name, MAX_CATEGORY_CHARS),
            notes: truncate_chars(self.notes, MAX_NOTES_CHARS),
            ..self
        }
    }
}

fn non_empty(s: String) -> Option<String> {
    let t = s.trim();
    (!t.is_empty()).then(|| t.to_owned())
}

fn command(name: &str, params: StartParams, rest: &[&str]) -> Result<Action, ParseError> {
    Ok(match name {
        "start" => Action::Start(params.bounded()),
        "start-previous" | "previous" => Action::StartPrevious,
        "pause" => Action::Pause,
        "toggle" => Action::TogglePause,
        "resume" => Action::Resume,
        "break" => Action::Break,
        "finish" | "stop" | "end" => Action::Finish,
        "abandon" => Action::Abandon,
        "main" | "open" | "show" => Action::Open { target: View::Main },
        "analytics" | "journal" => Action::Open {
            target: View::Analytics,
        },
        "calendar" => Action::Open {
            target: View::Calendar,
        },
        "settings" => Action::Open {
            target: View::Settings(rest.first().map(|s| (*s).to_owned())),
        },
        "mini" | "mini-player" => Action::ToggleMini,
        "status" => Action::Status,
        "quit" => Action::Quit,
        other => return Err(ParseError::Unknown(other.to_owned())),
    })
}

/// Parses a `momentum://` URL (DESIGN §6.4), e.g.
/// `momentum://start?intent=Write&duration=45&categoryName=Writing`, `momentum://settings/shortcuts`.
pub fn parse_url(url: &str) -> Result<Action, ParseError> {
    let rest = url
        .strip_prefix("momentum://")
        .or_else(|| url.strip_prefix("momentum:"))
        .ok_or(ParseError::Scheme)?;
    let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    let name = parts
        .first()
        .copied()
        .unwrap_or("main")
        .to_ascii_lowercase();
    let mut params = StartParams::default();
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let v = percent_decode(v);
        match k.to_ascii_lowercase().as_str() {
            "intent" | "intention" | "title" => params.intent = non_empty(v),
            "duration" | "minutes" => {
                params.duration_min =
                    Some(parse_duration_min(&v).ok_or(ParseError::Duration(v.clone()))?);
            }
            "categoryid" | "category_id" => params.category_id = non_empty(v),
            "categoryname" | "category_name" | "category" => params.category_name = non_empty(v),
            "notes" => params.notes = non_empty(v),
            _ => {}
        }
    }
    // Any web page can open a `momentum://` link: links may drive the timer and open views, but
    // not quit the app (and `status` has no output channel here).
    if matches!(name.as_str(), "quit" | "status") {
        return Err(ParseError::Unknown(name));
    }
    command(&name, params, &parts[1.min(parts.len())..])
}

/// Parses CLI arguments (without the program name), e.g.
/// `start --intent "Write" --duration 45 --category Writing`, `status --json`, `settings shortcuts`.
/// Returns the action and whether JSON output was requested.
pub fn parse_cli(args: &[String]) -> Result<(Action, bool), ParseError> {
    let name = args
        .first()
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mut params = StartParams::default();
    let mut positional: Vec<&str> = Vec::new();
    let mut json = false;
    let mut i = 1;
    while i < args.len() {
        let arg = args[i].as_str();
        let (flag, inline) = match arg.split_once('=') {
            Some((f, v)) if f.starts_with("--") => (f, Some(v.to_owned())),
            _ => (arg, None),
        };
        let mut value = || -> Result<String, ParseError> {
            if let Some(v) = inline.clone() {
                return Ok(v);
            }
            i += 1;
            args.get(i)
                .cloned()
                .ok_or_else(|| ParseError::MissingValue(flag.to_owned()))
        };
        match flag {
            "--json" => json = true,
            "--intent" | "-i" => params.intent = non_empty(value()?),
            "--duration" | "-d" => {
                let v = value()?;
                params.duration_min = Some(parse_duration_min(&v).ok_or(ParseError::Duration(v))?);
            }
            "--category" | "-c" => params.category_name = non_empty(value()?),
            "--category-id" => params.category_id = non_empty(value()?),
            "--notes" | "-n" => params.notes = non_empty(value()?),
            other if other.starts_with('-') => return Err(ParseError::Unknown(other.to_owned())),
            other => positional.push(other),
        }
        i += 1;
    }
    // `momentum start Write the report` → the positional words are the intention.
    if name == "start" && params.intent.is_none() && !positional.is_empty() {
        params.intent = non_empty(positional.join(" "));
    }
    Ok((command(&name, params, &positional)?, json))
}

/// The CLI subcommands, used to tell a CLI invocation apart from a normal app launch.
pub const CLI_COMMANDS: &[&str] = &[
    "start",
    "start-previous",
    "previous",
    "pause",
    "toggle",
    "resume",
    "break",
    "finish",
    "stop",
    "end",
    "abandon",
    "main",
    "open",
    "show",
    "analytics",
    "journal",
    "calendar",
    "settings",
    "mini",
    "mini-player",
    "status",
    "quit",
];

#[cfg(test)]
mod tests {
    use super::*;

    fn args(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| (*x).to_owned()).collect()
    }

    #[test]
    fn parses_durations() {
        assert_eq!(parse_duration_min("45"), Some(45));
        assert_eq!(parse_duration_min("45m"), Some(45));
        assert_eq!(parse_duration_min("90min"), Some(90));
        assert_eq!(parse_duration_min("1h30"), Some(90));
        assert_eq!(parse_duration_min("1h 30m"), Some(90));
        assert_eq!(parse_duration_min("2h"), Some(120));
        assert_eq!(parse_duration_min("1:15"), Some(75));
        assert_eq!(parse_duration_min("0"), None);
        assert_eq!(parse_duration_min("25h"), None);
        assert_eq!(parse_duration_min("soon"), None);
    }

    #[test]
    fn parses_urls() {
        assert_eq!(
            parse_url("momentum://start?intent=Write%20the%20report&duration=1h30&categoryName=Writing&notes=a+b")
                .unwrap(),
            Action::Start(StartParams {
                intent: Some("Write the report".into()),
                duration_min: Some(90),
                category_id: None,
                category_name: Some("Writing".into()),
                notes: Some("a b".into()),
            })
        );
        assert_eq!(
            parse_url("momentum://start").unwrap(),
            Action::Start(StartParams::default())
        );
        assert_eq!(parse_url("momentum://pause/").unwrap(), Action::Pause);
        assert_eq!(parse_url("momentum://toggle").unwrap(), Action::TogglePause);
        assert_eq!(
            parse_url("momentum://start-previous").unwrap(),
            Action::StartPrevious
        );
        assert_eq!(
            parse_url("momentum://settings/shortcuts").unwrap(),
            Action::Open {
                target: View::Settings(Some("shortcuts".into()))
            }
        );
        assert_eq!(
            parse_url("momentum://").unwrap(),
            Action::Open { target: View::Main }
        );
        assert_eq!(parse_url("https://x.y"), Err(ParseError::Scheme));
        assert_eq!(
            parse_url("momentum://launch"),
            Err(ParseError::Unknown("launch".into()))
        );
        assert!(matches!(
            parse_url("momentum://start?duration=forever"),
            Err(ParseError::Duration(_))
        ));
        // Malformed escapes are kept literally rather than rejected.
        assert_eq!(
            parse_url("momentum://start?intent=100%").unwrap(),
            Action::Start(StartParams {
                intent: Some("100%".into()),
                ..Default::default()
            })
        );
    }

    #[test]
    fn parses_cli_arguments() {
        let (a, json) = parse_cli(&args(&[
            "start",
            "--intent",
            "Write",
            "--duration=45",
            "-c",
            "Writing",
        ]))
        .unwrap();
        assert!(!json);
        assert_eq!(
            a,
            Action::Start(StartParams {
                intent: Some("Write".into()),
                duration_min: Some(45),
                category_name: Some("Writing".into()),
                ..Default::default()
            })
        );
        let (a, _) = parse_cli(&args(&["start", "Fix", "the", "bug"])).unwrap();
        assert_eq!(
            a,
            Action::Start(StartParams {
                intent: Some("Fix the bug".into()),
                ..Default::default()
            })
        );
        assert_eq!(
            parse_cli(&args(&["status", "--json"])).unwrap(),
            (Action::Status, true)
        );
        assert_eq!(
            parse_cli(&args(&["settings", "menubar"])).unwrap().0,
            Action::Open {
                target: View::Settings(Some("menubar".into()))
            }
        );
        assert_eq!(
            parse_cli(&args(&["start", "--duration"])),
            Err(ParseError::MissingValue("--duration".into()))
        );
        assert_eq!(
            parse_cli(&args(&["dance"])),
            Err(ParseError::Unknown("dance".into()))
        );
        assert_eq!(
            parse_cli(&args(&["pause", "--loud"])),
            Err(ParseError::Unknown("--loud".into()))
        );
    }

    #[test]
    fn every_cli_command_parses() {
        for c in CLI_COMMANDS {
            assert!(parse_cli(&args(&[c])).is_ok(), "{c}");
        }
    }

    #[test]
    fn links_cannot_quit_and_text_is_capped() {
        assert!(parse_url("momentum://quit").is_err());
        assert!(parse_url("momentum://status").is_err());
        let long = "x".repeat(500);
        let Action::Start(p) = parse_url(&format!(
            "momentum://start?intent={long}&categoryName={long}"
        ))
        .unwrap() else {
            panic!("expected start");
        };
        assert_eq!(p.intent.unwrap().chars().count(), MAX_INTENT_CHARS);
        assert_eq!(p.category_name.unwrap().chars().count(), MAX_CATEGORY_CHARS);
    }
}
