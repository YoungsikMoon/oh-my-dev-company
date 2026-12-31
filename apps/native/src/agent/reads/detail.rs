use super::*;

// Only the current round carries the active goal. An earlier review or a
// review for another goal must not be counted as evidence for this one.
fn current_goal(db: &Connection, post: &str, run: &str, round: i64) -> Result<Option<Value>> {
    Ok(db
        .query_row(
            "SELECT g.state,g.budget,max(0,g.baseRound+g.budget-?3-coalesce(a.autoUsed,0)),json_array_length(g.criteria),
                count(*) FILTER (WHERE c.value->>'$.verdict'='verified'),
                count(*) FILTER (WHERE c.value->>'$.verdict'='missing'),
                count(*) FILTER (WHERE c.value->>'$.verdict'='unknown'),
                coalesce(a.automatic,0),coalesce(a.autoUsed,0),
                (SELECT step->>'$.outcome' FROM goal_steps WHERE goalId=g.id AND runId=?2 ORDER BY seq DESC LIMIT 1)
         FROM task_goals g
         LEFT JOIN goal_control a ON a.goalId=g.id
         LEFT JOIN events e ON e.postId=g.postId AND e.runId=?2 AND e.kind='round.closed'
              AND e.payload->>'$.report.goalReview.id'=g.id
         LEFT JOIN json_each(e.payload,'$.report.goalReview.checks') c
         WHERE g.postId=?1 AND g.state!='ended' GROUP BY g.id",
            params![post, run, round],
            |row| {
                let total: i64 = row.get(3)?;
                let verified: i64 = row.get(4)?;
                let missing: i64 = row.get(5)?;
                let unknown: i64 = row.get(6)?;
                let review = (verified + missing + unknown == total).then(|| {
                    json!({
                        "verified":verified,"missing":missing,"unknown":unknown
                    })
                });
                let mut goal=json!({"state":row.get::<_,String>(0)?,"budget":row.get::<_,i64>(1)?,
                    "remaining":row.get::<_,i64>(2)?,"criteriaCount":total,"review":review});
                let automatic: bool=row.get(7)?;
                let used:i64=row.get(8)?;
                if automatic || used>0 {
                    goal["automatic"]=automatic.into();
                    goal["autoUsed"]=used.into();
                }
                if let Some(outcome)=row.get::<_,Option<String>>(9)? {
                    goal["lastOutcome"]=label(&outcome).into();
                }
                Ok(goal)
            },
        )
        .optional()?)
}

pub(super) fn brief(db: &Connection, project: &str, id: &str, round: Option<i64>) -> Result<Value> {
    let query=format!("WITH last AS ({BOARD} WHERE p.projectId=?1 AND p.id=?2),
        summary AS (SELECT id,number,projectId,title,boardId,version,round,runId,commentCount,{STATUS} state,waitingForAnswer,reviewing,reworking FROM last)
        SELECT s.number,s.title,s.boardId,s.version,s.round,s.state,r.id,r.round,r.mode,r.seq,
          json_type(r.settings,'$.live')='object',r.status,g.state,c.id,
          CASE WHEN c.id IS NOT NULL THEN coalesce((SELECT max(version) FROM report_addenda a
              WHERE a.postId=s.id AND a.runId=r.id AND a.reportId=c.id),1) END,
          a.completedAt,coalesce(a.revision,0),s.reviewing,s.reworking,
          CASE WHEN r.mode='development' AND r.status='succeeded' AND json_type(r.settings,'$.live')='object'
              AND json_valid(r.plan) THEN json_extract(r.plan,'$.delivery.appliedAt') END,
          (SELECT json_array_length(e.payload,'$.changedFiles') FROM events e
              WHERE e.runId=r.id AND e.kind='round.closed' ORDER BY e.seq DESC LIMIT 1),
          (SELECT value.value FROM events e, json_each(e.payload,'$.changes') value
              WHERE e.runId=r.id AND value.key IN (SELECT json_extract(n.value,'$.id') FROM events b,json_each(b.payload,'$.add') n
              WHERE b.runId=r.id AND json_extract(n.value,'$.role')='qa')
              ORDER BY e.seq DESC LIMIT 1),
          (SELECT count(DISTINCT json_extract(n.value,'$.role')) FROM events e,json_each(e.payload,'$.add') n
              WHERE e.runId=r.id AND e.kind='task.assigned' AND json_extract(n.value,'$.role') NOT IN ('lead','qa')),
          g.revision, (SELECT id FROM comments q WHERE q.postId=s.id ORDER BY rowid DESC LIMIT 1),
          {REVISION},json_extract(r.settings,'$.external')
        FROM summary s JOIN runs r ON r.postId=s.id AND r.round=coalesce(?3,s.round)
        LEFT JOIN github_runs g ON g.runId=r.id AND g.projectId=s.projectId
        LEFT JOIN comments c ON c.runId=r.id AND c.postId=s.id AND c.kind='report'
        LEFT JOIN task_completion a ON a.runId=r.id");
    db.query_row(&query,params![project,id,round],|r|{
        let latest=r.get::<_,i64>(4)?;
        let selected=r.get::<_,i64>(7)?;
        let raw:String=r.get(11)?;
        let state:String=r.get(5)?;
        let actual=r.get::<_,Option<bool>>(10)?.unwrap_or(false);
        let mode:String=r.get(8)?;
        let applied=r.get::<_,Option<String>>(19)?;
        let github=r.get::<_,Option<String>>(12)?;
        let completed=r.get::<_,Option<String>>(15)?;
        let report=r.get::<_,Option<String>>(13)?;
        let status=if selected==latest{state.as_str()}else{
            match (github.as_deref(),raw.as_str(),completed.as_ref()){
                (Some("failed"),_,_)|(_,"failed",_)=>"failed",
                (Some("cancelled"),_,_)|(_,"cancelled",_)=>"cancelled",
                (_,"succeeded",Some(_))=>"done",
                _=>"superseded"
            }
        };
        let next=match status{
            "approval_pending"=>"owner_approval",
            "review_pending"=>"owner_review",
            "failed"|"cancelled"=>"inspect",
            "waiting" if matches!(github.as_deref(), Some("unknown" | "incomplete"))=>"check_remote",
            "waiting" if raw=="reconciling"=>"check_result",
            "done"|"superseded"=>"none",
            _=>"wait"
        };
        // Only structured execution signals belong in the brief. Narrative
        // caveats and human decisions remain in the versioned report.
        let qa = r.get::<_,Option<String>>(21)?;
        let mut risks = Vec::new();
        if matches!(status,"failed"|"cancelled"){risks.push(status);}
        if matches!(github.as_deref(), Some("unknown" | "incomplete")){risks.push("remote_unconfirmed");}
        if raw=="reconciling"{risks.push("result_unconfirmed");}
        if matches!(qa.as_deref(),Some("changes_requested"|"failed")){risks.push("qa_not_passed");}
        let mut summary=json!({
            "id":id,"number":r.get::<_,i64>(0)?,"projectId":project,"title":label(&r.get::<_,String>(1)?),
            "channelId":r.get::<_,String>(2)?,"revision":r.get::<_,i64>(25)?,"postVersion":r.get::<_,i64>(3)?,
            "runId":r.get::<_,String>(6)?,"round":selected,"seq":r.get::<_,i64>(9)?,
            "mode":mode,"live":actual,"status":status,"nextAction":next,
            "qa":qa,"workers":r.get::<_,i64>(22)?,"risks":risks,
            "approvalPending":status=="approval_pending","completionRevision":r.get::<_,i64>(16)?,
            "reportId":report,"reportVersion":r.get::<_,Option<i64>>(14)?,
            "githubState":github,"changedFiles":r.get::<_,Option<i64>>(20)?,
            "originalModified":if applied.is_some(){Some(true)}else if actual && mode=="development"{None}else{Some(false)}
        });
        if r.get::<_,Option<bool>>(26)?.unwrap_or(false){summary["external"]=true.into();}
        if selected!=latest{summary["latestRound"]=latest.into();}
        if let Some(rev)=r.get::<_,Option<i64>>(23)?{summary["githubRevision"]=rev.into();}
        if let Some(last)=r.get::<_,Option<String>>(24)?{summary["lastCommentId"]=last.into();}
        if actual && selected==latest && r.get::<_,bool>(17)?{summary["reviewing"]=true.into();}
        if actual && selected==latest && r.get::<_,bool>(18)?{summary["reworking"]=true.into();}
        if let Some(at)=applied{summary["appliedAt"]=at.into();}
        Ok(summary)
    }).optional()?.ok_or_else(missing)
}

fn events(db: &Connection, base: &Value, run: &str, page: &Page, args: &Value) -> Result<Value> {
    let after = number(args, "after")?.unwrap_or(page.offset as i64);
    let seq = base["seq"].as_i64().ok_or_else(Error::internal)?;
    if after > seq {
        return Err(stale());
    }
    let mut items = Vec::new();
    let mut cursor = after;
    let mut stmt=db.prepare("SELECT seq,kind,createdAt,payload FROM events WHERE runId=?1 AND seq>?2 ORDER BY seq LIMIT ?3")?;
    let mut rows = stmt.query(params![run, after, page.limit])?;
    while let Some(row) = rows.next()? {
        let number: i64 = row.get(0)?;
        if number != cursor + 1 {
            return Err(stale());
        }
        cursor = number;
        let event: Value = serde_json::from_str(&row.get::<_, String>(3)?)?;
        let mut entry = json!({"seq":number,"kind":row.get::<_,String>(1)?,"at":row.get::<_,String>(2)?,"status":event["status"].as_str()});
        if let Some(changes) = event["changes"].as_object() {
            for (key, value) in changes {
                entry["changes"][label(key)] = safe::property(value);
            }
        }
        for obj in ["attempt", "execution", "activity"] {
            if let Some(node) = event[obj]["node"].as_str() {
                entry["node"] = label(node).into();
            }
        }
        if let Some(state) = event["activity"]["state"].as_str() {
            entry["activity"] = label(state).into();
        }
        if let Some(nodes) = event["add"].as_array() {
            entry["add"]=json!(nodes.iter().map(|n|json!({"node":n["id"],"role":n["role"],"title":safe::property(&n["title"])})).collect::<Vec<_>>());
        }
        items.push(entry);
    }
    if cursor < seq && items.len() < page.limit {
        return Err(stale());
    }
    Ok(
        json!({"id":base["id"],"runId":run,"round":base["round"],"status":base["status"],"revision":base["revision"],
        "seq":seq,"nextAfter":cursor,"hasMore":cursor<seq,"items":items}),
    )
}

fn comments(db: &Connection, id: &str, round: Option<i64>, page: &Page) -> Result<Value> {
    let mut stmt=db.prepare("SELECT c.id,c.runId,r.round,c.kind,c.parentId,c.createdAt,c.body,
        (c.kind IN ('note','reply') AND (EXISTS(SELECT 1 FROM commands k WHERE k.postId=c.postId AND k.commentId=c.id)
        OR EXISTS(SELECT 1 FROM director_messages d WHERE d.postId=c.postId AND d.commentId=c.id AND d.state<>'completed'))) private,
        (SELECT state FROM director_messages d WHERE d.postId=c.postId AND d.commentId=c.id),count(*) OVER(),
        c.kind='report' AND json_extract(r.settings,'$.external')
        FROM comments c JOIN runs r ON r.id=c.runId AND r.postId=c.postId
        WHERE c.postId=?1 AND (?2 IS NULL OR r.round=?2) ORDER BY c.rowid DESC LIMIT ?3 OFFSET ?4")?;
    let mut rows = stmt.query(params![id, round, page.limit, page.offset])?;
    let mut items = Vec::new();
    let mut total = 0;
    while let Some(r) = rows.next()? {
        let mut entry = json!({"id":r.get::<_,String>(0)?,"runId":r.get::<_,String>(1)?,"round":r.get::<_,i64>(2)?,
            "kind":r.get::<_,String>(3)?,"parentId":r.get::<_,Option<String>>(4)?,"at":r.get::<_,String>(5)?});
        if r.get::<_, bool>(7)? {
            entry["localOnly"] = true.into();
        } else {
            let raw: String = r.get(6)?;
            let body = text(&raw, if page.full { 3000 } else { 240 });
            if body != raw {
                entry["redactedOrShortened"] = true.into();
            }
            entry["body"] = body.into();
        }
        if let Some(state) = r.get::<_, Option<String>>(8)? {
            entry["directorState"] = state.into();
        }
        if r.get::<_, Option<bool>>(10)?.unwrap_or(false) {
            entry["external"] = true.into();
        }
        items.push(entry);
        total = r.get(9)?;
    }
    if items.is_empty() && page.offset > 0 {
        return Err(stale());
    }
    Ok(page.window(items, total))
}

fn reports(
    db: &Connection,
    id: &str,
    round: Option<i64>,
    base: &Value,
    page: &Page,
    history: bool,
) -> Result<Value> {
    let query="WITH versions AS (
        SELECT c.runId,c.id reportId,c.id,1 version,c.createdAt,c.body FROM comments c WHERE c.postId=?1 AND c.kind='report'
        UNION ALL SELECT a.runId,a.reportId,a.id,a.version,a.createdAt,a.body FROM report_addenda a WHERE a.postId=?1)
        SELECT v.runId,r.round,v.reportId,v.id,v.version,v.createdAt,v.body,count(*) OVER(),
        v.version=1 AND json_extract(r.settings,'$.external')
        FROM versions v JOIN runs r ON r.id=v.runId AND r.postId=?1
        WHERE (?2 IS NULL OR r.round=?2) ORDER BY r.round DESC,v.version DESC LIMIT ?3 OFFSET ?4";
    let mut stmt = db.prepare(query)?;
    let mut rows = stmt.query(params![
        id,
        if history {
            round
        } else {
            base["round"].as_i64()
        },
        page.limit,
        page.offset
    ])?;
    let mut items = Vec::new();
    let mut total = 0;
    while let Some(r) = rows.next()? {
        let raw: String = r.get(6)?;
        let body = text(
            &raw,
            if page.full {
                16_000
            } else if history {
                150
            } else {
                2500
            },
        );
        let mut item = json!({"runId":r.get::<_,String>(0)?,"round":r.get::<_,i64>(1)?,
            "reportId":r.get::<_,String>(2)?,"id":r.get::<_,String>(3)?,"version":r.get::<_,i64>(4)?,
            "at":r.get::<_,String>(5)?,"body":body,"redactedOrShortened":body!=raw});
        if r.get::<_, Option<bool>>(8)?.unwrap_or(false) {
            item["external"] = true.into();
        }
        items.push(item);
        total = r.get(7)?;
    }
    if items.is_empty() && page.offset > 0 {
        return Err(stale());
    }
    if items.is_empty() && !history {
        return Err(missing());
    }
    let mut result = page.window(items, total);
    if !history {
        result["round"] = base["round"].clone();
        result["reportId"] = base["reportId"].clone();
        result["reportVersion"] = base["reportVersion"].clone();
    }
    result["order"] = "newest_first".into();
    Ok(result)
}

// The author may have submitted the report directly in the desktop app.
// Apply the same grant-safe text and file filters as for other report reads.
fn external_details(db: &Connection, base: &Value, args: &Value) -> Result<Value> {
    if base["external"] != true {
        return Err(missing());
    }
    let raw: Option<String> = db.query_row(
        "SELECT json_extract(settings,'$.externalReport') FROM runs WHERE id=?",
        [base["runId"].as_str().ok_or_else(Error::internal)?],
        |r| r.get(0),
    )?;
    let mut out = json!({"round":base["round"], "available":raw.is_some()});
    let Some(raw) = raw else {
        return Ok(out);
    };
    let mut details: Value = serde_json::from_str(&raw)?;
    if !crate::external_report::valid(&details) {
        return Err(invalid());
    }
    let explicit = args["full"] == true || args.get("fields").is_some();
    for (key, value) in details.as_object_mut().unwrap() {
        if let Some(items) = value.as_array_mut() {
            out["counts"][key] = items.len().into();
            if key == "checks" {
                out["counts"]["failed"] = items
                    .iter()
                    .filter(|item| item["status"] == "failed")
                    .count()
                    .into();
            }
            if !explicit && key != "risks" {
                continue;
            }
            if key == "files" {
                let before = items.len();
                items.retain(|item| item["path"].as_str().is_some_and(safe::file));
                if before > items.len() {
                    out["omittedFiles"] = (before - items.len()).into();
                }
            }
        }
        if clean_external(value) {
            out["redactedOrShortened"] = true.into();
        }
        out[key] = value.take();
    }
    Ok(out)
}

fn clean_external(value: &mut Value) -> bool {
    let mut changed = false;
    match value {
        Value::String(s) => {
            let visible = text(s, 1024);
            changed = *s != visible;
            *s = visible;
        }
        Value::Object(obj) => {
            for (key, item) in obj {
                if key != "id" {
                    changed |= clean_external(item);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                changed |= clean_external(item);
            }
        }
        _ => {}
    }
    changed
}

pub(super) fn get(
    db: &Connection,
    project: &str,
    id: &str,
    op: &str,
    args: &Value,
    page: &Page,
) -> Result<Value> {
    let round = number(args, "round")?;
    let mut base = brief(db, project, id, round)?;
    let run = base["runId"]
        .as_str()
        .ok_or_else(Error::internal)?
        .to_owned();
    if matches!(op, "task.brief" | "task.show" | "task.changes")
        && base.get("latestRound").is_none()
        && let Some(goal) = current_goal(
            db,
            id,
            &run,
            base["round"].as_i64().ok_or_else(Error::internal)?,
        )?
    {
        base["goal"] = goal;
    }
    let external = base["external"] == true;
    let mut data = match op {
        "task.brief" => Ok(base),
        "task.show" => {
            let details=db.query_row("SELECT instruction,createdAt,closedAt,json_extract(settings,'$.workflow'),
                json_extract(settings,'$.criteria'),json_extract(settings,'$.restrictions') FROM runs WHERE id=?",
                [&run],|r|Ok(json!({"instruction":text(&r.get::<_,String>(0)?,if page.full{8000}else{600}),
                    "createdAt":r.get::<_,String>(1)?,"closedAt":r.get::<_,Option<String>>(2)?,"workflow":r.get::<_,Option<String>>(3)?,
                    "criteria":text(&r.get::<_,Option<String>>(4)?.unwrap_or_default(),800),
                    "restrictions":text(&r.get::<_,Option<String>>(5)?.unwrap_or_default(),800)})))?;
            base["details"] = details;
            Ok(base)
        }
        "task.comments" => comments(db, id, round, page),
        "task.external" => external_details(db, &base, args),
        "task.report" | "task.report-history" => {
            reports(db, id, round, &base, page, op == "task.report-history")
        }
        "task.impact" => context::impact(db, &base, &run, page),
        "task.usage" => usage::read_usage(db, &base, &run, page),
        "task.events" => events(db, &base, &run, page, args),
        "task.changes" => {
            let revision = number(args, "sinceRevision")?.ok_or_else(invalid)?;
            let current = base["revision"].as_i64().ok_or_else(Error::internal)?;
            let after = number(args, "after")?;
            let seq = base["seq"].as_i64().ok_or_else(Error::internal)?;
            if revision > current || after.is_some_and(|n| n > seq) {
                return Err(stale());
            }
            if revision == current && after.is_none_or(|n| n == seq) {
                return Ok(
                    json!({"changed":false,"revision":current,"round":base["round"],"seq":seq,"githubRevision":base["githubRevision"]}),
                );
            }
            if after.is_some() {
                base["events"] = events(db, &base, &run, page, args)?;
            }
            base["changed"] = true.into();
            Ok(base)
        }
        "github.status" | "github.preview" | "ci.status" | "ci.failures" => {
            flow::github(db, &base, &run, op, page)
        }
        "task.files" | "task.diff" | "task.commits" | "task.tests" | "task.approval" => {
            flow::delivery(db, &base, &run, op, page)
        }
        _ => flow::snapshot(db, &base, &run, op, args, page),
    }?;
    if external && !matches!(op, "task.comments" | "task.report-history") {
        data["external"] = true.into();
    }
    Ok(data)
}
