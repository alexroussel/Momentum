//! Minimal translation lookup for strings shown by Rust (notifications, later tray menus).
//! Uses the same `locales/<lang>/*.json` files as the frontend (ADR-012).

use serde_json::Value;
use std::sync::{OnceLock, RwLock};

const EN: &str = include_str!("../../../../locales/en/common.json");
const FR: &str = include_str!("../../../../locales/fr/common.json");

fn catalogs() -> &'static [(&'static str, Value)] {
    static CATALOGS: OnceLock<Vec<(&'static str, Value)>> = OnceLock::new();
    CATALOGS.get_or_init(|| {
        [("en", EN), ("fr", FR)]
            .into_iter()
            .map(|(lang, raw)| (lang, serde_json::from_str(raw).expect("valid locale JSON")))
            .collect()
    })
}

static CURRENT: RwLock<&'static str> = RwLock::new("en");

/// Sets the UI language (already resolved by the frontend); unknown languages fall back to English.
pub fn set_language(lang: &str) {
    let resolved = catalogs()
        .iter()
        .find(|(l, _)| *l == lang)
        .map_or("en", |(l, _)| *l);
    if let Ok(mut cur) = CURRENT.write() {
        *cur = resolved;
    }
}

fn lookup(lang: &str, key: &str) -> Option<String> {
    let (_, root) = catalogs().iter().find(|(l, _)| *l == lang)?;
    key.split('.')
        .try_fold(root, |node, part| node.get(part))
        .and_then(Value::as_str)
        .map(str::to_owned)
}

/// Translates `key`, replacing `{{name}}` placeholders. Returns the key itself if missing.
pub fn t(key: &str, vars: &[(&str, &str)]) -> String {
    let lang = CURRENT.read().map_or("en", |l| *l);
    let mut s = lookup(lang, key)
        .or_else(|| lookup("en", key))
        .unwrap_or_else(|| key.to_owned());
    for (name, value) in vars {
        s = s.replace(&format!("{{{{{name}}}}}"), value);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_with_fallback_and_interpolation() {
        set_language("fr");
        assert_eq!(t("timer.prompt", &[]), "Sur quoi te concentres-tu ?");
        assert_eq!(t("status.schema", &[("version", "3")]), "BD v3");
        assert_eq!(t("missing.key", &[]), "missing.key");
        set_language("xx");
        assert_eq!(t("timer.prompt", &[]), "What are you focusing on?");
    }
}
