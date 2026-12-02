//! One HTTP client for every integration: the OS TLS stack (SChannel, Security.framework,
//! OpenSSL), short timeouts, and errors worded for the settings page.

use serde_json::Value;
use std::sync::OnceLock;
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use ureq::Agent;

pub fn agent() -> &'static Agent {
    static AGENT: OnceLock<Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(20)))
            .http_status_as_error(false)
            .user_agent(concat!("Momentum/", env!("CARGO_PKG_VERSION")))
            .tls_config(
                TlsConfig::builder()
                    .provider(TlsProvider::NativeTls)
                    .root_certs(RootCerts::PlatformVerifier)
                    .build(),
            )
            .build()
            .into()
    })
}

/// A request failure, already phrased for the user.
#[derive(Debug, Clone, thiserror::Error, PartialEq, Eq)]
pub enum HttpError {
    #[error("network error: {0}")]
    Network(String),
    #[error("the service refused the credentials (HTTP {0})")]
    Unauthorized(u16),
    #[error("not found (HTTP 404)")]
    NotFound,
    #[error("rate limited, try again later (HTTP 429)")]
    RateLimited,
    #[error("HTTP {0}: {1}")]
    Status(u16, String),
    #[error("unexpected answer: {0}")]
    Invalid(String),
}

impl From<ureq::Error> for HttpError {
    fn from(e: ureq::Error) -> Self {
        HttpError::Network(e.to_string())
    }
}

/// Reads a response: JSON on 2xx, a readable error otherwise.
pub fn read(mut resp: ureq::http::Response<ureq::Body>) -> Result<Value, HttpError> {
    let status = resp.status().as_u16();
    let text = resp
        .body_mut()
        .with_config()
        .limit(16 * 1024 * 1024)
        .read_to_string()
        .unwrap_or_default();
    match status {
        200..=299 => {
            if text.trim().is_empty() {
                Ok(Value::Null)
            } else {
                serde_json::from_str(&text).map_err(|e| HttpError::Invalid(e.to_string()))
            }
        }
        401 | 403 => Err(HttpError::Unauthorized(status)),
        404 => Err(HttpError::NotFound),
        429 => Err(HttpError::RateLimited),
        _ => Err(HttpError::Status(status, short(&text))),
    }
}

/// Reads a text body (ICS feeds) with the same error mapping.
pub fn read_text(mut resp: ureq::http::Response<ureq::Body>) -> Result<String, HttpError> {
    let status = resp.status().as_u16();
    let text = resp
        .body_mut()
        .with_config()
        .limit(32 * 1024 * 1024)
        .read_to_string()
        .map_err(|e| HttpError::Network(e.to_string()))?;
    match status {
        200..=299 => Ok(text),
        401 | 403 => Err(HttpError::Unauthorized(status)),
        404 => Err(HttpError::NotFound),
        429 => Err(HttpError::RateLimited),
        _ => Err(HttpError::Status(status, short(&text))),
    }
}

/// The first line of an error body, without HTML noise.
fn short(body: &str) -> String {
    let line = body
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with('<'))
        .unwrap_or("");
    line.chars().take(160).collect()
}

/// `application/x-www-form-urlencoded` / query-string encoding (RFC 3986 unreserved kept).
pub fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                match std::str::from_utf8(&bytes[i + 1..i + 3])
                    .ok()
                    .and_then(|h| u8::from_str_radix(h, 16).ok())
                {
                    Some(v) => {
                        out.push(v);
                        i += 2;
                    }
                    None => out.push(b'%'),
                }
            }
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn query(pairs: &[(&str, &str)]) -> String {
    pairs
        .iter()
        .map(|(k, v)| format!("{}={}", encode(k), encode(v)))
        .collect::<Vec<_>>()
        .join("&")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_and_decodes_query_strings() {
        assert_eq!(encode("a b&c=d/é"), "a%20b%26c%3Dd%2F%C3%A9");
        assert_eq!(decode("a%20b+c%26%C3%A9%zz"), "a b c&é%zz");
        assert_eq!(query(&[("q", "x y"), ("n", "1")]), "q=x%20y&n=1");
        assert_eq!(short("<html>\n\n  Bad request \nmore"), "Bad request");
    }
}
