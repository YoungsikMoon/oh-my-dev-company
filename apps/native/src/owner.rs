//! Owner-only projection. No access through the external agent dispatcher.
use crate::{Error, Result};
use rusqlite::{Connection, named_params};
use serde_json::Value;

const QUERY: &str = include_str!("../../../packages/contracts/owner.sql");

pub(crate) fn quality(db: &Connection, args: &Value) -> Result<Value> {
    let project = args["projectId"].as_str();
    if project.is_some_and(|p| p.is_empty() || p.encode_utf16().count() > 200) {
        return Err(Error::new(422, "대표실 조회 조건을 확인해 주세요."));
    }
    let result: Option<String> = db.query_row(
        include_str!("../../../packages/contracts/owner-quality.sql"),
        named_params! { "$project": project },
        |row| row.get(0),
    )?;
    let raw = result.ok_or_else(|| Error::new(404, "활성 프로젝트를 찾을 수 없습니다."))?;
    Ok(serde_json::from_str(&raw)?)
}

pub(crate) fn page(db: &Connection, args: &Value) -> Result<Value> {
    let section = args["section"].as_str().unwrap_or("overview");
    let project = args["projectId"].as_str();
    let skip = args["offset"].as_i64().unwrap_or(0);
    let size = args["limit"].as_i64().unwrap_or(12);
    if !matches!(
        section,
        "overview" | "decisions" | "progress" | "completed" | "projects"
    ) || !(0..=9_007_199_254_740_991).contains(&skip)
        || !(1..=100).contains(&size)
    {
        return Err(Error::new(422, "대표실 조회 조건을 확인해 주세요."));
    }
    let page: Option<String> = db.query_row(
        QUERY,
        named_params! {
            "$section": section,
            "$project": project,
            "$skip": skip,
            "$size": size,
        },
        |row| row.get(0),
    )?;
    let raw = page.ok_or_else(|| Error::new(404, "활성 프로젝트를 찾을 수 없습니다."))?;
    Ok(serde_json::from_str(&raw)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    #[test]
    fn owner_overview_keeps_only_current_unresolved_work() -> Result<()> {
        let db = crate::db::open(Path::new(":memory:"), false)?;
        db.execute_batch(
            r#"INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
               SELECT 'task',projectId,id,'검증','private instruction','analysis','1','2'
               FROM boards WHERE projectId='p-demo' AND position=0;
               INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings)
               VALUES('r','task',1,'private request','analysis','succeeded','1','2','{"live":{}}');
               INSERT INTO comments VALUES('c','task','r',NULL,'report','private report','2',NULL);
               INSERT INTO github_runs VALUES('r','p-demo','failed',1,'{"detail":"private log"}');"#,
        )?;
        let view = page(&db, &json!({}))?;
        assert_eq!(view["counts"]["decisions"], 1);
        assert_eq!(view["items"][0]["reason"], "ciFailure", "{view}");
        assert_eq!(view["items"][0]["staff"], json!([]));
        assert!(!view.to_string().contains("private"));
        assert_eq!(page(&db, &json!({"projectId":"p-tools"}))?["total"], 0);
        assert_eq!(
            page(&db, &json!({"projectId":"other"})).unwrap_err().status,
            404
        );
        assert!(page(&db, &json!({"section":"untrusted"})).is_err());
        db.execute_batch(
            "UPDATE github_runs SET state='succeeded';
             UPDATE task_completion SET completedAt='3';",
        )?;
        assert_eq!(page(&db, &json!({}))?["total"], 0);
        let complete = page(&db, &json!({"section":"completed"}))?;
        assert_eq!(complete["items"][0]["reason"], "complete");
        Ok(())
    }
}
