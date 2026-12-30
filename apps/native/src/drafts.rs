//! Private, per-location drafts. Never start a worker or send an event.
use crate::{
    Error, Result,
    input::{fields, is_js_whitespace},
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde_json::{Value, json};
const READ: &str = include_str!("../../../packages/contracts/draft-read.sql");
const WRITE: &str = include_str!("../../../packages/contracts/draft-save.sql");
fn invalid() -> Error {
    Error::new(422, "초안의 위치나 입력 내용을 확인하세요.")
}
fn conflict() -> Error {
    Error::new(409, "다른 창에서 초안이 변경됐습니다. 저장본을 확인하세요.")
}
fn id(s: &str) -> Result<&str> {
    if !(1..=128).contains(&s.len())
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    {
        return Err(invalid());
    }
    Ok(s)
}
fn content(input: &Value, limit: usize) -> Result<&str> {
    let raw = input.as_str().ok_or_else(invalid)?;
    if raw.encode_utf16().count() > limit
        || raw.trim_matches(is_js_whitespace).is_empty()
        || raw.bytes().any(|b| b < 32 && !matches!(b, 9 | 10 | 13))
    {
        return Err(invalid());
    }
    if crate::agent::draft_sensitive(raw) || raw.to_ascii_lowercase().contains("data:image/") {
        return Err(Error::new(
            422,
            "인증정보로 보이는 내용은 임시 저장하지 않습니다.",
        ));
    }
    Ok(raw)
}
pub(crate) fn access(db: &mut Connection, project: &str, key: &str, b: &Value) -> Result<Value> {
    id(project)?;
    id(key)?;
    let scope = &b["scope"];
    let pick = |name: &str| {
        scope
            .get(name)
            .map(|v| id(v.as_str().unwrap_or_default()))
            .transpose()
    };
    let domain = pick("domainId")?;
    let board = pick("boardId")?;
    let post = pick("postId")?;
    let parent = pick("parentId")?;
    let slot = match scope["kind"].as_str() {
        Some("task") if board.is_none() || domain.is_some() => {
            fields(scope, &["kind", "boardId", "domainId"])?;
            format!(
                "task|{}|{}",
                domain.unwrap_or_default(),
                board.unwrap_or_default()
            )
        }
        Some("comment") => {
            fields(scope, &["kind", "postId", "parentId"])?;
            format!(
                "comment|{}|{}",
                post.ok_or_else(invalid)?,
                parent.unwrap_or_default()
            )
        }
        _ => return Err(invalid()),
    };
    let op = b["op"].as_str().ok_or_else(invalid)?;
    fields(
        b,
        match op {
            "read" => &["op", "scope"],
            "clear" => &["op", "scope", "revision"],
            "save" => &["op", "scope", "revision", "text"],
            "prepare" => &["op", "scope", "revision", "text", "requestKey"],
            _ => return Err(invalid()),
        },
    )?;
    let raw = if matches!(op, "save" | "prepare") {
        content(&b["text"], if post.is_some() { 2000 } else { 3000 })?
    } else {
        ""
    };
    let request = if op == "prepare" {
        Some(id(b["requestKey"].as_str().unwrap_or_default())?)
    } else {
        None
    };
    if request == Some(key) {
        return Err(invalid());
    }
    let tx = db.transaction_with_behavior(if op == "read" {
        TransactionBehavior::Deferred
    } else {
        TransactionBehavior::Immediate
    })?;
    let read = || -> Result<Value> {
        let row = tx
            .query_row(
                READ,
                params![project, slot, domain, board, post, parent],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .ok_or_else(|| Error::new(404, "초안을 작성한 위치를 확인하세요."))?;
        Ok(serde_json::from_str(&row)?)
    };
    let mut row = read()?;
    if op != "read" {
        let rev = b["revision"]
            .as_u64()
            .filter(|v| *v <= 9_007_199_254_740_991)
            .ok_or_else(invalid)?;
        if row["lastKey"] == key {
            if row["revision"] != rev + 1
                || row["text"] != raw
                || row["requestKey"] != json!(request)
            {
                return Err(conflict());
            }
        } else {
            if row["revision"]!=rev||tx.query_row("SELECT EXISTS(SELECT 1 FROM owner_drafts WHERE lastKey=?1 OR (requestKey=?2 AND (projectId<>?3 OR slot<>?4)) UNION ALL SELECT 1 FROM commands WHERE key=?2 UNION ALL SELECT 1 FROM director_messages WHERE requestKey=?2)",params![key,request,project,slot],|r|r.get::<_,bool>(0))?{return Err(conflict())}
            tx.execute(
                WRITE,
                params![
                    project, slot, domain, board, post, parent, raw, key, request
                ],
            )?;
            row = read()?;
        }
    }
    tx.commit()?;
    let mut result = json!({"revision":row["revision"]});
    if row["text"].as_str().is_some_and(|s| !s.is_empty()) {
        result["text"] = row["text"].take();
        result["updatedAt"] = row["updatedAt"].take();
    }
    if !row["requestKey"].is_null() {
        result["uncertain"] = json!(true)
    }
    if row["replyIds"].as_array().is_some_and(|v| !v.is_empty()) {
        result["replyIds"] = row["replyIds"].take()
    }
    Ok(result)
}
