//! Local WebSocket server for the browser extension (ADR-044).
//!
//! - Listens on `127.0.0.1:47390` only.
//! - Accepts only browser-extension origins (`chrome-extension://`, `moz-extension://`,
//!   `safari-web-extension://`), so a web page cannot talk to it even on the same machine.
//! - Pairing: the user types the code shown in Settings into the extension once; the app answers
//!   with a random token, of which it stores only the SHA-256 hash. Later connections say
//!   `hello` with that token. After 5 wrong codes the code changes.
//!
//! Protocol (JSON text frames):
//! - extension → app: `{type:"hello", token, browser, version}`, `{type:"pair", code, browser,
//!   version}`, `{type:"emergency"}`, `{type:"ping"}`.
//! - app → extension: `{type:"paired", token}`, `{type:"welcome"}`, `{type:"unpaired"}`,
//!   `{type:"pairFailed", reason}`, `{type:"state", policy}`, `{type:"emergency", ok, error?}`,
//!   `{type:"pong"}`.

use super::{ConnectedBrowser, WS_PORT};
use crate::events::BlockerChanged;
use crate::state::AppState;
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_specta::Event;
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;

const MAX_FRAME: usize = 64 * 1024;
const MAX_FAILURES: u32 = 5;
/// No digits/letters that read alike (0/O, 1/I/L).
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

pub struct PairingCode {
    code: String,
    failures: u32,
}

impl PairingCode {
    pub fn new() -> Self {
        let bytes = uuid::Uuid::new_v4().into_bytes();
        let code = bytes[..8]
            .iter()
            .map(|b| CODE_ALPHABET[usize::from(*b) % CODE_ALPHABET.len()] as char)
            .collect();
        Self { code, failures: 0 }
    }

    /// `ABCD-EFGH`.
    pub fn display(&self) -> String {
        format!("{}-{}", &self.code[..4], &self.code[4..])
    }

    /// Compares in constant time; rotates after a success or too many failures.
    fn check(&mut self, typed: &str) -> bool {
        let typed: String = typed
            .chars()
            .filter(char::is_ascii_alphanumeric)
            .map(|c| c.to_ascii_uppercase())
            .collect();
        let ok = typed.len() == self.code.len()
            && typed
                .bytes()
                .zip(self.code.bytes())
                .fold(0u8, |acc, (a, b)| acc | (a ^ b))
                == 0;
        if ok {
            *self = Self::new();
        } else {
            self.failures += 1;
            if self.failures >= MAX_FAILURES {
                *self = Self::new();
            }
        }
        ok
    }
}

impl Default for PairingCode {
    fn default() -> Self {
        Self::new()
    }
}

pub fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Only extension pages may connect (web pages send an `http(s)://` origin).
pub fn origin_allowed(origin: Option<&str>) -> bool {
    origin.is_some_and(|o| {
        [
            "chrome-extension://",
            "moz-extension://",
            "safari-web-extension://",
        ]
        .iter()
        .any(|p| o.starts_with(p))
    })
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ClientMessage {
    Hello {
        token: String,
        #[serde(default)]
        browser: String,
        #[serde(default)]
        version: String,
    },
    Pair {
        code: String,
        #[serde(default)]
        browser: String,
        #[serde(default)]
        version: String,
    },
    Emergency,
    Ping,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ServerMessage<'a> {
    Paired {
        token: &'a str,
    },
    Welcome,
    Unpaired,
    PairFailed {
        reason: &'a str,
    },
    State {
        policy: &'a super::SitePolicy,
    },
    Emergency {
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    Pong,
}

fn text(msg: &ServerMessage) -> Message {
    Message::text(serde_json::to_string(msg).unwrap_or_default())
}

/// Starts the server in the background; failures are reported in the blocker status.
pub fn serve(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::bind(("127.0.0.1", WS_PORT)).await {
            Ok(l) => l,
            Err(e) => {
                log::warn!("blocker: cannot listen on 127.0.0.1:{WS_PORT}: {e}");
                if let Ok(mut err) = app.state::<AppState>().blocker.server_error.lock() {
                    *err = Some(e.to_string());
                }
                return;
            }
        };
        static NEXT_ID: AtomicU64 = AtomicU64::new(1);
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                continue;
            };
            let app = app.clone();
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            tauri::async_runtime::spawn(async move {
                if let Err(e) = handle(&app, id, stream).await {
                    log::debug!("blocker: connection {id} ended: {e}");
                }
                let removed = app
                    .state::<AppState>()
                    .blocker
                    .connected
                    .lock()
                    .ok()
                    .and_then(|mut c| c.remove(&id));
                if removed.is_some() {
                    let _ = BlockerChanged.emit(&app);
                }
            });
        }
    });
}

async fn handle(app: &AppHandle, id: u64, stream: TcpStream) -> Result<(), String> {
    // The error type is the tungstenite callback's, not ours to shrink.
    #[allow(clippy::result_large_err)]
    let check_origin = |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
        let origin = req.headers().get("origin").and_then(|v| v.to_str().ok());
        if origin_allowed(origin) {
            Ok(resp)
        } else {
            let mut refused = ErrorResponse::new(Some("forbidden origin".into()));
            *refused.status_mut() = StatusCode::FORBIDDEN;
            Err(refused)
        }
    };
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_FRAME))
        .max_frame_size(Some(MAX_FRAME));
    let ws = tokio::time::timeout(
        Duration::from_secs(5),
        tokio_tungstenite::accept_hdr_async_with_config(stream, check_origin, Some(config)),
    )
    .await
    .map_err(|_| "handshake timeout".to_owned())?
    .map_err(|e| e.to_string())?;
    let (mut tx, mut rx) = ws.split();
    let state = app.state::<AppState>();

    // 1. Authenticate (hello with a token, or pair with the code) within 10 s.
    let first = tokio::time::timeout(Duration::from_secs(10), rx.next())
        .await
        .map_err(|_| "no hello".to_owned())?
        .ok_or("closed")?
        .map_err(|e| e.to_string())?;
    let msg: ClientMessage = match &first {
        Message::Text(t) => serde_json::from_str(t.as_str()).map_err(|e| e.to_string())?,
        _ => return Err("expected a text frame".into()),
    };
    let client = match msg {
        ClientMessage::Hello {
            token,
            browser,
            version,
        } => {
            let pairing = state
                .store
                .lock()
                .map_err(|e| e.to_string())?
                .touch_pairing(&hash_token(&token))
                .map_err(|e| e.to_string())?;
            let Some(pairing) = pairing else {
                tx.send(text(&ServerMessage::Unpaired))
                    .await
                    .map_err(|e| e.to_string())?;
                return Ok(());
            };
            tx.send(text(&ServerMessage::Welcome))
                .await
                .map_err(|e| e.to_string())?;
            ConnectedBrowser {
                pairing_id: pairing.id,
                browser: if browser.is_empty() {
                    pairing.browser
                } else {
                    browser
                },
                version,
            }
        }
        ClientMessage::Pair {
            code,
            browser,
            version,
        } => {
            let ok = state
                .blocker
                .pairing
                .lock()
                .map(|mut p| p.check(&code))
                .unwrap_or(false);
            if !ok {
                let _ = BlockerChanged.emit(app); // the code may have rotated
                tx.send(text(&ServerMessage::PairFailed {
                    reason: "wrong code",
                }))
                .await
                .map_err(|e| e.to_string())?;
                return Ok(());
            }
            let token = format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            );
            let browser: String = if browser.trim().is_empty() {
                "Browser".into()
            } else {
                browser.trim().chars().take(40).collect()
            };
            let pairing = state
                .store
                .lock()
                .map_err(|e| e.to_string())?
                .add_pairing(&browser, &hash_token(&token))
                .map_err(|e| e.to_string())?;
            tx.send(text(&ServerMessage::Paired { token: &token }))
                .await
                .map_err(|e| e.to_string())?;
            log::info!("blocker: paired {browser}");
            ConnectedBrowser {
                pairing_id: pairing.id,
                browser,
                version,
            }
        }
        _ => return Err("expected hello or pair".into()),
    };
    let pairing_id = client.pairing_id.clone();
    if let Ok(mut c) = state.blocker.connected.lock() {
        c.insert(id, client);
    }
    let _ = BlockerChanged.emit(app);

    // 2. Push the policy now and on every change; answer requests.
    let mut policy_rx = state.blocker.subscribe();
    let initial = policy_rx.borrow_and_update().clone();
    tx.send(text(&ServerMessage::State { policy: &initial }))
        .await
        .map_err(|e| e.to_string())?;
    let mut revoked_check = tokio::time::interval(Duration::from_secs(5));
    loop {
        tokio::select! {
            changed = policy_rx.changed() => {
                if changed.is_err() {
                    return Ok(());
                }
                let policy = policy_rx.borrow_and_update().clone();
                tx.send(text(&ServerMessage::State { policy: &policy }))
                    .await
                    .map_err(|e| e.to_string())?;
            }
            incoming = rx.next() => {
                let Some(frame) = incoming else { return Ok(()) };
                let frame = frame.map_err(|e| e.to_string())?;
                let Message::Text(t) = frame else {
                    if frame.is_close() {
                        return Ok(());
                    }
                    continue;
                };
                match serde_json::from_str::<ClientMessage>(t.as_str()) {
                    Ok(ClientMessage::Ping) => {
                        tx.send(text(&ServerMessage::Pong)).await.map_err(|e| e.to_string())?;
                    }
                    Ok(ClientMessage::Emergency) => {
                        let reply = match super::grant_emergency(app) {
                            Ok(_) => ServerMessage::Emergency { ok: true, error: None },
                            Err(e) => ServerMessage::Emergency { ok: false, error: Some(e) },
                        };
                        tx.send(text(&reply)).await.map_err(|e| e.to_string())?;
                    }
                    Ok(_) | Err(_) => {}
                }
            }
            _ = revoked_check.tick() => {
                // Removing a browser in Settings disconnects it.
                let still_paired = state
                    .store
                    .lock()
                    .ok()
                    .and_then(|s| s.list_pairings().ok())
                    .is_some_and(|p| p.iter().any(|p| p.id == pairing_id));
                if !still_paired {
                    let _ = tx.send(text(&ServerMessage::Unpaired)).await;
                    return Ok(());
                }
            }
        }
    }
}

/// A new code (Settings "New code").
pub fn rotate_code(app: &AppHandle) {
    if let Ok(mut p) = app.state::<AppState>().blocker.pairing.lock() {
        *p = PairingCode::new();
    }
    let _ = BlockerChanged.emit(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairing_code_checks_and_rotates() {
        let mut p = PairingCode::new();
        let shown = p.display();
        assert_eq!(shown.len(), 9);
        assert!(!p.check("WRONG-CODE"));
        let lower = shown.to_lowercase();
        assert!(p.check(&lower), "typed in lowercase with the dash");
        assert_ne!(p.display(), shown, "a used code is replaced");
    }

    #[test]
    fn too_many_failures_rotate_the_code() {
        let mut p = PairingCode::new();
        let shown = p.display();
        for _ in 0..MAX_FAILURES {
            assert!(!p.check("AAAA-AAAA") || shown == "AAAA-AAAA");
        }
        assert!(!p.check(&shown));
    }

    #[test]
    fn only_extension_origins_are_accepted() {
        assert!(origin_allowed(Some("chrome-extension://abcdef")));
        assert!(origin_allowed(Some("moz-extension://1234")));
        assert!(!origin_allowed(Some("https://evil.example")));
        assert!(!origin_allowed(Some("null")));
        assert!(!origin_allowed(None));
    }

    #[test]
    fn tokens_are_stored_hashed() {
        assert_eq!(hash_token("abc").len(), 64);
        assert_ne!(hash_token("abc"), hash_token("abd"));
    }
}
