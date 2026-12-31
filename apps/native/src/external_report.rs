//! This fixed contract is also the CLI/MCP argument schema and the web validator's input.
use crate::input::is_js_whitespace;
use serde_json::Value;
use std::sync::LazyLock;

pub static SCHEMA: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../packages/contracts/external-report.schema.json"
    ))
    .expect("embedded external report schema")
});

pub fn valid(value: &Value) -> bool {
    matches(value, &SCHEMA, "") && value.to_string().len() <= 32 * 1024
}

fn matches(value: &Value, field: &Value, key: &str) -> bool {
    match field["type"].as_str() {
        Some("object") => value.as_object().is_some_and(|obj| {
            !obj.is_empty()
                && field["required"].as_array().is_none_or(|keys| {
                    keys.iter()
                        .all(|k| k.as_str().is_some_and(|s| obj.contains_key(s)))
                })
                && obj
                    .iter()
                    .all(|(k, v)| matches(v, &field["properties"][k], k))
        }),
        Some("array") => value.as_array().is_some_and(|items| {
            items.len() as u64 <= field["maxItems"].as_u64().unwrap()
                && items.iter().all(|item| matches(item, &field["items"], ""))
        }),
        Some("integer") => value
            .as_u64()
            .is_some_and(|n| n <= field["maximum"].as_u64().unwrap()),
        Some("string") => value.as_str().is_some_and(|text| {
            if let Some(choices) = field["enum"].as_array() {
                return choices.contains(value);
            }
            if key == "id" {
                return (7..=64).contains(&text.len())
                    && text.bytes().all(|b| b.is_ascii_hexdigit());
            }
            if text.contains('\0')
                || text.trim_matches(is_js_whitespace).is_empty()
                || text.encode_utf16().count() as u64 > field["maxLength"].as_u64().unwrap()
            {
                return false;
            }
            key != "path"
                || (!text.contains(['\\', ':'])
                    && !text.contains(char::is_control)
                    && text.split('/').all(|part| {
                        !matches!(part, "" | "." | "..")
                            && part.trim_matches(is_js_whitespace) == part
                    }))
        }),
        _ => false,
    }
}
