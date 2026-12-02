//! Blocker lists (`blocklist_entry`) and paired browser extensions (`extension_pairing`).

use crate::{now_ms, Result, Store, StoreError};
use momentum_core::blocking::{
    normalize_app_pattern, normalize_site_pattern, BlockEntry, BlockKind, BlockList, BlockMode,
};
use momentum_core::new_id;
use rusqlite::{params, OptionalExtension};

/// A browser extension allowed to talk to the app (DESIGN §6.1, ADR-044).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Pairing {
    pub id: String,
    pub browser: String,
    #[cfg_attr(feature = "specta", specta(type = f64))]
    pub created_at: i64,
    #[cfg_attr(feature = "specta", specta(type = Option<f64>))]
    pub last_seen_at: Option<i64>,
}

fn parse<T: serde::de::DeserializeOwned>(s: &str) -> Result<T> {
    serde_json::from_value(serde_json::Value::String(s.to_owned()))
        .map_err(|e| StoreError::Invalid(format!("{s}: {e}")))
}

impl Store {
    pub fn list_block_entries(&self) -> Result<Vec<BlockEntry>> {
        let mut stmt = self.conn().prepare(
            "SELECT id, list, kind, pattern, mode FROM blocklist_entry
             WHERE deleted_at IS NULL ORDER BY created_at, rowid",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
            ))
        })?;
        rows.map(|row| {
            let (id, list, kind, pattern, mode) = row?;
            Ok(BlockEntry {
                id,
                list: parse(&list)?,
                kind: parse(&kind)?,
                pattern,
                mode: parse(&mode)?,
            })
        })
        .collect()
    }

    /// Adds a normalized entry; an identical entry already in the list is returned as is.
    pub fn add_block_entry(
        &self,
        list: BlockList,
        kind: BlockKind,
        pattern: &str,
        mode: BlockMode,
    ) -> Result<BlockEntry> {
        let pattern = match kind {
            BlockKind::Site => normalize_site_pattern(pattern),
            BlockKind::App => normalize_app_pattern(pattern),
        }
        .map_err(|e| StoreError::Invalid(e.to_string()))?;
        if let Some(existing) = self.list_block_entries()?.into_iter().find(|e| {
            e.list == list
                && e.kind == kind
                && e.mode == mode
                && e.pattern.eq_ignore_ascii_case(&pattern)
        }) {
            return Ok(existing);
        }
        let id = new_id().to_string();
        let now = now_ms();
        self.conn().execute(
            "INSERT INTO blocklist_entry (id, list, kind, pattern, mode, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                id,
                list.as_str(),
                kind.as_str(),
                pattern,
                mode.as_str(),
                now
            ],
        )?;
        Ok(BlockEntry {
            id,
            list,
            kind,
            pattern,
            mode,
        })
    }

    pub fn delete_block_entry(&self, id: &str) -> Result<()> {
        let now = now_ms();
        self.conn().execute(
            "UPDATE blocklist_entry SET deleted_at = ?2, updated_at = ?2
             WHERE id = ?1 AND deleted_at IS NULL",
            params![id, now],
        )?;
        Ok(())
    }

    pub fn list_pairings(&self) -> Result<Vec<Pairing>> {
        let mut stmt = self.conn().prepare(
            "SELECT id, browser, created_at, last_seen_at FROM extension_pairing
             ORDER BY created_at",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(Pairing {
                id: r.get(0)?,
                browser: r.get(1)?,
                created_at: r.get(2)?,
                last_seen_at: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn add_pairing(&self, browser: &str, token_hash: &str) -> Result<Pairing> {
        let id = new_id().to_string();
        let now = now_ms();
        let browser: String = browser.trim().chars().take(40).collect();
        self.conn().execute(
            "INSERT INTO extension_pairing (id, browser, token_hash, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![id, browser, token_hash, now],
        )?;
        Ok(Pairing {
            id,
            browser,
            created_at: now,
            last_seen_at: None,
        })
    }

    /// The pairing owning this token hash, marked as seen now.
    pub fn touch_pairing(&self, token_hash: &str) -> Result<Option<Pairing>> {
        let id: Option<String> = self
            .conn()
            .query_row(
                "SELECT id FROM extension_pairing WHERE token_hash = ?1",
                [token_hash],
                |r| r.get(0),
            )
            .optional()?;
        let Some(id) = id else { return Ok(None) };
        self.conn().execute(
            "UPDATE extension_pairing SET last_seen_at = ?2 WHERE id = ?1",
            params![id, now_ms()],
        )?;
        Ok(self.list_pairings()?.into_iter().find(|p| p.id == id))
    }

    pub fn delete_pairing(&self, id: &str) -> Result<()> {
        self.conn()
            .execute("DELETE FROM extension_pairing WHERE id = ?1", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn block_entries_round_trip_normalized_and_deduplicated() {
        let store = Store::open_in_memory().unwrap();
        let a = store
            .add_block_entry(
                BlockList::Focus,
                BlockKind::Site,
                "https://www.YouTube.com/",
                BlockMode::Block,
            )
            .unwrap();
        assert_eq!(a.pattern, "youtube.com");
        let again = store
            .add_block_entry(
                BlockList::Focus,
                BlockKind::Site,
                "youtube.com",
                BlockMode::Block,
            )
            .unwrap();
        assert_eq!(again.id, a.id);
        store
            .add_block_entry(
                BlockList::Break,
                BlockKind::App,
                "Slack.exe",
                BlockMode::Block,
            )
            .unwrap();
        assert!(store
            .add_block_entry(BlockList::Focus, BlockKind::Site, " ", BlockMode::Block)
            .is_err());
        let all = store.list_block_entries().unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[1].pattern, "Slack");
        store.delete_block_entry(&a.id).unwrap();
        assert_eq!(store.list_block_entries().unwrap().len(), 1);
    }

    #[test]
    fn pairings_are_found_by_token_hash() {
        let store = Store::open_in_memory().unwrap();
        let p = store.add_pairing("Firefox", "abc").unwrap();
        assert_eq!(store.touch_pairing("nope").unwrap(), None);
        let seen = store.touch_pairing("abc").unwrap().unwrap();
        assert_eq!(seen.id, p.id);
        assert!(seen.last_seen_at.is_some());
        store.delete_pairing(&p.id).unwrap();
        assert!(store.list_pairings().unwrap().is_empty());
    }
}
