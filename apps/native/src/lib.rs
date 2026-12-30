mod agent;
pub use agent::credential::agent_credential;
mod commands;
mod db;
mod drafts;
mod github;
mod owner;
mod projects;
mod queries;

use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

#[derive(Debug)]
pub struct Error {
    pub status: u16,
    pub message: String,
}
type Result<T> = std::result::Result<T, Error>;
const UNKNOWN: &str = "요청 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요.";
impl Error {
    fn new(status: u16, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }
    fn internal() -> Self {
        Self::new(500, UNKNOWN)
    }
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}
impl std::error::Error for Error {}
impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Self::internal()
    }
}
impl From<serde_json::Error> for Error {
    fn from(_: serde_json::Error) -> Self {
        Self::internal()
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        use rusqlite::ErrorCode::{DatabaseBusy, DatabaseLocked};
        if matches!(e.sqlite_error_code(), Some(DatabaseBusy | DatabaseLocked)) {
            Self::new(503, UNKNOWN)
        } else {
            #[cfg(test)]
            eprintln!("SQLite: {e:?}");
            Self::internal()
        }
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let code = axum::http::StatusCode::from_u16(self.status)
            .unwrap_or(axum::http::StatusCode::INTERNAL_SERVER_ERROR);
        let message = if code.is_server_error() {
            UNKNOWN
        } else {
            &self.message
        };
        (code, axum::Json(json!({"message":message}))).into_response()
    }
}
// Match JavaScript Date.toISOString(), including all three fractional digits.
fn iso_utc(value: time::UtcDateTime) -> String {
    let (year, month, day) = value.to_calendar_date();
    let month = u8::from(month);
    let (hour, minute, second, millis) = value.time().as_hms_milli();
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}
fn now() -> String {
    iso_utc(time::UtcDateTime::now())
}
fn unix_millis(value: time::UtcDateTime) -> i64 {
    value.unix_timestamp() * 1000 + i64::from(value.millisecond())
}
fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn digest(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}

static CONTRACT: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/contracts.json")))
        .expect("generated workflow definitions")
});
fn presets() -> &'static Value {
    &CONTRACT["presets"]
}
fn templates() -> &'static Value {
    &CONTRACT["templates"]
}
fn workflows() -> &'static Value {
    &CONTRACT["workflows"]
}

mod bridge;
mod http;
mod input;
mod installation;
mod runtime;
mod updates;
pub use runtime::{Running, start, start_desktop};

#[cfg(test)]
mod interop;

#[test]
fn utc_precision_matches_the_node_store() {
    for (nanos, iso, millis) in [
        (-1, "1969-12-31T23:59:59.999Z", -1),
        (0, "1970-01-01T00:00:00.000Z", 0),
        (1_999_999, "1970-01-01T00:00:00.001Z", 1),
        (1_120_123_000, "1970-01-01T00:00:01.120Z", 1120),
    ] {
        let timestamp = time::UtcDateTime::from_unix_timestamp_nanos(nanos).unwrap();
        assert_eq!(iso_utc(timestamp), iso);
        assert_eq!(unix_millis(timestamp), millis);
    }
}
