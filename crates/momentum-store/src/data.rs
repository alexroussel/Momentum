//! Data portability: export/import (Session-compatible CSV/JSON), full-text search, backups.

use crate::{now_ms, Result, Store, StoreError};
use momentum_core::interchange::{
    export_type, format_timestamp, ExportCategory, ExportPause, ExportSession, ImportedSession,
};
use momentum_core::timer::{Interval, SessionRecord};
use momentum_core::{is_hex_color, new_id, CATEGORY_PALETTE};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::str::FromStr;
use uuid::Uuid;

/// What an import did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub imported: u32,
    /// Sessions already present (same id, or same start/end/kind/intention).
    pub duplicates: u32,
    pub categories_created: u32,
}

impl Store {
    /// All live sessions (optionally only those started in `[from, to)`), oldest first, in the
    /// export format.
    pub fn export_sessions(
        &self,
        from: Option<i64>,
        to: Option<i64>,
    ) -> Result<Vec<ExportSession>> {
        let mut pauses: HashMap<String, Vec<ExportPause>> = HashMap::new();
        let mut stmt = self.conn().prepare(
            "SELECT session_id, started_at, ended_at FROM pause_interval
             WHERE deleted_at IS NULL AND ended_at IS NOT NULL ORDER BY started_at",
        )?;
        for row in stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })? {
            let (id, a, b) = row?;
            pauses.entry(id).or_default().push(ExportPause {
                start_date: format_timestamp(a),
                end_date: format_timestamp(b),
            });
        }

        let mut stmt = self.conn().prepare(
            "SELECT s.id, s.intent, s.kind, s.result, s.planned_sec, s.started_at,
                    COALESCE(s.ended_at, s.started_at), s.focus_sec, s.pause_sec, s.mood, s.notes_md,
                    c.id, c.title, c.status, c.hex_color
             FROM session s LEFT JOIN category c ON c.id = s.category_id
             WHERE s.deleted_at IS NULL
               AND (?1 IS NULL OR s.started_at >= ?1) AND (?2 IS NULL OR s.started_at < ?2)
             ORDER BY s.started_at, s.id",
        )?;
        let rows = stmt.query_map(params![from, to], |r| {
            let id: String = r.get(0)?;
            let kind_s: String = r.get(2)?;
            let result_s: Option<String> = r.get(3)?;
            let kind = momentum_core::SessionKind::from_str(&kind_s)
                .unwrap_or(momentum_core::SessionKind::Focus);
            let result = result_s
                .as_deref()
                .and_then(|s| momentum_core::SessionResult::from_str(s).ok());
            let category = match r.get::<_, Option<String>>(11)? {
                Some(cid) => Some(ExportCategory {
                    id: cid,
                    title: r.get(12)?,
                    status: r.get(13)?,
                    color: r.get(14)?,
                }),
                None => None,
            };
            Ok(ExportSession {
                pauses: Vec::new(),
                title: r.get(1)?,
                category,
                kind_type: export_type(kind, result).to_owned(),
                duration: r.get(7)?,
                pause_duration: r.get(8)?,
                start_date: format_timestamp(r.get(5)?),
                end_date: format_timestamp(r.get(6)?),
                notes: r.get(10)?,
                mood: r.get(9)?,
                planned_duration: r.get(4)?,
                kind: kind_s,
                result: result_s,
                id,
            })
        })?;
        let mut out = Vec::new();
        for row in rows {
            let mut s = row?;
            s.pauses = pauses.remove(&s.id).unwrap_or_default();
            out.push(s);
        }
        Ok(out)
    }

    /// Imports sessions, creating missing categories (matched by id, then by title). Rows that
    /// already exist are counted as duplicates and left untouched. All or nothing.
    pub fn import_sessions(&mut self, sessions: &[ImportedSession]) -> Result<ImportSummary> {
        let mut summary = ImportSummary::default();
        let mut categories = self.category_index()?;
        let mut used_colors: Vec<String> = categories.values().map(|(_, c)| c.clone()).collect();
        let tx = self.conn_mut().transaction()?;

        for s in sessions {
            let category_id = match &s.category {
                None => None,
                Some(cat) => {
                    let by_id = cat.id.as_deref().and_then(|id| {
                        categories
                            .values()
                            .find(|(cid, _)| cid == id)
                            .map(|(cid, _)| cid.clone())
                    });
                    let key = cat.title.to_lowercase();
                    match by_id.or_else(|| categories.get(&key).map(|(id, _)| id.clone())) {
                        Some(id) => Some(id),
                        None => {
                            let color = cat
                                .color
                                .clone()
                                .filter(|c| is_hex_color(c))
                                .unwrap_or_else(|| next_color(&used_colors));
                            let id = cat
                                .id
                                .clone()
                                .filter(|id| Uuid::parse_str(id).is_ok())
                                .unwrap_or_else(|| new_id().to_string());
                            let now = now_ms();
                            let position: i64 = tx.query_row(
                                "SELECT COALESCE(MAX(position) + 1, 0) FROM category",
                                [],
                                |r| r.get(0),
                            )?;
                            tx.execute(
                                "INSERT INTO category (id, title, hex_color, status, position, created_at, updated_at)
                                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                                params![
                                    id,
                                    cat.title,
                                    color,
                                    if cat.archived { "archived" } else { "active" },
                                    position,
                                    now
                                ],
                            )?;
                            used_colors.push(color.clone());
                            categories.insert(key, (id.clone(), color));
                            summary.categories_created += 1;
                            Some(id)
                        }
                    }
                }
            };

            let parsed_id = s.id.as_deref().and_then(|id| Uuid::parse_str(id).ok());
            let duplicate = match parsed_id {
                Some(id) => tx
                    .query_row(
                        "SELECT 1 FROM session WHERE id = ?1",
                        [id.to_string()],
                        |_| Ok(()),
                    )
                    .optional()?
                    .is_some(),
                None => tx
                    .query_row(
                        "SELECT 1 FROM session WHERE deleted_at IS NULL AND started_at = ?1
                           AND ended_at = ?2 AND kind = ?3 AND intent = ?4",
                        params![s.started_at, s.ended_at, s.kind.as_str(), s.intent],
                        |_| Ok(()),
                    )
                    .optional()?
                    .is_some(),
            };
            if duplicate {
                summary.duplicates += 1;
                continue;
            }

            let record = SessionRecord {
                id: parsed_id.unwrap_or_else(new_id),
                kind: s.kind,
                result: s.result,
                intent: s.intent.clone(),
                category_id,
                source_task_ref: None,
                planned_sec: s.planned_sec,
                started_at: s.started_at,
                ended_at: s.ended_at,
                focus_sec: s.focus_sec,
                pause_sec: s.pause_sec,
                overtime_sec: (s.focus_sec - s.planned_sec).max(0),
                mood: s.mood,
                notes_md: s.notes_md.clone(),
                pauses: s
                    .pauses
                    .iter()
                    .map(|&(a, b)| Interval {
                        start: a,
                        end: Some(b),
                    })
                    .collect(),
            };
            crate::sessions::insert_record(&tx, &record)?;
            summary.imported += 1;
        }
        tx.commit()?;
        Ok(summary)
    }

    /// Lowercased title → (id, color) of every non-deleted category.
    fn category_index(&self) -> Result<HashMap<String, (String, String)>> {
        let mut stmt = self
            .conn()
            .prepare("SELECT id, title, hex_color FROM category WHERE deleted_at IS NULL")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(1)?.to_lowercase(),
                (r.get(0)?, r.get(2)?),
            ))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Ids of live sessions whose intention or notes match every word of `query` (prefix
    /// match, diacritics-insensitive as far as FTS5's default tokenizer goes), best first.
    pub fn search_session_ids(&self, query: &str, limit: u32) -> Result<Vec<String>> {
        let terms: Vec<String> = query
            .split_whitespace()
            .map(|t| t.replace('"', ""))
            .filter(|t| !t.is_empty())
            .map(|t| format!("\"{t}\"*"))
            .collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let mut stmt = self.conn().prepare(
            "SELECT s.id FROM session_fts f JOIN session s ON s.rowid = f.rowid
             WHERE session_fts MATCH ?1 AND s.deleted_at IS NULL
             ORDER BY bm25(session_fts), s.started_at DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![terms.join(" "), limit], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Writes a consistent, compacted copy of the database to `path` (must not exist).
    pub fn backup_to(&self, path: &Path) -> Result<()> {
        let target = path
            .to_str()
            .ok_or_else(|| StoreError::Invalid("backup path is not valid UTF-8".into()))?;
        self.conn().execute("VACUUM INTO ?1", [target])?;
        Ok(())
    }

    /// Replaces the whole database with the content of a backup file, then applies any newer
    /// migrations. The backup is validated (readable, has a session table) before anything is
    /// overwritten.
    pub fn restore_from(&mut self, path: &Path) -> Result<()> {
        let src = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let ok: bool = src
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'session'",
                [],
                |r| r.get::<_, i64>(0),
            )
            .map(|n| n == 1)
            .unwrap_or(false);
        if !ok {
            return Err(StoreError::Invalid(
                "this file is not a Momentum backup".into(),
            ));
        }
        {
            let backup = rusqlite::backup::Backup::new(&src, self.conn_mut())?;
            backup.run_to_completion(256, std::time::Duration::from_millis(0), None)?;
        }
        crate::migrations::migrations().to_latest(self.conn_mut())?;
        Ok(())
    }
}

fn next_color(used: &[String]) -> String {
    CATEGORY_PALETTE
        .iter()
        .map(|(_, hex)| (*hex).to_owned())
        .find(|hex| !used.iter().any(|u| u.eq_ignore_ascii_case(hex)))
        .unwrap_or_else(|| {
            CATEGORY_PALETTE[used.len() % CATEGORY_PALETTE.len()]
                .1
                .to_owned()
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use momentum_core::interchange::{parse_import, to_csv, to_json};
    use momentum_core::{Mood, SessionKind, SessionResult};

    fn seed(s: &mut Store) {
        let cat = s.insert_category("Writing", "#14B8A6").unwrap();
        s.insert_session(&SessionRecord {
            id: new_id(),
            kind: SessionKind::Focus,
            result: SessionResult::FullFocus,
            intent: "Draft the release notes".into(),
            category_id: Some(cat.id),
            source_task_ref: None,
            planned_sec: 1500,
            started_at: 1_700_000_000_000,
            ended_at: 1_700_001_600_000,
            focus_sec: 1500,
            pause_sec: 100,
            overtime_sec: 0,
            mood: Some(Mood::Focused),
            notes_md: "Kept the changelog short".into(),
            pauses: vec![Interval {
                start: 1_700_000_100_000,
                end: Some(1_700_000_200_000),
            }],
        })
        .unwrap();
    }

    #[test]
    fn export_then_import_into_a_fresh_database() {
        let mut a = Store::open_in_memory().unwrap();
        seed(&mut a);
        let exported = a.export_sessions(None, None).unwrap();
        assert_eq!(exported.len(), 1);
        assert_eq!(exported[0].pauses.len(), 1);

        for content in [to_json(&exported).unwrap(), to_csv(&exported).unwrap()] {
            let mut b = Store::open_in_memory().unwrap();
            let (rows, issues) = parse_import(&content).unwrap();
            assert!(issues.is_empty());
            let summary = b.import_sessions(&rows).unwrap();
            assert_eq!(
                summary,
                ImportSummary {
                    imported: 1,
                    duplicates: 0,
                    categories_created: 1
                }
            );
            // Importing the same file twice doesn't duplicate anything.
            let again = b.import_sessions(&rows).unwrap();
            assert_eq!(
                (again.imported, again.duplicates, again.categories_created),
                (0, 1, 0)
            );
            let back = b.export_sessions(None, None).unwrap();
            assert_eq!(back, exported);
        }
    }

    #[test]
    fn import_matches_categories_by_title_and_dedupes_without_ids() {
        let mut s = Store::open_in_memory().unwrap();
        let csv = "title,category,type,start,end\n\
                   Read,focus,fullFocus,2026-01-05T09:00:00Z,2026-01-05T09:25:00Z\n\
                   Read,focus,fullFocus,2026-01-05T09:00:00Z,2026-01-05T09:25:00Z\n\
                   Code,New one,partialFocus,2026-01-05T10:00:00Z,2026-01-05T10:20:00Z\n";
        let (rows, _) = parse_import(csv).unwrap();
        let summary = s.import_sessions(&rows).unwrap();
        // "focus" matches the default "Focus" category; "New one" is created.
        assert_eq!(
            summary,
            ImportSummary {
                imported: 2,
                duplicates: 1,
                categories_created: 1
            }
        );
        assert_eq!(s.list_categories().unwrap().len(), 2);
    }

    #[test]
    fn full_text_search() {
        let mut s = Store::open_in_memory().unwrap();
        seed(&mut s);
        let id = s.export_sessions(None, None).unwrap()[0].id.clone();
        assert_eq!(
            s.search_session_ids("release", 10).unwrap(),
            std::slice::from_ref(&id)
        );
        assert_eq!(
            s.search_session_ids("chang", 10).unwrap(),
            std::slice::from_ref(&id)
        ); // notes, prefix
        assert_eq!(
            s.search_session_ids("release \"short", 10).unwrap(),
            std::slice::from_ref(&id)
        );
        assert!(s
            .search_session_ids("release missing", 10)
            .unwrap()
            .is_empty());
        assert!(s.search_session_ids("   ", 10).unwrap().is_empty());
        s.set_session_deleted(&id, true).unwrap();
        assert!(s.search_session_ids("release", 10).unwrap().is_empty());
    }

    #[test]
    fn backup_and_restore() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("backup.sqlite3");
        let mut s = Store::open(&dir.path().join("live.sqlite3")).unwrap();
        seed(&mut s);
        s.backup_to(&path).unwrap();
        let id = s.export_sessions(None, None).unwrap()[0].id.clone();
        s.set_session_deleted(&id, true).unwrap();
        assert!(s.export_sessions(None, None).unwrap().is_empty());
        s.restore_from(&path).unwrap();
        assert_eq!(s.export_sessions(None, None).unwrap().len(), 1);

        std::fs::write(dir.path().join("junk.sqlite3"), b"not a database").unwrap();
        assert!(s.restore_from(&dir.path().join("junk.sqlite3")).is_err());
        assert_eq!(s.export_sessions(None, None).unwrap().len(), 1);
    }
}
