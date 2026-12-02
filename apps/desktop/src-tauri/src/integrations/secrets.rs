//! Tokens live in the OS keychain (Windows Credential Manager, macOS Keychain, Secret Service
//! on Linux), never in the database (ADR-048). Smoke tests use a process-local map.

use momentum_core::integrations::Account;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const SERVICE: &str = "app.momentum.desktop";

/// What is stored for an account.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Secret {
    /// API token / key, or the OAuth access token.
    pub token: String,
    pub refresh: Option<String>,
    /// Access token expiry (ms); `None` for tokens that don't expire.
    pub expires_at: Option<i64>,
}

static MEMORY: OnceLock<Mutex<Option<HashMap<String, String>>>> = OnceLock::new();

fn memory() -> &'static Mutex<Option<HashMap<String, String>>> {
    MEMORY.get_or_init(|| Mutex::new(None))
}

/// Keeps secrets in memory only (smoke test, unit tests).
pub fn use_memory_store() {
    if let Ok(mut m) = memory().lock() {
        *m = Some(HashMap::new());
    }
}

fn with_memory<T>(f: impl FnOnce(&mut HashMap<String, String>) -> T) -> Option<T> {
    let mut guard = memory().lock().ok()?;
    guard.as_mut().map(f)
}

pub fn save(account: &Account, secret: &Secret) -> Result<(), String> {
    let json = serde_json::to_string(secret).map_err(|e| e.to_string())?;
    if let Some(()) = with_memory(|m| {
        m.insert(account.keyring_ref.clone(), json.clone());
    }) {
        return Ok(());
    }
    keyring::Entry::new(SERVICE, &account.keyring_ref)
        .and_then(|e| e.set_password(&json))
        .map_err(keychain_error)
}

pub fn load(account: &Account) -> Result<Secret, String> {
    if let Some(found) = with_memory(|m| m.get(&account.keyring_ref).cloned()) {
        return found
            .and_then(|s| serde_json::from_str(&s).ok())
            .ok_or_else(|| "no saved credentials, reconnect the account".into());
    }
    let json = keyring::Entry::new(SERVICE, &account.keyring_ref)
        .and_then(|e| e.get_password())
        .map_err(keychain_error)?;
    serde_json::from_str(&json).map_err(|e| e.to_string())
}

pub fn delete(account: &Account) {
    if with_memory(|m| m.remove(&account.keyring_ref)).is_some() {
        return;
    }
    if let Ok(e) = keyring::Entry::new(SERVICE, &account.keyring_ref) {
        let _ = e.delete_credential();
    }
}

fn keychain_error(e: keyring::Error) -> String {
    match e {
        keyring::Error::NoEntry => "no saved credentials, reconnect the account".into(),
        keyring::Error::NoStorageAccess(_) | keyring::Error::PlatformFailure(_) => {
            format!("the system keychain is not available: {e}")
        }
        other => other.to_string(),
    }
}
