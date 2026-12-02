//! Blocker rules (DESIGN §6.1–6.2, ADR-043): site and app lists for focus and breaks, pattern
//! normalization and matching. Site matching is mirrored in the browser extension
//! (`extension/src/match.ts`); both implementations run the same cases
//! (`extension/src/match.cases.json`).

use serde::{Deserialize, Serialize};

/// Which part of the cycle a list applies to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum BlockList {
    Focus,
    Break,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum BlockKind {
    Site,
    App,
}

/// `block` entries are used in block-list mode, `allow` entries in allow-list mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum BlockMode {
    Block,
    Allow,
}

impl BlockList {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Focus => "focus",
            Self::Break => "break",
        }
    }
}

impl BlockKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Site => "site",
            Self::App => "app",
        }
    }
}

impl BlockMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Block => "block",
            Self::Allow => "allow",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BlockEntry {
    pub id: String,
    pub list: BlockList,
    pub kind: BlockKind,
    pub pattern: String,
    pub mode: BlockMode,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PatternError {
    #[error("the pattern is empty")]
    Empty,
    #[error("the pattern is too long")]
    TooLong,
    #[error("invalid character in the domain: {0}")]
    InvalidHost(String),
    #[error("{0} is a system app and cannot be blocked")]
    Protected(String),
}

const MAX_PATTERN_LEN: usize = 300;

// ---------------------------------------------------------------------------------------------
// Sites
// ---------------------------------------------------------------------------------------------

/// Normalizes what the user typed into `host[/path]`: lowercase host, no scheme, no `www.`,
/// no trailing slash. `*` is a wildcard in both parts.
///
/// `youtube.com` → `youtube.com`; `https://www.Reddit.com/r/` → `reddit.com/r`;
/// `*.slack.com` stays as is.
pub fn normalize_site_pattern(input: &str) -> Result<String, PatternError> {
    let s = input.trim();
    if s.is_empty() {
        return Err(PatternError::Empty);
    }
    if s.len() > MAX_PATTERN_LEN {
        return Err(PatternError::TooLong);
    }
    let s = strip_scheme(s);
    let (host, path) = match s.find('/') {
        Some(i) => (&s[..i], &s[i..]),
        None => (s, ""),
    };
    // Drop credentials and the port: neither is part of what people mean by "a site".
    let host = host.rsplit('@').next().unwrap_or(host);
    let host = host.split(':').next().unwrap_or(host).to_ascii_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host).trim_matches('.');
    if host.is_empty() {
        return Err(PatternError::Empty);
    }
    if let Some(c) = host
        .chars()
        .find(|c| !(c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '*' | '_')))
    {
        return Err(PatternError::InvalidHost(c.to_string()));
    }
    let path = path.trim_end_matches('/');
    Ok(format!("{host}{path}"))
}

fn strip_scheme(s: &str) -> &str {
    match s.find("://") {
        Some(i) if s[..i].chars().all(|c| c.is_ascii_alphabetic()) => &s[i + 3..],
        _ => s,
    }
}

/// Whether a normalized site pattern matches a URL. Only `http(s)` pages are ever matched.
///
/// - Host without `*`: the domain and all its subdomains (`youtube.com` matches
///   `m.youtube.com`, not `notyoutube.com`).
/// - Host with `*`: a glob on the whole host (`*.slack.com` matches `acme.slack.com` only).
/// - Path: a prefix (glob) of the URL's path + query (`youtube.com/shorts` blocks only Shorts).
pub fn site_matches(pattern: &str, url: &str) -> bool {
    let Some((host, path)) = split_url(url) else {
        return false;
    };
    let (p_host, p_path) = match pattern.find('/') {
        Some(i) => (&pattern[..i], &pattern[i..]),
        None => (pattern, ""),
    };
    let host_ok = if p_host.contains('*') {
        glob(p_host, &host, true)
    } else {
        host == p_host || host.ends_with(&format!(".{p_host}"))
    };
    host_ok && (p_path.is_empty() || glob(&p_path.to_ascii_lowercase(), &path, false))
}

/// `(host without www., lowercase path + query)` of an http(s) URL.
fn split_url(url: &str) -> Option<(String, String)> {
    let lower = url.trim().to_ascii_lowercase();
    let rest = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    let host = authority.rsplit('@').next().unwrap_or(authority);
    let host = host.split(':').next().unwrap_or(host);
    let host = host
        .strip_prefix("www.")
        .unwrap_or(host)
        .trim_end_matches('.');
    let path = rest[end..].split('#').next().unwrap_or("");
    let path = if path.starts_with('?') {
        format!("/{path}")
    } else if path.is_empty() {
        "/".to_owned()
    } else {
        path.to_owned()
    };
    Some((host.to_owned(), path))
}

/// `*`-only glob. `whole`: the text must be consumed entirely; otherwise a prefix match.
fn glob(pattern: &str, text: &str, whole: bool) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while ti < t.len() {
        if pi == p.len() && !whole {
            return true;
        }
        if pi < p.len() && p[pi] == '*' {
            star = Some((pi, ti));
            pi += 1;
        } else if pi < p.len() && p[pi] == t[ti] {
            pi += 1;
            ti += 1;
        } else if let Some((sp, st)) = star {
            pi = sp + 1;
            ti = st + 1;
            star = Some((sp, st + 1));
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == '*')
}

// ---------------------------------------------------------------------------------------------
// Apps
// ---------------------------------------------------------------------------------------------

/// What the OS tells us about the frontmost app.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AppIdentity {
    /// Display name (`Discord`, `Slack`).
    pub name: String,
    /// Executable file name without extension (`discord`, `slack`).
    pub exe: String,
    /// macOS bundle identifier (`com.hnc.Discord`).
    pub bundle_id: Option<String>,
}

/// Normalizes an app pattern: trimmed, `.exe` / `.app` suffix removed.
pub fn normalize_app_pattern(input: &str) -> Result<String, PatternError> {
    let s = input.trim();
    if s.is_empty() {
        return Err(PatternError::Empty);
    }
    if s.len() > MAX_PATTERN_LEN {
        return Err(PatternError::TooLong);
    }
    let name = strip_app_suffix(s);
    if PROTECTED.contains(&name.to_ascii_lowercase().as_str()) {
        return Err(PatternError::Protected(name.to_owned()));
    }
    Ok(name.to_owned())
}

fn strip_app_suffix(s: &str) -> &str {
    let lower = s.to_ascii_lowercase();
    if lower.ends_with(".exe") || lower.ends_with(".app") {
        &s[..s.len() - 4]
    } else {
        s
    }
}

/// Case-insensitive match on the display name, the executable name or the bundle id.
pub fn app_matches(pattern: &str, app: &AppIdentity) -> bool {
    let p = strip_app_suffix(pattern.trim());
    !p.is_empty()
        && [Some(&app.name), Some(&app.exe), app.bundle_id.as_ref()]
            .into_iter()
            .flatten()
            .any(|v| strip_app_suffix(v).eq_ignore_ascii_case(p))
}

/// Processes the app blocker never touches, whatever the lists say: the OS shell, session and
/// security processes, terminals' hosts and Momentum itself.
const PROTECTED: &[&str] = &[
    // Windows
    "explorer",
    "dwm",
    "winlogon",
    "csrss",
    "lsass",
    "services",
    "svchost",
    "smss",
    "wininit",
    "taskmgr",
    "systemsettings",
    "searchhost",
    "startmenuexperiencehost",
    "shellexperiencehost",
    "lockapp",
    "logonui",
    "consent",
    "applicationframehost",
    // macOS
    "finder",
    "dock",
    "loginwindow",
    "systemuiserver",
    "windowserver",
    "controlcenter",
    "system settings",
    "system preferences",
    "com.apple.finder",
    "com.apple.dock",
    "com.apple.loginwindow",
    "com.apple.systempreferences",
    // Linux
    "gnome-shell",
    "kwin",
    "kwin_x11",
    "kwin_wayland",
    "plasmashell",
    "xorg",
    "xwayland",
    "gdm",
    "sddm",
    "systemd",
    // Momentum
    "momentum",
    "app.momentum.desktop",
];

pub fn is_protected_app(app: &AppIdentity) -> bool {
    [Some(&app.name), Some(&app.exe), app.bundle_id.as_ref()]
        .into_iter()
        .flatten()
        .any(|v| {
            let v = strip_app_suffix(v).to_ascii_lowercase();
            PROTECTED.contains(&v.as_str())
        })
}

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

/// What happens to a blocked app that comes to the front.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum AppAction {
    /// Minimize / hide it (default, nothing is lost).
    Hide,
    /// Ask it to quit (a normal close: unsaved work prompts as usual).
    Quit,
}

pub const KEY_BLOCKER_SETTINGS: &str = "blocker.settings";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct BlockerSettings {
    pub sites_enabled: bool,
    pub apps_enabled: bool,
    /// Block-list (`block`) or allow-list (`allow`: everything else is blocked) per list.
    pub focus_sites_mode: BlockMode,
    pub break_sites_mode: BlockMode,
    pub app_action: AppAction,
    /// "Unblock for N minutes" on the blocked page; marks the session distracted.
    pub emergency_enabled: bool,
    pub emergency_minutes: u32,
    /// Show "Focused on: …" when a blocked app is pushed away.
    pub app_overlay: bool,
}

impl Default for BlockerSettings {
    fn default() -> Self {
        Self {
            sites_enabled: true,
            apps_enabled: false,
            focus_sites_mode: BlockMode::Block,
            break_sites_mode: BlockMode::Block,
            app_action: AppAction::Hide,
            emergency_enabled: true,
            emergency_minutes: 5,
            app_overlay: true,
        }
    }
}

impl BlockerSettings {
    pub fn normalized(mut self) -> Self {
        self.emergency_minutes = self.emergency_minutes.clamp(1, 30);
        self
    }

    pub fn sites_mode(&self, list: BlockList) -> BlockMode {
        match list {
            BlockList::Focus => self.focus_sites_mode,
            BlockList::Break => self.break_sites_mode,
        }
    }
}

/// Site patterns in force for a list: the entries of the list's mode.
pub fn site_patterns(entries: &[BlockEntry], list: BlockList, mode: BlockMode) -> Vec<String> {
    entries
        .iter()
        .filter(|e| e.list == list && e.kind == BlockKind::Site && e.mode == mode)
        .map(|e| e.pattern.clone())
        .collect()
}

/// App patterns blocked during a list (apps only support block lists, ADR-043).
pub fn app_patterns(entries: &[BlockEntry], list: BlockList) -> Vec<String> {
    entries
        .iter()
        .filter(|e| e.list == list && e.kind == BlockKind::App && e.mode == BlockMode::Block)
        .map(|e| e.pattern.clone())
        .collect()
}

/// Suggested focus block list for new users (editable, nothing is blocked until they add it).
pub const SUGGESTED_SITES: &[&str] = &[
    "youtube.com",
    "reddit.com",
    "x.com",
    "twitter.com",
    "facebook.com",
    "instagram.com",
    "tiktok.com",
    "news.ycombinator.com",
];

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        pattern: String,
        url: String,
        matches: bool,
    }

    #[derive(Deserialize)]
    struct Cases {
        normalize: Vec<(String, String)>,
        matching: Vec<Case>,
    }

    /// The same cases run in the extension's Vitest suite.
    #[test]
    fn shared_site_cases() {
        let cases: Cases =
            serde_json::from_str(include_str!("../../../extension/src/match.cases.json")).unwrap();
        for (input, expected) in cases.normalize {
            assert_eq!(normalize_site_pattern(&input).unwrap(), expected, "{input}");
        }
        for c in cases.matching {
            assert_eq!(
                site_matches(&c.pattern, &c.url),
                c.matches,
                "{} vs {}",
                c.pattern,
                c.url
            );
        }
    }

    #[test]
    fn rejects_bad_site_patterns() {
        assert_eq!(normalize_site_pattern("  "), Err(PatternError::Empty));
        assert_eq!(normalize_site_pattern("https://"), Err(PatternError::Empty));
        assert!(matches!(
            normalize_site_pattern("you tube.com"),
            Err(PatternError::InvalidHost(_))
        ));
    }

    #[test]
    fn apps_match_by_name_exe_or_bundle() {
        let discord = AppIdentity {
            name: "Discord".into(),
            exe: "Discord".into(),
            bundle_id: Some("com.hnc.Discord".into()),
        };
        assert!(app_matches("discord.exe", &discord));
        assert!(app_matches("Discord.app", &discord));
        assert!(app_matches("com.hnc.discord", &discord));
        assert!(!app_matches("disc", &discord));
        assert_eq!(normalize_app_pattern(" Slack.exe ").unwrap(), "Slack");
        let explorer = AppIdentity {
            name: "Windows Explorer".into(),
            exe: "explorer".into(),
            bundle_id: None,
        };
        assert!(is_protected_app(&explorer));
        assert!(!is_protected_app(&discord));
        assert!(matches!(
            normalize_app_pattern("Explorer.EXE"),
            Err(PatternError::Protected(_))
        ));
        assert!(matches!(
            normalize_app_pattern("Finder.app"),
            Err(PatternError::Protected(_))
        ));
    }

    #[test]
    fn settings_defaults_and_lists() {
        let s: BlockerSettings = serde_json::from_str(r#"{"emergencyMinutes": 99}"#).unwrap();
        let s = s.normalized();
        assert_eq!(s.emergency_minutes, 30);
        assert!(s.sites_enabled);
        let entries = vec![
            BlockEntry {
                id: "1".into(),
                list: BlockList::Focus,
                kind: BlockKind::Site,
                pattern: "youtube.com".into(),
                mode: BlockMode::Block,
            },
            BlockEntry {
                id: "2".into(),
                list: BlockList::Focus,
                kind: BlockKind::Site,
                pattern: "github.com".into(),
                mode: BlockMode::Allow,
            },
            BlockEntry {
                id: "3".into(),
                list: BlockList::Break,
                kind: BlockKind::App,
                pattern: "Slack".into(),
                mode: BlockMode::Block,
            },
        ];
        assert_eq!(
            site_patterns(&entries, BlockList::Focus, BlockMode::Block),
            ["youtube.com"]
        );
        assert_eq!(
            site_patterns(&entries, BlockList::Focus, BlockMode::Allow),
            ["github.com"]
        );
        assert_eq!(app_patterns(&entries, BlockList::Break), ["Slack"]);
    }
}
