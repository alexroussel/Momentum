//! Integration tables: `calendar_source`, `automation` + `automation_run`, `integration_account`
//! and `window_tracker_rule` (DESIGN §6.3 – §6.7).

use crate::{now_ms, Result, Store, StoreError};
use momentum_core::integrations::{
    truncate_output, Account, AccountKind, Automation, AutomationEvent, AutomationKind,
    AutomationRun, CalendarKind, CalendarSource, TrackerRule,
};
use momentum_core::new_id;
use rusqlite::{params, OptionalExtension, Row};

/// Runs kept in the log (older ones are pruned on insert).
const MAX_RUNS: i64 = 200;

fn enum_from<T: serde::de::DeserializeOwned>(s: &str) -> Result<T> {
    serde_json::from_value(serde_json::Value::String(s.to_owned()))
        .map_err(|e| StoreError::Invalid(format!("{s}: {e}")))
}

/// Raw `calendar_source` columns: id, kind, name, color, url, enabled, write, category.
type CalendarRow = (
    String,
    String,
    String,
    Option<String>,
    String,
    bool,
    bool,
    Option<String>,
);

fn calendar_from(r: &Row<'_>) -> rusqlite::Result<CalendarRow> {
    Ok((
        r.get(0)?,
        r.get(1)?,
        r.get(2)?,
        r.get(3)?,
        r.get(4)?,
        r.get(5)?,
        r.get(6)?,
        r.get(7)?,
    ))
}

impl Store {
    // ---- Calendars ----------------------------------------------------------------------

    pub fn list_calendar_sources(&self) -> Result<Vec<CalendarSource>> {
        let mut stmt = self.conn().prepare(
            "SELECT id, kind, name, color, url_or_account, enabled, write_enabled, category_id
             FROM calendar_source WHERE deleted_at IS NULL ORDER BY created_at, rowid",
        )?;
        let rows = stmt.query_map([], calendar_from)?;
        rows.map(|row| {
            let (id, kind, name, color, url_or_account, enabled, write_enabled, category_id) = row?;
            Ok(CalendarSource {
                id,
                kind: enum_from(&kind)?,
                name,
                color,
                url_or_account,
                enabled,
                write_enabled,
                category_id,
            })
        })
        .collect()
    }

    pub fn add_calendar_source(
        &self,
        kind: CalendarKind,
        name: &str,
        color: Option<&str>,
        url_or_account: &str,
    ) -> Result<CalendarSource> {
        let name = name.trim();
        if name.is_empty() || url_or_account.trim().is_empty() {
            return Err(StoreError::Invalid(
                "a calendar needs a name and an address".into(),
            ));
        }
        if let Some(existing) = self
            .list_calendar_sources()?
            .into_iter()
            .find(|c| c.kind == kind && c.url_or_account == url_or_account)
        {
            return Ok(existing);
        }
        let id = new_id().to_string();
        self.conn().execute(
            "INSERT INTO calendar_source (id, kind, name, color, url_or_account, enabled,
                 write_enabled, category_id, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, NULL, ?6, ?6)",
            params![
                id,
                kind.as_str(),
                name,
                color,
                url_or_account.trim(),
                now_ms()
            ],
        )?;
        Ok(CalendarSource {
            id,
            kind,
            name: name.to_owned(),
            color: color.map(str::to_owned),
            url_or_account: url_or_account.trim().to_owned(),
            enabled: true,
            write_enabled: false,
            category_id: None,
        })
    }

    /// Updates the user-editable fields (name, enabled, writing, category filter).
    pub fn update_calendar_source(&self, source: &CalendarSource) -> Result<()> {
        let changed = self.conn().execute(
            "UPDATE calendar_source SET name = ?2, enabled = ?3, write_enabled = ?4,
                 category_id = ?5, color = ?6, updated_at = ?7
             WHERE id = ?1 AND deleted_at IS NULL",
            params![
                source.id,
                source.name.trim(),
                source.enabled,
                source.write_enabled && source.kind != CalendarKind::Ics,
                source.category_id,
                source.color,
                now_ms()
            ],
        )?;
        if changed == 0 {
            return Err(StoreError::Invalid(format!(
                "unknown calendar {}",
                source.id
            )));
        }
        Ok(())
    }

    pub fn delete_calendar_source(&self, id: &str) -> Result<()> {
        let now = now_ms();
        self.conn().execute(
            "UPDATE calendar_source SET deleted_at = ?2, updated_at = ?2
             WHERE id = ?1 AND deleted_at IS NULL",
            params![id, now],
        )?;
        Ok(())
    }

    /// Calendars of an account (removed together with the account).
    pub fn delete_calendar_sources_of(&self, account_id: &str) -> Result<()> {
        let now = now_ms();
        self.conn().execute(
            "UPDATE calendar_source SET deleted_at = ?2, updated_at = ?2
             WHERE kind != 'ics' AND url_or_account LIKE ?1 || '/%' AND deleted_at IS NULL",
            params![account_id, now],
        )?;
        Ok(())
    }

    // ---- Automations --------------------------------------------------------------------

    pub fn list_automations(&self) -> Result<Vec<Automation>> {
        let mut stmt = self.conn().prepare(
            "SELECT id, event, kind, target, enabled FROM automation
             WHERE deleted_at IS NULL ORDER BY created_at, rowid",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, bool>(4)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (id, event, kind, target, enabled) = row?;
            // Rows for events this version doesn't know are kept but not shown.
            let Some(event) = AutomationEvent::parse(&event) else {
                continue;
            };
            out.push(Automation {
                id,
                event,
                kind: enum_from(&kind)?,
                target,
                enabled,
            });
        }
        Ok(out)
    }

    pub fn add_automation(
        &self,
        event: AutomationEvent,
        kind: AutomationKind,
        target: &str,
    ) -> Result<Automation> {
        let target = target.trim();
        if target.is_empty() {
            return Err(StoreError::Invalid("empty target".into()));
        }
        let id = new_id().to_string();
        let kind_str = match kind {
            AutomationKind::Script => "script",
            AutomationKind::Webhook => "webhook",
        };
        self.conn().execute(
            "INSERT INTO automation (id, event, kind, target, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)",
            params![id, event.as_str(), kind_str, target, now_ms()],
        )?;
        Ok(Automation {
            id,
            event,
            kind,
            target: target.to_owned(),
            enabled: true,
        })
    }

    pub fn set_automation_enabled(&self, id: &str, enabled: bool) -> Result<()> {
        self.conn().execute(
            "UPDATE automation SET enabled = ?2, updated_at = ?3 WHERE id = ?1 AND deleted_at IS NULL",
            params![id, enabled, now_ms()],
        )?;
        Ok(())
    }

    pub fn delete_automation(&self, id: &str) -> Result<()> {
        let now = now_ms();
        self.conn().execute(
            "UPDATE automation SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![id, now],
        )?;
        Ok(())
    }

    /// Logs one execution and keeps only the latest runs.
    pub fn log_automation_run(
        &self,
        automation_id: Option<&str>,
        run: &AutomationRun,
    ) -> Result<()> {
        // The target is kept at the top of the output: the table has no column for it.
        let output = truncate_output(&format!("{}\n{}", run.target, run.output));
        let exit = run.exit_code.unwrap_or(if run.ok { 0 } else { -1 });
        self.conn().execute(
            "INSERT INTO automation_run (id, automation_id, event, started_at, duration_ms, exit_code, output)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                run.id,
                automation_id,
                run.event,
                run.started_at,
                run.duration_ms,
                exit,
                output
            ],
        )?;
        self.conn().execute(
            "DELETE FROM automation_run WHERE id NOT IN
                 (SELECT id FROM automation_run ORDER BY started_at DESC LIMIT ?1)",
            params![MAX_RUNS],
        )?;
        Ok(())
    }

    pub fn list_automation_runs(&self, limit: u32) -> Result<Vec<AutomationRun>> {
        let mut stmt = self.conn().prepare(
            "SELECT id, event, started_at, duration_ms, exit_code, output FROM automation_run
             ORDER BY started_at DESC, rowid DESC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit], |r| {
            let output: String = r.get(5)?;
            let (target, output) = output.split_once('\n').unwrap_or((output.as_str(), ""));
            let exit_code: Option<i32> = r.get(4)?;
            Ok(AutomationRun {
                id: r.get(0)?,
                event: r.get(1)?,
                started_at: r.get(2)?,
                duration_ms: r.get(3)?,
                ok: exit_code.is_some_and(|c| c == 0 || (200..300).contains(&c)),
                exit_code: exit_code.filter(|c| *c >= 0),
                target: target.to_owned(),
                output: output.to_owned(),
            })
        })?;
        rows.collect::<rusqlite::Result<_>>().map_err(Into::into)
    }

    // ---- Accounts -----------------------------------------------------------------------

    pub fn list_accounts(&self) -> Result<Vec<Account>> {
        let mut stmt = self.conn().prepare(
            "SELECT id, kind, label, keyring_ref FROM integration_account
             WHERE deleted_at IS NULL ORDER BY created_at, rowid",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;
        rows.map(|row| {
            let (id, kind, label, keyring_ref) = row?;
            Ok(Account {
                id,
                kind: enum_from(&kind)?,
                label,
                keyring_ref,
            })
        })
        .collect()
    }

    pub fn account(&self, id: &str) -> Result<Option<Account>> {
        Ok(self.list_accounts()?.into_iter().find(|a| a.id == id))
    }

    /// Adds an account, or relabels the existing one with the same kind and label (reconnecting
    /// the same workspace replaces its secret instead of duplicating it).
    pub fn upsert_account(&self, kind: AccountKind, label: &str) -> Result<Account> {
        let label = label.trim();
        let existing: Option<(String, String)> = self
            .conn()
            .query_row(
                "SELECT id, keyring_ref FROM integration_account
                 WHERE kind = ?1 AND label = ?2 AND deleted_at IS NULL",
                params![kind.as_str(), label],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((id, keyring_ref)) = existing {
            return Ok(Account {
                id,
                kind,
                label: label.to_owned(),
                keyring_ref,
            });
        }
        let id = new_id().to_string();
        let keyring_ref = format!("{}:{id}", kind.as_str());
        self.conn().execute(
            "INSERT INTO integration_account (id, kind, label, keyring_ref, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![id, kind.as_str(), label, keyring_ref, now_ms()],
        )?;
        Ok(Account {
            id,
            kind,
            label: label.to_owned(),
            keyring_ref,
        })
    }

    pub fn delete_account(&self, id: &str) -> Result<()> {
        let now = now_ms();
        self.conn().execute(
            "UPDATE integration_account SET deleted_at = ?2, updated_at = ?2
             WHERE id = ?1 AND deleted_at IS NULL",
            params![id, now],
        )?;
        Ok(())
    }

    // ---- Window tracker -----------------------------------------------------------------

    pub fn list_tracker_rules(&self) -> Result<Vec<TrackerRule>> {
        let mut stmt = self.conn().prepare(
            "SELECT id, keyword, category_id, enabled FROM window_tracker_rule
             WHERE deleted_at IS NULL ORDER BY created_at, rowid",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(TrackerRule {
                id: r.get(0)?,
                keyword: r.get(1)?,
                category_id: r.get(2)?,
                enabled: r.get(3)?,
            })
        })?;
        rows.collect::<rusqlite::Result<_>>().map_err(Into::into)
    }

    pub fn add_tracker_rule(
        &self,
        keyword: &str,
        category_id: Option<&str>,
    ) -> Result<TrackerRule> {
        let keyword = keyword.trim();
        if keyword.is_empty() || keyword.chars().count() > 100 {
            return Err(StoreError::Invalid(
                "keyword must be 1–100 characters".into(),
            ));
        }
        if let Some(r) = self
            .list_tracker_rules()?
            .into_iter()
            .find(|r| r.keyword.eq_ignore_ascii_case(keyword))
        {
            return Ok(r);
        }
        let id = new_id().to_string();
        self.conn().execute(
            "INSERT INTO window_tracker_rule (id, keyword, category_id, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, 1, ?4, ?4)",
            params![id, keyword, category_id, now_ms()],
        )?;
        Ok(TrackerRule {
            id,
            keyword: keyword.to_owned(),
            category_id: category_id.map(str::to_owned),
            enabled: true,
        })
    }

    pub fn delete_tracker_rule(&self, id: &str) -> Result<()> {
        let now = now_ms();
        self.conn().execute(
            "UPDATE window_tracker_rule SET deleted_at = ?2, updated_at = ?2
             WHERE id = ?1 AND deleted_at IS NULL",
            params![id, now],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendars_accounts_and_rules() {
        let store = Store::open_in_memory().unwrap();
        let ics = store
            .add_calendar_source(CalendarKind::Ics, "Holidays", None, "https://x.test/a.ics")
            .unwrap();
        // Same address: not duplicated.
        assert_eq!(
            store
                .add_calendar_source(CalendarKind::Ics, "Again", None, "https://x.test/a.ics")
                .unwrap()
                .id,
            ics.id
        );
        let acc = store
            .upsert_account(AccountKind::Google, "me@example.com")
            .unwrap();
        assert_eq!(
            store
                .upsert_account(AccountKind::Google, "me@example.com")
                .unwrap()
                .id,
            acc.id
        );
        let g = store
            .add_calendar_source(
                CalendarKind::Google,
                "Work",
                Some("#4285F4"),
                &format!("{}/primary", acc.id),
            )
            .unwrap();
        assert_eq!(g.account_calendar(), Some((acc.id.as_str(), "primary")));
        let mut edited = g.clone();
        edited.write_enabled = true;
        store.update_calendar_source(&edited).unwrap();
        // ICS calendars are never written to.
        let mut ics_w = ics.clone();
        ics_w.write_enabled = true;
        store.update_calendar_source(&ics_w).unwrap();
        let all = store.list_calendar_sources().unwrap();
        assert!(all.iter().find(|c| c.id == g.id).unwrap().write_enabled);
        assert!(!all.iter().find(|c| c.id == ics.id).unwrap().write_enabled);
        store.delete_calendar_sources_of(&acc.id).unwrap();
        store.delete_account(&acc.id).unwrap();
        assert_eq!(store.list_calendar_sources().unwrap().len(), 1);
        assert!(store.list_accounts().unwrap().is_empty());

        let rule = store.add_tracker_rule(" Figma ", None).unwrap();
        assert_eq!(rule.keyword, "Figma");
        assert_eq!(store.add_tracker_rule("figma", None).unwrap().id, rule.id);
        assert!(store.add_tracker_rule("  ", None).is_err());
        store.delete_tracker_rule(&rule.id).unwrap();
        assert!(store.list_tracker_rules().unwrap().is_empty());
    }

    #[test]
    fn automations_and_their_log() {
        let store = Store::open_in_memory().unwrap();
        let hook = store
            .add_automation(
                AutomationEvent::SessionStart,
                AutomationKind::Webhook,
                "https://hooks.test/x",
            )
            .unwrap();
        store.set_automation_enabled(&hook.id, false).unwrap();
        assert!(!store.list_automations().unwrap()[0].enabled);
        for i in 0..3 {
            store
                .log_automation_run(
                    Some(&hook.id),
                    &AutomationRun {
                        id: new_id().to_string(),
                        event: "session_start".into(),
                        target: "https://hooks.test/x".into(),
                        started_at: i,
                        duration_ms: Some(12),
                        exit_code: Some(if i == 2 { 500 } else { 204 }),
                        ok: i != 2,
                        output: format!("run {i}"),
                    },
                )
                .unwrap();
        }
        let runs = store.list_automation_runs(10).unwrap();
        assert_eq!(runs.len(), 3);
        assert_eq!(runs[0].output, "run 2");
        assert!(!runs[0].ok);
        assert!(runs[1].ok);
        assert_eq!(runs[1].target, "https://hooks.test/x");
        store.delete_automation(&hook.id).unwrap();
        assert!(store.list_automations().unwrap().is_empty());
    }
}
