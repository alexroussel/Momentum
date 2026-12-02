use crate::{now_ms, Result, Store};
use momentum_core::timer::{SessionRecord, Timer};
use momentum_core::{new_id, SessionKind};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;

/// A distinct intention from history, for the suggestions dropdown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IntentSuggestion {
    pub intent: String,
    pub category_id: Option<String>,
    pub uses: i64,
    pub last_used_at: i64,
}

/// The most recent focus session (for "Last session: … ↻").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LastSession {
    pub intent: String,
    pub category_id: Option<String>,
    pub planned_sec: i64,
}

/// Inserts a session and its pauses on an open connection or transaction. Ignores an `id`
/// that already exists (returns `false`).
pub(crate) fn insert_record(conn: &rusqlite::Connection, r: &SessionRecord) -> Result<bool> {
    let now = now_ms();
    let inserted = conn.execute(
        "INSERT OR IGNORE INTO session (id, intent, category_id, kind, result, planned_sec,
             started_at, ended_at, focus_sec, pause_sec, overtime_sec, mood, notes_md,
             source_task_ref, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?15)",
        params![
            r.id.to_string(),
            r.intent,
            r.category_id,
            r.kind.as_str(),
            r.result.as_str(),
            r.planned_sec,
            r.started_at,
            r.ended_at,
            r.focus_sec,
            r.pause_sec,
            r.overtime_sec,
            r.mood.map(|m| m.as_str()),
            r.notes_md,
            r.source_task_ref,
            now,
        ],
    )?;
    if inserted > 0 {
        for p in &r.pauses {
            conn.execute(
                "INSERT INTO pause_interval (id, session_id, started_at, ended_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
                params![new_id().to_string(), r.id.to_string(), p.start, p.end, now],
            )?;
        }
    }
    Ok(inserted > 0)
}

impl Store {
    /// Inserts a finished session and its pause intervals atomically. Idempotent on `id`.
    pub fn insert_session(&mut self, r: &SessionRecord) -> Result<()> {
        let tx = self.conn_mut().transaction()?;
        insert_record(&tx, r)?;
        tx.commit()?;
        Ok(())
    }

    /// Number of counted focus sessions (not abandoned) started in `[from, to)`.
    pub fn count_focus_sessions(&self, from: i64, to: i64) -> Result<i64> {
        Ok(self.conn().query_row(
            "SELECT COUNT(*) FROM session
             WHERE deleted_at IS NULL AND kind = 'focus' AND result != 'abandoned'
               AND started_at >= ?1 AND started_at < ?2",
            params![from, to],
            |r| r.get(0),
        )?)
    }

    /// Recent and frequent intentions matching `query` (case-insensitive substring),
    /// optionally restricted to a category. Most recent first, frequency as tie-breaker.
    pub fn intent_suggestions(
        &self,
        query: &str,
        category_id: Option<&str>,
        limit: u32,
    ) -> Result<Vec<IntentSuggestion>> {
        let pattern = format!(
            "%{}%",
            query
                .trim()
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        );
        let mut stmt = self.conn().prepare(
            "SELECT intent,
                    (SELECT s2.category_id FROM session s2
                      WHERE s2.intent = s.intent AND s2.kind = 'focus' AND s2.deleted_at IS NULL
                      ORDER BY s2.started_at DESC LIMIT 1) AS category_id,
                    COUNT(*) AS uses, MAX(started_at) AS last_used
             FROM session s
             WHERE deleted_at IS NULL AND kind = 'focus' AND intent != ''
               AND intent LIKE ?1 ESCAPE '\\'
               AND (?2 IS NULL OR category_id = ?2)
             GROUP BY intent
             ORDER BY last_used DESC, uses DESC
             LIMIT ?3",
        )?;
        let rows = stmt.query_map(params![pattern, category_id, limit], |r| {
            Ok(IntentSuggestion {
                intent: r.get(0)?,
                category_id: r.get(1)?,
                uses: r.get(2)?,
                last_used_at: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn last_focus_session(&self) -> Result<Option<LastSession>> {
        Ok(self
            .conn()
            .query_row(
                "SELECT intent, category_id, planned_sec FROM session
                 WHERE deleted_at IS NULL AND kind = ?1 AND intent != ''
                 ORDER BY started_at DESC LIMIT 1",
                [SessionKind::Focus.as_str()],
                |r| {
                    Ok(LastSession {
                        intent: r.get(0)?,
                        category_id: r.get(1)?,
                        planned_sec: r.get(2)?,
                    })
                },
            )
            .optional()?)
    }

    /// Persists the live timer (singleton row) so it survives restarts.
    pub fn save_timer(&self, timer: &Timer) -> Result<()> {
        let json = serde_json::to_string(timer)?;
        self.conn().execute(
            "INSERT INTO active_timer (id, state_json, updated_at) VALUES (1, ?1, ?2)
             ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json,
                                           updated_at = excluded.updated_at",
            params![json, now_ms()],
        )?;
        Ok(())
    }

    /// Loads the persisted timer. A corrupt row is discarded (returns `None`) rather than
    /// preventing the app from starting.
    pub fn load_timer(&self) -> Result<Option<Timer>> {
        let raw: Option<String> = self
            .conn()
            .query_row(
                "SELECT state_json FROM active_timer WHERE id = 1",
                [],
                |r| r.get(0),
            )
            .optional()?;
        Ok(raw.and_then(|s| serde_json::from_str(&s).ok()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use momentum_core::timer::{Command, StartRequest, TimerConfig};
    use momentum_core::{Mood, SessionResult};

    fn record(intent: &str, cat: Option<&str>, started_at: i64) -> SessionRecord {
        SessionRecord {
            id: new_id(),
            kind: SessionKind::Focus,
            result: SessionResult::FullFocus,
            intent: intent.into(),
            category_id: cat.map(Into::into),
            source_task_ref: None,
            planned_sec: 1500,
            started_at,
            ended_at: started_at + 1_500_000,
            focus_sec: 1500,
            pause_sec: 60,
            overtime_sec: 0,
            mood: Some(Mood::Focused),
            notes_md: "notes".into(),
            pauses: vec![momentum_core::timer::Interval {
                start: started_at + 1000,
                end: Some(started_at + 61_000),
            }],
        }
    }

    #[test]
    fn insert_is_idempotent_and_counts() {
        let mut s = Store::open_in_memory().unwrap();
        let r = record("Write", None, 1_000);
        s.insert_session(&r).unwrap();
        s.insert_session(&r).unwrap();
        assert_eq!(s.count_focus_sessions(0, 10_000).unwrap(), 1);
        assert_eq!(s.count_focus_sessions(2_000, 10_000).unwrap(), 0);
        let pauses: i64 = s
            .conn()
            .query_row("SELECT COUNT(*) FROM pause_interval", [], |r| r.get(0))
            .unwrap();
        assert_eq!(pauses, 1);
    }

    #[test]
    fn suggestions_are_recent_first_and_filterable() {
        let mut s = Store::open_in_memory().unwrap();
        let cat = s.insert_category("Code", "#3B82F6").unwrap().id;
        s.insert_session(&record("Review PR", Some(&cat), 1))
            .unwrap();
        s.insert_session(&record("Write docs", None, 2)).unwrap();
        s.insert_session(&record("Review PR", Some(&cat), 3))
            .unwrap();
        s.insert_session(&record("100% done_", None, 4)).unwrap();

        let all = s.intent_suggestions("", None, 10).unwrap();
        let names: Vec<_> = all.iter().map(|x| x.intent.as_str()).collect();
        assert_eq!(names, ["100% done_", "Review PR", "Write docs"]);
        assert_eq!(all[1].uses, 2);

        let rev = s.intent_suggestions("rev", None, 10).unwrap();
        assert_eq!(rev.len(), 1);
        assert_eq!(rev[0].category_id.as_deref(), Some(cat.as_str()));
        assert_eq!(s.intent_suggestions("", Some(&cat), 10).unwrap().len(), 1);
        assert_eq!(s.intent_suggestions("0%", None, 10).unwrap().len(), 1);
        assert_eq!(s.intent_suggestions("%", None, 10).unwrap().len(), 1);

        assert_eq!(
            s.last_focus_session().unwrap().unwrap().intent,
            "100% done_"
        );
    }

    #[test]
    fn timer_round_trips() {
        let s = Store::open_in_memory().unwrap();
        assert_eq!(s.load_timer().unwrap(), None);
        let mut t = Timer::default();
        t.apply(
            Command::Start(StartRequest {
                kind: SessionKind::Focus,
                intent: "x".into(),
                category_id: None,
                planned_sec: 600,
                source_task_ref: None,
            }),
            1_000,
            &TimerConfig::default(),
        )
        .unwrap();
        s.save_timer(&t).unwrap();
        assert_eq!(s.load_timer().unwrap(), Some(t));
        s.conn()
            .execute("UPDATE active_timer SET state_json = '{bad'", [])
            .unwrap();
        assert_eq!(s.load_timer().unwrap(), None);
    }
}
