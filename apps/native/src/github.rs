//! Only the authenticated local office API can reserve a delivery. A model
//! may nominate a destination channel, never a repository or a Git command.
mod ci;
#[cfg(test)]
mod remote_test;
mod state;
mod transport;

use crate::{Error, Result, bridge, digest, input::fields, now, runtime::Office};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
pub(crate) use state::monitor;
use std::sync::Arc;

fn bad(message: &str) -> Error {
    Error::new(409, message)
}
fn string<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| bad("대상 정보가 누락되었습니다. 다시 확인하세요."))
}
fn oid(s: &str) -> bool {
    s.len() == 40
        && s.bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}
fn live(o: &Office) -> Result<()> {
    if o.demo {
        return Err(Error::new(
            403,
            "체험 모드에서는 외부 저장소에 연결할 수 없습니다.",
        ));
    }
    Ok(())
}
fn config(db: &Connection, p: &str) -> Result<Value> {
    let raw: Option<String> = db
        .query_row(
            "SELECT data FROM github_settings WHERE projectId=?",
            [p],
            |r| r.get(0),
        )
        .optional()?;
    Ok(match raw {
        Some(s) => serde_json::from_str(&s)?,
        None => json!({"enabled":false,"version":0,"targets":[],"connections":[]}),
    })
}
fn project(db: &Connection, p: &str) -> Result<Value> {
    db.query_row(
        "SELECT name,version,json_extract(folder,'$.path') FROM projects WHERE id=? AND archived=0",
        [p],
        |r| {
            Ok(json!({
                "name":r.get::<_,String>(0)?,
                "version":r.get::<_,i64>(1)?,
                "path":r.get::<_,Option<String>>(2)?
            }))
        },
    )
    .optional()?
    .ok_or_else(|| bad("사용 중인 프로젝트를 선택하세요."))
}
pub(crate) async fn settings(o: &Arc<Office>, id: &str) -> Result<Value> {
    let p = id.to_owned();
    let mut c = o.sql(move |db| config(db, &p)).await?;
    c["demo"] = o.demo.into();
    Ok(c)
}
fn busy(db: &Connection, p: &str) -> Result<()> {
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM github_runs WHERE projectId=?
         AND (state IN ('applying','pushing','checking','unknown')
              OR json_extract(data,'$.repair.state')='queued'))",
        [p],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(bad("이 프로젝트의 GitHub 반영이 진행 중입니다."));
    }
    Ok(())
}
pub(crate) async fn save(o: &Arc<Office>, p: String, b: Value) -> Result<Value> {
    live(o)?;
    fields(&b, &["version", "enabled", "targets"])?;
    let enabled = b["enabled"]
        .as_bool()
        .ok_or_else(|| bad("연결 여부를 확인하세요."))?;
    let v = b["version"]
        .as_u64()
        .filter(|v| *v < i64::MAX as u64)
        .ok_or_else(|| bad("설정을 다시 여세요."))?;
    let id = p.clone();
    let proj = o
        .sql(move |db| {
            busy(db, &id)?;
            project(db, &id)
        })
        .await?;
    let mut connections = vec![];
    if enabled {
        transport::validate(&b["targets"])?;
        for t in b["targets"].as_array().ok_or_else(Error::internal)? {
            let c = transport::snapshot(string(&proj, "path")?, t).await?;
            if connections
                .iter()
                .any(|x: &Value| x["repoId"] == c["repoId"] && x["branch"] == c["branch"])
            {
                return Err(bad("동일한 저장소와 브랜치를 여러 번 등록할 수 없습니다."));
            }
            connections.push(c);
        }
    }
    let targets = if enabled {
        b["targets"].clone()
    } else {
        json!([])
    };
    let data = json!({"enabled":enabled,"version":v+1,"targets":targets,"connections":connections});
    o.sql(move |db| {
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        busy(&tx, &p)?;
        if project(&tx, &p)? != proj || config(&tx, &p)?["version"] != v {
            return Err(bad("프로젝트 설정이 변경되었습니다. 다시 여세요."));
        }
        tx.execute(
            "INSERT INTO github_settings VALUES (?,?,?)
                ON CONFLICT(projectId) DO UPDATE SET version=excluded.version,data=excluded.data",
            params![p, v + 1, data.to_string()],
        )?;
        tx.commit()?;
        Ok(data)
    })
    .await
}
pub(crate) async fn get(o: &Arc<Office>, id: &str) -> Result<Value> {
    let id = id.to_owned();
    o.sql(move |db| {
        let (enabled, raw) = db
            .query_row(
                "SELECT coalesce(json_extract(s.data,'$.enabled'),0),g.data
             FROM runs r JOIN posts p ON r.postId=p.id
             LEFT JOIN github_settings s ON s.projectId=p.projectId
             LEFT JOIN github_runs g ON g.runId=r.id WHERE r.id=?",
                [id],
                |r| Ok((r.get::<_, bool>(0)?, r.get::<_, Option<String>>(1)?)),
            )
            .optional()?
            .ok_or_else(|| bad("업무를 찾을 수 없습니다."))?;
        let mut data = match raw {
            Some(s) => serde_json::from_str(&s)?,
            None => json!({"status":"idle","revision":0,"results":[],"stages":[]}),
        };
        // Never include local paths or authorization material from the ledger.
        if let Some(obj) = data.as_object_mut() {
            obj.retain(|k, _| {
                matches!(
                    k.as_str(),
                    "status"
                        | "revision"
                        | "results"
                        | "stages"
                        | "history"
                        | "commit"
                        | "startedAt"
                        | "updatedAt"
                        | "report"
                        | "canRemediate"
                        | "paused"
                        | "repair"
                )
            });
        }
        data["enabled"] = enabled.into();
        Ok(data)
    })
    .await
}
fn context(db: &Connection, id: &str) -> Result<Value> {
    let mut x=db.query_row("SELECT p.projectId,p.id,coalesce(g.revision,0),json_extract(r.settings,'$.route'),
 (SELECT json_extract(payload,'$.deliveryRoute') FROM events WHERE runId=r.id AND json_extract(payload,'$.deliveryRoute') IS NOT NULL ORDER BY seq DESC LIMIT 1),
 (SELECT json_extract(payload,'$.ciRoute') FROM events WHERE runId=r.id AND json_extract(payload,'$.ciRoute') IS NOT NULL ORDER BY seq DESC LIMIT 1),
 p.version,
 CASE WHEN json_type(r.settings,'$.live.auto')='true'
   AND json_extract(r.settings,'$.ciRepair') IS NULL
   AND json_type(r.plan,'$.delivery.sourceDigest')='text'
   AND json_extract(r.settings,'$.live.framesId') IS NULL
   AND json_extract(r.settings,'$.live.sourceStamp') IS NULL
   AND coalesce(json_array_length(r.settings,'$.live.excluded'),0)=0
   AND coalesce(json_array_length(r.plan,'$.delivery.added'),0)=0
   AND coalesce(json_array_length(r.plan,'$.delivery.removed'),0)=0
   AND coalesce(json_array_length(r.plan,'$.delivery.moved'),0)=0
   AND json_array_length(r.plan,'$.delivery.paths')>0
   AND NOT EXISTS (
     SELECT 1 FROM task_goals t WHERE t.postId=p.id AND t.state!='ended'
       AND (t.state='paused' OR t.baseRound+t.budget<=r.round+coalesce((SELECT autoUsed FROM goal_control c WHERE c.goalId=t.id),0))
   )
 THEN json_object('turns',json_extract(r.settings,'$.live.turns'),'paths',json_extract(r.plan,'$.delivery.paths')) END,
 (SELECT json_extract(data,'$.project') FROM ai_profiles WHERE projectId=p.projectId),
 coalesce((SELECT max(version) FROM report_addenda WHERE postId=p.id AND runId=r.id),1)
 FROM runs r JOIN posts p ON p.id=r.postId LEFT JOIN github_runs g ON g.runId=r.id
 WHERE r.id=? AND r.status='succeeded' AND r.mode='development' AND r.closedAt IS NOT NULL AND NOT EXISTS(SELECT 1 FROM runs n WHERE n.postId=p.id AND n.round>r.round)",[id],|r|{
 let route=|i|r.get::<_,Option<String>>(i).map(|s|s.and_then(|r|serde_json::from_str::<Value>(&r).ok()));
 let home=route(3)?;
 Ok(json!({"run":id,"projectId":r.get::<_,String>(0)?,"postId":r.get::<_,String>(1)?,"revision":r.get::<_,u64>(2)?,"route":route(4)?.or_else(||home.clone()),"ciRoute":route(5)?.or_else(||home.clone()),"home":home,
 "postVersion":r.get::<_,u64>(6)?,"repairOffer":route(7)?,
 "projectPolicy":r.get::<_,Option<String>>(8)?.map(|s|digest(&s)),"reportVersion":r.get::<_,u64>(9)?}))
 }).optional()?.ok_or_else(||bad("최신 개발 보고만 승인할 수 있습니다."))?;
    let p = string(&x, "projectId")?.to_owned();
    let c = config(db, &p)?;
    if c["enabled"] != true {
        return Err(bad("프로젝트에서 GitHub 연결을 먼저 확인하세요."));
    }
    x["project"] = project(db, &p)?;
    x["config"] = c;
    Ok(x)
}
async fn delivery(o: &Arc<Office>, id: &str) -> Result<Value> {
    let mut d = bridge::request(o, "delivery", id, "", &json!({})).await?;
    let diff = string(&d, "diff")?;
    if diff
        .lines()
        .any(|s| s.starts_with("diff --git ") && s.to_lowercase().contains(".github/"))
    {
        return Err(bad(
            "GitHub 정책이나 워크플로 변경은 PR에서 별도로 검토하세요.",
        ));
    }
    d["diffHash"] = digest(diff).into();
    let approval = d.as_object_mut().ok_or_else(Error::internal)?;
    approval.remove("diff");
    // The message is already bound by the commit. Keep v1.2 approval snapshots stable.
    approval.remove("commitMessage");
    if !oid(string(&d, "base")?) || !oid(string(&d, "commit")?) || !oid(string(&d, "tree")?) {
        return Err(bad("커밋을 확인할 수 없습니다."));
    }
    Ok(d)
}
fn check_target(t: &Value, prev: &Value, d: &Value) -> Result<()> {
    if ["repo", "repoId", "login", "accountId", "workflowId"]
        .iter()
        .any(|&k| t[k] != prev[k])
    {
        return Err(bad(
            "계정·원격·워크플로가 변경되었습니다. 연결 설정을 다시 확인하세요.",
        ));
    }
    if t["head"] != d["commit"] {
        if t["protected"] != false {
            return Err(bad(
                "보호된 브랜치입니다. 별도 브랜치에서 PR을 만들고 필수 검사를 완료하세요.",
            ));
        }
        if t["head"] != d["base"] {
            return Err(bad(
                "원격 커밋이 기준과 다릅니다. 최신 원격에서 변경을 다시 검증하세요.",
            ));
        }
    }
    Ok(())
}
async fn review(o: &Arc<Office>, id: &str) -> Result<Value> {
    let run = id.to_owned();
    let x = o
        .sql(move |db| {
            let x = context(db, &run)?;
            busy(db, string(&x, "projectId")?)?;
            Ok(x)
        })
        .await?;
    let d = delivery(o, id).await?;
    let path = string(&x["project"], "path")?;
    let mut targets = vec![];
    transport::validate(&x["config"]["targets"])?;
    for (i, t) in x["config"]["targets"]
        .as_array()
        .ok_or_else(Error::internal)?
        .iter()
        .enumerate()
    {
        let mut s = transport::snapshot(path, t).await?;
        check_target(&s, &x["config"]["connections"][i], &d)?;
        s["already"] = (s["head"] == d["commit"]).into();
        targets.push(s);
    }
    let l = transport::local(path).await?;
    if l["branch"] != d["branch"]
        || l["head"]
            != if d["applied"] == true {
                &d["commit"]
            } else {
                &d["base"]
            }
            .clone()
    {
        return Err(bad(
            "원본 브랜치 또는 커밋이 변경되었습니다. 검토 내용을 확인하세요.",
        ));
    }
    Ok(json!({"context":x,"delivery":d,"targets":targets}))
}
fn fingerprint(o: &Office, s: &Value) -> String {
    digest(&json!([o.cookie, s]).to_string())
}
pub(crate) async fn action(
    o: &Arc<Office>,
    id: String,
    action: &str,
    key: String,
    b: Value,
) -> Result<Value> {
    live(o)?;
    match action {
        "open" => {
            fields(&b, &["url"])?;
            let url = string(&b, "url")?;
            let data = get(o, &id).await?;
            if !url.starts_with("https://github.com/")
                || !url
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b":/-._".contains(&b))
                || !std::iter::once(&data)
                    .chain(data["history"].as_array().into_iter().flatten())
                    .any(|attempt| {
                        attempt["results"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .any(|r| {
                                r["url"] == url
                                    || r["commitUrl"] == url
                                    || r["jobs"]
                                        .as_array()
                                        .is_some_and(|jobs| jobs.iter().any(|j| j["url"] == url))
                            })
                    })
            {
                return Err(bad("기록된 GitHub 링크만 열 수 있습니다."));
            }
            crate::updates::open_address(url.to_owned()).await
        }
        "preview" => {
            fields(&b, &[])?;
            let s = review(o, &id).await?;
            Ok(
                json!({"approval":fingerprint(o,&s),"targets":s["targets"],"project":s["context"]["project"]["name"],"delivery":s["delivery"],"repairOffer":s["context"]["repairOffer"]}),
            )
        }
        "approve" => {
            fields(&b, &["approval", "apply", "deploy", "allowRepair"])?;
            let run = id.clone();
            let hash = digest(&json!([key, b]).to_string());
            let h = hash.clone();
            let repeated=o.sql(move|db|Ok(db.query_row(
                "SELECT EXISTS(SELECT 1 FROM github_runs WHERE runId=? AND json_extract(data,'$.key')=?)",
                params![run,h],|r|r.get::<_,bool>(0)
            )?)).await?;
            if repeated {
                return get(o, &id).await;
            }
            let mut s = review(o, &id).await?;
            let token = fingerprint(o, &s);
            let allow = b["allowRepair"] == true;
            if b.get("allowRepair").is_some_and(|v| !v.is_boolean())
                || allow && !s["context"]["repairOffer"].is_object()
            {
                return Err(bad("이 범위에서는 CI 보완 작업을 미리 승인할 수 없습니다."));
            }
            s["allowRepair"] = allow.into();
            let deploy = s["targets"].as_array().is_some_and(|a| {
                a.iter()
                    .any(|t| t["already"] == false && t["deployment"] != "none")
            });
            if b["approval"] != token
                || b["apply"] != (s["delivery"]["applied"] == false)
                || b["deploy"] != deploy
            {
                return Err(bad("승인 당시의 대상·권한과 다릅니다. 새로 검토하세요."));
            }
            o.sql(move |db| state::reserve(db, s, hash, token)).await?;
            get(o, &id).await
        }
        "reconcile" => {
            fields(&b, &["revision"])?;
            let run = id.clone();
            o.sql(move |db| state::resume(db, &run, &b)).await?;
            get(o, &id).await
        }
        _ => Err(Error::new(404, "지원하지 않는 GitHub 작업입니다.")),
    }
}
