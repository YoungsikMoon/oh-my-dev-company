//! Narrow, read-only projections for the agent API. Never serialize internal
//! rows, run plans, provider profiles or command receipts into tool responses.
use crate::{Error, Result};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

mod catalog;
mod context;
mod detail;
mod flow;
mod goals;
mod safe;
#[cfg(test)]
mod tests;
mod usage;
pub(super) use safe::diff;
pub(super) fn sanitize(raw: &str, limit: usize) -> String {
    text(raw, limit)
}
pub(super) fn sensitive(raw: &str) -> bool {
    raw.lines().any(safe::sensitive)
}
// Only after validating the contract. Full hexadecimal commit IDs would
// otherwise match the credential heuristic for long alphanumeric strings.
pub(super) fn sensitive_details(value: &Value) -> bool {
    match value {
        Value::Object(map) => map.iter().any(|(k, v)| k != "id" && sensitive_details(v)),
        Value::Array(items) => items.iter().any(sensitive_details),
        Value::String(s) => sensitive(s),
        _ => false,
    }
}
use safe::{label, text};

// Use the same post and approval semantics as the desktop board.
const BOARD: &str = include_str!("../../../../packages/contracts/post-summary.sql");
// The desktop post version does not change on comments, QA progress, addenda,
// owner decisions or local delivery. Sum monotonic, per-post counters across
// all rounds. Never disclose a global event cursor across project boundaries.
const REVISION: &str = "s.version + s.commentCount +
    (SELECT count(*) FROM report_addenda ra WHERE ra.postId=s.id) +
    (SELECT coalesce(sum(rr.seq + coalesce(tc.revision,0) + coalesce(gh.revision,0)
       + CASE WHEN rr.mode='development' AND rr.status='succeeded' AND json_valid(rr.plan)
              THEN json_type(rr.plan,'$.delivery.appliedAt') IS 'text' ELSE 0 END),0)
     FROM runs rr LEFT JOIN task_completion tc ON tc.runId=rr.id
     LEFT JOIN github_runs gh ON gh.runId=rr.id AND gh.projectId=s.projectId
     WHERE rr.postId=s.id)";
const STATUS: &str = "CASE WHEN githubState IN ('failed','cancelled') THEN githubState
    WHEN githubState IN ('unknown','incomplete') THEN 'waiting'
    WHEN githubState='waiting' THEN 'approval_pending'
    WHEN githubState IN ('applying','pushing','checking') THEN 'running'
    WHEN status IN ('failed','cancelled','queued') THEN status
    WHEN approvalPending THEN 'approval_pending'
    WHEN waitingForAnswer OR status='reconciling' THEN 'waiting'
    WHEN done AND status='succeeded' AND completedAt IS NOT NULL THEN 'done'
    WHEN done AND status='succeeded' THEN 'review_pending'
    ELSE 'running' END";

fn invalid() -> Error {
    Error::new(422, "조회 대상, 회차 또는 페이지 범위를 확인해 주세요.")
}
fn missing() -> Error {
    Error::new(404, "허용된 범위에서 대상을 찾을 수 없습니다.")
}
fn stale() -> Error {
    Error::new(
        409,
        "현재 버전과 맞지 않습니다. 업무 요약에서 회차와 순번을 확인하세요.",
    )
}

fn selector<'a>(args: &'a Value, key: &str) -> Result<Option<&'a str>> {
    args.get(key)
        .map(|value| {
            value
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 512 && !s.contains(char::is_control))
                .ok_or_else(invalid)
        })
        .transpose()
}
pub(super) fn number(args: &Value, key: &str) -> Result<Option<i64>> {
    args.get(key)
        .map(|v| {
            v.as_i64()
                .filter(|n| (0..=9_007_199_254_740_991).contains(n))
                .ok_or_else(invalid)
        })
        .transpose()
}

fn unique<T>(mut values: Vec<T>) -> Result<T> {
    if values.len() > 1 {
        return Err(Error::new(
            409,
            "대상이 여러 개입니다. 프로젝트와 정확한 ID를 지정하세요.",
        ));
    }
    values.pop().ok_or_else(missing)
}
pub(super) fn visible(grants: &Value) -> String {
    let ids = grants
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(_, v)| matches!(v.as_str(), Some("read" | "chat" | "work")))
        .map(|(key, _)| key)
        .collect::<Vec<_>>();
    json!(ids).to_string()
}

pub(super) fn resolve_project(db: &Connection, args: &Value, grants: &Value) -> Result<String> {
    let key = selector(args, "project")?;
    unique(db.prepare("SELECT id FROM projects WHERE archived=0 AND id IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR id=?2 OR name=?2 COLLATE NOCASE) LIMIT 2")?
        .query_map(params![visible(grants),key], |r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub(super) fn resolve_task(
    db: &Connection,
    args: &Value,
    grants: &Value,
) -> Result<(String, String)> {
    let project = if args.get("project").is_some() {
        Some(resolve_project(db, args, grants)?)
    } else {
        None
    };
    let key = match &args["task"] {
        Value::Number(n)
            if n.as_u64()
                .is_some_and(|v| v > 0 && v <= 9_007_199_254_740_991) =>
        {
            n.to_string()
        }
        _ => selector(args, "task")?.ok_or_else(invalid)?.to_owned(),
    };
    let num = key
        .trim_start_matches('#')
        .parse::<i64>()
        .ok()
        .filter(|n| *n > 0);
    unique(db.prepare("SELECT p.projectId,p.id FROM posts p JOIN projects j ON j.id=p.projectId AND j.archived=0
          WHERE p.projectId IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR p.projectId=?2)
          AND (p.id=?3 OR p.number=?4) LIMIT 2")?
        .query_map(params![visible(grants),project,key,num],|r|Ok((r.get(0)?,r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?)
}

struct Page {
    offset: usize,
    limit: usize,
    full: bool,
}
impl Page {
    fn new(args: &Value) -> Result<Self> {
        let offset = number(args, "cursor")?.unwrap_or(0);
        let limit = number(args, "limit")?.unwrap_or(12);
        if !(1..=100).contains(&limit) || offset > i32::MAX as i64 {
            return Err(invalid());
        }
        Ok(Self {
            offset: offset as usize,
            limit: limit as usize,
            full: args["full"] == true,
        })
    }
    fn page(&self, items: Vec<Value>) -> Value {
        let total = items.len();
        let limited = items
            .into_iter()
            .skip(self.offset)
            .take(self.limit)
            .collect();
        self.window(limited, total)
    }
    fn window(&self, items: Vec<Value>, total: usize) -> Value {
        let next = self.offset + items.len();
        json!({"items":items,"total":total,"nextCursor":(next<total).then_some(next)})
    }
}

fn tasks(db: &Connection, args: &Value, grants: &Value, page: &Page) -> Result<Value> {
    let project = if ["project", "domain", "channel"]
        .iter()
        .any(|k| args.get(k).is_some())
    {
        Some(resolve_project(db, args, grants)?)
    } else {
        None
    };
    let (domain, channel) = catalog::scope(db, args, project.as_deref())?;
    let filter = selector(args, "status")?.unwrap_or("all");
    if !matches!(
        filter,
        "all"
            | "running"
            | "queued"
            | "waiting"
            | "review_pending"
            | "approval_pending"
            | "done"
            | "failed"
            | "cancelled"
    ) {
        return Err(invalid());
    }
    let matches = context::search(db, args, project.as_deref())?;
    let query=format!("WITH inbox AS ({BOARD} WHERE owner.archived=0 AND p.projectId IN (SELECT value FROM json_each(?1))
        AND (?2 IS NULL OR p.projectId=?2)
        AND (?8 IS NULL OR p.id IN (SELECT value FROM json_each(?8)))
        AND ((?3 IS NULL AND ?4 IS NULL) OR EXISTS(
            SELECT 1 FROM task_channels t JOIN boards b ON b.id=t.boardId AND b.projectId=p.projectId
            WHERE t.postId=p.id AND (?3 IS NULL OR b.domainId=?3) AND (?4 IS NULL OR b.id=?4)))),
        summary AS (SELECT id,number,title,projectId,boardId,round,version,commentCount,updatedAt,external,{STATUS} state FROM inbox),
        page AS (SELECT *,COUNT(*) OVER() total FROM summary WHERE ?5='all' OR state=?5
                 ORDER BY updatedAt DESC,id DESC LIMIT ?6 OFFSET ?7)
        SELECT id,number,title,projectId,boardId,round,{REVISION},state,total,external
        FROM page s ORDER BY updatedAt DESC,id DESC");
    let mut stmt = db.prepare(&query)?;
    let mut rows = stmt.query(params![
        visible(grants),
        project,
        domain,
        channel,
        filter,
        page.limit,
        page.offset,
        matches
            .as_ref()
            .map(|m| json!(m.items.keys().collect::<Vec<_>>()).to_string())
    ])?;
    let mut items = Vec::new();
    let mut total = 0;
    while let Some(row) = rows.next()? {
        total = row.get(8)?;
        let mut item = json!({"id":row.get::<_,String>(0)?,"number":row.get::<_,i64>(1)?,
            "title":label(&row.get::<_,String>(2)?),"projectId":row.get::<_,String>(3)?,
            "channelId":row.get::<_,String>(4)?,"round":row.get::<_,i64>(5)?,
            "revision":row.get::<_,i64>(6)?,"status":row.get::<_,String>(7)?});
        if row.get::<_, Option<bool>>(9)?.unwrap_or(false) {
            item["external"] = true.into();
        }
        items.push(item);
    }
    if items.is_empty() && page.offset > 0 {
        return Err(stale());
    }
    let mut result = page.window(items, total);
    if let Some(m) = matches {
        if page.full
            && let Some(rows) = result["items"].as_array_mut()
        {
            for item in rows {
                if let Some(info) = item["id"].as_str().and_then(|id| m.items.get(id)) {
                    item["matched"] = info.clone();
                }
            }
        }
        result["recentOnly"] = m.recent_only.into();
        result["scope"] = "visible_titles_and_reports".into();
    }
    Ok(result)
}

pub(super) fn read(db: &Connection, op: &str, args: &Value, grants: &Value) -> Result<Value> {
    let page = Page::new(args)?;
    let tx = if db.is_autocommit() {
        Some(db.unchecked_transaction()?)
    } else {
        None
    };
    let result = match op {
        "project.list" | "project.show" | "project.tree" | "domain.list" | "channel.list"
        | "employee.list" | "employee.show" => catalog::get(db, op, args, grants, &page)?,
        "project.knowledge" | "project.sources" => {
            selector(args, "project")?.ok_or_else(invalid)?;
            let project = resolve_project(db, args, grants)?;
            context::workspace(db, &project, op, args, &page)?
        }
        "task.list" => tasks(db, args, grants, &page)?,
        "task.goal" | "task.goal-history" | "task.goal-draft" => {
            let (project, id) = resolve_task(db, args, grants)?;
            goals::get(db, &project, &id, op, args, &page)?
        }
        "github.status" | "github.preview" if args.get("task").is_none() => {
            catalog::get(db, op, args, grants, &page)?
        }
        "task.show"
        | "task.brief"
        | "task.progress"
        | "task.impact"
        | "task.usage"
        | "task.workflow"
        | "task.nodes"
        | "task.node"
        | "task.workers"
        | "task.blockers"
        | "task.events"
        | "task.changes"
        | "task.comments"
        | "task.report"
        | "task.external"
        | "task.report-history"
        | "task.files"
        | "task.diff"
        | "task.commits"
        | "task.tests"
        | "task.review"
        | "task.risks"
        | "task.approval"
        | "github.status"
        | "github.preview"
        | "ci.status"
        | "ci.failures" => {
            let (project, id) = resolve_task(db, args, grants)?;
            detail::get(db, &project, &id, op, args, &page)?
        }
        _ => return Err(Error::new(422, "지원하지 않는 조회 명령입니다.")),
    };
    if let Some(tx) = tx {
        tx.commit()?;
    }
    Ok(result)
}
