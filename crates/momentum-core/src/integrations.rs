//! Types shared by the integrations (DESIGN §6.3 – §6.8): automation events and their context,
//! calendar sources, task sources, window tracker rules and the per-integration settings.
//! Network access lives in the app; everything here is pure and unit-tested.

use crate::timer::{Millis, TimerEvent};
use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------------------------
// Automation events
// ---------------------------------------------------------------------------------------------

/// Events scripts and webhooks react to (`<event>.sh`, webhook per event).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum AutomationEvent {
    SessionStart,
    SessionPause,
    SessionUnpause,
    SessionWentTooLong,
    SessionEnd,
    BreakStart,
    BreakWentTooLong,
    BreakEnd,
    StopWorking,
}

impl AutomationEvent {
    pub const ALL: [AutomationEvent; 9] = [
        Self::SessionStart,
        Self::SessionPause,
        Self::SessionUnpause,
        Self::SessionWentTooLong,
        Self::SessionEnd,
        Self::BreakStart,
        Self::BreakWentTooLong,
        Self::BreakEnd,
        Self::StopWorking,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::SessionStart => "session_start",
            Self::SessionPause => "session_pause",
            Self::SessionUnpause => "session_unpause",
            Self::SessionWentTooLong => "session_went_too_long",
            Self::SessionEnd => "session_end",
            Self::BreakStart => "break_start",
            Self::BreakWentTooLong => "break_went_too_long",
            Self::BreakEnd => "break_end",
            Self::StopWorking => "stop_working",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|e| e.as_str() == s)
    }

    pub fn from_timer(event: TimerEvent) -> Option<Self> {
        Some(match event {
            TimerEvent::SessionStart => Self::SessionStart,
            TimerEvent::SessionPause => Self::SessionPause,
            TimerEvent::SessionUnpause => Self::SessionUnpause,
            TimerEvent::SessionWentTooLong => Self::SessionWentTooLong,
            TimerEvent::SessionEnd => Self::SessionEnd,
            TimerEvent::BreakStart => Self::BreakStart,
            TimerEvent::BreakWentTooLong => Self::BreakWentTooLong,
            TimerEvent::BreakEnd => Self::BreakEnd,
            TimerEvent::StopWorking => Self::StopWorking,
            _ => return None,
        })
    }
}

/// What a script (environment variables) or a webhook (JSON body) receives.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationContext {
    pub event: AutomationEvent,
    pub intent: String,
    pub category: String,
    pub category_color: String,
    pub duration_sec: i64,
    pub elapsed_sec: i64,
    pub session_id: String,
    /// Unix epoch milliseconds when the event happened.
    pub at: Millis,
    /// Set by the "Test" button so receivers can ignore it.
    pub test: bool,
}

impl AutomationContext {
    pub fn env(&self) -> Vec<(&'static str, String)> {
        vec![
            ("MOMENTUM_EVENT", self.event.as_str().to_owned()),
            ("MOMENTUM_INTENT", self.intent.clone()),
            ("MOMENTUM_CATEGORY", self.category.clone()),
            ("MOMENTUM_CATEGORY_COLOR", self.category_color.clone()),
            ("MOMENTUM_DURATION_SEC", self.duration_sec.to_string()),
            ("MOMENTUM_ELAPSED_SEC", self.elapsed_sec.to_string()),
            ("MOMENTUM_SESSION_ID", self.session_id.clone()),
            (
                "MOMENTUM_TEST",
                if self.test { "1" } else { "0" }.to_owned(),
            ),
        ]
    }
}

/// Script file names tried for an event, in order, on this OS.
pub fn script_names(event: AutomationEvent) -> Vec<String> {
    let exts: &[&str] = if cfg!(windows) {
        &["ps1", "bat", "cmd"]
    } else if cfg!(target_os = "macos") {
        &["sh", "scpt", "applescript"]
    } else {
        &["sh"]
    };
    exts.iter()
        .map(|e| format!("{}.{e}", event.as_str()))
        .collect()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum AutomationKind {
    Script,
    Webhook,
}

/// A webhook (or, later, any per-event action) configured by the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Automation {
    pub id: String,
    pub event: AutomationEvent,
    pub kind: AutomationKind,
    pub target: String,
    pub enabled: bool,
}

/// One execution, shown in Settings › Automations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AutomationRun {
    pub id: String,
    pub event: String,
    /// Script path or webhook URL.
    pub target: String,
    #[cfg_attr(feature = "specta", specta(type = f64))]
    pub started_at: Millis,
    pub duration_ms: Option<u32>,
    /// Exit code, or the HTTP status for webhooks; `None` when it could not run.
    pub exit_code: Option<i32>,
    pub ok: bool,
    pub output: String,
}

/// Keeps logs readable and the database small.
pub const MAX_OUTPUT_CHARS: usize = 4_000;

pub fn truncate_output(s: &str) -> String {
    if s.chars().count() <= MAX_OUTPUT_CHARS {
        return s.to_owned();
    }
    let kept: String = s.chars().take(MAX_OUTPUT_CHARS).collect();
    format!("{kept}\n… (truncated)")
}

pub const KEY_AUTOMATION_SETTINGS: &str = "automations.settings";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct AutomationSettings {
    /// Run `<event>.<ext>` from the scripts folder.
    pub scripts_enabled: bool,
    /// `None` = `<app data>/scripts`.
    pub scripts_dir: Option<String>,
    pub timeout_sec: u32,
}

impl Default for AutomationSettings {
    fn default() -> Self {
        Self {
            scripts_enabled: false,
            scripts_dir: None,
            timeout_sec: 30,
        }
    }
}

impl AutomationSettings {
    pub fn normalized(mut self) -> Self {
        self.timeout_sec = self.timeout_sec.clamp(1, 300);
        self.scripts_dir = self
            .scripts_dir
            .map(|d| d.trim().to_owned())
            .filter(|d| !d.is_empty());
        self
    }
}

// ---------------------------------------------------------------------------------------------
// Calendars
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum CalendarKind {
    Ics,
    Google,
    Outlook,
}

impl CalendarKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ics => "ics",
            Self::Google => "google",
            Self::Outlook => "outlook",
        }
    }
}

/// A calendar shown in the day timeline, and optionally written to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CalendarSource {
    pub id: String,
    pub kind: CalendarKind,
    pub name: String,
    pub color: Option<String>,
    /// ICS: the subscription URL. Google / Outlook: `<account id>/<calendar id>`.
    pub url_or_account: String,
    pub enabled: bool,
    /// Create an event for each finished focus session (Google / Outlook).
    pub write_enabled: bool,
    /// Only write sessions of this category (`None` = all).
    pub category_id: Option<String>,
}

impl CalendarSource {
    /// `(account id, calendar id)` for account calendars.
    pub fn account_calendar(&self) -> Option<(&str, &str)> {
        match self.kind {
            CalendarKind::Ics => None,
            _ => self.url_or_account.split_once('/'),
        }
    }
}

/// `webcal://` subscriptions are plain HTTPS.
pub fn normalize_ics_url(url: &str) -> Option<String> {
    let url = url.trim();
    let lower = url.to_ascii_lowercase();
    let fixed = if let Some(rest) = lower.strip_prefix("webcal://") {
        format!("https://{}", &url[url.len() - rest.len()..])
    } else if lower.starts_with("https://") || lower.starts_with("http://") {
        url.to_owned()
    } else {
        return None;
    };
    (fixed.len() > 10 && !fixed.contains(char::is_whitespace)).then_some(fixed)
}

/// An event from an external calendar, as drawn in the timeline.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ExternalEvent {
    pub id: String,
    pub source_id: String,
    pub title: String,
    pub location: String,
    #[cfg_attr(feature = "specta", specta(type = f64))]
    pub start: Millis,
    #[cfg_attr(feature = "specta", specta(type = f64))]
    pub end: Millis,
    pub all_day: bool,
    pub color: Option<String>,
}

/// OAuth client ids: "bring your own" until official apps are registered (PLAN §6.4, ADR-048).
pub const KEY_OAUTH_CLIENTS: &str = "oauth.clients";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct OAuthClients {
    pub google_client_id: String,
    /// Google "Desktop app" clients come with a secret that is not confidential (RFC 8252).
    pub google_client_secret: String,
    pub microsoft_client_id: String,
}

// ---------------------------------------------------------------------------------------------
// Integration accounts (Slack, Todoist, Linear, GitHub, Google, Outlook)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum AccountKind {
    Slack,
    Todoist,
    Linear,
    Github,
    Google,
    Outlook,
}

impl AccountKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Slack => "slack",
            Self::Todoist => "todoist",
            Self::Linear => "linear",
            Self::Github => "github",
            Self::Google => "google",
            Self::Outlook => "outlook",
        }
    }
}

/// A connected account. The secret itself lives in the OS keychain under `keyring_ref`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub kind: AccountKind,
    /// Workspace / user name shown in Settings.
    pub label: String,
    #[serde(skip)]
    pub keyring_ref: String,
}

// ---------------------------------------------------------------------------------------------
// Slack
// ---------------------------------------------------------------------------------------------

pub const KEY_SLACK_SETTINGS: &str = "slack.settings";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct SlackSettings {
    pub enabled: bool,
    pub emoji: String,
    /// Add the intention to the status text.
    pub share_intent: bool,
    /// Pause notifications until the end of the session.
    pub snooze: bool,
}

impl Default for SlackSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            emoji: ":dart:".into(),
            share_intent: false,
            snooze: true,
        }
    }
}

impl SlackSettings {
    pub fn normalized(mut self) -> Self {
        let e = self.emoji.trim().trim_matches(':');
        self.emoji = if e.is_empty() || e.contains(char::is_whitespace) {
            ":dart:".into()
        } else {
            format!(":{e}:")
        };
        self
    }
}

/// Slack limits status text to 100 characters.
pub fn slack_status_text(base: &str, intent: &str, share_intent: bool) -> String {
    let intent = intent.trim();
    let text = if share_intent && !intent.is_empty() {
        format!("{base} — {intent}")
    } else {
        base.to_owned()
    };
    if text.chars().count() <= 100 {
        text
    } else {
        let mut t: String = text.chars().take(99).collect();
        t.push('…');
        t
    }
}

// ---------------------------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum TaskSource {
    Todoist,
    Linear,
    Github,
    Markdown,
    Things,
}

impl TaskSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Todoist => "todoist",
            Self::Linear => "linear",
            Self::Github => "github",
            Self::Markdown => "markdown",
            Self::Things => "things",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        [
            Self::Todoist,
            Self::Linear,
            Self::Github,
            Self::Markdown,
            Self::Things,
        ]
        .into_iter()
        .find(|t| t.as_str() == s)
    }
}

/// A task offered in the intention suggestions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Task {
    /// Stored in `session.source_task_ref`: `<source>:<account id>:<task id>`.
    pub reference: String,
    pub source: TaskSource,
    pub title: String,
    /// Project / repository / file name.
    pub context: String,
    pub url: Option<String>,
}

pub fn task_ref(source: TaskSource, account: &str, id: &str) -> String {
    format!("{}:{account}:{id}", source.as_str())
}

/// `(source, account id, task id)`; the task id may itself contain ':'.
pub fn parse_task_ref(reference: &str) -> Option<(TaskSource, &str, &str)> {
    let (source, rest) = reference.split_once(':')?;
    let (account, id) = rest.split_once(':')?;
    Some((TaskSource::parse(source)?, account, id))
}

/// Tasks matching a query (case-insensitive, every word must appear), best first.
pub fn filter_tasks<'a>(tasks: &'a [Task], query: &str, limit: usize) -> Vec<&'a Task> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    let mut hits: Vec<(usize, &Task)> = tasks
        .iter()
        .filter_map(|t| {
            let title = t.title.to_lowercase();
            if !words.iter().all(|w| title.contains(w.as_str())) {
                return None;
            }
            let rank = match words.first() {
                Some(w) if title.starts_with(w.as_str()) => 0,
                Some(_) => 1,
                None => 2,
            };
            Some((rank, t))
        })
        .collect();
    hits.sort_by_key(|(rank, _)| *rank);
    hits.into_iter().take(limit).map(|(_, t)| t).collect()
}

/// Open tasks of a Markdown file: `- [ ] title` / `* [ ] title` / `1. [ ] title`, any indent.
/// Returns `(line index, title)`.
pub fn markdown_tasks(text: &str) -> Vec<(usize, String)> {
    text.lines()
        .enumerate()
        .filter_map(|(i, line)| open_task_title(line).map(|t| (i, t.to_owned())))
        .collect()
}

fn open_task_title(line: &str) -> Option<&str> {
    let l = line.trim_start();
    let rest = l
        .strip_prefix("- ")
        .or_else(|| l.strip_prefix("* "))
        .or_else(|| l.strip_prefix("+ "))
        .or_else(|| {
            let digits = l.find(|c: char| !c.is_ascii_digit())?;
            (digits > 0).then(|| l[digits..].strip_prefix(". "))?
        })?;
    let title = rest.strip_prefix("[ ] ")?.trim();
    (!title.is_empty()).then_some(title)
}

/// Checks the task at `line` (`[ ]` → `[x]`) if that line is still the same open task.
/// Line endings are preserved. Returns `None` when the file changed in between.
pub fn check_markdown_task(text: &str, line: usize, title: &str) -> Option<String> {
    let mut out = String::with_capacity(text.len());
    let mut found = false;
    for (i, chunk) in text.split_inclusive('\n').enumerate() {
        if i == line && open_task_title(chunk.trim_end_matches(['\r', '\n'])) == Some(title) {
            out.push_str(&chunk.replacen("[ ] ", "[x] ", 1));
            found = true;
        } else {
            out.push_str(chunk);
        }
    }
    found.then_some(out)
}

pub const KEY_TASK_SETTINGS: &str = "tasks.settings";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct TaskSettings {
    /// A Markdown / text file with `- [ ]` tasks.
    pub markdown_path: Option<String>,
    /// Things 3 "Today" list (macOS).
    pub things_enabled: bool,
    /// Complete the task when its focus session ends (full or partial focus).
    pub complete_on_finish: bool,
}

// ---------------------------------------------------------------------------------------------
// Window tracker
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TrackerRule {
    pub id: String,
    pub keyword: String,
    pub category_id: Option<String>,
    pub enabled: bool,
}

pub const KEY_TRACKER_SETTINGS: &str = "tracker.settings";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct TrackerSettings {
    pub enabled: bool,
    /// Minimum minutes between two prompts for the same keyword.
    pub cooldown_min: u32,
}

impl Default for TrackerSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            cooldown_min: 30,
        }
    }
}

impl TrackerSettings {
    /// Rate limit between 5 minutes and 8 hours.
    #[must_use]
    pub fn normalized(mut self) -> Self {
        self.cooldown_min = self.cooldown_min.clamp(5, 480);
        self
    }
}

/// The first enabled rule whose keyword appears in the window title or app name.
pub fn match_window<'a>(
    rules: &'a [TrackerRule],
    title: &str,
    app: &str,
) -> Option<&'a TrackerRule> {
    let hay = format!("{title}\n{app}").to_lowercase();
    rules.iter().find(|r| {
        let k = r.keyword.trim().to_lowercase();
        r.enabled && !k.is_empty() && hay.contains(&k)
    })
}

// ---------------------------------------------------------------------------------------------
// Ambient sounds
// ---------------------------------------------------------------------------------------------

pub const KEY_AMBIENT_SETTINGS: &str = "ambient.settings";

/// Built-in generated ambiences; imported files are `file:<name>`.
pub const AMBIENT_BUILTIN: [&str; 7] =
    ["white", "pink", "brown", "rain", "cafe", "forest", "waves"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct AmbientTrack {
    /// A built-in id or `file:<name>`; empty = silence.
    pub sound: String,
    /// 0.0 – 1.0
    pub volume: f32,
}

impl Default for AmbientTrack {
    fn default() -> Self {
        Self {
            sound: String::new(),
            volume: 0.5,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct AmbientSettings {
    pub enabled: bool,
    /// 0.0 – 1.0, applied on top of each track's volume.
    pub master: f32,
    pub focus: AmbientTrack,
    pub overtime: AmbientTrack,
    #[serde(rename = "break")]
    pub break_: AmbientTrack,
    pub break_overtime: AmbientTrack,
    pub crossfade_sec: f32,
}

impl Default for AmbientSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            master: 0.6,
            focus: AmbientTrack {
                sound: "rain".into(),
                volume: 0.5,
            },
            overtime: AmbientTrack {
                sound: "rain".into(),
                volume: 0.35,
            },
            break_: AmbientTrack {
                sound: "forest".into(),
                volume: 0.5,
            },
            break_overtime: AmbientTrack::default(),
            crossfade_sec: 3.0,
        }
    }
}

impl AmbientSettings {
    pub fn normalized(mut self) -> Self {
        self.master = self.master.clamp(0.0, 1.0);
        self.crossfade_sec = self.crossfade_sec.clamp(0.0, 15.0);
        for t in [
            &mut self.focus,
            &mut self.overtime,
            &mut self.break_,
            &mut self.break_overtime,
        ] {
            t.volume = t.volume.clamp(0.0, 1.0);
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(title: &str) -> Task {
        Task {
            reference: task_ref(TaskSource::Markdown, "file", title),
            source: TaskSource::Markdown,
            title: title.into(),
            context: String::new(),
            url: None,
        }
    }

    #[test]
    fn automation_events_map_and_round_trip() {
        for e in AutomationEvent::ALL {
            assert_eq!(AutomationEvent::parse(e.as_str()), Some(e));
        }
        assert_eq!(
            AutomationEvent::from_timer(TimerEvent::SessionWentTooLong),
            Some(AutomationEvent::SessionWentTooLong)
        );
        assert_eq!(AutomationEvent::from_timer(TimerEvent::PresenceChime), None);
        assert!(script_names(AutomationEvent::BreakEnd)[0].starts_with("break_end."));
        let ctx = AutomationContext {
            event: AutomationEvent::SessionStart,
            intent: "Write".into(),
            category: "Work".into(),
            category_color: "#E5484D".into(),
            duration_sec: 1500,
            elapsed_sec: 0,
            session_id: "s".into(),
            at: 0,
            test: false,
        };
        let env = ctx.env();
        assert!(env.contains(&("MOMENTUM_EVENT", "session_start".into())));
        assert!(env.contains(&("MOMENTUM_DURATION_SEC", "1500".into())));
        let json = serde_json::to_value(&ctx).unwrap();
        assert_eq!(json["event"], "session_start");
        assert_eq!(json["categoryColor"], "#E5484D");
        assert_eq!(
            truncate_output(&"x".repeat(5000)).chars().count(),
            4000 + 14
        );
    }

    #[test]
    fn markdown_tasks_are_found_and_checked_in_place() {
        let text = "# Todo\r\n- [ ] Write report\r\n  * [x] Done thing\r\n1. [ ] Call Bob\r\n- [ ]\r\nplain\r\n";
        let tasks = markdown_tasks(text);
        assert_eq!(
            tasks,
            [(1, "Write report".to_owned()), (3, "Call Bob".to_owned())]
        );
        let checked = check_markdown_task(text, 3, "Call Bob").unwrap();
        assert!(checked.contains("1. [x] Call Bob\r\n"));
        assert!(checked.contains("- [ ] Write report\r\n"));
        // The file changed: the line no longer holds that task.
        assert_eq!(check_markdown_task(text, 1, "Call Bob"), None);
    }

    #[test]
    fn task_refs_filters_and_urls() {
        let r = task_ref(TaskSource::Github, "acc", "owner/repo#12");
        assert_eq!(
            parse_task_ref(&r),
            Some((TaskSource::Github, "acc", "owner/repo#12"))
        );
        assert_eq!(parse_task_ref("bogus:a:b"), None);
        let tasks = [task("Review PR"), task("Write report"), task("Report bug")];
        let hits: Vec<_> = filter_tasks(&tasks, "rep", 5)
            .iter()
            .map(|t| t.title.as_str())
            .collect();
        assert_eq!(hits, ["Report bug", "Write report"]);
        assert_eq!(filter_tasks(&tasks, "", 2).len(), 2);
        assert_eq!(
            normalize_ics_url(" webcal://Example.com/cal.ics "),
            Some("https://Example.com/cal.ics".into())
        );
        assert_eq!(normalize_ics_url("ftp://x"), None);
    }

    #[test]
    fn slack_window_and_settings_helpers() {
        assert_eq!(
            slack_status_text("Focusing until 16:27", "Write", true),
            "Focusing until 16:27 — Write"
        );
        assert_eq!(slack_status_text("Focusing", "Write", false), "Focusing");
        assert_eq!(
            slack_status_text("F", &"x".repeat(200), true)
                .chars()
                .count(),
            100
        );
        let s = SlackSettings {
            emoji: "brain".into(),
            ..SlackSettings::default()
        };
        assert_eq!(s.normalized().emoji, ":brain:");
        let rules = vec![
            TrackerRule {
                id: "1".into(),
                keyword: "Figma".into(),
                category_id: None,
                enabled: true,
            },
            TrackerRule {
                id: "2".into(),
                keyword: "code".into(),
                category_id: None,
                enabled: false,
            },
        ];
        assert_eq!(
            match_window(&rules, "Landing page – figma", "Chrome").map(|r| r.id.as_str()),
            Some("1")
        );
        assert!(match_window(&rules, "main.rs - Visual Studio Code", "Code").is_none());
        let a: AmbientSettings =
            serde_json::from_str(r#"{"master": 3, "crossfadeSec": -1}"#).unwrap();
        let a = a.normalized();
        assert_eq!((a.master, a.crossfade_sec), (1.0, 0.0));
        assert!(!a.enabled);
    }
}
