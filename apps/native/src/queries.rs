use crate::{Error, Result};
use rusqlite::{Connection, OptionalExtension, Row, params, params_from_iter, types::ValueRef};
use serde_json::{Map, Value, json};

const BOARD: &str = include_str!("../../../packages/contracts/post-summary.sql");
const PENDING_REVIEW: &str = "done AND status='succeeded' AND NOT approvalPending
    AND (githubState IS NULL OR githubState='succeeded') AND completedAt IS NULL";
const COMPLETED: &str = "done AND status='succeeded' AND NOT approvalPending
    AND (githubState IS NULL OR githubState='succeeded') AND completedAt IS NOT NULL";
const FILTERS: &[(&str, &str)] = &[
    ("all", "1"),
    ("running", "NOT done AND assigned"),
    ("done", "done"),
    (
        "stopped",
        "status IN ('cancelled','failed') OR githubState IN ('failed','cancelled')",
    ),
    ("unread", "unread"),
    ("queued", "status='queued' AND assigned"),
    ("waiting", "waitingForAnswer AND assigned"),
    ("review", "reviewing AND assigned"),
    ("rework", "reworking AND assigned"),
    ("approval", "approvalPending OR githubState='waiting'"),
    ("pendingReview", PENDING_REVIEW),
    (
        "attention",
        "status='reconciling' OR githubState IN ('unknown','waiting','incomplete') OR approvalPending OR (done AND status='succeeded' AND NOT approvalPending AND (githubState IS NULL OR githubState='succeeded') AND completedAt IS NULL)",
    ),
    (
        "goals",
        "EXISTS(SELECT 1 FROM task_goals g WHERE g.postId=matches.id AND g.state!='ended')",
    ),
    ("succeeded", COMPLETED),
    ("cancelled", "status='cancelled' OR githubState='cancelled'"),
    ("failed", "status='failed' OR githubState='failed'"),
];
const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

fn missing() -> Error {
    Error::new(404, "요청한 항목을 찾을 수 없습니다.")
}

fn field<'a>(query: &'a Value, key: &str) -> Option<&'a str> {
    query[key].as_str().filter(|s| !s.is_empty())
}

fn object(row: &Row<'_>) -> rusqlite::Result<Value> {
    let mut fields = Map::new();
    for (i, name) in row.as_ref().column_names().enumerate() {
        let value = match row.get_ref(i)? {
            ValueRef::Null => Value::Null,
            ValueRef::Integer(n) => n.into(),
            ValueRef::Real(n) => n.into(),
            ValueRef::Text(_) => Value::String(row.get(i)?),
            blob @ ValueRef::Blob(_) => {
                return Err(rusqlite::Error::InvalidColumnType(
                    i,
                    name.into(),
                    blob.data_type(),
                ));
            }
        };
        fields.insert(name.into(), value);
    }
    Ok(Value::Object(fields))
}

fn post(row: &Row<'_>) -> rusqlite::Result<Value> {
    let mut item = object(row)?;
    item.as_object_mut().unwrap().shift_remove("done");
    for flag in [
        "unread",
        "reviewing",
        "reworking",
        "waitingForAnswer",
        "approvalPending",
    ] {
        item[flag] = row.get::<_, bool>(flag)?.into();
    }
    for field in ["assignees", "participantBoards"] {
        let column = row.as_ref().column_index(field)?;
        item[field] = serde_json::from_str(row.get_ref(column)?.as_str()?).map_err(|err| {
            rusqlite::Error::FromSqlConversionFailure(
                column,
                rusqlite::types::Type::Text,
                Box::new(err),
            )
        })?;
    }
    if item["participantBoards"]
        .as_array()
        .is_some_and(Vec::is_empty)
    {
        item.as_object_mut()
            .unwrap()
            .shift_remove("participantBoards");
    }
    if item["githubState"].is_null() {
        item.as_object_mut().unwrap().shift_remove("githubState");
    }
    Ok(item)
}

// Deletions may remove the newest published event, but must never rewind SSE.
pub fn cursor(db: &Connection) -> Result<i64> {
    Ok(db
        .query_row(
            "SELECT seq FROM sqlite_sequence WHERE name='events'",
            [],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0))
}

pub fn changes(db: &Connection, after: i64) -> Result<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT e.id,coalesce(p.projectId,e.projectId) projectId,coalesce(e.postId,'') postId,
                e.runId,e.seq,e.kind
         FROM events e LEFT JOIN posts p ON p.id=e.postId WHERE e.id>? ORDER BY e.id LIMIT 200",
    )?;
    let rows = stmt
        .query_map([after], object)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(rows)
}

fn default_policy() -> Value {
    json!({"instructions":"","allow":[],"models":[],"model":"","effort":""})
}

// Settings are available even before the first project is created.
pub fn global_ai(db: &Connection) -> Result<Value> {
    let row = db
        .query_row("SELECT data FROM ai_global WHERE id=1", [], |r| {
            r.get::<_, String>(0)
        })
        .optional()?;
    let mut general: Value = match row {
        Some(data) => serde_json::from_str(&data)?,
        None => json!({"version":1,"connection":null,"system":default_policy()}),
    };
    if general.get("inventory").is_none() {
        general["inventory"] = Value::Null;
    }
    Ok(general)
}

// Keep pre-split catalogs usable until the first global scan. After that, only
// project-owned items come from the local copy, even if the global list is empty.
fn project_inventory(common: Value, mut local: Value, id: &str) -> Value {
    if common.is_null() {
        return local;
    }
    if local.is_null() {
        return common;
    }
    let mut items = common["items"].as_array().cloned().unwrap_or_default();
    let unscanned = common["checkedAt"] == "";
    if let Some(rows) = local["items"].as_array() {
        // An app-only import has no PC search timestamp yet.
        items.extend(
            rows.iter()
                .filter(|item| {
                    item["projectId"] == id || (unscanned && item["projectId"].is_null())
                })
                .cloned(),
        );
    }
    local["items"] = Value::Array(items);
    let mut changes = common["changes"].as_array().cloned().unwrap_or_default();
    if let Some(rows) = local["changes"].as_array() {
        changes.extend(
            rows.iter()
                .filter(|change| {
                    let project = &change["before"]["projectId"];
                    project == id || (unscanned && project.is_null())
                })
                .cloned(),
        );
    }
    if !changes.is_empty() {
        local["changes"] = Value::Array(changes);
    } else if let Some(object) = local.as_object_mut() {
        object.remove("changes");
    }
    local
}

pub(crate) fn team_usage(db: &Connection, id: &str) -> Result<Value> {
    let usage: String = db.query_row(
        include_str!("../../../packages/contracts/team-usage-read.sql"),
        [id],
        |row| row.get(0),
    )?;
    Ok(serde_json::from_str(&usage)?)
}

// Read both policy levels in the same snapshot without starting Node or Codex.
pub fn ai(db: &Connection, id: &str) -> Result<Value> {
    let tx = db.unchecked_transaction()?;
    let project = tx
        .query_row(
            "SELECT a.data, json_extract(p.folder,'$.path')
             FROM projects p LEFT JOIN ai_profiles a ON a.projectId=p.id WHERE p.id=?",
            [id],
            |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?,
                    r.get::<_, Option<String>>(1)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| Error::new(404, "프로젝트를 찾지 못했습니다."))?;
    let (project, path) = project;
    let mut general = global_ai(&tx)?;
    let mut local: Value = match project {
        Some(row) => serde_json::from_str(&row)?,
        None => {
            let mut policy = default_policy();
            policy["enabled"] = false.into();
            policy["sources"] = json!([]);
            policy["useGuides"] = false.into();
            json!({"project":policy,"members":{},"inventory":null})
        }
    };
    // A registered folder change cannot carry the old permission into a new tree.
    if local["project"]["autonomy"]["enabled"] == true
        && (path.is_none() || local["autonomyRoot"].as_str() != path.as_deref())
    {
        local["project"]["enabled"] = false.into();
        local["project"]["autonomy"]["enabled"] = false.into();
        local["project"]["sources"] = json!([]);
        if let Some(policy) = local["project"].as_object_mut() {
            policy.remove("discoveryFolders");
        }
    }
    // Match the worker's source paths for legacy profiles, without rewriting stored data.
    if let Some(sources) = local["project"]["sources"].as_array_mut() {
        let mut seen = std::collections::HashSet::new();
        sources.retain_mut(|source| {
            if let Value::String(path) = source {
                *path = path.replace('\\', "/");
                return seen.insert(path.clone());
            }
            true
        });
    }
    let mut recent = Vec::new();
    {
        let mut statement=tx.prepare(
            "SELECT e.createdAt,e.payload FROM events e JOIN posts p ON p.id=e.postId
             WHERE p.projectId=? AND e.kind IN ('tool.observed','context.sent') ORDER BY e.id DESC LIMIT 16"
        )?;
        let mut rows = statement.query([id])?;
        while let Some(row) = rows.next()? {
            let at: String = row.get(0)?;
            let payload: Value = serde_json::from_str(&row.get::<_, String>(1)?)?;
            let activity = &payload["activity"];
            if let Some(names) = activity["names"].as_array() {
                for name in names.iter().take(16 - recent.len()) {
                    recent.push(json!({"name":name,"state":activity["state"],"at":at}));
                }
            }
        }
    }
    let usage = team_usage(&tx, id)?;
    tx.commit()?;
    Ok(
        json!({"teamUsage":usage,"system":general["system"],"version":general["version"],"connection":general["connection"],
        "project":local["project"],"members":local["members"],"inventory":project_inventory(general["inventory"].take(),local["inventory"].take(),id),"recent":recent}),
    )
}

// Use the same latest-round and delivery checks as the inbox, under the
// command's immediate transaction. Reading a report is never a completion.
pub fn completion_allowed(db: &Connection, post_id: &str, body: &Value) -> Result<bool> {
    let from = if body["completed"] == true {
        PENDING_REVIEW
    } else {
        COMPLETED
    };
    Ok(db
        .prepare(&format!(
            "WITH latest AS ({BOARD} WHERE p.id=?1 AND p.version=?2 AND r.id=?3)
             SELECT 1 FROM latest WHERE {from} AND completionRevision=?4
             AND EXISTS(SELECT 1 FROM comments WHERE postId=?1 AND runId=?3 AND id=?5 AND kind='report')"
        ))?
        .exists(params![
            post_id,
            body["expectedVersion"].as_i64(),
            body["runId"].as_str(),
            body["expectedRevision"].as_i64(),
            body["reportId"].as_str(),
        ])?)
}

// CLI and MCP only need counters. One snapshot covers all allowed projects
// without loading task previews, staff or the event cursor for each one.
pub(crate) fn agent_counts(db: &Connection, project_ids: &str) -> Result<Value> {
    let totals = FILTERS
        .iter()
        .filter(|(key, _)| matches!(*key, "running" | "pendingReview" | "approval"))
        .map(|(key, condition)| format!("COUNT(*) FILTER (WHERE {condition}) AS \"{key}\""))
        .collect::<Vec<_>>()
        .join(", ");
    Ok(db.query_row(
        &format!(
            "WITH matches AS (SELECT *,1 assigned FROM ({BOARD} WHERE owner.archived=0
           AND p.projectId IN (SELECT value FROM json_each(?1))))
         SELECT {totals} FROM matches"
        ),
        [project_ids],
        object,
    )?)
}

pub fn list(db: &Connection, query: &Value) -> Result<Value> {
    let status = query["status"].as_str().unwrap_or("all");
    let (_, condition) = FILTERS
        .iter()
        .find(|(name, _)| *name == status)
        .ok_or_else(|| Error::new(422, "목록 상태를 확인해 주세요."))?;
    let order = match query["sort"].as_str().unwrap_or("updated") {
        "updated" if status == "attention" => {
            "CASE WHEN status='reconciling' OR githubState IN ('unknown','incomplete') THEN 0 WHEN approvalPending OR githubState='waiting' THEN 1 ELSE 2 END, updatedAt"
        }
        "updated" => "updatedAt",
        "created" => "createdAt",
        _ => return Err(Error::new(422, "목록 정렬을 확인해 주세요.")),
    };
    let offset = query.get("offset").map_or(Some(0), Value::as_i64);
    let limit = query.get("limit").map_or(Some(30), Value::as_i64);
    let (Some(offset @ 0..=MAX_SAFE_INTEGER), Some(limit @ 1..=100)) = (offset, limit) else {
        return Err(Error::new(422, "목록 범위를 확인해 주세요."));
    };

    let tx = db.unchecked_transaction()?;
    let mut matches = format!("WITH candidates AS ({BOARD} WHERE 1");
    let mut args = Vec::new();
    let board = field(query, "boardId");
    let domain = field(query, "domainId");
    if let Some(project) = field(query, "projectId") {
        tx.query_row("SELECT 1 FROM projects WHERE id=?", [project], |_| Ok(()))
            .optional()?
            .ok_or_else(missing)?;
        matches.push_str(" AND p.projectId=?");
        args.push(project);
        if let Some(id) = domain {
            if !tx
                .prepare("SELECT 1 FROM domains WHERE projectId=? AND id=?")?
                .exists([project, id])?
            {
                return Err(missing());
            }
            if board.is_none() {
                matches.push_str(
                    " AND EXISTS (SELECT 1 FROM task_channels c JOIN boards b ON b.id=c.boardId
                    WHERE c.postId=p.id AND b.projectId=p.projectId AND b.domainId=?)",
                );
                args.push(id);
            }
        }
        if let Some(id) = board {
            tx.query_row(
                "SELECT 1 FROM boards WHERE projectId=? AND id=? AND (?3 IS NULL OR domainId=?3)",
                params![project, id, domain],
                |_| Ok(()),
            )
            .optional()?
            .ok_or_else(missing)?;
            matches.push_str(
                " AND EXISTS (SELECT 1 FROM task_channels c WHERE c.postId=p.id AND c.boardId=?)",
            );
            args.push(id);
        }
    } else if domain.is_some() {
        return Err(Error::new(422, "도메인이 속한 프로젝트를 지정해 주세요."));
    } else if board.is_some() {
        return Err(Error::new(422, "채널이 속한 프로젝트를 지정해 주세요."));
    } else {
        matches.push_str(
            " AND owner.archived=0 AND channel.archived=0 AND coalesce(area.archived,0)=0",
        );
    }
    let q = query["q"]
        .as_str()
        .unwrap_or("")
        .trim_matches(crate::input::is_js_whitespace);
    if !q.is_empty() {
        matches.push_str(
            " AND (instr(lower(p.title),lower(?)) OR instr(lower(p.instruction),lower(?))
              OR instr(lower(owner.name),lower(?)) OR instr(lower(channel.name),lower(?)) OR instr(lower(area.name),lower(?))
              OR EXISTS(SELECT 1 FROM task_routes t JOIN boards b ON b.id=t.boardId JOIN domains d ON d.id=b.domainId
                        WHERE t.postId=p.id AND b.projectId=p.projectId AND (instr(lower(b.name),lower(?)) OR instr(lower(d.name),lower(?))))
              OR EXISTS(SELECT 1 FROM comments c WHERE c.postId=p.id AND instr(lower(c.body),lower(?))))",
        );
        args.extend([q; 8]);
    }
    if let Some(assignee) = field(query, "assignee") {
        matches.push_str(
            " AND EXISTS (SELECT 1 FROM json_each(assignees) WHERE json_extract(value,'$.id')=?)",
        );
        args.push(assignee);
    }
    // Use the same narrow snapshot as storeQueries.ts. Page IDs are internal
    // to this transaction and have already passed the scope and filter checks.
    let assigned = if let Some(scope) = board.or(domain) {
        args.push(scope);
        let column = if board.is_some() {
            "boardId"
        } else {
            "domainId"
        };
        format!(
            "CASE WHEN NOT done THEN EXISTS (SELECT 1 FROM run_channels c
             WHERE c.runId=candidates.runId AND c.{column}=?) ELSE 0 END"
        )
    } else {
        "1".to_owned()
    };
    matches.push_str(&format!(
        "), matches AS MATERIALIZED (
          SELECT id,updatedAt,createdAt,done,status,githubState,approvalPending,completedAt,
                 unread,waitingForAnswer,reviewing,reworking,{assigned} assigned FROM candidates
        ) "
    ));
    let totals = FILTERS
        .iter()
        .map(|(name, filter)| format!("COUNT(*) FILTER (WHERE {filter}) AS \"{name}\""))
        .collect::<Vec<_>>()
        .join(", ");
    let ordering = format!("ORDER BY {order} DESC,id DESC");
    let (status_counts, page) = tx.query_row(
        &format!(
            "{matches}SELECT {totals}, (SELECT json_group_array(id) FROM (
              SELECT id FROM matches WHERE {condition} {ordering} LIMIT {limit} OFFSET {offset}
            )) page FROM matches"
        ),
        params_from_iter(args.iter()),
        |row| {
            let mut counts = object(row)?;
            counts.as_object_mut().unwrap().shift_remove("page");
            Ok((counts, row.get::<_, String>("page")?))
        },
    )?;
    let items = tx
        .prepare(&format!(
            "SELECT * FROM ({BOARD} WHERE p.id IN (SELECT value FROM json_each(?))) {ordering}"
        ))?
        .query_map([page], post)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let last = cursor(&tx)?;
    tx.commit()?;
    let mut counts = json!({});
    for name in ["all", "running", "done", "unread", "stopped"] {
        counts[name] = status_counts[name].clone();
    }
    Ok(
        json!({"items":items, "total":status_counts[status], "counts":counts,
        "statusCounts":status_counts, "cursor":last}),
    )
}

fn check_scope(db: &Connection, query: &Value, project: &Value, post: &str) -> Result<()> {
    let project_id = field(query, "projectId");
    let board = field(query, "boardId");
    let domain = field(query, "domainId");
    if project_id.is_some_and(|id| project != id) {
        return Err(missing());
    }
    if (domain.is_some() || board.is_some())
        && !db
            .prepare("SELECT 1 FROM task_channels c JOIN boards b ON b.id=c.boardId
                WHERE c.postId=? AND b.projectId=? AND (?3 IS NULL OR b.domainId=?3) AND (?4 IS NULL OR b.id=?4)")?
            .exists(params![post, project_id, domain, board])?
    {
        return Err(missing());
    }
    Ok(())
}

pub fn comment_attachments(db: &Connection, ids: [String; 2], files: bool) -> Result<Value> {
    let json: String = db
        .query_row(
            "SELECT images FROM chat_images WHERE postId=? AND commentId=?",
            ids,
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(missing)?;
    // Old image-only rows contain a bare array. Each endpoint returns only
    // the requested kind, even when both were attached to one comment.
    let mut data: Value = serde_json::from_str(&json)?;
    if files {
        if data.is_array() {
            return Ok(json!({"files":[]}));
        }
        Ok(json!({"files":data["files"].take()}))
    } else if data.is_array() {
        Ok(data)
    } else {
        Ok(data["images"].take())
    }
}

pub fn detail(db: &Connection, id: &str, query: &Value) -> Result<Value> {
    let tx = db.unchecked_transaction()?;
    let mut item = tx
        .query_row(&format!("{BOARD} WHERE p.id=?"), [id], post)
        .optional()?
        .ok_or_else(missing)?;
    check_scope(&tx, query, &item["projectId"], id)?;
    let comments = tx
        .prepare(
            "SELECT c.id,c.postId,c.runId,r.round,r.mode,
            (json_extract(r.settings,'$.live') IS NOT NULL) actual,
            json_extract(r.settings,'$.external') external,
            json_extract(r.settings,'$.workflow') workflow,
            json_extract(r.settings,'$.members[0].name') leadName,
            json_extract(r.settings,'$.members[0].position') leadPosition,
            CASE WHEN c.kind='reply' AND c.id GLOB 'director-*' THEN 1 ELSE 0 END director,
            (c.kind IN ('note','reply') AND EXISTS(SELECT 1 FROM commands k
              WHERE k.postId=c.postId AND k.commentId=c.id)) localOnly,
            coalesce(json_array_length(i.images,'$.images'),i.imageCount) imageCount,
            json_array_length(i.images,'$.files') fileCount,
            CASE WHEN c.kind='report' AND r.mode='development' AND r.status='succeeded'
                      AND json_extract(r.settings,'$.live') IS NOT NULL AND json_valid(r.plan)
                 THEN json_extract(r.plan,'$.delivery.appliedAt') END appliedAt,
            c.parentId,c.kind,c.body,c.createdAt,(c.kind!='report' OR c.readAt IS NOT NULL) AS read
         FROM comments c JOIN runs r ON r.id=c.runId
         LEFT JOIN chat_images i ON i.commentId=c.id AND i.postId=c.postId
         WHERE c.postId=? ORDER BY c.rowid",
        )?
        .query_map([id], |row| {
            let mut comment = object(row)?;
            for count in ["imageCount", "fileCount"] {
                if comment[count].as_u64().unwrap_or_default() == 0 {
                    comment.as_object_mut().unwrap().shift_remove(count);
                }
            }
            comment["read"] = row.get::<_, bool>("read")?.into();
            if row.get::<_, bool>("localOnly")? {
                comment["localOnly"] = true.into();
            } else {
                comment.as_object_mut().unwrap().shift_remove("localOnly");
            }
            if row.get::<_, bool>("director")? {
                comment["director"] = true.into();
            } else {
                comment.as_object_mut().unwrap().shift_remove("director");
            }
            Ok(comment)
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (field, sql) in [
        (
            "directorMessages",
            "SELECT commentId,runId,requestKey,state,preview,error,answerId,kind,mode,workflow,sharedCommentId,updatedAt FROM director_messages WHERE postId=? ORDER BY rowid",
        ),
        (
            "addenda",
            "SELECT id,runId,reportId,version,answerId,commentId,body,createdAt FROM report_addenda WHERE postId=? ORDER BY version",
        ),
    ] {
        let rows = tx
            .prepare(sql)?
            .query_map([id], object)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        item[field] = Value::Array(rows);
    }
    if let Some(mut goal) = tx.query_row(
        "SELECT g.id,g.objective,g.criteria,g.baseRound,g.budget,g.state,coalesce(c.automatic,0) automatic,coalesce(c.autoUsed,0) autoUsed FROM task_goals g LEFT JOIN goal_control c ON c.goalId=g.id WHERE g.postId=? AND g.state!='ended'",
        [id], object,
    ).optional()? {
        goal["criteria"] = serde_json::from_str(goal["criteria"].as_str().ok_or_else(Error::internal)?).map_err(|_|Error::internal())?;
        goal["automatic"] = Value::Bool(goal["automatic"] == 1);
        let mut steps=tx.prepare("SELECT s.runId,r.round,s.createdAt,s.step FROM goal_steps s JOIN runs r ON r.id=s.runId WHERE r.postId=? AND s.goalId=? ORDER BY s.seq")?;
        let mut rows=steps.query(params![id,goal["id"].as_str()])?;
        let mut attempts=vec![];
        while let Some(row)=rows.next()? {
           let mut attempt:Value=serde_json::from_str(&row.get::<_,String>(3)?)?;
           attempt["runId"]=row.get::<_,String>(0)?.into();
           attempt["round"]=row.get::<_,i64>(1)?.into();
           attempt["createdAt"]=row.get::<_,String>(2)?.into();
           attempts.push(attempt);
        }
        if !attempts.is_empty(){goal["attempts"]=Value::Array(attempts);}
        item["goal"]=goal;
    }
    tx.commit()?;
    item["comments"] = Value::Array(comments);
    Ok(item)
}

pub fn run(db: &Connection, id: &str, query: &Value) -> Result<Value> {
    let tx = db.unchecked_transaction()?;
    let mut info = tx.query_row(
        "SELECT r.id,r.postId,r.round,p.title,r.instruction,r.mode,p.projectId,r.status,r.seq,r.createdAt,r.settings
         FROM runs r JOIN posts p ON p.id=r.postId WHERE r.id=?",
        [id], object,
    ).optional()?.ok_or_else(missing)?;
    let settings: Value = serde_json::from_str(info["settings"].as_str().unwrap_or(""))?;
    check_scope(
        &tx,
        query,
        &info["projectId"],
        info["postId"].as_str().ok_or_else(missing)?,
    )?;
    if field(query, "postId").is_some_and(|post_id| info["postId"] != post_id) {
        return Err(missing());
    }
    let latest = info["seq"].as_i64().unwrap_or(0);
    let Some(seq @ 1..=MAX_SAFE_INTEGER) = query
        .get("at")
        .map_or(Some(latest), Value::as_i64)
        .filter(|n| *n <= latest)
    else {
        return Err(Error::new(422, "조회할 회차 시점을 확인해 주세요."));
    };

    // A replay must not reveal later statuses, events, or evidence.
    let mut events = Vec::new();
    let mut evidence = Map::new();
    {
        let mut stmt = tx
            .prepare("SELECT payload,evidence FROM events WHERE runId=? AND seq<=? ORDER BY seq")?;
        let mut rows = stmt.query(params![id, seq])?;
        while let Some(row) = rows.next()? {
            events.push(serde_json::from_str::<Value>(&row.get::<_, String>(0)?)?);
            if let Some(raw) = row.get::<_, Option<String>>(1)? {
                evidence.extend(serde_json::from_str::<Map<String, Value>>(&raw)?);
            }
        }
    }
    tx.commit()?;
    if events.len() as i64 != seq {
        return Err(Error::new(500, "회차 기록을 확인할 수 없습니다."));
    }
    info["settings"] = settings;
    info["seq"] = seq.into();
    info["status"] = events.last().unwrap()["status"].clone();
    info["events"] = Value::Array(events);
    info["evidence"] = Value::Object(evidence);
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn fixture() -> Result<Connection> {
        let db = crate::db::open(Path::new(":memory:"), false)?;
        db.execute_batch(
            r#"INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
               SELECT 'b',projectId,id,'테스트','작업','analysis','1','2'
               FROM boards WHERE projectId='p-demo' AND position=0;
               INSERT INTO runs(id,postId,round,instruction,mode,status,seq,createdAt,closedAt,settings)
               SELECT 'r',id,1,instruction,mode,'failed',2,'1','2',
                 json_object('boardId',boardId,'workflow','analysis','members',json_array(json_object('name','팀장')))
               FROM posts;
               INSERT INTO comments VALUES ('c','b','r',NULL,'report','ABC 보고서','2',NULL);
               INSERT INTO events(postId,runId,seq,kind,createdAt,payload,evidence) VALUES
                ('b','r',1,'created','1','{"seq":1,"status":"queued"}','{"a":"first"}'),
                ('b','r',2,'closed','2','{"seq":2,"status":"failed"}','{"a":"latest","b":"second"}');
               INSERT INTO events(projectId,kind,createdAt) VALUES ('p-demo','project.changed','3');"#,
        )?;
        Ok(db)
    }

    #[test]
    fn ai_profile_reads_only_today_and_this_projects_team_calls() -> Result<()> {
        let db = fixture()?;
        db.execute_batch(
            "INSERT INTO project_team_usage(projectId,day,calls,replies,known,tokens) VALUES
             ('p-demo',date('now','+9 hours'),5,4,3,956),
             ('p-demo','2000-01-01',4,4,4,800),
             ('p-tools',date('now','+9 hours'),2,2,2,600);",
        )?;
        let settings = ai(&db, "p-demo")?;
        assert_eq!(settings["teamUsage"]["calls"], 5);
        assert_eq!(settings["teamUsage"]["replies"], 4);
        assert_eq!(settings["teamUsage"]["known"], 3);
        assert_eq!(settings["teamUsage"]["tokens"], 956);
        assert_eq!(settings["teamUsage"]["held"], 0);
        Ok(())
    }

    #[test]
    fn project_sources_match_worker_paths_without_rewriting_profiles() -> Result<()> {
        let db = fixture()?;
        let profile = json!({
            "project": {"sources": [r"src\예시.ts", "other.ts", "src/예시.ts"]},
            "members":{}, "inventory":null
        })
        .to_string();
        db.execute(
            "INSERT INTO ai_profiles(projectId,data) VALUES('p-demo',?)",
            [&profile],
        )?;
        let settings = ai(&db, "p-demo")?;
        assert_eq!(
            settings["project"]["sources"],
            json!(["src/예시.ts", "other.ts"])
        );
        let stored: String = db.query_row(
            "SELECT data FROM ai_profiles WHERE projectId='p-demo'",
            [],
            |row| row.get(0),
        )?;
        assert_eq!(stored, profile);
        Ok(())
    }

    #[test]
    fn director_replies_have_a_boolean_author_flag_only_on_generated_rows() -> Result<()> {
        let db = fixture()?;
        db.execute_batch(
            r#"INSERT INTO comments VALUES ('q','b','r',NULL,'note','질문','3',NULL);
               INSERT INTO comments VALUES ('director-6c74031c-b01d-49fb-aed9-984a0a2362e2','b','r','q','reply','답변','4',NULL);
               INSERT INTO comments VALUES ('x','b','r','q','reply','director-일반 답글','5',NULL);"#,
        )?;
        let item = detail(&db, "b", &json!({}))?;
        let comments = item["comments"].as_array().unwrap();
        assert_eq!(comments[2]["director"], true);
        assert_eq!(comments[2]["parentId"], "q");
        for i in [0, 1, 3] {
            assert!(comments[i].get("director").is_none());
        }
        Ok(())
    }

    #[test]
    fn routed_scope_reads_one_post_and_tracks_its_actual_delivery_state() -> Result<()> {
        let db = fixture()?;
        let (board, domain): (String, String) = db.query_row(
            "SELECT id,domainId FROM boards WHERE projectId='p-demo' AND position=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let scope = json!({"projectId":"p-demo","boardId":board,"domainId":domain});
        let route = json!({"route":scope});
        assert!(detail(&db, "b", &scope).is_err());
        db.execute(
            "INSERT INTO events(postId,runId,seq,kind,createdAt,payload)
             VALUES('b','r',3,'task.assigned','4',?)",
            [json!({"seq":3,"add":[route,route]}).to_string()],
        )?;
        db.execute_batch(
            "UPDATE runs SET seq=3,status='succeeded' WHERE id='r';
            INSERT INTO github_runs VALUES('r','p-demo','checking',1,'{}');",
        )?;
        assert_eq!(
            detail(&db, "b", &scope)?["participantBoards"],
            json!([board])
        );
        assert_eq!(run(&db, "r", &scope)?["postId"], "b");
        let tasks = list(&db, &scope)?;
        assert_eq!(tasks["items"][0]["githubState"], "checking");
        assert_eq!(tasks["statusCounts"]["succeeded"], 0);
        assert_eq!(tasks["statusCounts"]["running"], 1);
        assert_eq!(
            list(&db, &json!({"projectId":"p-demo","domainId":domain}))?["total"],
            1
        );
        assert!(
            run(
                &db,
                "r",
                &json!({"boardId":board,"domainId":"other","projectId":"p-demo"})
            )
            .is_err()
        );
        db.execute_batch("UPDATE github_runs SET state='incomplete'")?;
        let counts = &list(&db, &scope)?["statusCounts"];
        assert_eq!(counts["attention"], 1);
        assert_eq!(counts["failed"], 0);
        assert_eq!(counts["running"], 0);
        db.execute_batch("UPDATE github_runs SET state='failed'")?;
        assert_eq!(list(&db, &scope)?["statusCounts"]["failed"], 1);
        db.execute_batch(
            "INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt)
             VALUES ('r2','b',2,'추가 업무','analysis','queued','5')",
        )?;
        let history = list(&db, &scope)?;
        assert_eq!(history["total"], 1);
        assert_eq!(history["statusCounts"]["running"], 0);
        assert_eq!(history["statusCounts"]["queued"], 0);
        assert_eq!(agent_counts(&db, r#"["p-demo"]"#)?["running"], 1);
        db.execute(
            "INSERT INTO events(postId,runId,seq,kind,createdAt,payload)
             VALUES('b','r2',1,'task.assigned','6',?)",
            [json!({"seq":1,"add":[route]}).to_string()],
        )?;
        assert_eq!(list(&db, &scope)?["statusCounts"]["running"], 1);
        Ok(())
    }

    #[test]
    fn scope_search_totals_archives_and_read_flags() -> Result<()> {
        let db = fixture()?;
        let result = list(&db, &json!({"q":"  abc ","status":"unread"}))?;
        assert_eq!(
            result["counts"],
            json!({"all":1,"running":0,"done":1,"unread":1,"stopped":1})
        );
        let post = &result["items"][0];
        assert_eq!(result["statusCounts"]["failed"], 1);
        assert_eq!(post["preview"], "ABC 보고서");
        assert_eq!(post["previewAt"], "2");
        assert_eq!(post["assignees"], json!([]));
        assert_eq!(post["approvalPending"], false);
        assert_eq!(post["unread"], true);
        assert_eq!(post["actual"], 0);
        assert!(post.get("done").is_none());
        let scope = json!({"projectId":"p-demo","boardId":post["boardId"]});
        let item = detail(&db, "b", &scope)?;
        assert_eq!(item["comments"][0]["read"], false);
        assert_eq!(item["comments"][0]["leadName"], "팀장");
        let mismatch = json!({"projectId":"p-tools","boardId":post["boardId"]});
        assert!(list(&db, &mismatch).is_err());
        assert!(detail(&db, "b", &mismatch).is_err());
        assert!(run(&db, "r", &mismatch).is_err());
        assert!(run(&db, "r", &json!({"postId":"other"})).is_err());
        assert!(list(&db, &json!({"boardId":post["boardId"]})).is_err());
        assert!(detail(&db, "b", &json!({"boardId":post["boardId"]})).is_err());
        assert!(list(&db, &json!({"limit":101})).is_err());
        assert!(list(&db, &json!({"status":"invalid"})).is_err());
        assert!(list(&db, &json!({"sort":"invalid"})).is_err());
        assert_eq!(
            list(&db, &json!({"status":"failed","sort":"created"}))?["total"],
            1
        );
        let page = list(&db, &json!({"offset":1}))?;
        assert_eq!(page["items"], json!([]));
        assert_eq!(page["total"], 1);
        assert!(page["statusCounts"].get("page").is_none());
        db.execute_batch("UPDATE boards SET archived=1")?;
        assert_eq!(list(&db, &json!({}))?["total"], 0);
        assert_eq!(list(&db, &scope)?["total"], 1);
        Ok(())
    }

    #[test]
    fn applying_local_changes_still_requires_owner_review() -> Result<()> {
        let mut db = fixture()?;
        db.execute_batch(
            r#"INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings,plan)
               VALUES ('r2','b',2,'수정','development','succeeded','3','4','{"live":{}}','{"delivery":{}}');
               INSERT INTO comments VALUES ('c2','b','r2',NULL,'report','개발 보고','4',NULL);"#,
        )?;
        let completed = json!({"status":"succeeded"});
        let before = list(&db, &completed)?;
        assert_eq!(before["total"], 0);
        assert_eq!(before["items"], json!([]));
        assert_eq!(before["counts"]["done"], 1);
        assert_eq!(before["statusCounts"]["approval"], 1);
        assert_eq!(list(&db, &json!({"status":"attention"}))?["total"], 1);
        assert_eq!(before["statusCounts"]["pendingReview"], 0);
        let body = json!({"runId":"r2","reportId":"c2","expectedVersion":1,
            "expectedRevision":0,"completed":true});
        let denied = crate::commands::completion(&mut db, "review", "b", &body).unwrap_err();
        assert_eq!(denied.status, 409);
        db.execute(
            "UPDATE runs SET plan=json_set(plan,'$.delivery.appliedAt','5') WHERE id='r2'",
            [],
        )?;
        let after = list(&db, &json!({"status":"pendingReview"}))?;
        assert_eq!(after["total"], 1);
        assert_eq!(after["items"][0]["runId"], "r2");
        assert_eq!(after["statusCounts"]["approval"], 0);
        assert_eq!(after["statusCounts"]["attention"], 1);
        assert_eq!(after["statusCounts"]["succeeded"], 0);
        crate::commands::completion(&mut db, "review", "b", &body)?;
        assert_eq!(list(&db, &completed)?["total"], 1);
        assert_eq!(list(&db, &completed)?["statusCounts"]["attention"], 0);
        Ok(())
    }

    #[test]
    fn project_catalog_keeps_common_and_own_changes_only() {
        let common = json!({"items":[],"changes":[{"before":{"id":"shared"}}]});
        let local = json!({"items":[],"changes":[
            {"before":{"id":"stale"}},
            {"before":{"id":"private","projectId":"q"}},
            {"before":{"id":"mine","projectId":"p"}}
        ]});
        assert_eq!(
            project_inventory(common, local, "p")["changes"],
            json!([{"before":{"id":"shared"}},{"before":{"id":"mine","projectId":"p"}}])
        );
    }

    #[test]
    fn project_catalog_prefers_the_latest_common_scan() {
        let local = json!({"guides":["AGENTS.md"],"items":[{"id":"old"},{"id":"mine","projectId":"p"},{"id":"other","projectId":"q"}]});
        let common = json!({"guides":[],"items":[{"id":"latest"}]});
        assert_eq!(project_inventory(Value::Null, local.clone(), "p"), local);
        let imported = json!({"checkedAt":"","items":[{"id":"added","managed":true}]});
        let before = json!({"items":[{"id":"old"},{"id":"mine","projectId":"p"},{"id":"other","projectId":"q"}]});
        assert_eq!(
            project_inventory(imported, before, "p")["items"],
            json!([{"id":"added","managed":true},{"id":"old"},{"id":"mine","projectId":"p"}])
        );
        assert_eq!(project_inventory(common.clone(), Value::Null, "p"), common);
        assert_eq!(
            project_inventory(common, local, "p"),
            json!({"guides":["AGENTS.md"], "items":[{"id":"latest"},{"id":"mine","projectId":"p"}]})
        );
    }

    #[test]
    fn replay_hides_future_evidence_and_changes_keep_their_project() -> Result<()> {
        let db = fixture()?;
        let first = run(&db, "r", &json!({"at":1}))?;
        assert_eq!(first["status"], "queued");
        assert_eq!(first["events"].as_array().unwrap().len(), 1);
        assert_eq!(first["evidence"], json!({"a":"first"}));
        let last = run(&db, "r", &json!({}))?;
        assert_eq!(last["evidence"], json!({"a":"latest","b":"second"}));
        assert!(run(&db, "r", &json!({"at":3})).is_err());
        let rows = changes(&db, 1)?;
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["projectId"], "p-demo");
        assert_eq!(
            rows[1],
            json!({"id":3,"projectId":"p-demo","postId":"","runId":null,"seq":null,"kind":"project.changed"})
        );
        db.execute_batch("DELETE FROM events WHERE id=3")?;
        assert_eq!(cursor(&db)?, 3);
        assert!(changes(&db, 2)?.is_empty());
        Ok(())
    }
}
