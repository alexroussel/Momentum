//! Recorded sessions as shown and edited in the day calendar: listing a time range, moving and
//! resizing blocks, editing details, manual entries and (undoable) soft deletion.

use crate::{now_ms, Result, Store, StoreError};
use momentum_core::timer::{classify_focus, Interval, SessionRecord};
use momentum_core::{new_id, Mood, SessionKind, SessionResult};
use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::str::FromStr;

/// Longest session the calendar accepts (moves, resizes and manual entries).
pub const MAX_SESSION_MS: i64 = 24 * 3_600_000;
const MAX_INTENT_CHARS: usize = 500;

/// A pause inside a recorded session (absolute ms).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PauseSpan {
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub started_at: i64,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub ended_at: i64,
}

/// A recorded session with its pauses, as the calendar shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct StoredSession {
    pub id: String,
    pub kind: SessionKind,
    pub result: Option<SessionResult>,
    pub intent: String,
    pub category_id: Option<String>,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub planned_sec: i64,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub started_at: i64,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub ended_at: i64,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub focus_sec: i64,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub pause_sec: i64,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub overtime_sec: i64,
    pub mood: Option<Mood>,
    pub notes_md: String,
    pub pauses: Vec<PauseSpan>,
}

/// The editable fields of a session (the detail panel always sends all of them).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SessionEdit {
    pub intent: String,
    pub category_id: Option<String>,
    pub mood: Option<Mood>,
    pub notes_md: String,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub started_at: i64,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub ended_at: i64,
}

/// A session added by hand from the calendar ("+" button).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ManualSession {
    pub kind: SessionKind,
    pub intent: String,
    pub category_id: Option<String>,
    pub mood: Option<Mood>,
    pub notes_md: String,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub started_at: i64,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub ended_at: i64,
}

const SESSION_COLUMNS: &str = "id, kind, result, intent, category_id, planned_sec, started_at,
     COALESCE(ended_at, started_at), focus_sec, pause_sec, overtime_sec, mood, notes_md";

fn parse<T: FromStr>(raw: Option<String>) -> rusqlite::Result<Option<T>>
where
    T::Err: std::error::Error + Send + Sync + 'static,
{
    raw.map(|s| {
        s.parse::<T>().map_err(|e| {
            rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
        })
    })
    .transpose()
}

fn session_from_row(r: &Row<'_>) -> rusqlite::Result<StoredSession> {
    Ok(StoredSession {
        id: r.get(0)?,
        kind: parse(Some(r.get(1)?))?.expect("kind is NOT NULL"),
        result: parse(r.get(2)?)?,
        intent: r.get(3)?,
        category_id: r.get(4)?,
        planned_sec: r.get(5)?,
        started_at: r.get(6)?,
        ended_at: r.get(7)?,
        focus_sec: r.get(8)?,
        pause_sec: r.get(9)?,
        overtime_sec: r.get(10)?,
        mood: parse(r.get(11)?)?,
        notes_md: r.get(12)?,
        pauses: Vec::new(),
    })
}

fn validate_span(started_at: i64, ended_at: i64) -> Result<()> {
    if ended_at <= started_at {
        return Err(StoreError::Invalid(
            "a session must end after it starts".into(),
        ));
    }
    if ended_at - started_at > MAX_SESSION_MS {
        return Err(StoreError::Invalid(
            "a session cannot last more than 24 hours".into(),
        ));
    }
    Ok(())
}

fn clean_intent(intent: &str) -> Result<String> {
    let intent = intent.trim();
    if intent.chars().count() > MAX_INTENT_CHARS {
        return Err(StoreError::Invalid("intention is too long".into()));
    }
    Ok(intent.to_owned())
}

impl Store {
    /// Live sessions overlapping `[from, to)`, oldest first, with their pauses.
    pub fn list_sessions(&self, from: i64, to: i64) -> Result<Vec<StoredSession>> {
        let range =
            "deleted_at IS NULL AND started_at < ?2 AND COALESCE(ended_at, started_at) > ?1";
        let mut stmt = self.conn().prepare(&format!(
            "SELECT {SESSION_COLUMNS} FROM session WHERE {range} ORDER BY started_at, id"
        ))?;
        let mut sessions: Vec<StoredSession> = stmt
            .query_map(params![from, to], session_from_row)?
            .collect::<rusqlite::Result<_>>()?;

        let mut stmt = self.conn().prepare(&format!(
            "SELECT p.session_id, p.started_at, COALESCE(p.ended_at, s.ended_at, p.started_at)
             FROM pause_interval p JOIN session s ON s.id = p.session_id
             WHERE p.deleted_at IS NULL AND p.session_id IN (SELECT id FROM session WHERE {range})
             ORDER BY p.started_at"
        ))?;
        let mut pauses: HashMap<String, Vec<PauseSpan>> = HashMap::new();
        for row in stmt.query_map(params![from, to], |r| {
            Ok((
                r.get::<_, String>(0)?,
                PauseSpan {
                    started_at: r.get(1)?,
                    ended_at: r.get(2)?,
                },
            ))
        })? {
            let (id, span) = row?;
            pauses.entry(id).or_default().push(span);
        }
        for s in &mut sessions {
            s.pauses = pauses.remove(&s.id).unwrap_or_default();
        }
        Ok(sessions)
    }

    /// One live session with its pauses.
    pub fn get_session(&self, id: &str) -> Result<Option<StoredSession>> {
        let session = self
            .conn()
            .query_row(
                &format!(
                    "SELECT {SESSION_COLUMNS} FROM session WHERE id = ?1 AND deleted_at IS NULL"
                ),
                [id],
                session_from_row,
            )
            .optional()?;
        let Some(mut session) = session else {
            return Ok(None);
        };
        let mut stmt = self.conn().prepare(
            "SELECT started_at, COALESCE(ended_at, ?2) FROM pause_interval
             WHERE session_id = ?1 AND deleted_at IS NULL ORDER BY started_at",
        )?;
        session.pauses = stmt
            .query_map(params![id, session.ended_at], |r| {
                Ok(PauseSpan {
                    started_at: r.get(0)?,
                    ended_at: r.get(1)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Some(session))
    }

    /// Applies an edit from the calendar. A move (start and end shifted by the same amount)
    /// carries the pauses along; a resize clips them to the new span. Durations, overtime and
    /// (for focus sessions) the result are recomputed.
    pub fn update_session(&mut self, id: &str, edit: &SessionEdit) -> Result<StoredSession> {
        validate_span(edit.started_at, edit.ended_at)?;
        let intent = clean_intent(&edit.intent)?;
        let now = now_ms();
        let tx = self.conn_mut().transaction()?;

        let current = tx
            .query_row(
                "SELECT kind, result, planned_sec, started_at, COALESCE(ended_at, started_at)
                 FROM session WHERE id = ?1 AND deleted_at IS NULL",
                [id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, Option<String>>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, i64>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| StoreError::Invalid("session not found".into()))?;
        let (kind, result, planned_sec, old_start, old_end) = current;

        let shift_start = edit.started_at - old_start;
        let shift_end = edit.ended_at - old_end;
        if shift_start == shift_end && shift_start != 0 {
            tx.execute(
                "UPDATE pause_interval
                 SET started_at = started_at + ?2, ended_at = ended_at + ?2, updated_at = ?3
                 WHERE session_id = ?1 AND deleted_at IS NULL",
                params![id, shift_start, now],
            )?;
        } else if shift_start != shift_end {
            tx.execute(
                "UPDATE pause_interval
                 SET started_at = MAX(started_at, ?2),
                     ended_at = MIN(COALESCE(ended_at, ?4), ?3),
                     updated_at = ?5
                 WHERE session_id = ?1 AND deleted_at IS NULL",
                params![id, edit.started_at, edit.ended_at, old_end, now],
            )?;
            tx.execute(
                "UPDATE pause_interval SET deleted_at = ?2, updated_at = ?2
                 WHERE session_id = ?1 AND deleted_at IS NULL AND ended_at <= started_at",
                params![id, now],
            )?;
        }

        let pause_ms: i64 = tx.query_row(
            "SELECT COALESCE(SUM(COALESCE(ended_at, ?2) - started_at), 0) FROM pause_interval
             WHERE session_id = ?1 AND deleted_at IS NULL",
            params![id, edit.ended_at],
            |r| r.get(0),
        )?;
        let focus_ms = (edit.ended_at - edit.started_at - pause_ms).max(0);
        let result = match (kind.as_str(), result.as_deref()) {
            (_, Some("abandoned")) => result,
            ("focus", _) => Some(
                classify_focus(focus_ms, planned_sec * 1000)
                    .as_str()
                    .to_owned(),
            ),
            _ => result,
        };

        tx.execute(
            "UPDATE session SET intent = ?2, category_id = ?3, mood = ?4, notes_md = ?5,
                 started_at = ?6, ended_at = ?7, focus_sec = ?8, pause_sec = ?9,
                 overtime_sec = ?10, result = ?11, updated_at = ?12
             WHERE id = ?1",
            params![
                id,
                intent,
                edit.category_id,
                edit.mood.map(|m| m.as_str()),
                edit.notes_md,
                edit.started_at,
                edit.ended_at,
                focus_ms / 1000,
                pause_ms / 1000,
                (focus_ms / 1000 - planned_sec).max(0),
                result,
                now,
            ],
        )?;
        tx.commit()?;
        self.get_session(id)?
            .ok_or_else(|| StoreError::Invalid("session not found".into()))
    }

    /// Records a session entered by hand. Its planned time is its duration (a full session).
    pub fn insert_manual_session(&mut self, m: &ManualSession) -> Result<StoredSession> {
        validate_span(m.started_at, m.ended_at)?;
        let id = new_id();
        let duration_sec = (m.ended_at - m.started_at) / 1000;
        self.insert_session(&SessionRecord {
            id,
            kind: m.kind,
            result: SessionResult::FullFocus,
            intent: clean_intent(&m.intent)?,
            category_id: m.category_id.clone(),
            source_task_ref: None,
            planned_sec: duration_sec,
            started_at: m.started_at,
            ended_at: m.ended_at,
            focus_sec: duration_sec,
            pause_sec: 0,
            overtime_sec: 0,
            mood: m.mood,
            notes_md: m.notes_md.clone(),
            pauses: Vec::<Interval>::new(),
        })?;
        self.get_session(&id.to_string())?
            .ok_or_else(|| StoreError::Invalid("session not found".into()))
    }

    /// Soft-deletes (`deleted = true`) or restores a session. Returns whether a row changed.
    pub fn set_session_deleted(&self, id: &str, deleted: bool) -> Result<bool> {
        let now = now_ms();
        let changed = if deleted {
            self.conn().execute(
                "UPDATE session SET deleted_at = ?2, updated_at = ?2
                 WHERE id = ?1 AND deleted_at IS NULL",
                params![id, now],
            )?
        } else {
            self.conn().execute(
                "UPDATE session SET deleted_at = NULL, updated_at = ?2
                 WHERE id = ?1 AND deleted_at IS NOT NULL",
                params![id, now],
            )?
        };
        Ok(changed > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: i64 = 60_000;

    fn seed(s: &mut Store, start: i64) -> String {
        let id = new_id();
        s.insert_session(&SessionRecord {
            id,
            kind: SessionKind::Focus,
            result: SessionResult::FullFocus,
            intent: "Write".into(),
            category_id: None,
            source_task_ref: None,
            planned_sec: 25 * 60,
            started_at: start,
            ended_at: start + 30 * MIN,
            focus_sec: 25 * 60,
            pause_sec: 5 * 60,
            overtime_sec: 0,
            mood: None,
            notes_md: String::new(),
            pauses: vec![Interval {
                start: start + 10 * MIN,
                end: Some(start + 15 * MIN),
            }],
        })
        .unwrap();
        id.to_string()
    }

    fn edit_of(s: &StoredSession, start: i64, end: i64) -> SessionEdit {
        SessionEdit {
            intent: s.intent.clone(),
            category_id: s.category_id.clone(),
            mood: s.mood,
            notes_md: s.notes_md.clone(),
            started_at: start,
            ended_at: end,
        }
    }

    #[test]
    fn lists_overlapping_sessions_with_pauses() {
        let mut s = Store::open_in_memory().unwrap();
        let a = seed(&mut s, 0);
        let b = seed(&mut s, 100 * MIN);
        let day = s.list_sessions(20 * MIN, 101 * MIN).unwrap();
        assert_eq!(
            day.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(),
            [a.as_str(), b.as_str()]
        );
        assert_eq!(
            day[0].pauses,
            [PauseSpan {
                started_at: 10 * MIN,
                ended_at: 15 * MIN
            }]
        );
        assert!(s.list_sessions(30 * MIN, 100 * MIN).unwrap().is_empty());
    }

    #[test]
    fn moving_shifts_pauses_and_keeps_durations() {
        let mut s = Store::open_in_memory().unwrap();
        let id = seed(&mut s, 0);
        let cur = s.get_session(&id).unwrap().unwrap();
        let moved = s
            .update_session(&id, &edit_of(&cur, 60 * MIN, 90 * MIN))
            .unwrap();
        assert_eq!(moved.pauses[0].started_at, 70 * MIN);
        assert_eq!((moved.focus_sec, moved.pause_sec), (25 * 60, 5 * 60));
        assert_eq!(moved.result, Some(SessionResult::FullFocus));
    }

    #[test]
    fn resizing_clips_pauses_and_reclassifies() {
        let mut s = Store::open_in_memory().unwrap();
        let id = seed(&mut s, 0);
        let cur = s.get_session(&id).unwrap().unwrap();
        // Cut to 12 min: the pause is clipped to 10..12, focus = 10 min of 25 planned.
        let cut = s.update_session(&id, &edit_of(&cur, 0, 12 * MIN)).unwrap();
        assert_eq!(
            cut.pauses,
            [PauseSpan {
                started_at: 10 * MIN,
                ended_at: 12 * MIN
            }]
        );
        assert_eq!((cut.focus_sec, cut.pause_sec), (10 * 60, 2 * 60));
        assert_eq!(cut.result, Some(SessionResult::EndEarly));
        // Starting after the pause drops it entirely; 40 min focus = 15 min overtime.
        let grown = s
            .update_session(&id, &edit_of(&cut, 20 * MIN, 60 * MIN))
            .unwrap();
        assert!(grown.pauses.is_empty());
        assert_eq!((grown.focus_sec, grown.overtime_sec), (40 * 60, 15 * 60));
        assert_eq!(grown.result, Some(SessionResult::FullFocus));
    }

    #[test]
    fn edits_details_and_validates() {
        let mut s = Store::open_in_memory().unwrap();
        let id = seed(&mut s, 0);
        let cur = s.get_session(&id).unwrap().unwrap();
        let mut e = edit_of(&cur, 0, 30 * MIN);
        e.intent = "  Review  ".into();
        e.mood = Some(Mood::Focused);
        e.notes_md = "done".into();
        let out = s.update_session(&id, &e).unwrap();
        assert_eq!(
            (out.intent.as_str(), out.mood, out.notes_md.as_str()),
            ("Review", Some(Mood::Focused), "done")
        );
        assert!(s.update_session(&id, &edit_of(&cur, 10, 10)).is_err());
        assert!(s
            .update_session(&id, &edit_of(&cur, 0, MAX_SESSION_MS + 1))
            .is_err());
        assert!(s.update_session("missing", &edit_of(&cur, 0, 10)).is_err());
    }

    #[test]
    fn manual_sessions_and_soft_delete() {
        let mut s = Store::open_in_memory().unwrap();
        let m = s
            .insert_manual_session(&ManualSession {
                kind: SessionKind::Focus,
                intent: "Read".into(),
                category_id: None,
                mood: Some(Mood::Neutral),
                notes_md: String::new(),
                started_at: 0,
                ended_at: 45 * MIN,
            })
            .unwrap();
        assert_eq!((m.planned_sec, m.focus_sec), (45 * 60, 45 * 60));
        assert_eq!(s.count_focus_sessions(0, MIN).unwrap(), 1);
        assert!(s.set_session_deleted(&m.id, true).unwrap());
        assert!(!s.set_session_deleted(&m.id, true).unwrap());
        assert!(s.list_sessions(0, 60 * MIN).unwrap().is_empty());
        assert_eq!(s.count_focus_sessions(0, MIN).unwrap(), 0);
        assert!(s.set_session_deleted(&m.id, false).unwrap());
        assert_eq!(s.list_sessions(0, 60 * MIN).unwrap().len(), 1);
    }
}
