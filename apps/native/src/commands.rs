//! Durable office commands. The HTTP boundary supplies normalized input, including
//! integer versions and trimmed text. Live runs are owned by the Codex bridge.
#[path = "external_posts.rs"]
mod external_posts;
#[path = "workflow.rs"]
mod workflow;
pub use external_posts::record_external;

use crate::{Error, Result, digest, now, projects, uuid};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde_json::{Value, json};

fn required<T>(row: rusqlite::Result<T>) -> Result<T> {
    row.optional()?
        .ok_or_else(|| Error::new(404, "요청한 항목을 찾을 수 없습니다."))
}

// JS stringifies omitted array slots as null. Preserve pre-policy command hashes
// when there is no board or non-empty policy, including explicit empty strings.
fn with_policy(mut args: Value, input: &Value) -> Result<Value> {
    if !input["live"].is_null() {
        return Err(Error::new(422, "실제 실행에는 Codex 실행기가 필요합니다."));
    }
    let fields = ["boardId", "workflow", "criteria", "restrictions"];
    if fields
        .iter()
        .any(|&field| input[field].as_str().is_some_and(|s| !s.is_empty()))
    {
        args.as_array_mut()
            .unwrap()
            .extend(fields.map(|field| input[field].clone()));
    }
    Ok(args)
}

fn command(
    db: &mut Connection,
    key: &str,
    args: Value,
    mutate: impl FnOnce(&Connection) -> Result<Value>,
) -> Result<Value> {
    if key.trim().is_empty() {
        return Err(Error::new(422, "요청 키가 필요합니다."));
    }
    let hash = digest(&args.to_string());
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // Resolve retries under the same lock and before stale-round checks.
    let saved = tx
        .query_row(
            "SELECT hash,postId,runId,commentId FROM commands WHERE key=?",
            [key],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            },
        )
        .optional()?;
    let result = if let Some((old_hash, post_id, run_id, comment_id)) = saved {
        if old_hash != hash {
            return Err(Error::new(
                409,
                "이 요청 키로 이미 다른 요청이 처리되었습니다.",
            ));
        }
        let mut result = json!({"postId": post_id});
        if let Some(id) = run_id {
            result["runId"] = id.into();
        }
        if let Some(id) = comment_id {
            result["commentId"] = id.into();
        }
        result
    } else {
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM project_commands WHERE key=?)",
            [key],
            |row| row.get::<_, bool>(0),
        )? {
            return Err(Error::new(409, "이미 사용한 요청 키입니다."));
        }
        let result = mutate(&tx)?;
        tx.execute(
            "INSERT INTO commands(key,hash,postId,runId,commentId) VALUES(?,?,?,?,?)",
            params![
                key,
                hash,
                result["postId"].as_str(),
                result["runId"].as_str(),
                result["commentId"].as_str()
            ],
        )?;
        result
    };
    tx.commit()?;
    Ok(result)
}

pub fn create(db: &mut Connection, key: &str, body: &Value) -> Result<Value> {
    let args = json!([
        "create",
        body["projectId"],
        body["title"],
        body["instruction"],
        body["mode"]
    ]);
    command(db, key, with_policy(args, body)?, |db| {
        insert_post(db, body, false)
    })
}

pub fn seed(db: &Connection) -> Result<()> {
    let policy = crate::locale::current();
    let body = json!({
        "projectId": "p-demo", "mode": "development",
        "title": policy.seed("주문 목록 검색 조건 유지"),
        "instruction": policy.seed("주문 목록의 검색 조건과 페이지를 복원하고 검증해 주세요.")
    });
    insert_post(db, &body, true)?;
    while advance(db)? {}
    Ok(())
}

fn insert_post(db: &Connection, body: &Value, sample: bool) -> Result<Value> {
    let project_id = body["projectId"].as_str().unwrap_or_default();
    let board_id = body["boardId"].as_str();
    let legacy = board_id.is_none()
        && db.query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE id=? AND folder IS NULL AND version=1)",
            [project_id],
            |row| row.get::<_, bool>(0),
        )?;
    let mut input = body.clone();
    if legacy {
        input["workflow"] = body["mode"].clone();
    }
    let mut settings = projects::snapshot(db, project_id, board_id, &input)?;
    let policy = crate::locale::current();
    let language = if sample {
        policy.language
    } else {
        policy.simulation_language(body["instruction"].as_str().unwrap_or_default())
    };
    settings["responseLanguage"] = language.into();
    let post_id = if sample { "b26".into() } else { uuid() };
    let time = now();
    insert_post_row(db, &post_id, &input, &settings, &time)?;
    let plan = if legacy {
        workflow::legacy(body, sample, language == "en")?
    } else {
        workflow::simulate(body, 1, &settings)?
    };
    let run_id = begin_round(db, &post_id, 1, body, &time, &settings, plan)?;
    Ok(json!({"postId": post_id, "runId": run_id}))
}

fn insert_post_row(
    db: &Connection,
    post_id: &str,
    body: &Value,
    settings: &Value,
    time: &str,
) -> Result<()> {
    db.execute(
        "INSERT INTO posts(id,projectId,title,instruction,mode,createdAt,updatedAt,boardId,workflow,criteria,restrictions)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        params![post_id, body["projectId"].as_str(), body["title"].as_str(), body["instruction"].as_str(),
                body["mode"].as_str(), time, time, settings["boardId"].as_str(), settings["workflow"].as_str(),
                settings["criteria"].as_str(), settings["restrictions"].as_str()],
    )?;
    Ok(())
}

struct Post {
    project: String,
    board: String,
    title: String,
    workflow: String,
    criteria: String,
    restrictions: String,
    version: i64,
    run: String,
    round: i64,
}

fn current(db: &Connection, post_id: &str) -> Result<Post> {
    required(db.query_row(
        "SELECT p.projectId,p.boardId,p.title,p.workflow,p.version,r.id,r.round,p.criteria,p.restrictions
         FROM posts p JOIN runs r ON r.postId=p.id WHERE p.id=? ORDER BY r.round DESC LIMIT 1",
        [post_id],
        |row| {
            Ok(Post {
                project: row.get(0)?,
                board: row.get(1)?,
                title: row.get(2)?,
                workflow: row.get(3)?,
                version: row.get(4)?,
                run: row.get(5)?,
                round: row.get(6)?,
                criteria: row.get(7)?,
                restrictions: row.get(8)?,
            })
        },
    ))
}

fn image_identity(mut args: Value, body: &Value) -> Value {
    if let Some(id) = body.get("chatImagesId") {
        args.as_array_mut()
            .unwrap()
            .extend([json!("images"), id.clone()]);
    }
    args
}

fn claim_images(db: &Connection, post: &str, comment: &str, body: &Value) -> Result<()> {
    if let Some(id) = body["chatImagesId"].as_str() {
        let changed = db.execute(
            "UPDATE chat_images SET commentId=?,expiresAt=NULL WHERE postId=? AND id=? AND commentId IS NULL AND expiresAt>?",
            params![comment, post, id, crate::unix_millis(time::UtcDateTime::now())],
        )?;
        if changed != 1 {
            return Err(Error::new(
                409,
                "첨부 자료가 만료되었거나 다른 대화에 속합니다. 다시 첨부하세요.",
            ));
        }
    }
    Ok(())
}

pub fn cancel_director(
    db: &mut Connection,
    key: &str,
    post: &str,
    comment: &str,
    request: &str,
) -> Result<Value> {
    command(
        db,
        key,
        json!(["director-cancel", post, comment, request]),
        |db| {
            let time = now();
            if db.execute(
                "UPDATE director_messages SET state='cancelled',preview='',error='',updatedAt=?
             WHERE postId=? AND commentId=? AND requestKey=? AND state IN ('reading','writing')",
                params![time, post, comment, request],
            )? != 1
            {
                return Err(Error::new(
                    409,
                    "이미 처리가 끝났거나 변경된 요청입니다. 대화를 확인해 주세요.",
                ));
            }
            db.execute(
                "INSERT INTO events(postId,kind,createdAt) VALUES(?,'director.cancelled',?)",
                params![post, time],
            )?;
            Ok(json!({"postId":post}))
        },
    )
}

pub fn comment(db: &mut Connection, key: &str, post_id: &str, body: &Value) -> Result<Value> {
    let parent = body["parentId"].as_str();
    let text = body["body"].as_str();
    let args = image_identity(json!(["comment", post_id, text, parent]), body);
    command(db, key, args, |db| {
        let post = current(db, post_id)?;
        projects::active_board(db, &post.project, Some(&post.board))?;
        let (run_id, kind) = if let Some(id) = parent {
            let run = required(db.query_row(
                "SELECT runId FROM comments WHERE postId=? AND id=?",
                [post_id, id],
                |row| row.get::<_, String>(0),
            ))?;
            (run, "reply")
        } else {
            (post.run, "note")
        };
        let comment_id = uuid();
        let time = now();
        db.execute(
            "INSERT INTO comments(id,postId,runId,parentId,kind,body,createdAt) VALUES(?,?,?,?,?,?,?)",
            params![comment_id, post_id, run_id, parent, kind, text, time],
        )?;
        claim_images(db, post_id, &comment_id, body)?;
        db.execute(
            "UPDATE posts SET updatedAt=? WHERE id=?",
            params![time, post_id],
        )?;
        db.execute(
            "INSERT INTO events(postId,kind,createdAt) VALUES(?,'comment.created',?)",
            params![post_id, time],
        )?;
        Ok(json!({"postId": post_id, "commentId": comment_id}))
    })
}

pub fn read(db: &mut Connection, key: &str, comment_id: &str) -> Result<Value> {
    command(db, key, json!(["read", comment_id]), |db| {
        let (post_id, unread) = required(db.query_row(
            "SELECT postId,readAt IS NULL FROM comments WHERE id=? AND kind='report'",
            [comment_id],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?)),
        ))?;
        if unread {
            let time = now();
            db.execute(
                "UPDATE comments SET readAt=? WHERE id=?",
                params![time, comment_id],
            )?;
            db.execute(
                "INSERT INTO events(postId,kind,createdAt) VALUES(?,'report.read',?)",
                params![post_id, time],
            )?;
        }
        Ok(json!({"postId": post_id, "commentId": comment_id}))
    })
}

pub fn completion(db: &mut Connection, key: &str, post_id: &str, body: &Value) -> Result<Value> {
    let args = json!([
        "completion",
        post_id,
        body["runId"],
        body["reportId"],
        body["expectedVersion"],
        body["expectedRevision"],
        body["completed"]
    ]);
    command(db, key, args, |db| {
        let post = current(db, post_id)?;
        projects::active_board(db, &post.project, Some(&post.board))?;
        if !crate::queries::completion_allowed(db, post_id, body)? {
            return Err(Error::new(
                409,
                "업무 상태가 변경되었거나 처리를 마치지 않았습니다. 최신 최종 보고를 확인해 주세요.",
            ));
        }
        let time = now();
        let completed = body["completed"] == true;
        // Preserve the revision on reopen: a delayed earlier request must
        // never seal a newly reopened report.
        db.execute(
            "INSERT INTO task_completion(runId,completedAt,revision) VALUES(?,?,1)
             ON CONFLICT(runId) DO UPDATE SET completedAt=excluded.completedAt,revision=revision+1",
            params![post.run, completed.then_some(&time)],
        )?;
        if completed {
            db.execute(
                "UPDATE comments SET readAt=coalesce(readAt,?) WHERE id=?",
                params![time, body["reportId"].as_str()],
            )?;
        }
        db.execute(
            "UPDATE posts SET updatedAt=? WHERE id=?",
            params![time, post_id],
        )?;
        let kind = if completed {
            "post.completed"
        } else {
            "post.reopened"
        };
        db.execute(
            "INSERT INTO events(postId,kind,createdAt) VALUES(?,?,?)",
            params![post_id, kind, time],
        )?;
        Ok(json!({"postId":post_id,"runId":post.run}))
    })
}

pub fn follow_up(db: &mut Connection, key: &str, post_id: &str, body: &Value) -> Result<Value> {
    let args = json!([
        "followUp",
        post_id,
        body["reportId"],
        body["expectedRound"],
        body["expectedVersion"],
        body["instruction"],
        body["mode"]
    ]);
    let mut args = with_policy(args, body)?;
    let expected = body["expectedLastCommentId"].as_str();
    if let Some(id) = expected {
        args.as_array_mut().unwrap().push(id.into());
    }
    command(db, key, image_identity(args, body), |db| {
        let post = current(db, post_id)?;
        if key.starts_with("agent-") && (body.get("goalConsent").is_some()
            || db.prepare("SELECT 1 FROM task_goals g JOIN goal_control c ON c.goalId=g.id WHERE g.postId=?1 AND g.state!='ended' AND c.automatic=1
            UNION ALL SELECT 1 FROM task_completion WHERE runId=?2 AND completedAt IS NOT NULL")?.exists(params![post_id, post.run])?) {
            return Err(Error::new(403, "대표가 업무를 직접 재개하거나 자동 보완 설정을 확인해 주세요."));
        }
        let report_id = body["reportId"].as_str();
        let report_run = required(db.query_row(
            "SELECT runId FROM comments WHERE id=? AND postId=? AND kind='report'",
            params![report_id, post_id],
            |row| row.get::<_, String>(0),
        ))?;
        if report_run != post.run
            || body["expectedRound"] != post.round
            || body["expectedVersion"] != post.version
        {
            return Err(Error::new(
                409,
                "회차가 변경되었습니다. 최신 종료 보고에서 추가 지시를 시작해 주세요.",
            ));
        }

        if let Some(id) = expected {
            let latest: String = db.query_row(
                "SELECT id FROM comments WHERE postId=? ORDER BY rowid DESC LIMIT 1",
                [post_id],
                |row| row.get(0),
            )?;
            if id != latest {
                return Err(Error::new(
                    409,
                    "대화가 변경됐습니다. 최신 메시지를 확인한 뒤 다시 보내세요.",
                ));
            }
        }

        let time = now();
        if db.prepare("SELECT 1 FROM task_goals WHERE postId=? AND (state='paused' OR (state='active' AND baseRound+budget<=?+coalesce((SELECT autoUsed FROM goal_control c WHERE c.goalId=task_goals.id),0)))")?
            .exists(params![post_id, post.round])? {
            return Err(Error::new(409, "목표가 일시정지 상태이거나 추가 회차 한도에 도달했습니다. 목표를 확인하세요."));
        }
        let mut input = body.clone();
        for (field, value) in [
            ("workflow", post.workflow),
            ("criteria", post.criteria),
            ("restrictions", post.restrictions),
        ] {
            if input[field].is_null() {
                input[field] = value.into();
            }
        }
        input["title"] = post.title.into();
        let mut settings = projects::snapshot(db, &post.project, Some(&post.board), &input)?;
        settings["responseLanguage"] = crate::locale::current()
            .simulation_language(input["instruction"].as_str().unwrap_or_default())
            .into();
        let round = post.round + 1;
        let plan = workflow::simulate(&input, round, &settings)?;
        let run_id = begin_round(db, post_id, round, &input, &time, &settings, plan)?;
        let comment_id = uuid();
        db.execute(
            "INSERT INTO comments(id,postId,runId,parentId,kind,body,createdAt)
             VALUES(?,?,?,?,'instruction',?,?)",
            params![
                comment_id,
                post_id,
                run_id,
                report_id,
                body["instruction"].as_str(),
                time
            ],
        )?;
        claim_images(db, post_id, &comment_id, body)?;
        db.execute(
            "UPDATE posts SET version=version+1,updatedAt=? WHERE id=?",
            params![time, post_id],
        )?;
        Ok(json!({"postId": post_id, "runId": run_id, "commentId": comment_id}))
    })
}

fn begin_round(
    db: &Connection,
    post_id: &str,
    round: i64,
    input: &Value,
    time: &str,
    settings: &Value,
    plan: Value,
) -> Result<String> {
    if !settings["live"].is_null() {
        return Err(Error::new(422, "실제 실행에는 Codex 실행기가 필요합니다."));
    }
    let id = if post_id == "b26" && round == 1 {
        "r1".into()
    } else {
        uuid()
    };
    db.execute(
        "INSERT INTO runs(id,postId,round,instruction,mode,status,plan,createdAt,settings)
         VALUES(?,?,?,?,?,'queued',?,?,?)",
        params![
            id,
            post_id,
            round,
            input["instruction"].as_str(),
            input["mode"].as_str(),
            plan.to_string(),
            time,
            settings.to_string()
        ],
    )?;
    publish(
        db,
        &id,
        post_id,
        0,
        &plan["events"][0],
        &plan["evidence"],
        time,
    )?;
    Ok(id)
}

pub fn is_live(db: &Connection, run_id: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM runs WHERE id=? AND json_extract(settings,'$.live') IS NOT NULL)",
        [run_id], |row| row.get(0),
    )?)
}

pub fn tick(db: &mut Connection) -> Result<bool> {
    let pending = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM runs WHERE closedAt IS NULL AND json_extract(settings,'$.live') IS NULL)",
        [], |row| row.get::<_, bool>(0),
    )?;
    if !pending {
        return Ok(false);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let progressed = advance(&tx)?;
    tx.commit()?;
    Ok(progressed)
}

// Read the next step only inside the caller's immediate transaction. Another
// connection could have cancelled or finished the round since the idle check.
fn advance(db: &Connection) -> Result<bool> {
    let active = db
        .query_row(
            "SELECT id,postId,seq,plan FROM runs
         WHERE closedAt IS NULL AND json_extract(settings,'$.live') IS NULL ORDER BY rowid LIMIT 1",
            [],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, usize>(2)?,
                    row.get::<_, String>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((id, post_id, seq, script)) = active else {
        return Ok(false);
    };
    let plan: Value = serde_json::from_str(&script)?;
    publish(
        db,
        &id,
        &post_id,
        seq,
        &plan["events"][seq],
        &plan["evidence"],
        &now(),
    )?;
    Ok(true)
}

pub fn cancel(db: &mut Connection, key: &str, run_id: &str) -> Result<Value> {
    command(db, key, json!(["cancel", run_id]), |db| {
        let (post_id, seq, script, closed) = required(db.query_row(
            "SELECT postId,seq,plan,closedAt IS NOT NULL FROM runs WHERE id=?",
            [run_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, usize>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, bool>(3)?,
                ))
            },
        ))?;
        if closed {
            return Err(Error::new(409, "이미 종료된 회차입니다."));
        }
        if is_live(db, run_id)? {
            return Err(Error::new(
                409,
                "실제 실행은 Codex 실행기에서 중단해 주세요.",
            ));
        }
        let plan: Value = serde_json::from_str(script.as_deref().unwrap_or_default())?;
        let mut states = serde_json::Map::new();
        for step in plan["events"].as_array().into_iter().flatten().take(seq) {
            for node in step["add"].as_array().into_iter().flatten() {
                if let Some(id) = node["id"].as_str() {
                    states.insert(id.into(), node["state"].clone());
                }
            }
            if let Some(changes) = step["changes"].as_object() {
                states.extend(changes.clone());
            }
        }
        states.retain(|_, state| matches!(state.as_str(), Some("queued" | "waiting" | "running")));
        for state in states.values_mut() {
            *state = "cancelled".into();
        }
        let english: bool = db.query_row(
            "SELECT json_extract(settings,'$.responseLanguage') IS 'en' FROM runs WHERE id=?",
            [run_id],
            |r| r.get(0),
        )?;
        let event = json!({
            "seq": seq + 1, "kind": "round.closed", "status": "cancelled", "changes": states,
            "report": {"kind": "report", "source": "team_records", "owner": "lead",
                "summary": if english { "[Simulation] Stopped at the owner's request. No changes were applied to the original." } else { "[합성 보고] 대표 요청으로 작업을 중단했습니다. 원본에 반영된 변경은 없습니다." }}
        });
        let comment_id = publish(db, run_id, &post_id, seq, &event, &Value::Null, &now())?;
        Ok(json!({"postId": post_id, "runId": run_id, "commentId": comment_id}))
    })
}

fn publish(
    db: &Connection,
    run_id: &str,
    post_id: &str,
    seq: usize,
    step: &Value,
    evidence: &Value,
    time: &str,
) -> Result<Option<String>> {
    if step["seq"] != seq + 1 {
        return Err(Error::new(500, "회차 순번이 일치하지 않습니다."));
    }
    let closing = step["kind"] == "round.closed";
    if closing != step["report"].is_object() {
        return Err(Error::new(500, "회차 종료와 보고가 일치하지 않습니다."));
    }
    let mut event = step.clone();
    event["createdAt"] = time.into();
    let comment_id =
        if closing {
            let id = if run_id == "r1" { "c1".into() } else { uuid() };
            event["report"]["id"] = json!(id);
            db.execute(
            "INSERT INTO comments(id,postId,runId,kind,body,createdAt) VALUES(?,?,?,'report',?,?)",
            params![id, post_id, run_id, event["report"]["summary"].as_str(), time],
        )?;
            db.execute(
                "UPDATE posts SET updatedAt=?,version=version+1 WHERE id=?",
                params![time, post_id],
            )?;
            Some(id)
        } else {
            None
        };
    // Never expose evidence from the unpublished suffix of the frozen plan.
    let mut submitted = json!({});
    for key in event["evidence"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        submitted[key] = evidence[key].clone();
    }
    db.execute(
        "INSERT INTO events(postId,runId,seq,kind,createdAt,payload,evidence) VALUES(?,?,?,?,?,?,?)",
        params![post_id, run_id, seq + 1, event["kind"].as_str(), time, event.to_string(), submitted.to_string()],
    )?;
    db.execute(
        "UPDATE runs SET seq=?,status=?,closedAt=?,plan=CASE WHEN ? THEN NULL ELSE plan END WHERE id=?",
        params![seq + 1, event["status"].as_str(), closing.then_some(time), closing, run_id],
    )?;
    Ok(comment_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn failed_last_step_rolls_back_report_and_resumes_once() -> Result<()> {
        let mut db = crate::db::open(Path::new(":memory:"), false)?;
        let input = json!({
            "projectId":"p-demo", "title":"요청", "mode":"analysis", "instruction":"검토", "criteria":""
        });
        let created = create(&mut db, "create", &input)?;
        assert_eq!(create(&mut db, "create", &input)?, created);
        let hash: String =
            db.query_row("SELECT hash FROM commands WHERE key='create'", [], |row| {
                row.get(0)
            })?;
        assert_eq!(
            hash,
            digest(r#"["create","p-demo","요청","검토","analysis"]"#)
        );
        for _ in 0..15 {
            assert!(tick(&mut db)?);
        }
        db.execute_batch(
            "CREATE TRIGGER fail_finish BEFORE UPDATE OF status ON runs
            WHEN NEW.status='succeeded' BEGIN SELECT RAISE(ABORT,'finish fault'); END;",
        )?;
        assert!(tick(&mut db).is_err());
        let counts = |db: &Connection| {
            db.query_row(
            "SELECT seq, (SELECT count(*) FROM events), (SELECT count(*) FROM comments) FROM runs",
            [], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, i64>(2)?)))
        };
        assert_eq!(counts(&db)?, (16, 16, 0));
        db.execute_batch("DROP TRIGGER fail_finish")?;
        assert!(tick(&mut db)?);
        assert!(!tick(&mut db)?);
        assert_eq!(counts(&db)?, (17, 17, 1));
        Ok(())
    }

    #[test]
    fn completion_is_durable_idempotent_and_bound_to_one_reviewed_round() -> Result<()> {
        use crate::queries::{detail, list};
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("office.sqlite");
        let mut db = crate::db::open(&path, true)?;
        let mut other = crate::db::open(&path, false)?;
        let body = json!({"runId":"r1","reportId":"c1","expectedVersion":2,
            "expectedRevision":0,"completed":true});
        let pending = json!({"status":"pendingReview"});
        let initial = list(&db, &pending)?;
        assert_eq!(initial["total"], 1);
        assert_eq!(initial["statusCounts"]["succeeded"], 0);
        for (field, value) in [
            ("runId", json!("other")),
            ("reportId", json!("other")),
            ("expectedVersion", json!(1)),
            ("expectedRevision", json!(1)),
            ("completed", json!(false)),
        ] {
            let mut stale = body.clone();
            stale[field] = value;
            assert_eq!(
                completion(&mut db, "confirm", "b26", &stale)
                    .unwrap_err()
                    .status,
                409
            );
        }
        let response = completion(&mut db, "confirm", "b26", &body)?;
        assert_eq!(response, json!({"postId":"b26","runId":"r1"}));
        assert_eq!(completion(&mut other, "confirm", "b26", &body)?, response);
        assert_eq!(
            completion(&mut other, "second", "b26", &body)
                .unwrap_err()
                .status,
            409
        );
        let hash: String =
            db.query_row("SELECT hash FROM commands WHERE key='confirm'", [], |row| {
                row.get(0)
            })?;
        assert_eq!(hash, digest(r#"["completion","b26","r1","c1",2,0,true]"#));
        drop(db);
        drop(other);
        let mut db = crate::db::open(&path, false)?;
        let saved = detail(&db, "b26", &json!({}))?;
        assert!(saved["completedAt"].is_string());
        assert_eq!(saved["completionRevision"], 1);
        assert_eq!(saved["unread"], false);
        assert_eq!(saved["version"], 2);
        let accepted = list(&db, &pending)?;
        assert_eq!(accepted["total"], 0);
        assert_eq!(accepted["statusCounts"]["succeeded"], 1);
        let reopen = json!({"completed":false,"expectedRevision":1,
            "runId":"r1","reportId":"c1","expectedVersion":2});
        assert_eq!(
            completion(&mut db, "confirm", "b26", &reopen)
                .unwrap_err()
                .status,
            409
        );
        completion(&mut db, "reopen", "b26", &reopen)?;
        assert_eq!(completion(&mut db, "confirm", "b26", &body)?, response);
        assert_eq!(
            completion(&mut db, "stale", "b26", &body)
                .unwrap_err()
                .status,
            409
        );
        let reopened = detail(&db, "b26", &json!({}))?;
        assert!(reopened["completedAt"].is_null());
        assert_eq!(reopened["completionRevision"], 2);
        assert_eq!(list(&db, &pending)?["total"], 1);
        let events: i64 = db.query_row(
            "SELECT count(*) FROM events WHERE kind IN ('post.completed','post.reopened')",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(events, 2);
        let mut approved = body.clone();
        approved["expectedRevision"] = json!(2);
        completion(&mut db, "again", "b26", &approved)?;
        follow_up(
            &mut db,
            "follow",
            "b26",
            &json!({
                "reportId":"c1","expectedRound":1,"expectedVersion":2,"instruction":"재검토","mode":"analysis"
            }),
        )?;
        assert_eq!(list(&db, &pending)?["total"], 0);
        while tick(&mut db)? {}
        let new_round = list(&db, &pending)?;
        assert_eq!(new_round["total"], 1);
        assert_eq!(new_round["items"][0]["round"], 2);
        assert_eq!(new_round["items"][0]["completionRevision"], 0);
        assert!(new_round["items"][0]["completedAt"].is_null());
        Ok(())
    }

    #[test]
    fn a_new_delivery_invalidates_the_earlier_decision_and_requires_fresh_review() -> Result<()> {
        let mut db = crate::db::open(Path::new(":memory:"), true)?;
        let mut body = json!({"runId":"r1","reportId":"c1","expectedVersion":2,
            "expectedRevision":0,"completed":true});
        completion(&mut db, "first", "b26", &body)?;
        db.execute_batch("INSERT INTO github_runs VALUES('r1','p-demo','checking',1,'{}')")?;
        body["expectedRevision"] = json!(2);
        for state in ["checking", "failed", "cancelled", "unknown", "waiting"] {
            db.execute("UPDATE github_runs SET state=?", [state])?;
            assert_eq!(
                completion(&mut db, "retry", "b26", &body)
                    .unwrap_err()
                    .status,
                409
            );
        }
        db.execute_batch("UPDATE github_runs SET state='succeeded'")?;
        let tasks = crate::queries::list(&db, &json!({"status":"pendingReview"}))?;
        assert_eq!(tasks["total"], 1);
        assert_eq!(tasks["statusCounts"]["succeeded"], 0);
        assert_eq!(tasks["items"][0]["completionRevision"], 2);
        completion(&mut db, "retry", "b26", &body)?;
        Ok(())
    }

    #[test]
    fn follow_up_rechecks_the_last_comment_before_starting_a_new_round() -> Result<()> {
        let mut db = crate::db::open(Path::new(":memory:"), true)?;
        let mut body = json!({
            "reportId":"c1", "expectedRound":1, "expectedVersion":2,
            "instruction":"확인", "mode":"analysis", "workflow":"analysis",
            "expectedLastCommentId":"c1"
        });
        let note = comment(&mut db, "new-note", "b26", &json!({"body":"보완"}))?;
        let stale = follow_up(&mut db, "follow", "b26", &body).unwrap_err();
        assert_eq!(stale.status, 409);
        body["expectedLastCommentId"] = note["commentId"].clone();
        let next = follow_up(&mut db, "follow", "b26", &body)?;
        assert_eq!(follow_up(&mut db, "follow", "b26", &body)?, next);
        let hash: String =
            db.query_row("SELECT hash FROM commands WHERE key='follow'", [], |row| {
                row.get(0)
            })?;
        assert_eq!(
            hash,
            digest(&format!(
                r#"["followUp","b26","c1",1,2,"확인","analysis",null,"analysis",null,null,{}]"#,
                note["commentId"]
            ))
        );
        Ok(())
    }

    #[test]
    fn retry_precedes_version_check_and_reply_preserves_original_round() -> Result<()> {
        let mut db = crate::db::open(Path::new(":memory:"), true)?;
        db.execute(
            "UPDATE posts SET criteria=?, restrictions=? WHERE id='b26'",
            params!["회귀 검사 포함", "원본 유지"],
        )?;
        let body = json!({
            "reportId":"c1", "expectedRound":1, "expectedVersion":2,
            "instruction":"추가 검토", "mode":"analysis", "restrictions":"외부 전송 금지"
        });
        let next = follow_up(&mut db, "follow", "b26", &body)?;
        let saved: String = db.query_row(
            "SELECT settings FROM runs WHERE id=?",
            [next["runId"].as_str()],
            |row| row.get(0),
        )?;
        let settings: Value = serde_json::from_str(&saved)?;
        assert_eq!(settings["criteria"], "회귀 검사 포함");
        assert_eq!(settings["restrictions"], "외부 전송 금지");
        assert_eq!(follow_up(&mut db, "follow", "b26", &body)?, next);
        assert!(follow_up(&mut db, "other", "b26", &body).is_err());
        assert!(read(&mut db, "follow", "c1").is_err());
        let hash: String =
            db.query_row("SELECT hash FROM commands WHERE key='follow'", [], |row| {
                row.get(0)
            })?;
        assert_eq!(
            hash,
            digest(
                r#"["followUp","b26","c1",1,2,"추가 검토","analysis",null,null,null,"외부 전송 금지"]"#
            )
        );
        comment(
            &mut db,
            "reply",
            "b26",
            &json!({"parentId":"c1","body":"확인했습니다."}),
        )?;
        read(&mut db, "read", "c1")?;
        read(&mut db, "read-again", "c1")?;
        assert_eq!(
            db.query_row("SELECT runId FROM comments WHERE kind='reply'", [], |row| {
                row.get::<_, String>(0)
            })?,
            "r1"
        );
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM events WHERE kind='report.read'",
                [],
                |row| row.get::<_, i64>(0)
            )?,
            1
        );
        let id = next["runId"].as_str().unwrap();
        assert!(tick(&mut db)?);
        let stopped = cancel(&mut db, "stop", id)?;
        assert_eq!(cancel(&mut db, "stop", id)?, stopped);
        assert!(cancel(&mut db, "stop-again", id).is_err());
        assert!(!tick(&mut db)?);
        let event: String = db.query_row(
            "SELECT payload FROM events WHERE runId=? AND kind='round.closed'",
            [id],
            |row| row.get(0),
        )?;
        let event: Value = serde_json::from_str(&event)?;
        assert_eq!(event["changes"], json!({"F":"cancelled","L":"cancelled"}));
        assert_eq!(event["report"]["id"], stopped["commentId"]);
        Ok(())
    }
}
