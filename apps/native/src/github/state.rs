//! A short SQLite reservation before each side effect, followed by observation.
//! In particular a recovered 'pushing' row never calls Git push.
use super::*;
use std::time::Duration;
use tokio::time::sleep;

fn clock() -> i64 {
    time::UtcDateTime::now().unix_timestamp()
}
fn stage(d: &mut Value, kind: &str, status: &str, title: &str, detail: &str) {
    let idx = d["index"].as_u64().unwrap_or(0) as usize;
    let t = &d["results"][idx];
    let (role, key, url) = match kind {
        "approval" => ("대표", "home", Value::Null),
        "push" => ("운영", "route", t["commitUrl"].clone()),
        "ci" => ("품질 검증", "ciRoute", t["url"].clone()),
        _ => ("기술이사", "home", Value::Null),
    };
    let route = d["scope"]["context"][key].clone();
    let entry = json!({"id":crate::uuid(),"kind":kind,"role":role,"title":title,"status":status,"detail":detail,"route":route,"url":url,"commit":d["commit"],"time":now()});
    if let Some(a) = d["stages"].as_array_mut() {
        a.push(entry);
    }
}
fn notify(db: &Connection, d: &Value, finished: bool) -> Result<()> {
    let p = string(&d["scope"]["context"], "postId")?;
    let run = string(&d["scope"]["context"], "run")?;
    db.execute(
        "INSERT INTO events(postId,kind,createdAt) VALUES(?,'github.changed',?)",
        params![p, now()],
    )?;
    if finished {
        db.execute(
            "UPDATE comments SET readAt=NULL WHERE runId=? AND kind='report'",
            [run],
        )?;
        db.execute(
            "UPDATE posts SET updatedAt=?,version=version+1 WHERE id=?",
            params![now(), p],
        )?;
    }
    Ok(())
}
pub(super) fn reserve(db: &mut Connection, s: Value, key: String, approval: String) -> Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let x = &s["context"];
    let id = string(x, "run")?;
    let p = string(x, "projectId")?;
    busy(&tx, p)?;
    if context(&tx, id)? != *x {
        return Err(bad("승인 대상이 변경되었습니다. 최신 보고를 확인하세요."));
    }
    let rev = x["revision"].as_u64().ok_or_else(Error::internal)? + 1;
    let prev: Option<String> = tx
        .query_row("SELECT data FROM github_runs WHERE runId=?", [id], |r| {
            r.get(0)
        })
        .optional()?;
    let mut old: Value = if let Some(prev) = prev {
        serde_json::from_str(&prev)?
    } else {
        json!({})
    };
    if old["status"] == "succeeded" {
        return Err(bad("이미 완료한 반영입니다."));
    }
    let mut history = old["history"]
        .take()
        .as_array()
        .cloned()
        .unwrap_or_default();
    if old["results"].is_array() {
        history.push(json!({"results":old["results"],"status":old["status"],"report":old["report"],"time":old["updatedAt"]}));
    }
    if history.len() >= 12 {
        return Err(bad(
            "반영 재시도 한도에 도달했습니다. 새 업무에서 다시 검토하세요.",
        ));
    }
    let results = s["targets"]
        .as_array()
        .ok_or_else(Error::internal)?
        .iter()
        .map(|t| json!({"target":t,"status":"waiting","detail":"순서 대기"}))
        .collect::<Vec<_>>();
    let mut d = json!({"key":key,"approval":approval,"status":"running","revision":rev,"index":0,"attempts":0,"startedAt":now(),"updatedAt":now(),"next":0,
 "results":results,"scope":s,"history":history,"commit":s["delivery"]["commit"],"stages":old["stages"].as_array().cloned().unwrap_or_default()});
    let action = if s["delivery"]["applied"] == false {
        "원본 반영과 GitHub 반영을 함께 승인했습니다."
    } else {
        "GitHub 반영을 승인했습니다."
    };
    stage(&mut d, "approval", "succeeded", "대표 승인", action);
    tx.execute("INSERT INTO github_runs(runId,projectId,state,revision,data) VALUES(?,?,'applying',?,?) ON CONFLICT(runId) DO UPDATE SET state='applying',revision=excluded.revision,data=excluded.data",params![id,p,rev,d.to_string()])?;
    notify(&tx, &d, false)?;
    tx.commit()?;
    Ok(())
}
pub(super) fn resume(db: &mut Connection, id: &str, b: &Value) -> Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let rev = b["revision"].as_u64().ok_or_else(Error::internal)?;
    let raw = tx
        .query_row(
            "SELECT data FROM github_runs WHERE runId=? AND state='unknown' AND revision=?",
            params![id, rev],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .ok_or_else(|| bad("이미 원격 대조를 시작했거나 상태가 변경되었습니다."))?;
    let mut d: Value = serde_json::from_str(&raw)?;
    d["next"] = 0.into();
    d["attempts"] = 0.into();
    d["revision"] = (rev + 1).into();
    tx.execute(
        "UPDATE github_runs SET revision=revision+1,data=? WHERE runId=?",
        params![d.to_string(), id],
    )?;
    tx.commit()?;
    Ok(())
}
fn persist(db: &mut Connection, d: &Value, state: &str) -> Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let rev = d["revision"].as_u64().ok_or_else(Error::internal)?;
    let id = string(&d["scope"]["context"], "run")?;
    if tx.execute(
        "UPDATE github_runs SET revision=?,state=?,data=? WHERE runId=? AND revision=?",
        params![rev, state, d.to_string(), id, rev - 1],
    )? != 1
    {
        return Err(bad("다른 처리기가 먼저 진행했습니다."));
    }
    let end = matches!(state, "failed" | "cancelled" | "succeeded");
    if end || state == "pushing" || d["next"] == 0 || state == "unknown" {
        notify(&tx, d, end)?;
    }
    tx.commit()?;
    Ok(())
}
async fn save_step(o: &Arc<Office>, d: &mut Value, state: &'static str, delay: i64) -> Result<()> {
    d["updatedAt"] = now().into();
    d["next"] = if delay == 0 {
        0.into()
    } else {
        (clock() + delay).into()
    };
    d["revision"] = (d["revision"].as_u64().ok_or_else(Error::internal)? + 1).into();
    let data = d.clone();
    o.sql(move |db| persist(db, &data, state)).await?;
    let _ = o.changes.send(None);
    Ok(())
}
fn finish(d: &mut Value, status: &str, message: &str) {
    let idx = d["index"].as_u64().unwrap_or_default() as usize;
    if status != "succeeded" {
        d["results"][idx]["status"] = status.into();
        d["results"][idx]["detail"] = message.into();
    }
    let count = d["results"].as_array().map_or(0, |r| {
        r.iter().filter(|t| t["status"] == "succeeded").count()
    });
    let total = d["results"].as_array().map_or(0, Vec::len);
    let summary = format!("GitHub 반영 및 CI 통과 {count}/{total}곳 · {message}");
    d["status"] = status.into();
    d["report"] = summary.clone().into();
    d["canRemediate"] = (status == "failed"
        && d["results"][idx]["category"]
            .as_str()
            .is_some_and(|v| matches!(v, "코드 결함" | "테스트 실패")))
    .into();
    stage(
        d,
        "decision",
        status,
        if status == "succeeded" {
            "GitHub 최종 보고"
        } else {
            "대표 확인 필요"
        },
        &summary,
    );
}
async fn verify(o: &Arc<Office>, s: &Value, i: usize) -> Result<()> {
    let x = &s["context"];
    let run = string(x, "run")?.to_owned();
    let current = o.sql(move |db| context(db, &run)).await?;
    for key in [
        "projectId",
        "project",
        "config",
        "postId",
        "route",
        "ciRoute",
    ] {
        if x[key] != current[key] {
            return Err(bad("프로젝트 또는 연결 설정이 변경되었습니다."));
        }
    }
    let path = string(&x["project"], "path")?;
    let mut approved = s["delivery"].clone();
    let actual = delivery(o, string(x, "run")?).await?;
    if actual["applied"] == true {
        approved["applied"] = true.into();
    }
    if actual != approved {
        return Err(bad("승인한 원본 또는 커밋과 일치하지 않습니다."));
    }
    let t = &s["targets"][i];
    let mut current = transport::snapshot(path, &x["config"]["targets"][i]).await?;
    current["already"] = (current["head"] == approved["commit"]).into();
    if &current != t {
        return Err(bad("계정, 원격 커밋 또는 대상이 승인 후 변경되었습니다."));
    }
    let l = transport::local(path).await?;
    let applied = actual["applied"] == true;
    // Crash between Git fast-forward and SQLite commit. The original
    // applyWorkspace checks the same tree and recognizes its own commit.
    let recover_local =
        !applied && i == 0 && s["delivery"]["applied"] == false && l["head"] == approved["commit"];
    if l["branch"] != approved["branch"]
        || !recover_local && l["head"] != approved[if applied { "commit" } else { "base" }]
    {
        return Err(bad("원본 브랜치나 커밋이 변경되었습니다."));
    }
    if actual["applied"] != true {
        if i != 0 || s["delivery"]["applied"] != false {
            return Err(bad("원본 승인을 확인하세요."));
        }
        let body = json!({"base":approved["base"],"commit":approved["commit"],"tree":approved["tree"],"reportId":approved["reportId"]});
        bridge::request(o, "apply", string(x, "run")?, &crate::uuid(), &body).await?;
        let mut after = transport::snapshot(path, &x["config"]["targets"][i]).await?;
        after["already"] = (after["head"] == approved["commit"]).into();
        if &after != t {
            return Err(bad(
                "원본 반영 후 대상이 변경되었습니다. GitHub 반영을 중단합니다.",
            ));
        }
        let l = transport::local(path).await?;
        approved["applied"] = true.into();
        if l["branch"] != approved["branch"]
            || l["head"] != approved["commit"]
            || delivery(o, string(x, "run")?).await? != approved
        {
            return Err(bad("원본 반영 결과를 재확인하세요."));
        }
    }
    Ok(())
}

fn remote_state(t: &Value, sha: &str, head: &str) -> &'static str {
    if sha == head {
        "checking"
    } else if t["head"] == head {
        "unchanged"
    } else {
        "changed"
    }
}
async fn advance(o: &Arc<Office>, state: &str, mut d: Value) -> Result<()> {
    let i = d["index"].as_u64().ok_or_else(Error::internal)? as usize;
    let scope = d["scope"].clone();
    let t = &scope["targets"][i];
    let sha = string(&scope["delivery"], "commit")?;
    let repo = string(t, "repo")?;
    let target = format!("{repo} · {}", string(t, "branch")?);
    let mut attempts = d["attempts"].as_u64().unwrap_or(0) + 1;
    if state == "applying" {
        if t["already"] != true {
            match ci::watermark(t, sha).await {
                Ok(id) => d["priorRunId"] = id.into(),
                Err(e) => {
                    finish(&mut d, "failed", &e.message);
                    return save_step(o, &mut d, "failed", 0).await;
                }
            }
        } else {
            d["priorRunId"] = 0.into();
        }
        if let Err(e) = verify(o, &scope, i).await {
            finish(&mut d, "failed", &e.message);
            return save_step(o, &mut d, "failed", 0).await;
        }
        let skip = t["already"] == true;
        d["results"][i]["status"] = "running".into();
        let detail = if skip {
            "이미 반영된 커밋의 원격 상태 재확인"
        } else {
            "승인한 커밋 1개 전송"
        };
        d["results"][i]["detail"] = detail.into();
        stage(&mut d, "push", "running", &target, detail);
        // The durable boundary precedes the only possible write to GitHub.
        save_step(o, &mut d, "pushing", 150).await?;
        if !skip {
            let path = string(&scope["context"]["project"], "path")?;
            let sent = transport::push(path, t, sha).await;
            if sent.is_err() {
                attempts = 1;
            }
        }
    }
    d["attempts"] = attempts.into();
    let head = transport::tip(t).await;
    let status = head
        .as_ref()
        .map(|h| remote_state(t, sha, h))
        .unwrap_or("unknown");
    let probes = d["probes"].as_u64().unwrap_or(0) + 1;
    if status == "changed" || status == "unchanged" && probes >= 3 {
        let msg = if status == "unchanged" {
            "원격에 반영되지 않았습니다. 권한과 보호 규칙을 확인하고 필요한 경우 PR을 만드세요."
        } else {
            "승인 후 원격 브랜치가 변경되었습니다. 반영을 중단했습니다."
        };
        stage(&mut d, "push", "failed", &target, msg);
        finish(&mut d, "failed", msg);
        return save_step(o, &mut d, "failed", 0).await;
    }
    if status != "checking" {
        if d["status"] != "unknown" {
            stage(
                &mut d,
                "push",
                "unknown",
                &target,
                "푸시 재실행 없이 원격 SHA 대조 중",
            );
        }
        d["status"] = "unknown".into();
        d["probes"] = probes.into();
        d["results"][i]["detail"] =
            "원격 결과를 확인하고 있습니다. 자동 재전송은 하지 않습니다.".into();
        return save_step(
            o,
            &mut d,
            "unknown",
            if probes >= 8 { 86400 * 365 * 100 } else { 15 },
        )
        .await;
    }
    d["probes"] = 0.into();
    if d["results"][i]["commitUrl"].is_null() {
        d["results"][i]["commitUrl"] = format!("https://github.com/{repo}/commit/{sha}").into();
        stage(
            &mut d,
            "push",
            "succeeded",
            &target,
            if t["already"] == true {
                "기존 원격 SHA 일치 · 재푸시 생략"
            } else {
                "원격 SHA 일치"
            },
        );
        d["attempts"] = 0.into();
    }
    d["status"] = "running".into();
    let prev = d["results"][i].clone();
    let mut result = match ci::check(t, sha, d["priorRunId"].as_u64().unwrap_or(0)).await {
        Ok(r) => r,
        Err(_) => {
            let mut r = prev.clone();
            r["detail"] = "CI 조회 지연 · 연결과 읽기 권한 확인 중".into();
            r["status"] = "waiting".into();
            r
        }
    };
    result["commitUrl"] = prev["commitUrl"].clone();
    result["target"] = t.clone();
    let mut next = "checking";
    let mut delay = if attempts < 6 { 10 } else { 45 };
    let title = format!("{} · {}", string(t, "workflowName")?, target);
    let changed = ["status", "url", "attempt", "detail"]
        .iter()
        .any(|&k| prev[k] != result[k]);
    d["results"][i] = result.clone();
    let mut status = string(&result, "status")?;
    if status == "succeeded" && transport::tip(t).await.as_deref().ok() != Some(sha) {
        status = "failed";
        result["detail"] = "CI 종료 시점에 원격 SHA를 확인할 수 없습니다.".into();
    }
    let msg = string(&result, "detail")?;
    if changed {
        stage(&mut d, "ci", status, &title, msg)
    }
    match status {
        "failed" | "cancelled" => {
            next = if status == "failed" {
                "failed"
            } else {
                "cancelled"
            };
            delay = 0;
            finish(&mut d, next, msg);
        }
        "succeeded" => {
            delay = 0;
            if scope["targets"].get(i + 1).is_some() {
                d["index"] = (i + 1).into();
                d["attempts"] = 0.into();
                next = "applying";
            } else {
                next = "succeeded";
                finish(&mut d, next, "승인된 모든 대상과 필수 검사를 확인했습니다.");
            }
        }
        _ if attempts >= 100 || attempts >= 15 && result["url"].is_null() => {
            next = "failed";
            delay = 0;
            finish(
                &mut d,
                next,
                "CI 확인 한도에 도달했습니다. 실행 조건과 상태를 확인하세요.",
            );
        }
        _ => {}
    }
    save_step(o, &mut d, next, delay).await
}
fn pending(db: &mut Connection) -> Result<Option<(String, Value)>> {
    let row=db.query_row("SELECT state,data FROM github_runs WHERE state IN ('applying','pushing','checking','unknown') AND coalesce(json_extract(data,'$.next'),0)<=? ORDER BY json_extract(data,'$.updatedAt') LIMIT 1",[clock()],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional()?;
    row.map(|(s, raw)| Ok((s, serde_json::from_str(&raw)?)))
        .transpose()
}
pub(crate) async fn monitor(o: Arc<Office>) {
    if o.demo {
        return;
    }
    let mut done = o.done.clone();
    while !*done.borrow() {
        tokio::select! {
         _=done.changed()=>break,
         _=async{
           sleep(Duration::from_secs(2)).await;
           if let Ok(Some((state,d)))=o.sql(pending).await&&advance(&o,&state,d).await.is_err(){
             eprintln!("GitHub 작업을 저장하지 못했습니다. 이전 상태를 다시 확인합니다.");
           }
         }=>{}
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lost_reply_requires_remote_observation() {
        let t = json!({"head":"base"});
        assert_eq!(remote_state(&t, "candidate", "candidate"), "checking");
        assert_eq!(remote_state(&t, "candidate", "base"), "unchanged");
        assert_eq!(remote_state(&t, "candidate", "another"), "changed");
        let mut d = json!({"index":1,"results":[{"status":"succeeded"},{}],"stages":[]});
        finish(&mut d, "failed", "테스트 실패");
        assert_eq!(d["results"][0]["status"], "succeeded");
        assert_eq!(d["status"], "failed");
        assert!(d["report"].as_str().unwrap().contains("1/2"));
    }
}
