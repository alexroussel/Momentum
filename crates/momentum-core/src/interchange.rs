//! CSV / JSON export and import of sessions, compatible with the field list of Session's export
//! (title, category {id, title, status, color}, type, duration and pause duration in seconds,
//! start, end, notes, pause details). Momentum-only fields (`mood`, `plannedDuration`, `kind`,
//! `result`) are added so a Momentum export round-trips losslessly; importers that don't know
//! them ignore them.
//!
//! Import is deliberately tolerant: key names are matched case-insensitively among common
//! aliases, dates may be ISO 8601 strings or Unix timestamps (seconds or milliseconds), and
//! missing durations are derived from the start/end times.

use crate::{Mood, SessionKind, SessionResult};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::str::FromStr;

/// One session as written to an export file (JSON keys are camelCase).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSession {
    pub id: String,
    pub title: String,
    pub category: Option<ExportCategory>,
    /// `fullFocus | partialFocus | endEarly | pause | rest`.
    #[serde(rename = "type")]
    pub kind_type: String,
    /// Focused (or break) seconds, pauses excluded.
    pub duration: i64,
    pub pause_duration: i64,
    pub start_date: String,
    pub end_date: String,
    pub notes: String,
    pub pauses: Vec<ExportPause>,
    pub mood: Option<String>,
    pub planned_duration: i64,
    /// Momentum session kind: `focus | break | long_break`.
    pub kind: String,
    /// Momentum result, including `abandoned` which the Session type list has no value for.
    pub result: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCategory {
    pub id: String,
    pub title: String,
    pub status: String,
    pub color: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPause {
    pub start_date: String,
    pub end_date: String,
}

/// A session read from an import file, normalized to Momentum's model.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportedSession {
    pub id: Option<String>,
    pub intent: String,
    pub category: Option<ImportedCategory>,
    pub kind: SessionKind,
    pub result: SessionResult,
    pub planned_sec: i64,
    pub started_at: i64,
    pub ended_at: i64,
    pub focus_sec: i64,
    pub pause_sec: i64,
    pub mood: Option<Mood>,
    pub notes_md: String,
    pub pauses: Vec<(i64, i64)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportedCategory {
    pub id: Option<String>,
    pub title: String,
    pub archived: bool,
    pub color: Option<String>,
}

/// Rows that could not be imported, with a human-readable reason (row numbers are 1-based).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportIssue {
    pub row: usize,
    pub reason: String,
}

#[derive(Debug, thiserror::Error)]
pub enum InterchangeError {
    #[error("not valid JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("not valid CSV: {0}")]
    Csv(#[from] csv::Error),
    #[error("the file contains no sessions")]
    Empty,
    #[error("unexpected JSON structure: expected an array of sessions")]
    Shape,
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

/// RFC 3339 UTC timestamp with second precision, e.g. `2026-11-19T14:05:00Z`.
pub fn format_timestamp(ms: i64) -> String {
    jiff::Timestamp::from_millisecond(ms)
        .map(|t| {
            t.round(jiff::Unit::Second)
                .unwrap_or(t)
                .strftime("%Y-%m-%dT%H:%M:%SZ")
                .to_string()
        })
        .unwrap_or_default()
}

/// The Session-compatible `type` for a Momentum session.
pub fn export_type(kind: SessionKind, result: Option<SessionResult>) -> &'static str {
    match (kind, result) {
        (SessionKind::Break, _) => "pause",
        (SessionKind::LongBreak, _) => "rest",
        (SessionKind::Focus, Some(SessionResult::FullFocus)) => "fullFocus",
        (SessionKind::Focus, Some(SessionResult::PartialFocus)) => "partialFocus",
        (SessionKind::Focus, _) => "endEarly",
    }
}

pub fn to_json(sessions: &[ExportSession]) -> Result<String, InterchangeError> {
    Ok(serde_json::to_string_pretty(sessions)?)
}

const CSV_HEADERS: [&str; 18] = [
    "id",
    "title",
    "category_id",
    "category_title",
    "category_status",
    "category_color",
    "type",
    "duration",
    "pause_duration",
    "start_date",
    "end_date",
    "notes",
    "pauses",
    "mood",
    "planned_duration",
    "kind",
    "result",
    "format",
];

/// CSV with one row per session; the pause details are a JSON array in the `pauses` column.
pub fn to_csv(sessions: &[ExportSession]) -> Result<String, InterchangeError> {
    let mut w = csv::Writer::from_writer(Vec::new());
    w.write_record(CSV_HEADERS)?;
    for s in sessions {
        let cat = s.category.as_ref();
        let pauses = serde_json::to_string(&s.pauses)?;
        w.write_record([
            s.id.as_str(),
            &s.title,
            cat.map_or("", |c| c.id.as_str()),
            cat.map_or("", |c| c.title.as_str()),
            cat.map_or("", |c| c.status.as_str()),
            cat.map_or("", |c| c.color.as_str()),
            &s.kind_type,
            &s.duration.to_string(),
            &s.pause_duration.to_string(),
            &s.start_date,
            &s.end_date,
            &s.notes,
            &pauses,
            s.mood.as_deref().unwrap_or(""),
            &s.planned_duration.to_string(),
            &s.kind,
            s.result.as_deref().unwrap_or(""),
            "momentum-1",
        ])?;
    }
    let bytes = w
        .into_inner()
        .map_err(|e| csv::Error::from(e.into_error()))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

// ---------------------------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------------------------

/// Parses a JSON or CSV export (detected from the content). Rows that can't be understood are
/// reported in the issue list instead of failing the whole import.
pub fn parse_import(
    content: &str,
) -> Result<(Vec<ImportedSession>, Vec<ImportIssue>), InterchangeError> {
    let trimmed = content.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err(InterchangeError::Empty);
    }
    let rows = if trimmed.starts_with('[') || trimmed.starts_with('{') {
        json_rows(trimmed)?
    } else {
        csv_rows(trimmed)?
    };
    if rows.is_empty() {
        return Err(InterchangeError::Empty);
    }
    let mut sessions = Vec::new();
    let mut issues = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        match session_from_row(row) {
            Ok(s) => sessions.push(s),
            Err(reason) => issues.push(ImportIssue { row: i + 1, reason }),
        }
    }
    Ok((sessions, issues))
}

fn json_rows(content: &str) -> Result<Vec<Map<String, Value>>, InterchangeError> {
    let value: Value = serde_json::from_str(content)?;
    let list = match value {
        Value::Array(a) => a,
        Value::Object(mut o) => match ["sessions", "data", "items"]
            .iter()
            .find_map(|k| o.remove(*k))
        {
            Some(Value::Array(a)) => a,
            _ => return Err(InterchangeError::Shape),
        },
        _ => return Err(InterchangeError::Shape),
    };
    Ok(list
        .into_iter()
        .map(|v| match v {
            Value::Object(o) => o,
            _ => Map::new(),
        })
        .collect())
}

fn csv_rows(content: &str) -> Result<Vec<Map<String, Value>>, InterchangeError> {
    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(content.as_bytes());
    let headers: Vec<String> = reader.headers()?.iter().map(str::to_owned).collect();
    let mut rows = Vec::new();
    for record in reader.records() {
        let record = record?;
        let mut map = Map::new();
        for (h, v) in headers.iter().zip(record.iter()) {
            if !v.is_empty() {
                map.insert(h.clone(), Value::String(v.to_owned()));
            }
        }
        rows.push(map);
    }
    Ok(rows)
}

/// Lowercase alphanumerics only, so `startDate`, `start_date` and `Start Date` match.
fn norm(key: &str) -> String {
    key.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn field<'a>(row: &'a Map<String, Value>, aliases: &[&str]) -> Option<&'a Value> {
    aliases.iter().find_map(|alias| {
        row.iter()
            .find(|(k, v)| norm(k) == *alias && !v.is_null())
            .map(|(_, v)| v)
    })
}

fn text(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.trim().to_owned()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn number(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// ISO 8601 / RFC 3339 (with or without offset; naive = UTC) or a Unix timestamp in seconds or
/// milliseconds. Returns Unix milliseconds.
pub fn parse_timestamp(v: &Value) -> Option<i64> {
    parse_timestamp_unbounded(v).filter(|ms| (0..=MAX_TIMESTAMP_MS).contains(ms))
}

/// Year 3000 in Unix ms: anything outside `0..=MAX_TIMESTAMP_MS` is rejected so later span
/// arithmetic can never overflow (float → int casts saturate at `i64::MIN/MAX`).
const MAX_TIMESTAMP_MS: i64 = 32_503_680_000_000;

fn parse_timestamp_unbounded(v: &Value) -> Option<i64> {
    if let Some(n) = number(Some(v)).filter(|n| n.is_finite()) {
        if v.is_number()
            || v.as_str()
                .is_some_and(|s| s.trim().chars().all(|c| c.is_ascii_digit() || c == '.'))
        {
            // Values below ~5138 AD in seconds are seconds; larger ones are milliseconds.
            return Some(if n.abs() < 1e11 {
                (n * 1000.0) as i64
            } else {
                n as i64
            });
        }
    }
    let s = v.as_str()?.trim();
    if let Ok(ts) = jiff::Timestamp::from_str(s) {
        return Some(ts.as_millisecond());
    }
    let naive = s.replace(' ', "T");
    jiff::civil::DateTime::from_str(&naive)
        .ok()
        .and_then(|dt| dt.to_zoned_datetime(jiff::tz::TimeZone::UTC).ok())
        .map(|z| z.timestamp().as_millisecond())
}

const TITLE: &[&str] = &["title", "intention", "intent", "name", "task"];
const TYPE: &[&str] = &["type", "sessiontype"];
const KIND: &[&str] = &["kind"];
const RESULT: &[&str] = &["result"];
const DURATION: &[&str] = &[
    "duration",
    "focusduration",
    "durationsec",
    "durationseconds",
    "focussec",
];
const PAUSE_DURATION: &[&str] = &[
    "pauseduration",
    "pausedurationsec",
    "pausesec",
    "pausetime",
    "pausesduration",
];
const START: &[&str] = &["startdate", "start", "startedat", "starttime", "begin"];
const END: &[&str] = &["enddate", "end", "endedat", "endtime", "finish"];
const NOTES: &[&str] = &["notes", "note", "notesmd", "reflection"];
const MOOD: &[&str] = &["mood", "feeling"];
const PLANNED: &[&str] = &["plannedduration", "planned", "plannedsec", "targetduration"];
const PAUSES: &[&str] = &["pauses", "pausedetails", "pauseintervals"];
const CATEGORY: &[&str] = &["category"];
const ID: &[&str] = &["id", "uuid", "sessionid"];

fn session_from_row(row: &Map<String, Value>) -> Result<ImportedSession, String> {
    if row.is_empty() {
        return Err("empty row".into());
    }
    let started_at = field(row, START)
        .and_then(parse_timestamp)
        .ok_or("missing or invalid start date")?;
    let ended_at = field(row, END)
        .and_then(parse_timestamp)
        .ok_or("missing or invalid end date")?;
    if ended_at <= started_at {
        return Err("end date is not after the start date".into());
    }
    if ended_at
        .checked_sub(started_at)
        .is_none_or(|d| d > 24 * 3_600_000)
    {
        return Err("session longer than 24 hours".into());
    }

    let type_name = text(field(row, TYPE)).unwrap_or_default();
    let mut kind = match norm(&type_name).as_str() {
        "pause" | "break" | "shortbreak" => SessionKind::Break,
        "rest" | "longbreak" => SessionKind::LongBreak,
        _ => SessionKind::Focus,
    };
    if let Some(k) = text(field(row, KIND)).and_then(|k| SessionKind::from_str(&k).ok()) {
        kind = k;
    }

    let pauses = parse_pauses(field(row, PAUSES), started_at, ended_at);
    let span_sec = (ended_at - started_at) / 1000;
    let pause_sec = number(field(row, PAUSE_DURATION))
        .map(|n| n.round() as i64)
        .unwrap_or_else(|| pauses.iter().map(|(a, b)| (b - a) / 1000).sum())
        .max(0)
        .min(span_sec);
    let focus_sec = number(field(row, DURATION))
        .map(|n| n.round() as i64)
        .unwrap_or(span_sec - pause_sec)
        .max(0)
        .min(span_sec);
    let planned_sec = number(field(row, PLANNED))
        .map(|n| n.round() as i64)
        .filter(|p| *p > 0)
        .unwrap_or(focus_sec.max(60));

    let mut result = match norm(&type_name).as_str() {
        "partialfocus" => SessionResult::PartialFocus,
        "endearly" => SessionResult::EndEarly,
        "abandoned" => SessionResult::Abandoned,
        _ => SessionResult::FullFocus,
    };
    if let Some(r) = text(field(row, RESULT)).and_then(|r| SessionResult::from_str(&r).ok()) {
        result = r;
    }

    let mood = text(field(row, MOOD)).and_then(|m| match norm(&m).as_str() {
        "focused" | "focus" | "up" | "good" | "3" => Some(Mood::Focused),
        "neutral" | "ok" | "2" => Some(Mood::Neutral),
        "distracted" | "down" | "bad" | "1" => Some(Mood::Distracted),
        _ => None,
    });

    Ok(ImportedSession {
        id: text(field(row, ID)).filter(|s| !s.is_empty()),
        intent: if kind == SessionKind::Focus {
            text(field(row, TITLE)).unwrap_or_default()
        } else {
            String::new()
        },
        category: if kind == SessionKind::Focus {
            parse_category(row)
        } else {
            None
        },
        kind,
        result,
        planned_sec,
        started_at,
        ended_at,
        focus_sec,
        pause_sec,
        mood: if kind == SessionKind::Focus {
            mood
        } else {
            None
        },
        notes_md: text(field(row, NOTES)).unwrap_or_default(),
        pauses,
    })
}

fn parse_category(row: &Map<String, Value>) -> Option<ImportedCategory> {
    let obj = match field(row, CATEGORY) {
        Some(Value::Object(o)) => Some(o.clone()),
        _ => None,
    };
    let get = |obj_keys: &[&str], flat_keys: &[&str]| -> Option<String> {
        obj.as_ref()
            .and_then(|o| text(field(o, obj_keys)))
            .or_else(|| text(field(row, flat_keys)))
            .filter(|s| !s.is_empty())
    };
    let title =
        get(&["title", "name"], &["categorytitle", "categoryname"]).or_else(|| {
            match field(row, CATEGORY) {
                Some(Value::String(s)) if !s.trim().is_empty() => Some(s.trim().to_owned()),
                _ => None,
            }
        })?;
    let status = get(&["status"], &["categorystatus"]).unwrap_or_default();
    Some(ImportedCategory {
        id: get(&["id", "uuid"], &["categoryid"]),
        title,
        archived: norm(&status) == "archived",
        color: get(
            &["color", "hexcolor", "colour"],
            &["categorycolor", "categorycolour"],
        ),
    })
}

fn parse_pauses(v: Option<&Value>, start: i64, end: i64) -> Vec<(i64, i64)> {
    let list = match v {
        Some(Value::Array(a)) => a.clone(),
        Some(Value::String(s)) => match serde_json::from_str::<Value>(s) {
            Ok(Value::Array(a)) => a,
            _ => return Vec::new(),
        },
        _ => return Vec::new(),
    };
    list.iter()
        .filter_map(|p| {
            let o = p.as_object()?;
            let a = field(o, START).and_then(parse_timestamp)?.max(start);
            let b = field(o, END).and_then(parse_timestamp)?.min(end);
            (b > a).then_some((a, b))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> ExportSession {
        ExportSession {
            id: "0193a000-0000-7000-8000-000000000001".into(),
            title: "Write, \"quoted\"\nmultiline".into(),
            category: Some(ExportCategory {
                id: "c1".into(),
                title: "Deep work".into(),
                status: "active".into(),
                color: "#E5484D".into(),
            }),
            kind_type: "partialFocus".into(),
            duration: 900,
            pause_duration: 60,
            start_date: format_timestamp(1_700_000_000_000),
            end_date: format_timestamp(1_700_000_960_000),
            notes: "- point".into(),
            pauses: vec![ExportPause {
                start_date: format_timestamp(1_700_000_100_000),
                end_date: format_timestamp(1_700_000_160_000),
            }],
            mood: Some("neutral".into()),
            planned_duration: 1500,
            kind: "focus".into(),
            result: Some("partialFocus".into()),
        }
    }

    fn assert_round_trip(content: &str) {
        let (sessions, issues) = parse_import(content).unwrap();
        assert!(issues.is_empty(), "{issues:?}");
        let s = &sessions[0];
        assert_eq!(s.intent, "Write, \"quoted\"\nmultiline");
        assert_eq!(
            (s.kind, s.result),
            (SessionKind::Focus, SessionResult::PartialFocus)
        );
        assert_eq!(
            (s.started_at, s.ended_at),
            (1_700_000_000_000, 1_700_000_960_000)
        );
        assert_eq!((s.focus_sec, s.pause_sec, s.planned_sec), (900, 60, 1500));
        assert_eq!(s.pauses, [(1_700_000_100_000, 1_700_000_160_000)]);
        assert_eq!(s.mood, Some(Mood::Neutral));
        let c = s.category.as_ref().unwrap();
        assert_eq!(
            (c.id.as_deref(), c.title.as_str(), c.color.as_deref()),
            (Some("c1"), "Deep work", Some("#E5484D"))
        );
    }

    #[test]
    fn json_and_csv_round_trip() {
        assert_round_trip(&to_json(&[sample()]).unwrap());
        assert_round_trip(&to_csv(&[sample()]).unwrap());
    }

    #[test]
    fn tolerant_import_of_foreign_shapes() {
        let json = r#"{"sessions": [
            {"Intention": "Read", "Category": "Study", "Type": "fullFocus",
             "Start": 1700000000, "End": "2023-11-14T22:38:20Z"},
            {"title": "Tea", "type": "pause", "startedAt": "2023-11-14 22:40:00", "endedAt": 1700001900000},
            {"title": "Broken", "start": "yesterday"},
            42
        ]}"#;
        let (sessions, issues) = parse_import(json).unwrap();
        assert_eq!(sessions.len(), 2);
        assert_eq!(issues.iter().map(|i| i.row).collect::<Vec<_>>(), [3, 4]);
        let read = &sessions[0];
        assert_eq!(read.focus_sec, 1500);
        assert_eq!(read.category.as_ref().unwrap().title, "Study");
        let tea = &sessions[1];
        assert_eq!((tea.kind, tea.intent.as_str()), (SessionKind::Break, ""));
        assert_eq!(tea.started_at, 1_700_001_600_000);
    }

    #[test]
    fn types_map_both_ways() {
        assert_eq!(
            export_type(SessionKind::Focus, Some(SessionResult::Abandoned)),
            "endEarly"
        );
        assert_eq!(export_type(SessionKind::LongBreak, None), "rest");
        let csv = "title,type,start_date,end_date,result\nX,endEarly,2026-01-01T10:00:00Z,2026-01-01T10:05:00Z,abandoned\nY,rest,2026-01-01T11:00:00Z,2026-01-01T11:15:00+01:00,\n";
        let (sessions, issues) = parse_import(csv).unwrap();
        assert_eq!(issues.len(), 1, "{issues:?}"); // second row ends before it starts (offset)
        assert_eq!(sessions[0].result, SessionResult::Abandoned);
    }

    #[test]
    fn rejects_empty_and_bad_shapes() {
        assert!(matches!(parse_import("  "), Err(InterchangeError::Empty)));
        assert!(matches!(parse_import("[]"), Err(InterchangeError::Empty)));
        assert!(matches!(
            parse_import("{\"x\": 1}"),
            Err(InterchangeError::Shape)
        ));
        assert!(parse_import("[1,").is_err());
    }

    #[test]
    fn rejects_out_of_range_timestamps_without_panicking() {
        let json = r#"[
            {"title": "a", "startDate": -1e30, "endDate": 1e30},
            {"title": "b", "startDate": "1e400", "endDate": 5},
            {"title": "c", "startDate": 40000000000000, "endDate": 40000000600000}
        ]"#;
        match parse_import(json) {
            Ok((rows, issues)) => {
                assert!(rows.is_empty());
                assert_eq!(issues.len(), 3);
            }
            Err(e) => assert!(matches!(e, InterchangeError::Empty), "{e}"),
        }
    }
}
