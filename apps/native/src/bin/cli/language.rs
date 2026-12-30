//! Locale settings affect authored messages only. Never copy environment
//! values directly to HTTP headers or modify a command body or request ID.
use std::env;

pub(super) struct Preferences {
    pub display: &'static str,
    pub response: &'static str,
}

impl Preferences {
    pub fn read() -> Self {
        Self::parse(
            env::var("OMDC_LANGUAGE").as_deref().ok(),
            env::var("OMDC_AI_LANGUAGE").as_deref().ok(),
        )
    }
    fn parse(display: Option<&str>, response: Option<&str>) -> Self {
        Self {
            display: if display == Some("en") { "en" } else { "ko" },
            response: match response {
                Some("auto") => "auto",
                Some("ko") => "ko",
                Some("en") => "en",
                _ => "display",
            },
        }
    }
}

pub(super) fn text<'a>(ko: &'a str, en: &'a str) -> &'a str {
    if Preferences::read().display == "en" {
        en
    } else {
        ko
    }
}

// Preserve the original English MCP descriptions for existing clients. Only
// change the prose for an explicit Korean locale, never the tool schema.
pub(super) fn description(ko: &'static str, en: &'static str) -> &'static str {
    if env::var("OMDC_LANGUAGE").as_deref() == Ok("ko") {
        ko
    } else {
        en
    }
}

#[test]
fn preferences_never_interpolate_unknown_values() {
    let invalid = Preferences::parse(Some("en\r\nContent-Length: 42"), Some("ko\r\nX: 1"));
    assert_eq!((invalid.display, invalid.response), ("ko", "display"));
    for response in ["ko", "en", "display", "auto"] {
        let p = Preferences::parse(Some("en"), Some(response));
        assert_eq!((p.display, p.response), ("en", response));
    }
}
