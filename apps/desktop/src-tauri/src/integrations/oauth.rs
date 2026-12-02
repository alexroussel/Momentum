//! OAuth 2.0 for native apps (RFC 8252): authorization code + PKCE, redirect to a one-shot
//! loopback server, tokens kept in the keychain and refreshed when they expire (ADR-048).

use super::http::{self, agent, encode, HttpError};
use super::secrets::Secret;
use crate::engine::now_ms;
use base64_url::encode as b64url;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

/// How long the browser sign-in may take.
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    Google,
    Microsoft,
}

impl Provider {
    fn auth_url(self) -> &'static str {
        match self {
            Self::Google => "https://accounts.google.com/o/oauth2/v2/auth",
            Self::Microsoft => "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
        }
    }

    fn token_url(self) -> &'static str {
        match self {
            Self::Google => "https://oauth2.googleapis.com/token",
            Self::Microsoft => "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        }
    }

    fn scopes(self) -> &'static str {
        match self {
            // Read calendars, create events for finished sessions, and the account e-mail.
            Self::Google => {
                "openid email https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events"
            }
            Self::Microsoft => "offline_access User.Read Calendars.ReadWrite",
        }
    }

    /// Google wants the loopback IP; Microsoft only accepts `localhost` for public clients.
    fn redirect(self, port: u16) -> String {
        match self {
            Self::Google => format!("http://127.0.0.1:{port}"),
            Self::Microsoft => format!("http://localhost:{port}"),
        }
    }
}

pub struct Client {
    pub provider: Provider,
    pub id: String,
    pub secret: Option<String>,
}

/// Opens the browser, waits for the redirect and exchanges the code. Blocking.
pub fn authorize(
    client: &Client,
    open: impl FnOnce(&str) -> Result<(), String>,
) -> Result<Secret, String> {
    if client.id.trim().is_empty() {
        return Err("set the OAuth client ID first".into());
    }
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = client.provider.redirect(port);
    let verifier = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let challenge = b64url(&Sha256::digest(verifier.as_bytes()));
    let state = uuid::Uuid::new_v4().simple().to_string();
    let mut params = vec![
        ("response_type", "code"),
        ("client_id", client.id.trim()),
        ("redirect_uri", redirect.as_str()),
        ("scope", client.provider.scopes()),
        ("code_challenge", challenge.as_str()),
        ("code_challenge_method", "S256"),
        ("state", state.as_str()),
    ];
    match client.provider {
        Provider::Google => params.extend([("access_type", "offline"), ("prompt", "consent")]),
        Provider::Microsoft => params.push(("prompt", "select_account")),
    }
    let url = format!("{}?{}", client.provider.auth_url(), http::query(&params));
    open(&url)?;

    let code = wait_for_code(&listener, &state)?;
    let mut form = vec![
        ("grant_type", "authorization_code".to_owned()),
        ("code", code),
        ("redirect_uri", redirect),
        ("client_id", client.id.trim().to_owned()),
        ("code_verifier", verifier),
    ];
    if let Some(secret) = client.secret.as_ref().filter(|s| !s.trim().is_empty()) {
        form.push(("client_secret", secret.trim().to_owned()));
    }
    token_request(client.provider, &form, None)
}

/// A fresh access token, refreshing (and returning the updated secret) when it expired.
pub fn ensure_fresh(client: &Client, secret: &Secret) -> Result<Option<Secret>, String> {
    let expired = secret.expires_at.is_some_and(|t| t - 60_000 < now_ms());
    if !expired {
        return Ok(None);
    }
    let Some(refresh) = secret.refresh.clone() else {
        return Err("the sign-in expired, reconnect the account".into());
    };
    let mut form = vec![
        ("grant_type", "refresh_token".to_owned()),
        ("refresh_token", refresh.clone()),
        ("client_id", client.id.trim().to_owned()),
    ];
    if let Some(s) = client.secret.as_ref().filter(|s| !s.trim().is_empty()) {
        form.push(("client_secret", s.trim().to_owned()));
    }
    token_request(client.provider, &form, Some(refresh)).map(Some)
}

fn token_request(
    provider: Provider,
    form: &[(&str, String)],
    previous_refresh: Option<String>,
) -> Result<Secret, String> {
    let body = form
        .iter()
        .map(|(k, v)| format!("{k}={}", encode(v)))
        .collect::<Vec<_>>()
        .join("&");
    let resp = agent()
        .post(provider.token_url())
        .header("Content-Type", "application/x-www-form-urlencoded")
        .send(body.as_bytes())
        .map_err(|e| HttpError::from(e).to_string())?;
    let json = match http::read(resp) {
        Ok(v) => v,
        Err(HttpError::Status(400, _) | HttpError::Unauthorized(_)) => {
            return Err("the sign-in was refused or expired, reconnect the account".into())
        }
        Err(e) => return Err(e.to_string()),
    };
    secret_from(&json, previous_refresh)
}

fn secret_from(json: &Value, previous_refresh: Option<String>) -> Result<Secret, String> {
    let token = json["access_token"]
        .as_str()
        .ok_or("no access token in the answer")?
        .to_owned();
    let expires_in = json["expires_in"].as_i64().unwrap_or(3600);
    Ok(Secret {
        token,
        refresh: json["refresh_token"]
            .as_str()
            .map(str::to_owned)
            .or(previous_refresh),
        expires_at: Some(now_ms() + expires_in * 1000),
    })
}

/// Serves the loopback redirect until the matching `state` arrives (or the user gives up).
fn wait_for_code(listener: &TcpListener, state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + SIGN_IN_TIMEOUT;
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(result) = handle_redirect(stream, state) {
                    return result;
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("the sign-in timed out".into())
}

/// `None` for unrelated requests (favicon…), `Some` once the redirect is handled.
fn handle_redirect(mut stream: TcpStream, state: &str) -> Option<Result<String, String>> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut line = String::new();
    let _ = BufReader::new(std::io::Read::take(&stream, 8 * 1024)).read_line(&mut line);
    let target = line.split_whitespace().nth(1).unwrap_or("/");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != "/" {
        let _ = stream
            .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return None;
    }
    let params: Vec<(String, String)> = query
        .split('&')
        .filter_map(|p| p.split_once('='))
        .map(|(k, v)| (http::decode(k), http::decode(v)))
        .collect();
    let get = |k: &str| params.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
    let result = if get("state").as_deref() != Some(state) {
        Err("the sign-in answer did not match, try again".to_owned())
    } else if let Some(code) = get("code") {
        Ok(code)
    } else {
        Err(get("error_description")
            .or_else(|| get("error"))
            .unwrap_or_else(|| "the sign-in was cancelled".into()))
    };
    let (title, text) = match &result {
        Ok(_) => (
            "Momentum is connected",
            "You can close this tab and go back to Momentum.",
        ),
        Err(_) => ("Sign-in failed", "Go back to Momentum for details."),
    };
    let html = format!(
        "<!doctype html><meta charset=utf-8><title>{title}</title>\
         <body style=\"font:16px system-ui;display:grid;place-items:center;height:90vh;\
         background:#1e1e20;color:#f2f2f3\"><div><h1 style=\"font-size:22px\">{title}</h1><p>{text}</p></div>"
    );
    let _ = write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
        html.len()
    );
    Some(result)
}

mod base64_url {
    /// Unpadded base64url (RFC 4648 §5), for the PKCE challenge.
    pub fn encode(bytes: &[u8]) -> String {
        const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let mut out = String::with_capacity(bytes.len() * 4 / 3 + 2);
        for chunk in bytes.chunks(3) {
            let n = (u32::from(chunk[0]) << 16)
                | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
                | u32::from(*chunk.get(2).unwrap_or(&0));
            let chars = chunk.len() + 1;
            for i in 0..chars {
                out.push(A[((n >> (18 - 6 * i)) & 63) as usize] as char);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_matches_rfc_7636_example() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(
            b64url(&Sha256::digest(verifier.as_bytes())),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert_eq!(b64url(b"f"), "Zg");
        assert_eq!(b64url(b"fo"), "Zm8");
        assert_eq!(b64url(b"foo"), "Zm9v");
    }

    #[test]
    fn loopback_redirect_returns_the_code_and_ignores_other_requests() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let browser = std::thread::spawn(move || {
            let send = |path: &str| {
                let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
                let mut out = String::new();
                let _ = std::io::Read::read_to_string(&mut s, &mut out);
                out
            };
            let favicon = send("/favicon.ico");
            let ok = send("/?state=abc&code=4%2F0Ab");
            (favicon, ok)
        });
        let code = wait_for_code(&listener, "abc").unwrap();
        let (favicon, ok) = browser.join().unwrap();
        assert_eq!(code, "4/0Ab");
        assert!(favicon.starts_with("HTTP/1.1 404"));
        assert!(ok.contains("Momentum is connected"));
    }

    #[test]
    fn token_answers_keep_the_previous_refresh_token() {
        let json = serde_json::json!({"access_token": "a", "expires_in": 60});
        let s = secret_from(&json, Some("r".into())).unwrap();
        assert_eq!(s.refresh.as_deref(), Some("r"));
        assert!(s.expires_at.unwrap() > now_ms());
        assert!(secret_from(&serde_json::json!({}), None).is_err());
    }
}
