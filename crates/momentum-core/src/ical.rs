//! iCalendar (RFC 5545) reading and writing — just what calendar subscriptions need
//! (ADR-047): events, all-day events, time zones by name (IANA or Windows), `RRULE` recurrences
//! (daily / weekly / monthly / yearly with `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY`, `BYMONTHDAY`),
//! `EXDATE`, moved or cancelled occurrences (`RECURRENCE-ID`) and cancelled events.

use crate::timer::Millis;
use jiff::civil::{Date, DateTime, Time, Weekday};
use jiff::tz::TimeZone;
use jiff::{Span, Timestamp};
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

/// One occurrence of an event, ready to draw.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Occurrence {
    pub uid: String,
    pub summary: String,
    pub location: String,
    pub start: Millis,
    pub end: Millis,
    pub all_day: bool,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum IcsError {
    #[error("not an iCalendar file (no BEGIN:VCALENDAR)")]
    NotCalendar,
}

/// Upper bound on expanded occurrences per event (keeps hostile or huge feeds cheap).
const MAX_STEPS: usize = 20_000;

/// The occurrences overlapping `[from, to)`, sorted by start. Floating times and dates use `local`.
pub fn occurrences(
    text: &str,
    from: Millis,
    to: Millis,
    local: &TimeZone,
) -> Result<Vec<Occurrence>, IcsError> {
    let lines = unfold(text);
    if !lines
        .iter()
        .any(|l| l.eq_ignore_ascii_case("BEGIN:VCALENDAR"))
    {
        return Err(IcsError::NotCalendar);
    }
    let events = parse_events(&lines, local);
    // Overrides of single occurrences, keyed by (uid, original start).
    let mut overridden: HashSet<(String, Millis)> = HashSet::new();
    for e in &events {
        if let Some(rid) = e.recurrence_id {
            overridden.insert((e.uid.clone(), rid));
        }
    }
    let mut out = Vec::new();
    for e in &events {
        if e.recurrence_id.is_some() {
            if !e.cancelled && e.end > from && e.start < to {
                out.push(e.occurrence(e.start));
            }
            continue;
        }
        if e.cancelled {
            continue;
        }
        let length = e.end - e.start;
        let starts = match &e.rule {
            Some(rule) => expand(e, rule, from - length, to),
            None => vec![e.start],
        };
        for start in starts {
            if e.exdates.contains(&start) || overridden.contains(&(e.uid.clone(), start)) {
                continue;
            }
            if start + length > from && start < to {
                out.push(e.occurrence(start));
            }
        }
    }
    out.sort_by(|a, b| a.start.cmp(&b.start).then(a.summary.cmp(&b.summary)));
    Ok(out)
}

// ---------------------------------------------------------------------------------------------
// Lines and properties
// ---------------------------------------------------------------------------------------------

fn unfold(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for raw in text.split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if let Some(rest) = line.strip_prefix([' ', '\t']) {
            if let Some(last) = out.last_mut() {
                last.push_str(rest);
                continue;
            }
        }
        if !line.is_empty() {
            out.push(line.to_owned());
        }
    }
    out
}

struct Property<'a> {
    name: String,
    params: HashMap<String, String>,
    value: &'a str,
}

fn property(line: &str) -> Option<Property<'_>> {
    // The value starts at the first ':' outside double quotes.
    let mut quoted = false;
    let colon = line.char_indices().find_map(|(i, c)| match c {
        '"' => {
            quoted = !quoted;
            None
        }
        ':' if !quoted => Some(i),
        _ => None,
    })?;
    let (head, value) = (&line[..colon], &line[colon + 1..]);
    let mut parts = head.split(';');
    let name = parts.next()?.trim().to_ascii_uppercase();
    let params = parts
        .filter_map(|p| p.split_once('='))
        .map(|(k, v)| {
            (
                k.trim().to_ascii_uppercase(),
                v.trim_matches('"').to_owned(),
            )
        })
        .collect();
    Some(Property {
        name,
        params,
        value,
    })
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n' | 'N') => out.push('\n'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------

struct Event {
    uid: String,
    summary: String,
    location: String,
    start: Millis,
    end: Millis,
    all_day: bool,
    /// Wall-clock start and zone, for DST-correct recurrence expansion.
    start_civil: DateTime,
    tz: TimeZone,
    rule: Option<Rule>,
    exdates: HashSet<Millis>,
    recurrence_id: Option<Millis>,
    cancelled: bool,
}

impl Event {
    fn occurrence(&self, start: Millis) -> Occurrence {
        Occurrence {
            uid: self.uid.clone(),
            summary: self.summary.clone(),
            location: self.location.clone(),
            start,
            end: start + (self.end - self.start),
            all_day: self.all_day,
        }
    }
}

/// A parsed `DTSTART`-like value.
struct When {
    civil: DateTime,
    tz: TimeZone,
    date_only: bool,
}

impl When {
    fn millis(&self) -> Option<Millis> {
        self.tz
            .to_timestamp(self.civil)
            .ok()
            .map(Timestamp::as_millisecond)
    }
}

fn parse_events(lines: &[String], local: &TimeZone) -> Vec<Event> {
    let mut out = Vec::new();
    let mut depth = 0usize; // nesting inside the current VEVENT (VALARM…)
    let mut current: Option<Vec<Property<'_>>> = None;
    for line in lines {
        let upper = line.to_ascii_uppercase();
        if upper == "BEGIN:VEVENT" {
            current = Some(Vec::new());
            depth = 0;
            continue;
        }
        let Some(props) = current.as_mut() else {
            continue;
        };
        if upper.starts_with("BEGIN:") {
            depth += 1;
        } else if upper.starts_with("END:") && depth > 0 {
            depth -= 1;
        } else if upper == "END:VEVENT" {
            if let Some(e) = build_event(props, local) {
                out.push(e);
            }
            current = None;
        } else if depth == 0 {
            if let Some(p) = property(line) {
                props.push(p);
            }
        }
    }
    out
}

fn build_event(props: &[Property<'_>], local: &TimeZone) -> Option<Event> {
    let get = |name: &str| props.iter().find(|p| p.name == name);
    let start = when(get("DTSTART")?, local)?;
    let start_ms = start.millis()?;
    let end_ms = if let Some(end) = get("DTEND").and_then(|p| when(p, local)) {
        end.millis()?
    } else if let Some(d) = get("DURATION").and_then(|p| duration_ms(p.value)) {
        start_ms + d
    } else if start.date_only {
        start_ms + 86_400_000
    } else {
        start_ms
    };
    let mut exdates = HashSet::new();
    for p in props.iter().filter(|p| p.name == "EXDATE") {
        for v in p.value.split(',') {
            let single = Property {
                name: p.name.clone(),
                params: p.params.clone(),
                value: v,
            };
            if let Some(ms) = when(&single, local).and_then(|w| w.millis()) {
                exdates.insert(ms);
            }
        }
    }
    Some(Event {
        uid: get("UID")
            .map(|p| p.value.trim().to_owned())
            .unwrap_or_default(),
        summary: get("SUMMARY")
            .map(|p| unescape(p.value))
            .unwrap_or_default(),
        location: get("LOCATION")
            .map(|p| unescape(p.value))
            .unwrap_or_default(),
        start: start_ms,
        end: end_ms.max(start_ms),
        all_day: start.date_only,
        start_civil: start.civil,
        tz: start.tz.clone(),
        rule: get("RRULE").and_then(|p| Rule::parse(p.value, local)),
        exdates,
        recurrence_id: get("RECURRENCE-ID")
            .and_then(|p| when(p, local))
            .and_then(|w| w.millis()),
        cancelled: get("STATUS").is_some_and(|p| p.value.trim().eq_ignore_ascii_case("CANCELLED")),
    })
}

fn when(p: &Property<'_>, local: &TimeZone) -> Option<When> {
    let v = p.value.trim();
    let date_only = p.params.get("VALUE").is_some_and(|v| v == "DATE") || v.len() == 8;
    let date = parse_date(v.get(..8)?)?;
    if date_only {
        return Some(When {
            civil: date.to_datetime(Time::midnight()),
            tz: local.clone(),
            date_only: true,
        });
    }
    let t = v.get(9..15)?;
    let time = Time::new(
        t.get(0..2)?.parse().ok()?,
        t.get(2..4)?.parse().ok()?,
        t.get(4..6)?.parse::<i8>().ok()?.min(59),
        0,
    )
    .ok()?;
    let tz = if v.ends_with('Z') {
        TimeZone::UTC
    } else if let Some(name) = p.params.get("TZID") {
        zone(name).unwrap_or_else(|| local.clone())
    } else {
        local.clone()
    };
    Some(When {
        civil: date.to_datetime(time),
        tz,
        date_only: false,
    })
}

fn parse_date(s: &str) -> Option<Date> {
    Date::new(
        s.get(0..4)?.parse().ok()?,
        s.get(4..6)?.parse().ok()?,
        s.get(6..8)?.parse().ok()?,
    )
    .ok()
}

/// A time zone from an IANA name, or one of the Windows names Outlook / Exchange feeds use.
pub fn zone(name: &str) -> Option<TimeZone> {
    let name = name.trim().trim_start_matches('/');
    if let Ok(tz) = TimeZone::get(name) {
        return Some(tz);
    }
    const WINDOWS: &[(&str, &str)] = &[
        ("UTC", "UTC"),
        ("GMT Standard Time", "Europe/London"),
        ("Greenwich Standard Time", "Atlantic/Reykjavik"),
        ("W. Europe Standard Time", "Europe/Berlin"),
        ("Romance Standard Time", "Europe/Paris"),
        ("Central Europe Standard Time", "Europe/Budapest"),
        ("Central European Standard Time", "Europe/Warsaw"),
        ("E. Europe Standard Time", "Europe/Chisinau"),
        ("FLE Standard Time", "Europe/Kyiv"),
        ("GTB Standard Time", "Europe/Bucharest"),
        ("Russian Standard Time", "Europe/Moscow"),
        ("Turkey Standard Time", "Europe/Istanbul"),
        ("Israel Standard Time", "Asia/Jerusalem"),
        ("Arabian Standard Time", "Asia/Dubai"),
        ("India Standard Time", "Asia/Kolkata"),
        ("China Standard Time", "Asia/Shanghai"),
        ("Singapore Standard Time", "Asia/Singapore"),
        ("Tokyo Standard Time", "Asia/Tokyo"),
        ("Korea Standard Time", "Asia/Seoul"),
        ("AUS Eastern Standard Time", "Australia/Sydney"),
        ("New Zealand Standard Time", "Pacific/Auckland"),
        ("Eastern Standard Time", "America/New_York"),
        ("Central Standard Time", "America/Chicago"),
        ("Mountain Standard Time", "America/Denver"),
        ("US Mountain Standard Time", "America/Phoenix"),
        ("Pacific Standard Time", "America/Los_Angeles"),
        ("Alaskan Standard Time", "America/Anchorage"),
        ("Hawaiian Standard Time", "Pacific/Honolulu"),
        ("Atlantic Standard Time", "America/Halifax"),
        ("E. South America Standard Time", "America/Sao_Paulo"),
        ("Argentina Standard Time", "America/Argentina/Buenos_Aires"),
        ("Mexico Standard Time", "America/Mexico_City"),
        ("Canada Central Standard Time", "America/Regina"),
        ("South Africa Standard Time", "Africa/Johannesburg"),
        ("Egypt Standard Time", "Africa/Cairo"),
    ];
    WINDOWS
        .iter()
        .find(|(w, _)| w.eq_ignore_ascii_case(name))
        .and_then(|(_, iana)| TimeZone::get(iana).ok())
}

/// `P1DT2H30M`, `PT45M`, `P2W` → milliseconds (negative durations are ignored).
fn duration_ms(s: &str) -> Option<Millis> {
    let s = s.trim().strip_prefix('+').unwrap_or(s.trim());
    let rest = s.strip_prefix('P')?;
    let mut total: Millis = 0;
    let mut num = String::new();
    for c in rest.chars() {
        match c {
            '0'..='9' => num.push(c),
            'T' => {}
            'W' | 'D' | 'H' | 'M' | 'S' => {
                let n: Millis = num.parse().ok()?;
                num.clear();
                total += n * match c {
                    'W' => 604_800_000,
                    'D' => 86_400_000,
                    'H' => 3_600_000,
                    'M' => 60_000,
                    _ => 1_000,
                };
            }
            _ => return None,
        }
    }
    Some(total)
}

// ---------------------------------------------------------------------------------------------
// Recurrence
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Freq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

struct Rule {
    freq: Freq,
    interval: i64,
    count: Option<usize>,
    until: Option<Millis>,
    /// (ordinal, weekday): `2MO` → (2, Monday); plain `MO` → (0, Monday).
    by_day: Vec<(i8, Weekday)>,
    by_month_day: Vec<i8>,
}

impl Rule {
    fn parse(value: &str, local: &TimeZone) -> Option<Rule> {
        let mut rule = Rule {
            freq: Freq::Daily,
            interval: 1,
            count: None,
            until: None,
            by_day: Vec::new(),
            by_month_day: Vec::new(),
        };
        let mut freq = None;
        for part in value.split(';') {
            let Some((k, v)) = part.split_once('=') else {
                continue;
            };
            match k.trim().to_ascii_uppercase().as_str() {
                "FREQ" => {
                    freq = match v.trim().to_ascii_uppercase().as_str() {
                        "DAILY" => Some(Freq::Daily),
                        "WEEKLY" => Some(Freq::Weekly),
                        "MONTHLY" => Some(Freq::Monthly),
                        "YEARLY" => Some(Freq::Yearly),
                        _ => return None, // HOURLY etc.: not worth showing in a day view
                    }
                }
                "INTERVAL" => rule.interval = v.trim().parse::<i64>().ok()?.max(1),
                "COUNT" => rule.count = v.trim().parse().ok(),
                "UNTIL" => {
                    let p = Property {
                        name: "UNTIL".into(),
                        params: HashMap::new(),
                        value: v,
                    };
                    // A date-only UNTIL includes that whole day.
                    rule.until = when(&p, local).and_then(|w| {
                        w.millis()
                            .map(|ms| if w.date_only { ms + 86_399_999 } else { ms })
                    });
                }
                "BYDAY" => {
                    rule.by_day = v
                        .split(',')
                        .filter_map(|d| {
                            let d = d.trim();
                            let (n, wd) = d.split_at(d.len().checked_sub(2)?);
                            Some((if n.is_empty() { 0 } else { n.parse().ok()? }, weekday(wd)?))
                        })
                        .collect();
                }
                "BYMONTHDAY" => {
                    rule.by_month_day =
                        v.split(',').filter_map(|d| d.trim().parse().ok()).collect();
                }
                _ => {}
            }
        }
        rule.freq = freq?;
        Some(rule)
    }
}

fn weekday(s: &str) -> Option<Weekday> {
    Some(match s.to_ascii_uppercase().as_str() {
        "MO" => Weekday::Monday,
        "TU" => Weekday::Tuesday,
        "WE" => Weekday::Wednesday,
        "TH" => Weekday::Thursday,
        "FR" => Weekday::Friday,
        "SA" => Weekday::Saturday,
        "SU" => Weekday::Sunday,
        _ => return None,
    })
}

fn add_days(d: Date, n: i64) -> Option<Date> {
    d.checked_add(Span::new().days(n)).ok()
}

fn add_months(d: Date, n: i64) -> Option<Date> {
    d.first_of_month().checked_add(Span::new().months(n)).ok()
}

/// Candidate dates of one period (a day, a week, a month or a year starting at `anchor`).
fn period_dates(rule: &Rule, anchor: Date, first: Date) -> Vec<Date> {
    match rule.freq {
        Freq::Daily => {
            let ok =
                rule.by_day.is_empty() || rule.by_day.iter().any(|(_, w)| *w == anchor.weekday());
            if ok {
                vec![anchor]
            } else {
                vec![]
            }
        }
        Freq::Weekly => {
            if rule.by_day.is_empty() {
                return vec![anchor];
            }
            // The week (Monday start) containing `anchor`.
            let monday = add_days(anchor, -i64::from(anchor.weekday().to_monday_zero_offset()));
            let mut days: Vec<Date> = rule
                .by_day
                .iter()
                .filter_map(|(_, w)| {
                    monday.and_then(|m| add_days(m, i64::from(w.to_monday_zero_offset())))
                })
                .collect();
            days.sort();
            days.dedup();
            days
        }
        Freq::Monthly => {
            let month = anchor.first_of_month();
            let len = month.days_in_month();
            let mut days = Vec::new();
            for &md in &rule.by_month_day {
                let day = if md < 0 { len + md + 1 } else { md };
                if (1..=len).contains(&day) {
                    days.extend(Date::new(month.year(), month.month(), day).ok());
                }
            }
            for &(n, w) in &rule.by_day {
                if n == 0 {
                    // Every such weekday of the month.
                    let mut d = month.nth_weekday_of_month(1, w).ok();
                    while let Some(x) = d.filter(|x| x.month() == month.month()) {
                        days.push(x);
                        d = add_days(x, 7);
                    }
                } else {
                    days.extend(month.nth_weekday_of_month(n, w).ok());
                }
            }
            if rule.by_month_day.is_empty() && rule.by_day.is_empty() {
                days.extend(Date::new(month.year(), month.month(), first.day()).ok());
            }
            days.sort();
            days.dedup();
            days
        }
        Freq::Yearly => Date::new(anchor.year(), first.month(), first.day())
            .ok()
            .into_iter()
            .collect(),
    }
}

/// Occurrence starts of a recurring event, from DTSTART up to `to` (exclusive).
fn expand(e: &Event, rule: &Rule, from: Millis, to: Millis) -> Vec<Millis> {
    let first = e.start_civil.date();
    let time = e.start_civil.time();
    let mut out = Vec::new();
    let mut emitted = 0usize;
    for step in 0..MAX_STEPS {
        let step = i64::try_from(step).unwrap_or(i64::MAX);
        let anchor = match rule.freq {
            Freq::Daily => add_days(first, step * rule.interval),
            Freq::Weekly => add_days(first, 7 * step * rule.interval),
            Freq::Monthly => add_months(first, step * rule.interval),
            Freq::Yearly => first
                .first_of_month()
                .checked_add(Span::new().years(step * rule.interval))
                .ok(),
        };
        let Some(anchor) = anchor else { break };
        let mut past_end = false;
        for date in period_dates(rule, anchor, first) {
            if date < first {
                continue;
            }
            let Ok(ts) = e.tz.to_timestamp(date.to_datetime(time)) else {
                continue;
            };
            let ms = ts.as_millisecond();
            if rule.until.is_some_and(|u| ms > u) || ms >= to {
                past_end = true;
                break;
            }
            emitted += 1;
            if ms >= from {
                out.push(ms);
            }
            if rule.count.is_some_and(|c| emitted >= c) {
                return out;
            }
        }
        if past_end {
            break;
        }
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

/// An event to export.
pub struct ExportEvent<'a> {
    pub uid: &'a str,
    pub summary: &'a str,
    pub description: &'a str,
    pub category: Option<&'a str>,
    pub start: Millis,
    pub end: Millis,
}

/// A complete `VCALENDAR` with UTC times, CRLF line endings and folded lines.
pub fn write_calendar<'a>(name: &str, events: impl IntoIterator<Item = ExportEvent<'a>>) -> String {
    let mut out = String::new();
    let mut line = |s: &str| fold_into(&mut out, s);
    line("BEGIN:VCALENDAR");
    line("VERSION:2.0");
    line("PRODID:-//Momentum//Focus sessions//EN");
    line("CALSCALE:GREGORIAN");
    line(&format!("X-WR-CALNAME:{}", escape(name)));
    let stamp = utc(now_ms());
    for e in events {
        line("BEGIN:VEVENT");
        line(&format!("UID:{}", e.uid));
        line(&format!("DTSTAMP:{stamp}"));
        line(&format!("DTSTART:{}", utc(e.start)));
        line(&format!("DTEND:{}", utc(e.end.max(e.start))));
        line(&format!("SUMMARY:{}", escape(e.summary)));
        if !e.description.is_empty() {
            line(&format!("DESCRIPTION:{}", escape(e.description)));
        }
        if let Some(c) = e.category {
            line(&format!("CATEGORIES:{}", escape(c)));
        }
        line("TRANSP:OPAQUE");
        line("END:VEVENT");
    }
    line("END:VCALENDAR");
    out
}

fn now_ms() -> Millis {
    Timestamp::now().as_millisecond()
}

fn utc(ms: Millis) -> String {
    Timestamp::from_millisecond(ms)
        .map(|t| t.strftime("%Y%m%dT%H%M%SZ").to_string())
        .unwrap_or_else(|_| "19700101T000000Z".into())
}

fn escape(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace("\r\n", "\\n")
        .replace('\n', "\\n")
}

/// Appends `s` folded at 75 octets (without splitting a UTF-8 character) + CRLF.
fn fold_into(out: &mut String, s: &str) {
    let mut width = 0;
    for c in s.chars() {
        let len = c.len_utf8();
        if width + len > 75 {
            out.push_str("\r\n ");
            width = 1;
        }
        out.push(c);
        width += len;
    }
    let _ = write!(out, "\r\n");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(s: &str) -> Millis {
        s.parse::<Timestamp>().unwrap().as_millisecond()
    }

    fn paris() -> TimeZone {
        TimeZone::get("Europe/Paris").unwrap()
    }

    fn cal(body: &str) -> String {
        format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n{body}END:VCALENDAR\r\n")
    }

    #[test]
    fn single_events_with_zones_folding_and_escapes() {
        let text = cal(concat!(
            "BEGIN:VEVENT\r\nUID:a\r\nSUMMARY:Stand-up\\, team\r\n",
            "DTSTART;TZID=Europe/Paris:20261202T093000\r\nDTEND;TZID=Europe/Paris:20261202T094500\r\n",
            "BEGIN:VALARM\r\nTRIGGER:-PT5M\r\nEND:VALARM\r\nEND:VEVENT\r\n",
            "BEGIN:VEVENT\r\nUID:b\r\nSUMMARY:Lunch with a very long title that is folded \r\n acr",
            "oss lines\r\nDTSTART:20261202T120000Z\r\nDURATION:PT1H\r\nEND:VEVENT\r\n",
            "BEGIN:VEVENT\r\nUID:c\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20261202\r\nEND:VEVENT\r\n",
            "BEGIN:VEVENT\r\nUID:d\r\nSUMMARY:Windows zone\r\n",
            "DTSTART;TZID=\"Romance Standard Time\":20261202T150000\r\nDTEND;TZID=\"Romance Standard Time\":20261202T160000\r\nEND:VEVENT\r\n",
            "BEGIN:VEVENT\r\nUID:e\r\nSTATUS:CANCELLED\r\nDTSTART:20261202T080000Z\r\nEND:VEVENT\r\n",
        ));
        let got = occurrences(
            &text,
            ms("2026-12-01T23:00:00Z"),
            ms("2026-12-02T23:00:00Z"),
            &paris(),
        )
        .unwrap();
        let titles: Vec<_> = got.iter().map(|o| o.summary.as_str()).collect();
        assert_eq!(
            titles,
            [
                "Holiday",
                "Stand-up, team",
                "Lunch with a very long title that is folded across lines",
                "Windows zone"
            ]
        );
        assert_eq!(got[1].start, ms("2026-12-02T08:30:00Z"));
        assert_eq!(got[1].end - got[1].start, 15 * 60_000);
        assert!(got[0].all_day);
        assert_eq!(got[2].end, ms("2026-12-02T13:00:00Z"));
        assert_eq!(got[3].start, ms("2026-12-02T14:00:00Z"));
        assert_eq!(
            occurrences("BEGIN:VEVENT\nEND:VEVENT", 0, 1, &paris()),
            Err(IcsError::NotCalendar)
        );
    }

    #[test]
    fn weekly_rule_keeps_wall_clock_across_dst_and_honours_exceptions() {
        // Mondays and Wednesdays 09:00 Paris, from 2026-10-19, with one exdate and one moved occurrence.
        let text = cal(concat!(
            "BEGIN:VEVENT\r\nUID:w\r\nSUMMARY:Gym\r\nDTSTART;TZID=Europe/Paris:20261019T090000\r\n",
            "DTEND;TZID=Europe/Paris:20261019T100000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261105T000000Z\r\n",
            "EXDATE;TZID=Europe/Paris:20261021T090000\r\nEND:VEVENT\r\n",
            "BEGIN:VEVENT\r\nUID:w\r\nSUMMARY:Gym (moved)\r\nRECURRENCE-ID;TZID=Europe/Paris:20261026T090000\r\n",
            "DTSTART;TZID=Europe/Paris:20261026T180000\r\nDTEND;TZID=Europe/Paris:20261026T190000\r\nEND:VEVENT\r\n",
        ));
        let got = occurrences(
            &text,
            ms("2026-10-01T00:00:00Z"),
            ms("2026-12-01T00:00:00Z"),
            &paris(),
        )
        .unwrap();
        let starts: Vec<_> = got.iter().map(|o| (o.summary.as_str(), o.start)).collect();
        assert_eq!(
            starts,
            [
                ("Gym", ms("2026-10-19T07:00:00Z")),         // CEST
                ("Gym (moved)", ms("2026-10-26T17:00:00Z")), // CET after the DST change
                ("Gym", ms("2026-10-28T08:00:00Z")),
                ("Gym", ms("2026-11-02T08:00:00Z")),
                ("Gym", ms("2026-11-04T08:00:00Z")),
            ]
        );
    }

    #[test]
    fn daily_count_monthly_byday_and_yearly() {
        let text = cal(concat!(
            "BEGIN:VEVENT\r\nUID:d\r\nSUMMARY:Daily\r\nDTSTART:20261201T080000Z\r\nDTEND:20261201T081500Z\r\n",
            "RRULE:FREQ=DAILY;INTERVAL=2;COUNT=3\r\nEND:VEVENT\r\n",
            "BEGIN:VEVENT\r\nUID:m\r\nSUMMARY:Last Friday\r\nDTSTART:20260130T150000Z\r\nDTEND:20260130T160000Z\r\n",
            "RRULE:FREQ=MONTHLY;BYDAY=-1FR\r\nEND:VEVENT\r\n",
            "BEGIN:VEVENT\r\nUID:y\r\nSUMMARY:Birthday\r\nDTSTART;VALUE=DATE:20101210\r\nRRULE:FREQ=YEARLY\r\nEND:VEVENT\r\n",
        ));
        let utc = TimeZone::UTC;
        let dec = occurrences(
            &text,
            ms("2026-12-01T00:00:00Z"),
            ms("2027-01-01T00:00:00Z"),
            &utc,
        )
        .unwrap();
        let got: Vec<_> = dec.iter().map(|o| (o.summary.as_str(), o.start)).collect();
        assert_eq!(
            got,
            [
                ("Daily", ms("2026-12-01T08:00:00Z")),
                ("Daily", ms("2026-12-03T08:00:00Z")),
                ("Daily", ms("2026-12-05T08:00:00Z")),
                ("Birthday", ms("2026-12-10T00:00:00Z")),
                ("Last Friday", ms("2026-12-25T15:00:00Z")),
            ]
        );
    }

    #[test]
    fn writes_valid_folded_utc_calendars_that_read_back() {
        let long =
            "Write the quarterly report; review numbers, charts and the appendix with the team";
        let text = write_calendar(
            "Momentum",
            [ExportEvent {
                uid: "s1@momentum",
                summary: long,
                description: "line 1\nline 2",
                category: Some("Work"),
                start: ms("2026-12-02T09:00:00Z"),
                end: ms("2026-12-02T09:25:00Z"),
            }],
        );
        assert!(text.lines().all(|l| l.trim_end_matches('\r').len() <= 75));
        assert!(text.contains("DTSTART:20261202T090000Z\r\n"));
        let back = occurrences(&text, 0, i64::MAX / 2, &TimeZone::UTC).unwrap();
        assert_eq!(back[0].summary, long);
        assert_eq!(back[0].end - back[0].start, 25 * 60_000);
    }
}
