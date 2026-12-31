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
    if s["allowRepair"] == true {
        stage(
            &mut d,
            "approval",
            "succeeded",
            "CI 보완 1회 허용",
            "코드·테스트 실패 시 같은 자료 범위에서만 새 회차를 시작합니다. 변경된 커밋은 다시 승인해야 합니다.",
        );
    }
    tx.execute("INSERT INTO github_runs(runId,projectId,state,revision,data) VALUES(?,?,'applying',?,?) ON CONFLICT(runId) DO UPDATE SET state='applying',revision=excluded.revision,data=excluded.data",params![id,p,rev,d.to_string()])?;
    notify(&tx, &d, false)?;
    tx.commit()?;
    Ok(())
}
pub(super) fn resume(db: &mut Connection, id: &str, b: &Value) -> Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let rev = b["revision"].as_u64().ok_or_else(Error::internal)?;
    let (raw, checking) = tx
        .query_row(
            "SELECT data,state!='unknown' FROM github_runs WHERE runId=? AND state IN ('unknown','incomplete','failed','cancelled') AND revision=?",
            params![id, rev],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)),
        )
        .optional()?
        .ok_or_else(|| bad("이미 원격 대조를 시작했거나 상태가 변경되었습니다."))?;
    let mut d: Value = serde_json::from_str(&raw)?;
    let idx = d["index"].as_u64().ok_or_else(Error::internal)? as usize;
    if checking {
        if (!d["results"][idx]["commitUrl"].is_string()
            && !d["results"][idx]["proposal"].is_object())
            || matches!(d["repair"]["state"].as_str(), Some("queued" | "started"))
        {
            return Err(bad("기존 반영 결과를 조회할 수 없습니다. 다시 검토하세요."));
        }
        let previous = &d["scope"]["context"];
        let current = context(&tx, id)?;
        busy(&tx, string(previous, "projectId")?)?;
        for key in [
            "project",
            "config",
            "projectPolicy",
            "reportVersion",
            "postId",
        ] {
            if previous[key] != current[key] {
                return Err(bad(
                    "승인한 프로젝트, 대상 또는 보고가 변경되었습니다. 다시 검토하세요.",
                ));
            }
        }
    }
    // Reconciliation is observation only, even if another target was
    // approved before the interruption. Never schedule a push or an AI call.
    d["readOnly"] = true.into();
    d["apiErrors"] = 0.into();
    d["attempts"] = 0.into();
    d["status"] = if checking { "running" } else { "unknown" }.into();
    d["canRemediate"] = false.into();
    d["report"] = Value::Null;
    d["results"][idx]["status"] = "waiting".into();
    d["results"][idx]["detail"] = "기존 반영 결과 대조 중".into();
    d["results"][idx]["category"] = Value::Null;
    d["results"][idx]["issue"] = Value::Null;
    stage(
        &mut d,
        "ci",
        "running",
        "기존 결과 재조회",
        "새 푸시 없이 원격과 CI만 확인합니다.",
    );
    d["next"] = 0.into();
    d["probes"] = 0.into();
    d["paused"] = false.into();
    d["revision"] = (rev + 1).into();
    tx.execute(
        "UPDATE github_runs SET state=?,revision=revision+1,data=? WHERE runId=?",
        params![
            if checking { "checking" } else { "unknown" },
            d.to_string(),
            id
        ],
    )?;
    notify(&tx, &d, false)?;
    tx.commit()?;
    Ok(())
}
// A delivery advances its own revision. Every other part of the approved
// context, including the project policy and report, still has to match.
fn check_approval(db: &Connection, approved: &Value) -> Result<()> {
    let mut current = context(db, string(approved, "run")?)?;
    current["revision"] = approved["revision"].clone();
    if current != *approved {
        return Err(bad(
            "승인 후 프로젝트 설정이나 업무가 변경되었습니다. 최신 보고를 다시 검토하세요.",
        ));
    }
    Ok(())
}

async fn recheck(o: &Arc<Office>, approved: &Value) -> Result<()> {
    let approved = approved.clone();
    o.sql(move |db| check_approval(db, &approved)).await
}

fn persist(db: &mut Connection, d: &Value, state: &str) -> Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let rev = d["revision"].as_u64().ok_or_else(Error::internal)?;
    let id = string(&d["scope"]["context"], "run")?;
    if state == "pushing" {
        // Final check and reservation share the same lock. No remote call
        // is made under it or after a failed compare-and-set.
        check_approval(&tx, &d["scope"]["context"])?;
    }
    if tx.execute(
        "UPDATE github_runs SET revision=?,state=?,data=? WHERE runId=? AND revision=?",
        params![rev, state, d.to_string(), id, rev - 1],
    )? != 1
    {
        return Err(bad("다른 처리기가 먼저 진행했습니다."));
    }
    let end = matches!(state, "failed" | "cancelled" | "succeeded" | "incomplete")
        && !matches!(d["repair"]["state"].as_str(), Some("started" | "blocked"));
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
    let partial = if count > 0 && count < total {
        "부분 성공 · "
    } else {
        ""
    };
    let summary = format!("{partial}GitHub 반영 및 CI 통과 {count}/{total}곳 · {message}");
    d["status"] = status.into();
    d["report"] = summary.clone().into();
    d["canRemediate"] = (status == "failed"
        && d["results"][idx]["category"]
            .as_str()
            .is_some_and(|v| matches!(v, "코드 결함" | "테스트 실패")))
    .into();
    let repair = d["canRemediate"] == true
        && d["readOnly"] != true
        && d["scope"]["allowRepair"] == true
        && d["results"][idx]["event"] == "push";
    if repair {
        d["repair"] = json!({"state":"queued"});
    }
    stage(
        d,
        "decision",
        status,
        if status == "succeeded" {
            "GitHub 최종 보고"
        } else if repair {
            "검사 실패 · 보완 배정 대기"
        } else {
            "대표 확인 필요"
        },
        &summary,
    );
}
async fn refresh_target(path: &str, s: &Value, i: usize) -> Result<Value> {
    let raw = transport::expand(path, &s["context"]["config"]["targets"]).await?;
    let approved = s["targets"].as_array().ok_or_else(Error::internal)?;
    if raw.len() != approved.len()
        || raw
            .iter()
            .zip(approved)
            .any(|(a, b)| a["repo"] != b["repo"] || a["pushRepos"] != b["pushRepos"])
    {
        return Err(bad("승인한 푸시 대상 목록이 변경되었습니다."));
    }
    transport::snapshot(raw.get(i).ok_or_else(Error::internal)?).await
}
async fn verify(o: &Arc<Office>, s: &Value, i: usize, approval: &str) -> Result<()> {
    let x = &s["context"];
    let path = string(&x["project"], "path")?;
    for previous in 0..i {
        if transport::tip(&s["targets"][previous]).await? != s["delivery"]["commit"] {
            return Err(bad(
                "앞서 검증한 원격 브랜치가 변경되어 다음 대상 반영을 중단했습니다.",
            ));
        }
    }
    let mut approved = s["delivery"].clone();
    let actual = delivery(o, string(x, "run")?, s["proposal"].is_object()).await?;
    if actual["applied"] == true {
        approved["applied"] = true.into();
    }
    if actual != approved {
        return Err(bad("승인한 원본 또는 커밋과 일치하지 않습니다."));
    }
    let t = &s["targets"][i];
    let mut current = refresh_target(path, s, i).await?;
    current["already"] = (current["head"] == approved["commit"]).into();
    if s["proposal"].is_object() && pr::inspect(&current, &approved).await? != s["proposal"] {
        return Err(bad("승인한 PR, 리뷰 또는 검사 결과가 달라졌습니다."));
    }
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
        recheck(o, x).await?;
        bridge::request(
            o,
            "github-apply",
            string(x, "run")?,
            &format!("github-apply-{approval}"),
            &json!({}),
        )
        .await?;
        let mut after = refresh_target(path, s, i).await?;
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
            || delivery(o, string(x, "run")?, s["proposal"].is_object()).await? != approved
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
// Persist a failed approval check before leaving the worker. A concurrent
// winner also moves the revision, so the second save cannot overwrite it.
async fn reserve_push(o: &Arc<Office>, d: &mut Value, target: &str, detail: &str) -> Result<bool> {
    let mut sending = d.clone();
    let i = d["index"].as_u64().ok_or_else(Error::internal)? as usize;
    sending["results"][i]["status"] = "running".into();
    sending["results"][i]["detail"] = detail.into();
    stage(&mut sending, "push", "running", target, detail);
    match save_step(o, &mut sending, "pushing", 150).await {
        Ok(()) => {
            *d = sending;
            Ok(true)
        }
        Err(e) if e.status == 409 => {
            finish(d, "failed", &e.message);
            save_step(o, d, "failed", 0).await?;
            Ok(false)
        }
        Err(e) => Err(e),
    }
}

fn unknown_head(d: &mut Value, i: usize, target: &str, error: Option<&Error>, probes: u64) {
    let result = &mut d["results"][i];
    let mut message = "푸시 응답을 확인할 수 없습니다. 재전송 없이 원격 커밋을 대조합니다.";
    if let Some(error) = error {
        transport::mark_unavailable(result, error);
        if let Some(detail) = result["detail"].as_str() {
            message = detail;
        }
    } else {
        result["issue"] = "pushUnknown".into();
    }
    let detail = message.to_owned();
    let paused =
        matches!(result["issue"].as_str(), Some("permission" | "rateLimit")) || probes >= 5;
    result["status"] = "unknown".into();
    result["detail"] = detail.clone().into();
    if d["status"] != "unknown" || paused {
        stage(d, "push", "unknown", target, &detail);
    }
    d["status"] = "unknown".into();
    d["probes"] = probes.into();
    d["paused"] = paused.into();
}

fn conclude_check(d: &mut Value, i: usize, attempts: u64, delay: i64) -> (&'static str, i64) {
    let result = &d["results"][i];
    let msg = result["detail"].as_str().unwrap_or_default().to_owned();
    match result["status"].as_str() {
        Some("failed" | "cancelled" | "incomplete") => {
            let next = match result["status"].as_str() {
                Some("failed") => "failed",
                Some("cancelled") => "cancelled",
                _ => "incomplete",
            };
            finish(d, next, &msg);
            (next, 0)
        }
        Some("succeeded") => {
            if d["scope"]["targets"].get(i + 1).is_some() {
                d["index"] = (i + 1).into();
                d["attempts"] = 0.into();
                if d["readOnly"] == true {
                    d["results"][i + 1]["issue"] = "approval".into();
                    finish(
                        d,
                        "incomplete",
                        "나머지 대상에 반영하려면 다시 검토하고 승인하세요.",
                    );
                    return ("incomplete", 0);
                }
                ("applying", 0)
            } else {
                finish(
                    d,
                    "succeeded",
                    "승인된 모든 대상과 필수 검사를 확인했습니다.",
                );
                ("succeeded", 0)
            }
        }
        _ => {
            let issue = result["issue"].as_str();
            let unavailable = issue == Some("unavailable");
            let failures = if unavailable {
                d["apiErrors"].as_u64().unwrap_or(0) + 1
            } else {
                0
            };
            let limit = attempts >= 40 || attempts >= 15 && result["url"].is_null();
            let stop = matches!(issue, Some("permission" | "rateLimit")) || failures >= 3 || limit;
            let timed_out = limit && issue.is_none();
            d["apiErrors"] = failures.into();
            if stop {
                if timed_out {
                    d["results"][i]["issue"] = "timeout".into();
                    finish(
                        d,
                        "incomplete",
                        "CI 확인 한도에 도달했습니다. 기존 실행 결과를 다시 조회하세요.",
                    );
                } else {
                    finish(d, "incomplete", &msg);
                }
                ("incomplete", 0)
            } else {
                (
                    "checking",
                    if failures > 0 {
                        60 * failures as i64
                    } else {
                        delay
                    },
                )
            }
        }
    }
}

async fn submit_proposal(
    o: &Arc<Office>,
    scope: &Value,
    d: &mut Value,
    target: &str,
) -> Result<()> {
    let t = &scope["targets"][0];
    let delivery = &scope["delivery"];
    let sha = string(delivery, "commit")?;
    let path = string(&scope["context"]["project"], "path")?;
    let mut expected = scope["proposal"].clone();
    let create = expected["mode"] == "create";
    if create && expected["exists"] == false {
        // A response can be lost after the new ref was accepted. Observation
        // of that exact branch and SHA is required before creating the PR.
        let _sent = transport::push(path, t, sha).await;
        expected["exists"] = true.into();
    }
    let mut current = refresh_target(path, scope, 0).await?;
    current["already"] = false.into();
    if current != *t || pr::inspect(t, delivery).await? != expected {
        return Err(bad("PR 대상·커밋 또는 리뷰가 달라져 전송을 중단했습니다."));
    }
    let local = transport::local(path).await?;
    if local["head"] != sha || local["branch"] != delivery["branch"] {
        return Err(bad("승인한 원본 브랜치 또는 커밋이 달라졌습니다."));
    }
    stage(
        d,
        "push",
        "running",
        target,
        if create {
            "PR 생성 승인 확인"
        } else {
            "PR 병합 승인 확인"
        },
    );
    // A second compare-and-set checks the approval inside the transaction
    // directly before a separate create/merge operation.
    save_step(o, d, "pushing", 150).await?;
    pr::submit(t, delivery, &expected).await
}

async fn observe_proposal(
    o: &Arc<Office>,
    scope: &Value,
    d: &mut Value,
    attempts: u64,
) -> Result<()> {
    let t = &scope["targets"][0];
    let delivery = &scope["delivery"];
    let sha = string(delivery, "commit")?;
    let repo = string(t, "repo")?;
    let p = match pr::inspect(t, delivery).await {
        Ok(p) => p,
        Err(e) if e.status == 412 || d["results"][0]["commitUrl"].is_string() => {
            if e.status == 412 {
                d["results"][0]["issue"] = "remoteChanged".into();
            } else {
                transport::mark_unavailable(&mut d["results"][0], &e);
            }
            finish(d, "incomplete", &e.message);
            return save_step(o, d, "incomplete", 0).await;
        }
        Err(e) => {
            let probes = d["probes"].as_u64().unwrap_or(0) + 1;
            unknown_head(d, 0, repo, Some(&e), probes);
            return save_step(o, d, "unknown", 15 * probes as i64).await;
        }
    };
    d["probes"] = 0.into();
    d["results"][0]["proposal"] = p.clone();
    if p["exists"] == true || p["number"].is_u64() {
        d["results"][0]["commitUrl"] = format!("https://github.com/{repo}/commit/{sha}").into();
    }
    let Some(merged) = p["merged"].as_str() else {
        let (issue, detail) = if p["checks"]["status"] == "failed" {
            (
                "prFailed",
                "PR 검사가 실패했습니다. Actions에서 원인을 확인하세요.",
            )
        } else if p["closed"] == true {
            ("prClosed", "PR이 병합되지 않고 닫혔습니다.")
        } else if p["mode"] == "create" {
            (
                "prMissing",
                "PR이 확인되지 않았습니다. 작업 브랜치와 생성 여부를 검토하세요.",
            )
        } else if p["mode"] == "merge" {
            (
                "prApproval",
                "검사를 통과했습니다. PR 병합을 별도로 검토하세요.",
            )
        } else {
            (
                "prReview",
                "PR 리뷰와 필수 검사 또는 저장소 정책을 확인하세요.",
            )
        };
        d["results"][0]["issue"] = issue.into();
        let next = if issue == "prFailed" {
            "failed"
        } else {
            "incomplete"
        };
        finish(d, next, detail);
        return save_step(o, d, next, 0).await;
    };
    let prev = &d["results"][0];
    let mut result = match ci::check(t, merged, 0, prev).await {
        Ok(r) => r,
        Err(e) => {
            let mut r = prev.clone();
            transport::mark_unavailable(&mut r, &e);
            r
        }
    };
    match transport::tip(t).await {
        Ok(current) if current == merged => {}
        Ok(_) => {
            result["status"] = "incomplete".into();
            result["issue"] = "remoteChanged".into();
            result["detail"] = "병합 커밋과 원격 브랜치가 다릅니다.".into();
        }
        Err(e) => transport::mark_unavailable(&mut result, &e),
    }
    result["target"] = t.clone();
    result["proposal"] = p.clone();
    result["mergeUrl"] = format!("https://github.com/{repo}/commit/{merged}").into();
    result["commitUrl"] = prev["commitUrl"].clone();
    d["results"][0] = result.clone();
    d["status"] = "running".into();
    if attempts == 1 || result["status"] == "succeeded" {
        stage(
            d,
            "ci",
            string(&result, "status")?,
            repo,
            string(&result, "detail")?,
        );
    }
    let (next, delay) = conclude_check(d, 0, attempts, if attempts < 6 { 15 } else { 90 });
    save_step(o, d, next, delay).await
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
        // A restart or a refused reservation must stop here, before contacting
        // the remote again. A recovered push still follows observation only.
        if let Err(e) = recheck(o, &scope["context"]).await {
            finish(&mut d, "failed", &e.message);
            return save_step(o, &mut d, "failed", 0).await;
        }
        if d["readOnly"] == true {
            return Err(bad("조회 요청으로는 푸시할 수 없습니다."));
        }
        if t["already"] != true && scope["proposal"].is_null() {
            match ci::watermark(t, sha).await {
                Ok(id) => d["priorRunId"] = id.into(),
                Err(e) => {
                    transport::mark_unavailable(&mut d["results"][i], &e);
                    finish(&mut d, "incomplete", &e.message);
                    return save_step(o, &mut d, "incomplete", 0).await;
                }
            }
        } else {
            d["priorRunId"] = 0.into();
        }
        if let Err(e) = verify(o, &scope, i, string(&d, "approval")?).await {
            if matches!(e.status, 403 | 429 | 503) {
                transport::mark_unavailable(&mut d["results"][i], &e);
            }
            finish(&mut d, "incomplete", &e.message);
            return save_step(o, &mut d, "incomplete", 0).await;
        }
        let skip = t["already"] == true;
        let detail = if scope["proposal"].is_object() {
            if scope["proposal"]["mode"] == "create" {
                "작업 브랜치와 PR 생성 승인"
            } else {
                "PR 병합 승인"
            }
        } else if skip {
            "이미 반영된 커밋의 원격 상태 재확인"
        } else {
            "승인한 커밋 1개 전송"
        };
        // The durable boundary precedes the only possible write to GitHub.
        if !reserve_push(o, &mut d, &target, detail).await? {
            return Ok(());
        }
        if scope["proposal"].is_object() {
            // A dropped response is always reconciled by GET. Never repeat
            // the POST/PUT on restart or a manual status refresh.
            let _submitted = submit_proposal(o, &scope, &mut d, &target).await;
        } else if !skip {
            let path = string(&scope["context"]["project"], "path")?;
            let sent = transport::push(path, t, sha).await;
            if sent.is_err() {
                attempts = 1;
            }
        }
    }
    d["attempts"] = attempts.into();
    if scope["proposal"].is_object() {
        return observe_proposal(o, &scope, &mut d, attempts).await;
    }
    let head = transport::tip(t).await;
    let status = head
        .as_ref()
        .map(|h| remote_state(t, sha, h))
        .unwrap_or("unknown");
    let probes = d["probes"].as_u64().unwrap_or(0) + 1;
    if status == "changed" || status == "unchanged" && d["results"][i]["commitUrl"].is_string() {
        d["results"][i]["issue"] = "remoteChanged".into();
        let msg = "원격 브랜치가 변경되었습니다. 최신 커밋을 확인하고 다시 승인하세요.";
        stage(&mut d, "push", "incomplete", &target, msg);
        finish(&mut d, "incomplete", msg);
        return save_step(o, &mut d, "incomplete", 0).await;
    }
    if status == "unchanged" && probes >= 3 {
        d["results"][i]["issue"] = "notPushed".into();
        let msg =
            "원격에 반영되지 않았습니다. 권한과 보호 규칙을 확인하고 필요한 경우 PR을 만드세요.";
        stage(&mut d, "push", "failed", &target, msg);
        finish(&mut d, "failed", msg);
        return save_step(o, &mut d, "failed", 0).await;
    }
    if status != "checking" {
        if d["results"][i]["commitUrl"].is_string()
            && let Err(error) = &head
        {
            transport::mark_unavailable(&mut d["results"][i], error);
            let (next, delay) = conclude_check(&mut d, i, attempts, 60);
            return save_step(o, &mut d, next, delay).await;
        }
        unknown_head(&mut d, i, &target, head.as_ref().err(), probes);
        return save_step(o, &mut d, "unknown", 15 * probes as i64).await;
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
    let mut result = match ci::check(t, sha, d["priorRunId"].as_u64().unwrap_or(0), &prev).await {
        Ok(r) => r,
        Err(error) => {
            let mut r = prev.clone();
            transport::mark_unavailable(&mut r, &error);
            r
        }
    };
    result["commitUrl"] = prev["commitUrl"].clone();
    result["target"] = t.clone();
    let delay = if attempts < 6 {
        10
    } else if attempts < 15 {
        45
    } else {
        120
    };
    let title = format!("{} · {}", string(t, "workflowName")?, target);
    if result["status"] == "succeeded" {
        match transport::tip(t).await {
            Ok(head) if head == sha => {}
            Ok(_) => {
                result["status"] = "incomplete".into();
                result["issue"] = "remoteChanged".into();
                result["detail"] = "CI 종료 시점에 원격 SHA가 바뀌었습니다.".into();
            }
            Err(error) => transport::mark_unavailable(&mut result, &error),
        }
    }
    let changed = ["status", "url", "attempt", "detail"]
        .iter()
        .any(|&k| prev[k] != result[k]);
    d["results"][i] = result.clone();
    let status = string(&result, "status")?;
    let msg = string(&result, "detail")?;
    if changed {
        stage(&mut d, "ci", status, &title, msg)
    }
    let (next, delay) = conclude_check(&mut d, i, attempts, delay);
    save_step(o, &mut d, next, delay).await
}
fn pending(db: &mut Connection) -> Result<Option<(String, Value)>> {
    let row = db
        .query_row(
            "SELECT state,data FROM github_runs
       WHERE (state IN ('applying','pushing','checking','unknown')
             OR (state='failed' AND json_extract(data,'$.repair.state')='queued'))
         AND coalesce(json_extract(data,'$.paused'),0)=0
         AND coalesce(json_extract(data,'$.next'),0)<=?
       ORDER BY json_extract(data,'$.updatedAt') LIMIT 1",
            [clock()],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    row.map(|(s, raw)| Ok((s, serde_json::from_str(&raw)?)))
        .transpose()
}
// The regular follow-up command is idempotent. Even on a lost worker reply,
// consult its SQLite receipt before indicating that an operator is needed.
fn repair_receipt(db: &Connection, d: &Value, key: &str) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT c.runId FROM commands c JOIN runs child ON c.runId=child.id
        JOIN runs parent ON child.postId=parent.postId AND child.round=parent.round+1
        WHERE c.key=? AND parent.id=? AND c.postId=?
          AND json_extract(child.settings,'$.ciRepair')=parent.id",
            params![
                key,
                string(&d["scope"]["context"], "run")?,
                string(&d["scope"]["context"], "postId")?
            ],
            |r| r.get(0),
        )
        .optional()?)
}
async fn repair(o: &Arc<Office>, mut d: Value) -> Result<()> {
    let id = string(&d["scope"]["context"], "run")?.to_owned();
    let key = format!("ci-repair-{}", string(&d, "approval")?);
    let check = |d: Value, key: String| o.sql(move |db| repair_receipt(db, &d, &key));
    let mut child = check(d.clone(), key.clone()).await?;
    if child.is_none() && d["scope"]["allowRepair"] == true && d["canRemediate"] == true {
        let _ = bridge::request(o, "ci-repair", &id, &key, &json!({})).await;
        child = check(d.clone(), key).await?;
    }
    if let Some(run) = child {
        d["repair"] = json!({"state":"started","runId":run});
        stage(
            &mut d,
            "decision",
            "succeeded",
            "보완 회차 접수",
            "직전 검사 실패를 기술이사에게 전달했습니다. 새 커밋의 자동 반영은 허용하지 않습니다.",
        );
    } else {
        d["repair"] = json!({"state":"blocked"});
        stage(
            &mut d,
            "decision",
            "waiting",
            "보완 범위 재확인",
            "작업 환경과 전송 자료를 검토한 뒤 직접 보완을 요청하세요.",
        );
    }
    save_step(o, &mut d, "failed", 0).await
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
           if let Ok(Some((state,d)))=o.sql(pending).await{
             let result=if state=="failed"{repair(&o,d).await}else{advance(&o,&state,d).await};
             if result.is_err(){eprintln!("GitHub 작업을 저장하지 못했습니다. 이전 상태를 다시 확인합니다.");}
           }
         }=>{}
        }
    }
}
#[cfg(test)]
pub(super) mod local_test;

#[cfg(test)]
mod tests {
    use super::*;
    fn repair_fixture(db: &Connection) -> Result<()> {
        db.execute_batch(
            r#"
          INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
          SELECT 'test',projectId,id,'개발','기능 검증','development','1','2'
          FROM boards WHERE projectId='p-demo' AND position=0;
          INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings,plan)
          VALUES ('original','test',1,'수정','development','succeeded','1','2',
            '{"live":{"auto":true,"turns":6}}',
            '{"delivery":{"sourceDigest":"fixture","paths":["price.js"]}}');
          INSERT INTO github_settings VALUES('p-demo',1,'{"version":1,"enabled":true}');"#,
        )?;
        Ok(())
    }
    #[test]
    fn repair_offer_rechecks_the_goal_before_reserving_an_approval() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut db = crate::db::open(&dir.path().join("office.sqlite"), false)?;
        repair_fixture(&db)?;
        db.execute_batch(
            r#"
            INSERT INTO task_goals VALUES('g','test','목표','["검사"]',1,2,'active','1');
            INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings,plan)
            SELECT 'second',postId,2,instruction,mode,status,'3','4',settings,plan
            FROM runs WHERE id='original';"#,
        )?;
        let preview = context(&db, "second")?;
        assert!(preview["repairOffer"].is_object());
        let scope = json!({"context":preview,"allowRepair":true,"delivery":{"commit":"c","applied":true},"targets":[{"head":"b"}]});
        // Keep the post version unchanged to isolate revalidation of the repair offer.
        db.execute("UPDATE task_goals SET state='paused' WHERE id='g'", [])?;
        assert!(context(&db, "second")?["repairOffer"].is_null());
        assert!(reserve(&mut db, scope, "nonce".into(), "stale".into()).is_err());
        assert!(pending(&mut db)?.is_none());
        db.execute("UPDATE task_goals SET state='active' WHERE id='g'", [])?;
        assert!(context(&db, "second")?["repairOffer"].is_object());
        db.execute_batch(
            "INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings,plan)
             SELECT 'third',postId,3,instruction,mode,status,'5','6',settings,plan
             FROM runs WHERE id='second';",
        )?;
        assert!(context(&db, "third")?["repairOffer"].is_null());
        db.execute("UPDATE task_goals SET state='ended' WHERE id='g'", [])?;
        assert!(context(&db, "third")?["repairOffer"].is_object());
        Ok(())
    }
    #[tokio::test]
    async fn repair_recovery_consumes_only_the_approved_child_receipt() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("office.sqlite");
        let mut db = crate::db::open(&path, false)?;
        repair_fixture(&db)?;
        let x = context(&db, "original")?;
        assert_eq!(x["repairOffer"], json!({"turns":6,"paths":["price.js"]}));
        let s = json!({"context":x,"allowRepair":true,"delivery":{"commit":"c","applied":true},"targets":[{"head":"b"}]});
        reserve(&mut db, s, "nonce".into(), "one".into())?;
        let (_, mut d) = pending(&mut db)?.unwrap();
        let result = json!({"status":"failed","event":"push","category":"코드 결함"});
        d["results"][0] = result;
        let mut denied = d.clone();
        denied["scope"]["allowRepair"] = false.into();
        finish(&mut denied, "failed", "CI 실패");
        assert!(denied.get("repair").is_none());
        let mut infra = d.clone();
        infra["results"][0]["category"] = "권한 오류".into();
        finish(&mut infra, "failed", "권한 오류");
        assert!(infra.get("repair").is_none());
        finish(&mut d, "failed", "CI 실패");
        d["revision"] = 2.into();
        persist(&mut db, &d, "failed")?;
        assert_eq!(d["repair"]["state"], "queued");
        db.execute_batch(
            r#"
          INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,settings)
          VALUES('child','test',2,'보완','development','queued','3','{"ciRepair":"original"}');
          INSERT INTO commands VALUES('ci-repair-one','hash','test','child',NULL);"#,
        )?;
        assert!(repair_receipt(&db, &d, "ci-repair-other")?.is_none());
        drop(db);
        let db = crate::db::open(&path, false)?;
        let (_tx, done) = tokio::sync::watch::channel(false);
        let office = crate::runtime::test_office(dir.path().to_owned(), path, db, false, done);
        let (phase, snapshot) = office.sql(pending).await?.unwrap();
        assert_eq!(phase, "failed");
        repair(&office, snapshot).await?;
        let record = get(&office, "original").await?;
        assert_eq!(record["repair"]["state"], "started");
        assert_eq!(record["repair"]["runId"], "child");
        assert_eq!(record["status"], "failed");
        assert!(office.sql(pending).await?.is_none());
        Ok(())
    }
    #[tokio::test]
    async fn push_boundary_rechecks_scope_after_remote_validation() -> Result<()> {
        for change in [
            "UPDATE projects SET version=version+1 WHERE id='p-demo'",
            "UPDATE ai_profiles SET data=json_set(data,'$.project.enabled',json('false')) WHERE projectId='p-demo'",
            "UPDATE posts SET version=version+1 WHERE id='test'",
            "UPDATE task_goals SET state='paused' WHERE id='g'",
            "UPDATE github_settings SET data=json_set(data,'$.version',2) WHERE projectId='p-demo'",
            "INSERT INTO report_addenda VALUES ('add','test','original','report',2,'reply','reply','보완','3')",
        ] {
            let dir = tempfile::tempdir()?;
            let path = dir.path().join("office.sqlite");
            let mut db = crate::db::open(&path, false)?;
            repair_fixture(&db)?;
            db.execute_batch(
                r#"INSERT INTO task_goals VALUES('g','test','목표','["검사"]',1,2,'active','1');
                   INSERT INTO comments VALUES ('report','test','original',NULL,'report','검사 완료','2',NULL);
                   INSERT INTO comments VALUES ('reply','test','original','report','reply','보완','3',NULL);
                   INSERT INTO ai_profiles VALUES('p-demo','{"project":{"enabled":true}}');"#,
            )?;
            let scope = json!({"context":context(&db,"original")?,"allowRepair":true,
                "delivery":{"commit":"c","applied":true},"targets":[{"head":"b"}]});
            reserve(&mut db, scope, "once".into(), "approved".into())?;
            let (_, mut d) = pending(&mut db)?.unwrap();
            let other = crate::db::open(&path, false)?;
            assert_eq!(other.execute(change, [])?, 1);
            let (_tx, done) = tokio::sync::watch::channel(false);
            let office = crate::runtime::test_office(dir.path().to_owned(), path, db, false, done);
            assert!(
                !reserve_push(&office, &mut d, "테스트", "전송").await?,
                "{change}"
            );
            assert!(office.sql(pending).await?.is_none());
            let record = get(&office, "original").await?;
            assert_eq!(record["status"], "failed");
            assert!(
                !record["stages"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|s| s["kind"] == "push")
            );
            assert!(record.get("scope").is_none());
        }
        Ok(())
    }

    #[test]
    fn stale_approval_and_second_writer_cannot_repeat_side_effects() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("office.sqlite");
        let mut db = crate::db::open(&path, false)?;
        db.execute_batch(
            r#"
          INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
          SELECT 'work',projectId,id,'가격','계산','development','1','2'
          FROM boards WHERE projectId='p-demo' AND position=0;
          INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings)
          VALUES ('r','work',1,'처리','development','succeeded','1','2','{}');
          INSERT INTO comments VALUES('answer','work','r',NULL,'report','검증','2','3');
          INSERT INTO github_settings VALUES ('p-demo',1,'{"version":1,"enabled":true}');"#,
        )?;
        let reviewed = json!({"context":context(&db,"r")?,"delivery":{"commit":"c","applied":false},"targets":[{"head":"b"}]});
        let reserve_review =
            |db: &mut Connection| reserve(db, reviewed.clone(), "one".into(), "fingerprint".into());
        reserve_review(&mut db)?;
        let mut other = crate::db::open(&path, false)?;
        assert!(reserve_review(&mut other).is_err());
        assert!(other.execute("INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt) VALUES('next','work',2,'follow','development','queued','4')",[]).is_err());
        let (state, mut data) = pending(&mut db)?.unwrap();
        assert_eq!(state, "applying");
        data["revision"] = 2.into();
        persist(&mut db, &data, "pushing")?;
        assert!(persist(&mut other, &data, "pushing").is_err());
        drop(db);
        let (mut phase, mut data) = pending(&mut other)?.unwrap();
        assert_eq!(phase, "pushing");
        data["revision"] = 3.into();
        data["paused"] = true.into();
        data["probes"] = 8.into();
        persist(&mut other, &data, "unknown")?;
        assert!(pending(&mut other)?.is_none());
        resume(&mut other, "r", &json!({"revision":3}))?;
        assert!(resume(&mut other, "r", &json!({"revision":3})).is_err());
        (phase, data) = pending(&mut other)?.unwrap();
        assert_eq!(phase, "unknown");
        assert_eq!(data["probes"], 0);
        data["revision"] = 5.into();
        data["priorRunId"] = 321.into();
        data["attempts"] = 7.into();
        data["results"][0]["commitUrl"] = "verified-commit".into();
        persist(&mut other, &data, "checking")?;
        drop(other);
        let mut other = crate::db::open(&path, false)?;
        let (phase, mut data) = pending(&mut other)?.unwrap();
        assert_eq!(phase, "checking");
        assert_eq!(data["attempts"], 7);
        assert_eq!(data["priorRunId"], 321);
        assert_eq!(data["results"][0]["commitUrl"], "verified-commit");
        assert_eq!(data["scope"]["delivery"]["commit"], "c");
        assert!(reserve_review(&mut other).is_err());
        data["revision"] = 6.into();
        data["results"][0]["category"] = "테스트 실패".into();
        finish(&mut data, "failed", "CI 실패");
        persist(&mut other, &data, "failed")?;
        assert_eq!(data["canRemediate"], true);
        assert!(pending(&mut other)?.is_none());
        assert!(reserve_review(&mut other).is_err());
        let read: Option<String> =
            other.query_row("SELECT readAt FROM comments WHERE id='answer'", [], |r| {
                r.get(0)
            })?;
        assert_eq!(read, None);
        let new = json!({"context":context(&other,"r")?,"delivery":{"commit":"c","applied":true},"targets":[{"head":"c"}]});
        reserve(&mut other, new, "new".into(), "fresh".into())?;
        let (_, history) = pending(&mut other)?.unwrap();
        assert_eq!(history["history"][0]["status"], "failed");
        let steps: Vec<_> = history["stages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|step| step["kind"].as_str().unwrap())
            .collect();
        assert_eq!(steps, ["approval", "ci", "decision", "approval"]);
        Ok(())
    }
    #[test]
    fn changed_remote_account_workflow_or_protection_requires_review() {
        let delivery = json!({"base":"a","commit":"b"});
        let t = json!({"repo":"demo/x","repoId":1,"login":"dev","accountId":4,"workflowId":3,"head":"a","protected":false});
        assert!(check_target(&t, &t, &delivery).is_ok());
        for k in [
            "repo",
            "repoId",
            "login",
            "accountId",
            "workflowId",
            "head",
            "protected",
        ] {
            let mut changed = t.clone();
            changed[k] = "different".into();
            assert!(check_target(&changed, &t, &delivery).is_err(), "{k}");
        }
        assert_eq!(
            ci::classify("node: bad option: --unsupported"),
            "CI 실행 환경 설정 오류"
        );
        assert_eq!(
            ci::classify("Runner lost communication"),
            "러너·인프라 장애"
        );
        assert_eq!(
            ci::classify("HTTP 503 Service Unavailable"),
            "외부 서비스 장애"
        );
        assert_eq!(ci::classify("error TS2345"), "코드 결함");
        assert_eq!(ci::classify("Permission denied"), "권한 오류");
    }
    #[test]
    fn result_limits_never_trigger_a_code_repair_or_a_second_push() {
        let waiting =
            json!({"status":"waiting","detail":"pending","event":"push","category":"테스트 실패"});
        let initial = json!({"scope":{"allowRepair":true,"targets":[{},{}]},"stages":[],"index":0,"results":[waiting,{}]});
        for (issue, attempts, expected) in [
            ("permission", 1, "permission"),
            ("rateLimit", 1, "rateLimit"),
            ("unavailable", 3, "unavailable"),
            ("", 15, "timeout"),
        ] {
            let mut d = initial.clone();
            if !issue.is_empty() {
                d["results"][0]["issue"] = issue.into();
            }
            for i in 1..=attempts {
                let (state, delay) = conclude_check(&mut d, 0, i, 10);
                if i < attempts {
                    assert_eq!(state, "checking");
                    assert!(delay > 0);
                } else {
                    assert_eq!(state, "incomplete");
                    assert_eq!(delay, 0);
                }
            }
            assert_eq!(d["results"][0]["issue"], expected);
            assert_eq!(d["canRemediate"], false);
            assert!(d["repair"].is_null());
        }
        let mut d = initial;
        d["readOnly"] = true.into();
        d["results"][0]["status"] = "succeeded".into();
        assert_eq!(conclude_check(&mut d, 0, 1, 10), ("incomplete", 0));
        assert_eq!(d["results"][0]["status"], "succeeded");
        assert_eq!(d["results"][1]["issue"], "approval");
        assert!(d["report"].as_str().unwrap().contains("부분 성공"));
        d["results"][1] =
            json!({"status":"failed","detail":"failed","event":"push","category":"테스트 실패"});
        assert_eq!(conclude_check(&mut d, 1, 1, 10), ("failed", 0));
        assert!(d["repair"].is_null());
    }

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
