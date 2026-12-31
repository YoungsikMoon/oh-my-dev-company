//! Mutations share the desktop validators and commands. The outer request
//! reservation also covers nontransactional model calls and lost replies.
use super::*;
use crate::{bridge, http, input::text, projects};
use rusqlite::{OptionalExtension, params};
pub(super) const OPS: &[&str] = &[
    "task.discuss",
    "task.draft",
    "task.submit",
    "task.record",
    "task.comment",
    "task.chat",
    "task.reply",
    "task.followup",
    "task.cancel",
    "task.report-apply",
];
const PRIVATE: &str =
    "op IN ('task.draft','task.discuss','task.followup','task.chat','task.reply')";

// Keep the request ID reservation even after removing the private body. A
// previously charged request must not run again when a project is reconnected.
pub(super) fn clear_private(db: &Connection, all: bool) -> Result<()> {
    db.execute(
        &format!(
            "UPDATE agent_requests SET result=NULL
            WHERE {PRIVATE} AND result IS NOT NULL AND
            (?1 OR julianday(createdAt)<=julianday('now','-1 day') OR NOT EXISTS (
                SELECT 1 FROM agent_grants g JOIN projects p ON p.id=g.projectId
                WHERE g.projectId=agent_requests.projectId AND NOT p.archived
                AND g.access IN ('chat','work')))"
        ),
        [all],
    )?;
    Ok(())
}

// A model may finish after revocation or key rotation. Check the original
// grant and record the receipt in one statement, never across a model call.
pub(super) fn record(
    db: &Connection,
    auth: &Access,
    id: &str,
    status: u16,
    result: Option<&str>,
    post: Option<&str>,
) -> Result<()> {
    db.execute(
        &format!(
            "UPDATE agent_requests SET status=?2, postId=coalesce(postId,?4),
            result=CASE WHEN {PRIVATE} AND NOT EXISTS (
                SELECT 1 FROM agent_settings s, agent_grants g JOIN projects p ON p.id=g.projectId
                WHERE s.keyHash=?5 AND s.revision=?6 AND g.projectId=agent_requests.projectId
                AND NOT p.archived AND g.access IN ('chat','work')) THEN NULL ELSE ?3 END
            WHERE id=?1"
        ),
        params![id, status, result, post, auth.hash, auth.version],
    )?;
    Ok(())
}

struct Target {
    project: String,
    task: Option<String>,
    brief: Value,
    board: Value,
    project_version: i64,
    ai_version: i64,
    auto: bool,
    turns: u64,
    daily_warning: Option<(bool, &'static str)>,
    draft: Value,
}
fn key(id: &str) -> String {
    format!("agent-{}", digest(id))
}
fn request_id(args: &Value) -> Result<&str> {
    args["requestId"]
        .as_str()
        .filter(|s| {
            (8..=120).contains(&s.len())
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b":._-".contains(&c))
        })
        .ok_or_else(|| Error::new(422, "8~120자의 고유한 --request-id를 사용하세요."))
}
fn selection(db: &Connection, project: &str, args: &Value) -> Result<Value> {
    let mut q=db.prepare("SELECT b.id FROM boards b JOIN domains d ON d.projectId=b.projectId AND d.id=b.domainId WHERE b.projectId=?1 AND b.active AND NOT b.archived AND NOT d.archived AND (?2 IS NULL OR b.id=?2 OR b.name=?2) AND (?3 IS NULL OR d.id=?3 OR d.name=?3) ORDER BY b.position LIMIT 2")?;
    let ids = q
        .query_map(
            params![project, args["channel"].as_str(), args["domain"].as_str()],
            |r| r.get::<_, String>(0),
        )?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if ids.is_empty()
        || (ids.len() > 1 && (args.get("channel").is_some() || args.get("domain").is_some()))
    {
        return Err(Error::new(
            409,
            "도메인과 채널이 일치하는지 확인하고 채널 ID를 지정하세요.",
        ));
    }
    projects::active_board(db, project, ids.first().map(String::as_str))
}
enum Reservation {
    Ready(Box<Target>),
    Replay(Value),
}
fn reserve(
    db: &mut Connection,
    a: &Access,
    op: &str,
    args: &Value,
    preview: bool,
) -> Result<Reservation> {
    if op == "task.record" {
        crate::input::fields(
            args,
            &[
                "project",
                "domain",
                "channel",
                "title",
                "text",
                "report",
                "details",
                "requestId",
                "confirm",
                "dryRun",
            ],
        )?;
        for k in ["project", "domain", "channel", "title"] {
            text(&args[k], 120)?;
        }
        text(&args["text"], 3000)?;
        text(&args["report"], 12000)?;
        if let Some(details) = args.get("details")
            && !crate::external_report::valid(details)
        {
            return Err(invalid());
        }
        if ["confirm", "dryRun"]
            .iter()
            .any(|k| args.get(*k).is_some_and(|v| !v.is_boolean()))
            || preview && args["confirm"] == true
        {
            return Err(invalid());
        }
        if args.get("requestId").is_some() {
            request_id(args)?;
        }
    } else {
        crate::input::fields(
            args,
            &[
                "project",
                "task",
                "domain",
                "channel",
                "title",
                "text",
                "message",
                "revision",
                "requestId",
                "dryRun",
                "confirm",
                "draft",
                "mode",
                "turns",
            ],
        )?;
        for k in [
            "project", "domain", "channel", "title", "mode", "message", "text",
        ] {
            if args.get(k).is_some() && !args[k].is_string() {
                return Err(invalid());
            }
        }
    }
    if ["text", "title", "report"]
        .iter()
        .filter_map(|k| args[k].as_str())
        .any(reads::sensitive)
        || args.get("details").is_some_and(reads::sensitive_details)
    {
        return Err(Error::new(
            422,
            "인증 정보나 로컬 절대 경로를 제외하고 다시 작성하세요.",
        ));
    }
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    a.check(&tx)?;
    let (project, task) = if args.get("task").is_some() {
        let (project, id) = reads::resolve_task(&tx, args, &a.grants)?;
        (project, Some(id))
    } else {
        (reads::resolve_project(&tx, args, &a.grants)?, None)
    };
    let level = a.grants[&project].as_str().ok_or_else(denied)?;
    let work = matches!(
        op,
        "task.submit" | "task.record" | "task.cancel" | "task.report-apply"
    );
    if (work && level != "work") || level == "read" {
        return Err(denied());
    }
    if !preview {
        if args["confirm"] != true {
            return Err(denied());
        }
        // Keep the reservation so an expired private draft never runs a second time.
        clear_private(&tx, false)?;
        let id = key(request_id(args)?);
        // API 1 arguments were flat. Keep the same ordering for those and
        // canonicalize nested details when switching between CLI and MCP.
        let mut canonical = args.clone();
        canonical.sort_all_objects();
        let fp = digest(&serde_json::to_string(&(op, &project, &task, canonical))?);
        if let Some((prior, result, status)) = tx
            .query_row(
                "SELECT fingerprint,result,status FROM agent_requests WHERE id=?",
                [&id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, Option<String>>(1)?,
                        r.get::<_, Option<u16>>(2)?,
                    ))
                },
            )
            .optional()?
        {
            let replay = match (status, result) {
                _ if fp != prior => Err(Error::new(409, "이미 다른 요청에 사용한 요청 ID입니다.")),
                // A worker can commit its command just before its pipe closes or
                // the native deadline expires. Only a matching command receipt
                // can resolve that uncertainty. Never re-run the operation.
                (Some(s), _) if s != 200 && s < 500 => Err(Error::new(
                    s,
                    "이미 처리한 요청입니다. 업무 상태와 오류를 확인하세요.",
                )),
                (Some(200), Some(body)) => Ok(Reservation::Replay(serde_json::from_str(&body)?)),
                _ => tx
                    .query_row(
                        "SELECT c.postId,c.runId,c.commentId FROM commands c
                         JOIN posts p ON p.id=c.postId
                         WHERE c.key=?1 AND p.projectId=?2 AND (?3 IS NULL OR c.postId=?3)",
                        params![id,project,task],
                        |r| Ok(json!({"postId":r.get::<_,String>(0)?,
                            "runId":r.get::<_,Option<String>>(1)?,
                            "commentId":r.get::<_,Option<String>>(2)?,"recovered":true})),
                    )
                    .optional()?
                    .map(Reservation::Replay)
                    .ok_or_else(|| match status {
                        Some(s) if s >= 500 => Error::new(s, crate::UNKNOWN),
                        _ => Error::new(
                            409,
                            "처리 중이거나 결과를 확인할 수 없습니다. 실행을 반복하지 말고 기존 업무를 확인하세요.",
                        ),
                    }),
            };
            // Only cache expiry has written to this transaction. Keep it even on conflict.
            tx.commit()?;
            return replay;
        }
        tx.execute("INSERT INTO agent_requests(id,op,fingerprint,projectId,postId,createdAt) VALUES(?,?,?,?,?,?)",params![id,op,fp,project,task,crate::now()])?;
    }
    let project_version = tx.query_row(
        "SELECT version FROM projects WHERE id=? AND NOT archived",
        [&project],
        |r| r.get(0),
    )?;
    let ai_version = tx.query_row(
        "SELECT coalesce((SELECT json_extract(data,'$.version') FROM ai_global WHERE id=1),1)",
        [],
        |r| r.get(0),
    )?;
    let (auto, turns, daily_cap): (bool, u64, u64) = tx
        .query_row(
            "SELECT coalesce(json_array_length(data,'$.project.discoveryFolders'),0)>0,
                coalesce(json_extract(data,'$.project.turnBudget'),12),
                coalesce(json_extract(data,'$.project.dailyTeamCalls'),0)
           FROM ai_profiles WHERE projectId=?",
            [&project],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .unwrap_or((false, 12, 0));
    // Never return a project's token counts or other jobs to an external client.
    // The worker rechecks the actual allowance atomically when work starts.
    let daily_warning = if level == "work"
        && daily_cap > 0
        && matches!(op, "task.preview" | "task.submit")
    {
        let usage = crate::queries::team_usage(&tx, &project)?;
        let calls = usage["calls"].as_u64().ok_or_else(invalid)?;
        let held = usage["held"].as_u64().ok_or_else(invalid)?;
        if daily_cap.saturating_sub(calls).saturating_sub(held) < 3 {
            Some((
                true,
                "일일 팀 호출 한도에서 독립 QA까지 필요한 3회가 부족합니다. 앱에서 남은 한도와 진행 중인 업무를 확인하세요.",
            ))
        } else if daily_cap.saturating_sub(calls).saturating_sub(held) < turns {
            Some((
                false,
                "일일 팀 호출 잔량으로 이번 업무의 호출 한도가 줄어들 수 있습니다. 앱에서 남은 한도를 확인하세요.",
            ))
        } else if calls.saturating_mul(5) >= daily_cap.saturating_mul(4) {
            Some((
                false,
                "일일 팀 호출 한도의 80% 이상을 사용했습니다. 한국 시간 0시에 초기화합니다.",
            ))
        } else {
            None
        }
    } else {
        None
    };
    let brief = if task.is_some() {
        let brief = reads::read(&tx, "task.brief", args, &a.grants)?;
        if !preview && args["revision"].as_i64() != brief["revision"].as_i64() {
            return Err(Error::new(
                409,
                "최신 업무 요약을 확인하고 --revision을 지정하세요.",
            ));
        }
        if matches!(op, "task.preview" | "task.submit") {
            if brief["status"] == "done" || brief["goal"]["automatic"] == true {
                return Err(Error::new(
                    409,
                    "완료한 업무나 자동 보완이 켜진 업무는 대표가 앱에서 다음 지시를 확인해 주세요.",
                ));
            }
            if brief["goal"]["state"] == "paused" {
                return Err(Error::new(
                    409,
                    "대표가 목표를 일시정지했습니다. 앱에서 재개한 뒤 지시하세요.",
                ));
            }
            if brief["goal"]["remaining"] == 0 {
                return Err(Error::new(
                    409,
                    "목표 실행 한도에 도달했습니다. 대표가 앱에서 결과를 검토해 주세요.",
                ));
            }
        }
        brief
    } else {
        Value::Null
    };
    let mut draft = Value::Null;
    if let Some(reference) = args["draft"].as_str() {
        let old=tx.query_row("SELECT result FROM agent_requests WHERE id=? AND projectId=? AND op IN ('task.draft','task.followup','task.discuss') AND status=200 AND result IS NOT NULL AND postId IS ? AND julianday(createdAt)>julianday('now','-1 day')",params![key(reference),project,task],|r|r.get::<_,String>(0)).optional()?.ok_or_else(stale)?;
        draft = serde_json::from_str(&old)?;
        if draft["projectVersion"] != project_version
            || draft["aiVersion"] != ai_version
            || draft["revision"] != brief["revision"]
        {
            return Err(stale());
        }
    }
    let board = if let Some(id) = brief["channelId"]
        .as_str()
        .or_else(|| draft["draft"]["boardId"].as_str())
    {
        if args.get("channel").is_some() || args.get("domain").is_some() {
            return Err(invalid());
        }
        projects::active_board(&tx, &project, Some(id))?
    } else if matches!(op, "task.discuss" | "task.draft") && args.get("channel").is_none() {
        if let Some(domain) = args["domain"].as_str().or(draft["domainId"].as_str()) {
            let mut q=tx.prepare("SELECT id,name FROM domains WHERE projectId=?1 AND NOT archived AND (id=?2 OR name=?2) LIMIT 2")?;
            let choices = q
                .query_map(params![project, domain], |r| {
                    Ok(json!({"domainId":r.get::<_,String>(0)?,"domainName":r.get::<_,String>(1)?}))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            if choices.len() != 1 {
                return Err(Error::new(409, "해당 프로젝트의 도메인 ID를 확인하세요."));
            }
            choices.into_iter().next().ok_or_else(invalid)?
        } else {
            Value::Null
        }
    } else {
        selection(&tx, &project, args)?
    };
    if task.is_none()
        && !matches!(
            op,
            "task.submit" | "task.record" | "task.preview" | "task.discuss" | "task.draft"
        )
    {
        return Err(invalid());
    }
    if task.is_some() && matches!(op, "task.discuss" | "task.draft") {
        return Err(invalid());
    }
    tx.commit()?;
    Ok(Reservation::Ready(Box::new(Target {
        project,
        task,
        brief,
        board,
        project_version,
        ai_version,
        auto,
        turns,
        daily_warning,
        draft,
    })))
}
fn submission(t: &Target, args: &Value, demo: bool) -> Result<Value> {
    let draft = &t.draft["draft"];
    if !t.draft.is_null()
        && (draft.is_null()
            || ["text", "title", "mode"]
                .iter()
                .any(|k| args.get(k).is_some()))
    {
        return Err(invalid());
    }
    let instruction = text(args.get("text").unwrap_or(&draft["instruction"]), 3000)?;
    let mode = args["mode"]
        .as_str()
        .or(draft["mode"].as_str())
        .unwrap_or("analysis");
    if !matches!(mode, "analysis" | "development") {
        return Err(invalid());
    }
    let title = args["title"]
        .as_str()
        .or(draft["title"].as_str())
        .map(String::from)
        .unwrap_or_else(|| {
            instruction
                .lines()
                .next()
                .unwrap_or_default()
                .chars()
                .take(44)
                .collect()
        });
    let mut b = json!({"mode":mode,"instruction":instruction});
    if t.task.is_some() {
        b["reportId"] = t.brief["reportId"].clone();
        b["expectedVersion"] = t.brief["postVersion"].clone();
        b["expectedRound"] = t.brief["round"].clone();
        if let Some(last) = t.brief.get("lastCommentId") {
            b["expectedLastCommentId"] = last.clone()
        }
    } else {
        b["title"] = title.into();
        b["boardId"] = t.board["id"].clone();
        b["projectId"] = t.project.clone().into();
    }
    for k in ["criteria", "restrictions", "workflow"] {
        if let Some(s) = draft[k].as_str() {
            b[k] = s.into()
        }
    }
    if !demo {
        let n = args
            .get("turns")
            .map_or(Some(t.turns), Value::as_u64)
            .ok_or_else(invalid)?;
        if n != t.turns {
            return Err(Error::new(
                409,
                "프로젝트의 자동 실행 한도를 확인하세요. --turns를 생략하면 설정된 한도를 사용합니다.",
            ));
        }
        b["live"] = json!({"auto":true,"turns":n,"version":t.ai_version,"projectVersion":t.project_version});
    }
    crate::input::normalize(&mut b, t.task.is_some(), demo)?;
    Ok(b)
}
async fn run(
    o: &Arc<Office>,
    auth: &Access,
    t: &Target,
    op: &str,
    args: &Value,
    preview: bool,
) -> Result<Value> {
    let b = &t.brief;
    let id = t.task.as_deref().unwrap_or("");
    let mut body = json!({});
    let mut route = vec!["posts", id];
    let mut meta = json!({"projectId":t.project,"projectVersion":t.project_version,"aiVersion":t.ai_version,"revision":b["revision"],"channel":t.board["name"],"channelId":t.board["id"],"domain":t.board["domainName"],"domainId":t.board["domainId"],"demo":o.demo});
    let key = if preview {
        uuid()
    } else {
        key(request_id(args)?)
    };
    let action = match op {
        "task.record" => {
            body = json!({"projectId":t.project,"boardId":t.board["id"],"projectVersion":t.project_version,
                "title":args["title"],"instruction":args["text"],"report":args["report"]});
            meta["title"] = text(&args["title"], 120)?.into();
            meta["reportLength"] = text(&args["report"], 12000)?.encode_utf16().count().into();
            if let Some(details) = args.get("details") {
                body["details"] = details.clone();
                meta["detailFields"] =
                    json!(details.as_object().unwrap().keys().collect::<Vec<_>>());
            }
            meta["external"] = true.into();
            meta["recorded"] = (!preview).into();
            meta["aiExecuted"] = false.into();
            meta["callLimit"] = 0.into();
            meta["selectedFiles"] = 0.into();
            "record"
        }
        "task.preview" | "task.submit" => {
            body = submission(t, args, o.demo)?;
            meta["mode"] = body["mode"].clone();
            meta["title"] = body["title"].clone();
            meta["instruction"] = body["instruction"].clone();
            meta["callLimit"] = body["live"]["turns"].clone();
            if !o.demo
                && let Some((blocked, warning)) = t.daily_warning
            {
                if blocked && !preview {
                    return Err(Error::new(409, warning));
                }
                meta["dailyWarning"] = Error::new(409, warning)
                    .public_message(crate::locale::current().language)
                    .into();
                meta["dailyBlocked"] = blocked.into();
            }
            if t.auto && !o.demo && auth.grants[&t.project] == "work" {
                let title = body["title"]
                    .as_str()
                    .or(b["title"].as_str())
                    .ok_or_else(invalid)?;
                let source=bridge::request(o,"source-preview",&t.project,&key,&json!({"version":t.ai_version,"title":title,"instruction":body["instruction"],"boardId":t.board["id"]})).await?;
                body["live"]["sourceStamp"] = source["stamp"].clone();
                meta["selectedFiles"] = json!(source["files"].as_array().map(Vec::len));
            }
            if t.task.is_none() {
                route = vec!["posts"]
            } else {
                route.push("follow-ups")
            }
            "submit"
        }
        "task.draft" | "task.discuss" => {
            let instruction = text(&args["text"], 3000)?;
            if !preview {
                let mut messages = t
                    .draft
                    .get("messages")
                    .cloned()
                    .unwrap_or_else(|| json!([]));
                messages
                    .as_array_mut()
                    .ok_or_else(invalid)?
                    .push(json!({"role":"user","text":instruction}));
                let mut req = json!({"purpose":if op=="task.draft"{"draft"}else{"discuss"},"version":t.ai_version,"projectVersion":t.project_version,"messages":messages});
                if let Some(channel) = t.board.get("id") {
                    req["boardId"] = channel.clone()
                } else if let Some(domain) = t.board.get("domainId") {
                    req["domainId"] = domain.clone();
                }
                if o.demo {
                    let board = o
                        .sql({
                            let project = t.project.clone();
                            let domain = t.board["domainId"].clone();
                            move |db| {
                                let id=db.query_row("SELECT id FROM boards WHERE projectId=?1 AND active AND NOT archived AND (?2 IS NULL OR domainId=?2) ORDER BY position,id LIMIT 1",params![project,domain.as_str()],|r|r.get::<_,String>(0))?;
                                projects::active_board(db, &project, Some(&id))
                            }
                        })
                        .await?;
                    meta["draft"] = json!({"title":instruction.chars().take(40).collect::<String>(),"instruction":instruction,"mode":"analysis","boardId":t.board.get("id").unwrap_or(&board["id"])});
                    return Ok(meta);
                }
                let current = auth.clone();
                o.sql(move |db| current.check(db)).await?;
                let mut frames = bridge::task_plan(o.clone(), &t.project, &key, req)?;
                while let Some(frame) = frames.recv().await {
                    match frame["type"].as_str() {
                        Some("result") => {
                            let answer = &frame["value"];
                            if let Some(m) = answer["text"].as_str().filter(|m| !m.is_empty()) {
                                messages
                                    .as_array_mut()
                                    .ok_or_else(invalid)?
                                    .push(json!({"role":"director","text":m}))
                            }
                            meta["messages"] = messages;
                            for k in ["kind", "text", "draft", "options"] {
                                if let Some(v) = answer.get(k) {
                                    meta[k] = v.clone()
                                }
                            }
                            return Ok(meta);
                        }
                        Some("error") => {
                            return Err(Error::new(
                                409,
                                frame["message"]
                                    .as_str()
                                    .unwrap_or("의논 결과를 확인하세요."),
                            ));
                        }
                        _ => {}
                    }
                }
                return Err(Error::internal());
            }
            "discuss"
        }
        "task.comment" => {
            body["body"] = text(&args["text"], 2000)?.into();
            if let Some(parent) = args.get("message") {
                body["parentId"] = parent.clone()
            }
            route.push("comments");
            "comment"
        }
        "task.chat" | "task.reply" | "task.followup" => {
            let draft = op == "task.followup";
            let msg = if draft && args.get("text").is_none() {
                if crate::locale::current().simulation_language("") == "en" {
                    "Write a follow-up task prompt."
                } else {
                    "후속 업무 지시문을 작성해 주세요."
                }
            } else {
                args["text"].as_str().ok_or_else(invalid)?
            };
            body = json!({"purpose":if draft{"draft"}else{"chat"},"text":msg,"version":t.ai_version,"projectVersion":t.project_version,"runId":b["runId"],"lastCommentId":b["lastCommentId"],"expectedVersion":b["postVersion"]});
            if !draft {
                body["durable"] = true.into()
            }
            if op == "task.reply" {
                body["parentId"] = text(&args["message"], 128)?.into()
            }
            route.push("director");
            "director"
        }
        "task.cancel" => {
            route = vec!["runs", b["runId"].as_str().ok_or_else(invalid)?, "cancel"];
            "cancel"
        }
        "task.report-apply" => {
            body = json!({"runId":b["runId"],"reportId":b["reportId"],"answerId":text(&args["message"],128)?,"expectedVersion":b["postVersion"],"expectedReportVersion":b["reportVersion"],"expectedLastCommentId":b["lastCommentId"]});
            route.push("report-addenda");
            "addendum"
        }
        _ => return Err(invalid()),
    };
    if preview {
        meta["action"] = action.into();
        meta["executed"] = false.into();
        return Ok(meta);
    }
    let a = auth.clone();
    let result = if op == "task.record" {
        // No worker or source preview. Recheck the grant in the same database
        // closure as the desktop command so revoked clients cannot record.
        o.sql(move |db| {
            a.check(db)?;
            crate::commands::record_external(db, &key, &body)
        })
        .await?
    } else {
        o.sql(move |db| a.check(db)).await?;
        http::post(o, &route, key, body).await?
    };
    for k in [
        "postId",
        "runId",
        "commentId",
        "answerId",
        "kind",
        "mode",
        "text",
        "workflow",
        "instruction",
        "completed",
        "reportId",
        "version",
    ] {
        if let Some(value) = result.get(k) {
            meta[k] = value.clone()
        }
    }
    if op == "task.followup" {
        meta["draft"] = json!({"instruction":result.get("instruction").unwrap_or(&result["text"]),"mode":result["mode"],"workflow":result["workflow"]})
    }
    if action == "submit" {
        meta.as_object_mut()
            .ok_or_else(invalid)?
            .remove("instruction");
    }
    Ok(meta)
}
fn check_output(v: &Value) -> Result<()> {
    match v {
        Value::String(s) if reads::sensitive(s) => Err(Error::new(
            409,
            "민감한 내용이 포함될 수 있어 결과를 숨겼습니다. 실행을 반복하지 말고 앱에서 확인하세요.",
        )),
        Value::Array(items) => items.iter().try_for_each(check_output),
        Value::Object(fields) => fields
            .iter()
            .filter(|(k, _)| !k.ends_with("Id"))
            .try_for_each(|(_, v)| check_output(v)),
        _ => Ok(()),
    }
}
pub(super) async fn execute(o: &Arc<Office>, a: &Access, op: &str, args: &Value) -> Result<Value> {
    let preview = op == "task.preview" || args["dryRun"] == true;
    let auth = a.clone();
    let (cmd, payload) = (op.to_owned(), args.clone());
    let target = o
        .sql(move |db| reserve(db, &auth, &cmd, &payload, preview))
        .await?;
    let mut result = match target {
        Reservation::Replay(v) => v,
        Reservation::Ready(t) => {
            let outcome = run(o, a, &t, op, args, preview).await.and_then(|data| {
                check_output(&data)?;
                Ok(data)
            });
            if !preview {
                let id = key(request_id(args)?);
                let (status, result, post) = match &outcome {
                    Ok(v) => (
                        200,
                        Some(v.to_string()),
                        v["postId"].as_str().map(str::to_string),
                    ),
                    Err(e) => (e.status, None, None),
                };
                let auth = a.clone();
                o.sql(move |db| record(db, &auth, &id, status, result.as_deref(), post.as_deref()))
                    .await?;
                let _ = o.changes.send(None);
            }
            outcome?
        }
    };
    result["op"] = op.into();
    if !preview {
        result["requestId"] = args["requestId"].clone();
        if result.get("draft").is_some() || result.get("messages").is_some() {
            result["draftId"] = args["requestId"].clone()
        }
    }
    result
        .as_object_mut()
        .ok_or_else(invalid)?
        .remove("messages");
    Ok(result)
}
