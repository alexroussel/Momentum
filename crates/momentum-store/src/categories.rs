use crate::{now_ms, Result, Store, StoreError};
use momentum_core::{is_hex_color, new_id, CategoryStatus};
use rusqlite::params;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Category {
    pub id: String,
    pub title: String,
    pub hex_color: String,
    pub status: CategoryStatus,
    pub position: i64,
}

impl Store {
    pub fn count_categories(&self) -> Result<i64> {
        Ok(self.conn().query_row(
            "SELECT COUNT(*) FROM category WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )?)
    }

    pub fn list_categories(&self) -> Result<Vec<Category>> {
        let mut stmt = self.conn().prepare(
            "SELECT id, title, hex_color, status, position FROM category
             WHERE deleted_at IS NULL ORDER BY position, created_at",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
            ))
        })?;
        rows.map(|row| {
            let (id, title, hex_color, status, position) = row?;
            let status = status
                .parse()
                .map_err(|e| StoreError::Invalid(format!("{e}")))?;
            Ok(Category {
                id,
                title,
                hex_color,
                status,
                position,
            })
        })
        .collect()
    }

    pub fn insert_category(&self, title: &str, hex_color: &str) -> Result<Category> {
        let title = title.trim();
        if title.is_empty() {
            return Err(StoreError::Invalid("category title is empty".into()));
        }
        if !is_hex_color(hex_color) {
            return Err(StoreError::Invalid(format!("invalid color {hex_color}")));
        }
        let id = new_id().to_string();
        let now = now_ms();
        let position: i64 = self.conn().query_row(
            "SELECT COALESCE(MAX(position) + 1, 0) FROM category",
            [],
            |r| r.get(0),
        )?;
        self.conn().execute(
            "INSERT INTO category (id, title, hex_color, status, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, 'active', ?4, ?5, ?5)",
            params![id, title, hex_color, position, now],
        )?;
        Ok(Category {
            id,
            title: title.to_owned(),
            hex_color: hex_color.to_owned(),
            status: CategoryStatus::Active,
            position,
        })
    }
}

impl Store {
    pub fn update_category(&self, id: &str, title: &str, hex_color: &str) -> Result<()> {
        let title = title.trim();
        if title.is_empty() {
            return Err(StoreError::Invalid("category title is empty".into()));
        }
        if !is_hex_color(hex_color) {
            return Err(StoreError::Invalid(format!("invalid color {hex_color}")));
        }
        self.touch_category(
            "UPDATE category SET title = ?2, hex_color = ?3, updated_at = ?4
             WHERE id = ?1 AND deleted_at IS NULL",
            params![id, title, hex_color, now_ms()],
        )
    }

    pub fn set_category_archived(&self, id: &str, archived: bool) -> Result<()> {
        let status = if archived {
            CategoryStatus::Archived
        } else {
            CategoryStatus::Active
        };
        self.touch_category(
            "UPDATE category SET status = ?2, updated_at = ?3 WHERE id = ?1 AND deleted_at IS NULL",
            params![id, status.as_str(), now_ms()],
        )
    }

    /// Soft delete. Sessions keep their `category_id` (shown as "deleted category").
    /// The last remaining active category cannot be deleted.
    pub fn delete_category(&self, id: &str) -> Result<()> {
        let active: i64 = self.conn().query_row(
            "SELECT COUNT(*) FROM category WHERE deleted_at IS NULL AND status = 'active' AND id != ?1",
            [id],
            |r| r.get(0),
        )?;
        if active == 0 {
            return Err(StoreError::Invalid(
                "cannot delete the last category".into(),
            ));
        }
        let now = now_ms();
        self.touch_category(
            "UPDATE category SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![id, now],
        )
    }

    /// Sets positions from the given order; ids not listed keep their relative order after.
    pub fn reorder_categories(&mut self, ordered_ids: &[String]) -> Result<()> {
        let now = now_ms();
        let tx = self.conn_mut().transaction()?;
        for (pos, id) in ordered_ids.iter().enumerate() {
            tx.execute(
                "UPDATE category SET position = ?2, updated_at = ?3 WHERE id = ?1",
                params![id, i64::try_from(pos).unwrap_or(i64::MAX), now],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    fn touch_category(&self, sql: &str, p: impl rusqlite::Params) -> Result<()> {
        match self.conn().execute(sql, p)? {
            0 => Err(StoreError::Invalid("unknown category".into())),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn insert_validates_input_and_orders_by_position() {
        let store = Store::open_in_memory().unwrap();
        assert!(store.insert_category("  ", "#112233").is_err());
        assert!(store.insert_category("Code", "red").is_err());
        store.insert_category("Code", "#3B82F6").unwrap();
        let titles: Vec<_> = store
            .list_categories()
            .unwrap()
            .into_iter()
            .map(|c| c.title)
            .collect();
        assert_eq!(titles, ["Focus", "Code"]);
    }

    #[test]
    fn update_archive_delete_reorder() {
        let mut store = Store::open_in_memory().unwrap();
        let focus = store.list_categories().unwrap()[0].id.clone();
        let code = store.insert_category("Code", "#3B82F6").unwrap().id;

        store.update_category(&code, "Coding", "#22C55E").unwrap();
        assert!(store.update_category("nope", "x", "#000000").is_err());
        store.set_category_archived(&code, true).unwrap();
        let cats = store.list_categories().unwrap();
        assert_eq!(cats[1].title, "Coding");
        assert_eq!(cats[1].status, CategoryStatus::Archived);

        // Focus is the only active category left: it can't be deleted.
        assert!(store.delete_category(&focus).is_err());
        store.set_category_archived(&code, false).unwrap();
        store
            .reorder_categories(&[code.clone(), focus.clone()])
            .unwrap();
        assert_eq!(store.list_categories().unwrap()[0].id, code);
        store.delete_category(&focus).unwrap();
        assert_eq!(store.list_categories().unwrap().len(), 1);
    }
}
