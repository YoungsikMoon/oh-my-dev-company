//! API 1. No owner cookie, raw routes or arbitrary worker commands cross this boundary.
pub(crate) mod credential;
mod install;
mod reads;
mod settings;
#[cfg(test)]
mod tests;
mod writes;
use crate::{Error, Result, digest, runtime::Office, uuid};
use axum::{
    Json,
    body::{Body, to_bytes},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
pub(crate) use settings::settings;
use std::{sync::Arc, time::Duration};

pub(crate) fn draft_sensitive(raw: &str) -> bool {
    reads::sensitive(raw)
}
fn invalid() -> Error {
    Error::new(422, "명령과 옵션을 확인하세요.")
}
fn denied() -> Error {
    Error::new(403, "해당 프로젝트 또는 작업에 대한 접근 권한이 없습니다.")
}
fn stale() -> Error {
    Error::new(
        409,
        "업무 또는 설정이 변경되었습니다. 최신 상태를 확인하세요.",
    )
}
pub(crate) fn enabled(db: &Connection) -> Result<bool> {
    Ok(db.query_row("SELECT keyHash<>'' FROM agent_settings", [], |r| r.get(0))?)
}
// Explicit, isolated fixture only. Never read this variable for a real board.
pub(crate) fn prepare_demo(db: &Connection) -> Result<()> {
    if std::env::var_os("OMDC_QA_DIR").is_some()
        && let Ok(key) = std::env::var("OMDC_AGENT_TOKEN")
        && key.len() >= 32
    {
        db.execute("UPDATE agent_settings SET keyHash=?", [digest(&key)])?;
        db.execute("INSERT INTO agent_grants VALUES('p-demo','work',0)", [])?;
    }
    Ok(())
}
#[derive(Clone)]
struct Access {
    hash: String,
    grants: Value,
    diff: Value,
    version: i64,
}
impl Access {
    fn get(db: &Connection, hash: String) -> Result<Self> {
        let (stored, version): (String, i64) =
            db.query_row("SELECT keyHash,revision FROM agent_settings", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?;
        if stored.is_empty() || hash != stored {
            return Err(Error::new(
                401,
                "전역 설정에서 외부 AI 연결과 접근 키를 확인하세요.",
            ));
        }
        let mut grants = json!({});
        let mut diff = json!({});
        let mut q=db.prepare("SELECT projectId,access,diff FROM agent_grants JOIN projects p ON p.id=projectId WHERE NOT archived")?;
        let mut rows = q.query([])?;
        while let Some(r) = rows.next()? {
            let id: String = r.get(0)?;
            grants[&id] = r.get::<_, String>(1)?.into();
            diff[&id] = r.get::<_, bool>(2)?.into();
        }
        Ok(Self {
            hash,
            grants,
            diff,
            version,
        })
    }
    fn check(&self, db: &Connection) -> Result<()> {
        // Archiving or deleting a project can withdraw access independently
        // of a settings revision change, even while a request is in flight.
        if !db
            .prepare(
                "SELECT 1 FROM agent_settings WHERE keyHash=?1 AND revision=?2
                 AND NOT EXISTS (
                    SELECT key,value FROM json_each(?3)
                    EXCEPT SELECT g.projectId,g.access FROM agent_grants g
                    JOIN projects p ON p.id=g.projectId WHERE p.archived=0
                 )",
            )?
            .exists(params![self.hash, self.version, self.grants.to_string()])?
        {
            return Err(denied());
        }
        Ok(())
    }
}
const COMMON: &[&str] = &[
    "status",
    "capabilities",
    "auth.status",
    "doctor",
    "config.show",
];
async fn lookup(o: &Arc<Office>, auth: &Access, op: &str, args: &Value) -> Result<Value> {
    if COMMON.contains(&op) {
        let mut result = json!({"version":env!("CARGO_PKG_VERSION"),"api":1,"connected":true,"demo":o.demo,"grants":auth.grants,"diff":auth.diff,"ownerActions":false});
        if op == "capabilities" {
            result["writes"] = json!(writes::OPS);
            result["goalReads"] = json!(["task.goal", "task.goal-history", "task.goal-draft"]);
            result["contextReads"] = json!([
                "project.knowledge",
                "project.sources",
                "task.impact",
                "task.usage"
            ]);
            result["taskQuery"] = true.into();
            result["externalReport"] = true.into();
            result["maxWaitSeconds"] = 20.into();
        }
        let counts = matches!(op, "doctor" | "status");
        if counts || args.get("project").is_some() {
            let a = auth.clone();
            let args = args.clone();
            return o
                .sql(move |db| {
                    let tx = db.transaction()?;
                    a.check(&tx)?;
                    if args.get("project").is_some() {
                        let id = reads::resolve_project(&tx, &args, &a.grants)?;
                        result["grants"] = json!({(id.clone()): a.grants[&id]});
                        result["diff"] = json!({(id.clone()): a.diff[&id]});
                        result["projectId"] = id.into();
                    }
                    if counts {
                        result["counts"] =
                            crate::queries::agent_counts(&tx, &reads::visible(&result["grants"]))?;
                    }
                    tx.commit()?;
                    Ok(result)
                })
                .await;
        }
        return Ok(result);
    }
    let kind = op.to_string();
    let a = auth.clone();
    let payload = args.clone();
    let value = o
        .sql(move |db| {
            a.check(db)?;
            reads::read(db, &kind, &payload, &a.grants)
        })
        .await?;
    if op == "task.diff" && args.get("file").is_some() {
        let project = value["projectId"].as_str().ok_or_else(denied)?;
        if auth.grants[project] != "work" || auth.diff[project] != true {
            return Err(denied());
        }
        let run = value["runId"].as_str().ok_or_else(invalid)?;
        let delivery = crate::bridge::request(o, "delivery", run, "", &json!({})).await?;
        return reads::diff(args, &delivery);
    }
    Ok(value)
}
async fn wait(o: &Arc<Office>, auth: &Access, ci: bool, args: &Value) -> Result<Value> {
    // A post revision spans comments, review decisions and new rounds. In contrast,
    // the existing event cursor is local to a run and CI has its own revision.
    let revision = reads::number(args, "sinceRevision")?;
    let after = reads::number(args, "after")?;
    if revision.is_some()
        && (ci || after.is_some() || args.get("until").is_some_and(|t| t != "changed"))
    {
        return Err(invalid());
    }
    let until = args["until"].as_str().unwrap_or(if revision.is_some() {
        "changed"
    } else if ci {
        "completed"
    } else {
        "attention_required"
    });
    if !matches!(
        until,
        "changed"
            | "completed"
            | "attention_required"
            | "review_pending"
            | "approval_pending"
            | "failed"
            | "cancelled"
            | "done"
            | "waiting"
            | "succeeded"
            | "running"
    ) {
        return Err(invalid());
    }
    let seconds = args["timeout"].as_u64().unwrap_or(15).min(20);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(seconds);
    let mut changes = o.changes.subscribe();
    let mut stop = o.done.clone();
    let mut initial = revision.or(after);
    loop {
        let state = lookup(o, auth, if ci { "ci.status" } else { "task.brief" }, args).await?;
        let status = state["status"].as_str().ok_or_else(invalid)?;
        let current = state[if ci || revision.is_some() {
            "revision"
        } else {
            "seq"
        }]
        .as_i64()
        .ok_or_else(invalid)?;
        let start = *initial.get_or_insert(current);
        if revision.is_some() && current < start {
            return Err(stale());
        }
        let stopped = matches!(
            status,
            "cancelled" | "failed" | "done" | "succeeded" | "unknown" | "superseded"
        );
        let attention =
            stopped || matches!(status, "review_pending" | "approval_pending" | "waiting");
        let matched = match until {
            "changed" => current != start,
            "attention_required" => attention,
            "completed" => stopped,
            target => status == target,
        };
        let expired = tokio::time::Instant::now() >= deadline;
        // An explicit revision wait can watch for the owner's answer to a pending review.
        let terminal = attention && (revision.is_none() || matched);
        if matched || terminal || expired {
            return Ok(
                json!({"matched":matched,"terminal":terminal,"timedOut":expired && !matched && !terminal,"state":state}),
            );
        }
        tokio::select! {
           _=stop.changed()=>return Err(Error::new(503,"재연결이 필요합니다.")),
           _=tokio::time::sleep_until(deadline)=>{},
           _=changes.recv()=>{},
           _=tokio::time::sleep(Duration::from_secs(3))=>{}
        }
    }
}
fn project_output(mut data: Value, args: &Value, op: &str) -> Result<Value> {
    if let Some(fields) = args.get("fields") {
        let mut keys = match fields {
            Value::String(k) => k.split(',').collect::<Vec<_>>(),
            Value::Array(a) => a
                .iter()
                .map(|k| k.as_str().ok_or_else(invalid))
                .collect::<Result<Vec<_>>>()?,
            _ => return Err(invalid()),
        };
        if keys.is_empty() || keys.len() > 48 || keys.iter().any(|s| s.is_empty()) {
            return Err(invalid());
        }
        // A scoped result must be distinguishable from an older server's global totals.
        if COMMON.contains(&op) && args.get("project").is_some() {
            keys.push("projectId");
        }
        // Even a narrow projection must preserve the source and missing-data notices.
        if op == "task.external" {
            keys.extend([
                "round",
                "external",
                "available",
                "omittedFiles",
                "redactedOrShortened",
            ]);
        }
        let wait = matches!(op, "task.wait" | "ci.wait");
        // The CLI needs the first cursor between long polls even if the
        // caller selected only status for the final response.
        if wait
            && data["timedOut"] == true
            && args["until"] == "changed"
            && args.get("after").is_none()
            && args.get("sinceRevision").is_none()
        {
            keys.push(if op == "task.wait" { "seq" } else { "revision" });
        }
        let trim = |item: &mut Value| {
            if let Some(map) = item.as_object_mut() {
                map.retain(|k, _| keys.contains(&k.as_str()))
            }
        };
        if wait {
            trim(&mut data["state"])
        } else if let Some(items) = data.get_mut("items").and_then(Value::as_array_mut) {
            items.iter_mut().for_each(trim)
        } else if let Some(items) = data.as_array_mut() {
            items.iter_mut().for_each(trim)
        } else {
            trim(&mut data)
        }
    }
    let limit = args["maxBytes"]
        .as_u64()
        .unwrap_or(if args["full"] == true { 131072 } else { 32768 })
        .clamp(256, 262144) as usize;
    let size = serde_json::to_vec(&data)?.len();
    if size > limit {
        return Err(Error::new(
            413,
            format!(
                "응답 {size}바이트가 한도 {limit}바이트를 넘었습니다. --limit, --fields, --max-bytes로 범위를 조정하세요."
            ),
        ));
    }
    Ok(data)
}
async fn dispatch(o: &Arc<Office>, auth: &Access, op: &str, args: &Value) -> Result<Value> {
    if !args.is_object()
        || args
            .as_object()
            .is_some_and(|a| a.keys().any(|s| s.starts_with('_')))
    {
        return Err(invalid());
    }
    let result = match op {
        // Old API 1 clients may still advertise these actions. Reject them
        // before reservation so even historical receipts cannot be replayed.
        "task.complete" | "task.reopen" => Err(denied()),
        "task.wait" | "ci.wait" => wait(o, auth, op == "ci.wait", args).await,
        "task.preview" => writes::execute(o, auth, op, args).await,
        name if writes::OPS.contains(&name) => writes::execute(o, auth, op, args).await,
        _ => lookup(o, auth, op, args).await,
    };
    // Worker errors can include project details, so recheck before returning either outcome.
    let a = auth.clone();
    o.sql(move |db| a.check(db)).await?;
    project_output(result?, args, op)
}
fn failure(e: Error) -> (StatusCode, Value) {
    let code = match e.status {
        401 => "not_connected",
        403 => "forbidden",
        404 => "not_found",
        409 => "conflict",
        413 => "response_limit",
        429 => "busy",
        500.. => "unknown_result",
        _ => "invalid_input",
    };
    (
        StatusCode::from_u16(e.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        json!({"ok":false,"error":{"code":code,"message":reads::sanitize(&e.public_message(crate::locale::current().language),300)}}),
    )
}
pub(crate) async fn handle(o: Arc<Office>, h: &HeaderMap, body: Body) -> Response {
    let client = match h.get("x-omdc-client").and_then(|v| v.to_str().ok()) {
        Some(k @ ("cli" | "mcp")) => k.to_owned(),
        _ => String::new(),
    };
    let mut op = String::new();
    let mut authenticated = false;
    let result = async {
        if client.is_empty()
            || h.get("x-omdc-api").is_none_or(|v| v != "1")
            || h.get("content-type")
                .is_none_or(|v| !v.as_bytes().starts_with(b"application/json"))
        {
            return Err(invalid());
        }
        if !o.demo && o.desktop_key.is_none() {
            return Err(denied());
        }
        let key = h
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.strip_prefix("Bearer "))
            .unwrap_or("");
        let hash = digest(key);
        let auth = o.sql(move |db| Access::get(db, hash)).await?;
        authenticated = true;
        let raw = tokio::time::timeout(Duration::from_secs(6), to_bytes(body, 65536))
            .await
            .map_err(|_| invalid())?
            .map_err(|_| invalid())?;
        let v: Value = serde_json::from_slice(&raw).map_err(|_| invalid())?;
        crate::input::fields(&v, &["op", "args"])?;
        op = v["op"]
            .as_str()
            .filter(|s| {
                s.len() <= 36
                    && s.bytes()
                        .all(|c| c.is_ascii_lowercase() || c == b'.' || c == b'-')
            })
            .ok_or_else(invalid)?
            .into();
        dispatch(&o, &auth, &op, &v["args"]).await
    }
    .await;
    let (status, out) = match result {
        Ok(v) => (StatusCode::OK, json!({"ok":true,"data":v})),
        Err(e) => failure(e),
    };
    if authenticated {
        let bytes = serde_json::to_vec(&out).map_or(0, |b| b.len() as i64);
        let label = if status.is_success() { "ok" } else { "error" };
        if !status.is_success() && !writes::OPS.contains(&op.as_str()) {
            op = "request".into()
        }
        let _ = o
            .sql(move |db| {
                let tx = db.transaction()?;
                tx.execute(
                    "INSERT INTO agent_log(at,client,op,status,bytes) VALUES(?,?,?,?,?)",
                    params![crate::now(), client, op, label, bytes],
                )?;
                tx.execute(
                    "DELETE FROM agent_log WHERE seq<=(SELECT max(seq)-500 FROM agent_log)",
                    [],
                )?;
                tx.commit()?;
                Ok(())
            })
            .await;
    }
    (status, Json(out)).into_response()
}
