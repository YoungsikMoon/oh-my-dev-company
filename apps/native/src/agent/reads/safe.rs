//! Free text in reports, titles and comments is untrusted. Remove common
//! credential shapes, local absolute paths and code blocks before pagination.
use super::*;

pub(super) fn sensitive(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    if [
        "-----begin ",
        "bearer ",
        "basic ",
        "authorization:",
        "proxy-authorization",
        "cookie:",
        "set-cookie",
        "ghp_",
        "ghs_",
        "gho_",
        "ghr_",
        "ghu_",
        "github_pat_",
        "xoxb-",
        "xoxp-",
        "akia",
        "ssh-rsa ",
        "ssh-ed25519 ",
        "file://",
        "\\\\",
        "/users/",
        "/home/",
        "/root/",
        "/var/",
        "/private/",
        "/tmp/",
        "/mnt/",
        "/etc/",
    ]
    .iter()
    .any(|v| lower.contains(v))
        || lower
            .match_indices("sk-")
            .any(|(start, _)| start == 0 || !lower.as_bytes()[start - 1].is_ascii_alphanumeric())
        || lower.contains("://") && (lower.contains('@') || lower.contains('?'))
        || lower.as_bytes().windows(3).enumerate().any(|(i, s)| {
            s[0].is_ascii_alphabetic()
                && s[1] == b':'
                && matches!(s[2], b'/' | b'\\')
                && (i == 0 || !lower.as_bytes()[i - 1].is_ascii_alphabetic())
        })
    {
        return true;
    }
    if [
        "password",
        "passwd",
        "api_key",
        "api-key",
        "api key",
        "apikey",
        "access_key",
        "access-key",
        "accesskey",
        "authorization",
        "credential",
        "token",
        "secret",
        "비밀번호",
        "비밀키",
        "인증키",
        "토큰",
    ]
    .iter()
    .any(|k| {
        lower.match_indices(k).any(|(start, key)| {
            let after = &lower[start + key.len()..];
            let sep = after.trim_start_matches(['"', '\'', ' ', '\t']);
            sep.starts_with([':', '='])
                || (after.starts_with(' ')
                    && sep.len() >= 16
                    && sep
                        .split_whitespace()
                        .next()
                        .is_some_and(|s| s.is_ascii() && s.len() >= 16))
        })
    }) {
        return true;
    }
    s.split(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | '+')))
        .any(|w| {
            w.len() >= 36
                && w.chars().any(|c| c.is_ascii_digit())
                && w.chars().any(|c| c.is_ascii_alphabetic())
                && !w.starts_with("https")
                && !w.contains('/')
        })
}

fn redaction_notice() -> &'static str {
    if crate::locale::current().language == "en" {
        "[Sensitive content omitted]"
    } else {
        "[민감한 내용 생략]"
    }
}

pub(super) fn text(raw: &str, limit: usize) -> String {
    let mut code = false;
    let mut secret = false;
    let mut lines = Vec::new();
    let mut total = 0;
    for line in raw.lines() {
        if line.contains("\u{0060}\u{0060}\u{0060}") || line.contains("~~~") {
            if !code {
                lines.push(
                    if crate::locale::current().language == "en" {
                        "[Code omitted]"
                    } else {
                        "[코드 생략]"
                    }
                    .to_owned(),
                )
            }
            if (line.matches("\u{0060}\u{0060}\u{0060}").count() + line.matches("~~~").count()) % 2
                == 1
            {
                code = !code;
            }
            continue;
        }
        if code {
            continue;
        }
        if line.contains("-----BEGIN ") {
            secret = true;
            lines.push(redaction_notice().into());
        }
        if secret {
            if line.contains("-----END ") {
                secret = false;
            }
            continue;
        }
        let clean: String = line
            .chars()
            .filter(|c| {
                !c.is_control() && !matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
            })
            .collect();
        let visible = if sensitive(&clean) {
            redaction_notice().to_owned()
        } else {
            clean
        };
        total += visible.len() + 1;
        lines.push(visible);
        if total > limit.saturating_mul(4).saturating_add(8) {
            break;
        }
    }
    let visible = lines.join("\n");
    if let Some((n, _)) = visible.char_indices().nth(limit) {
        format!("{}…", &visible[..n])
    } else {
        visible
    }
}
pub(super) fn label(raw: &str) -> String {
    text(raw, 180)
}
pub(super) fn property(v: &Value) -> Value {
    v.as_str()
        .map(label)
        .map(Value::String)
        .unwrap_or(Value::Null)
}
pub(super) fn sha(v: &Value) -> Value {
    match v.as_str() {
        Some(s) if s.len() == 40 && s.bytes().all(|c| c.is_ascii_hexdigit()) => v.clone(),
        _ => Value::Null,
    }
}
pub(super) fn file(path: &str) -> bool {
    path.len() <= 240
        && !path.contains(['\\', ':', '\0'])
        && !path.contains(char::is_control)
        && path
            .split('/')
            .all(|s| !s.is_empty() && !s.starts_with('.') && !s.trim().is_empty())
        && !sensitive(path)
}
pub(super) fn paths(names: &Value) -> Vec<String> {
    names
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|p| file(p))
        .map(str::to_owned)
        .collect()
}

// The caller has already checked a distinct, explicit source grant and loaded a
// freshly verified delivery. Never open a client-supplied file on disk.
pub(in crate::agent) fn diff(args: &Value, delivery: &Value) -> Result<Value> {
    let name = selector(args, "file")?
        .filter(|f| file(f))
        .ok_or_else(invalid)?;
    let raw = delivery["diff"].as_str().ok_or_else(missing)?;
    let target = format!("diff --git a/{name} b/{name}");
    let mut matches = raw.lines().enumerate().filter(|(_, s)| *s == target);
    let (index, _) = matches.next().ok_or_else(missing)?;
    if matches.next().is_some() {
        return Err(invalid());
    }
    let mut part = raw
        .lines()
        .skip(index + 1)
        .take_while(|s| !s.starts_with("diff --git "));
    let old = part
        .find(|s| s.starts_with("--- "))
        .ok_or_else(invalid)?
        .trim_end_matches('\t');
    let new = part.next().ok_or_else(invalid)?.trim_end_matches('\t');
    if (old != format!("--- a/{name}") && old != "--- /dev/null")
        || (new != format!("+++ b/{name}") && new != "+++ /dev/null")
        || (new == "+++ /dev/null" && old == "--- /dev/null")
    {
        return Err(invalid());
    }
    let lines = part.collect::<Vec<_>>();
    if !lines.first().is_some_and(|line| line.starts_with("@@ ")) {
        return Err(invalid());
    }
    let page = Page::new(args)?;
    let mut secret = false;
    let mut redacted = false;
    let mut added = 0;
    let mut removed = 0;
    let mut rows = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        if line.starts_with('+') {
            added += 1;
        }
        if line.starts_with('-') {
            removed += 1;
        }
        if line.contains("-----BEGIN ") {
            secret = true
        }
        let hide = secret || sensitive(line);
        if line.contains("-----END ") {
            secret = false;
        }
        if (page.offset..page.offset + page.limit).contains(&i) {
            let excerpt = if hide {
                redaction_notice().to_owned()
            } else {
                text(line, if page.full { 1024 } else { 300 })
            };
            redacted |= excerpt != *line;
            rows.push(Value::String(excerpt));
        }
    }
    let mut out = page.window(rows, lines.len());
    out["file"] = name.into();
    out["commit"] = sha(&delivery["commit"]);
    out["added"] = added.into();
    out["removed"] = removed.into();
    out["redactedOrShortened"] = redacted.into();
    out["runId"] = delivery["runId"].clone();
    out["projectId"] = delivery["projectId"].clone();
    Ok(out)
}
