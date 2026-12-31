//! Register an externally supplied result in the normal review inbox.
//! No worker plan, live settings, approval scope or QA evidence is constructed.
use super::{command, insert_post_row, publish, required};
use crate::{Error, Result, external_report, input, locale, now, projects, uuid};
use rusqlite::{Connection, params};
use serde_json::{Value, json};

pub fn record_external(db: &mut Connection, key: &str, body: &Value) -> Result<Value> {
    input::fields(
        body,
        &[
            "projectId",
            "boardId",
            "projectVersion",
            "title",
            "instruction",
            "report",
            "details",
        ],
    )?;
    let invalid = || Error::new(422, "요청 항목을 확인해 주세요.");
    let project = input::text(&body["projectId"], 120)?;
    let board = input::text(&body["boardId"], 120)?;
    if body["projectId"] != project || body["boardId"] != board {
        return Err(invalid());
    }
    let version = body["projectVersion"]
        .as_i64()
        .filter(|n| (1..=input::MAX).contains(n))
        .ok_or_else(invalid)?;
    let title = input::text(&body["title"], 120)?;
    let instruction = input::text(&body["instruction"], 3000)?;
    let report = input::text(&body["report"], 12000)?;
    let mut args = json!([
        "external-post",
        project,
        board,
        version,
        title,
        instruction,
        report
    ]);
    // Preserve the exact v1.2 tuple when the optional field is absent.
    if let Some(details) = body.get("details") {
        if !external_report::valid(details) {
            return Err(invalid());
        }
        args.as_array_mut().unwrap().push(details.clone());
        args.sort_all_objects();
    }
    command(db, key, args, |db| {
        let current: i64 = required(db.query_row(
            "SELECT version FROM projects WHERE id=?",
            [project],
            |row| row.get(0),
        ))?;
        if current != version {
            return Err(Error::new(
                409,
                "다른 창에서 설정이 바뀌었습니다. 최신 내용을 확인해 주세요.",
            ));
        }
        // Use the existing read-only mode for compatibility with the run schema.
        // Provenance is immutable on this round, not inherited by future rounds.
        let post = json!({"projectId":project, "title":title, "instruction":instruction, "mode":"analysis"});
        let mut settings = projects::snapshot(db, project, Some(board), &post)?;
        let language = locale::current().language;
        settings["external"] = true.into();
        if let Some(details) = body.get("details") {
            settings["externalReport"] = details.clone();
        }
        settings["members"] = json!([]);
        settings["collaboration"] = "".into();
        settings["responseLanguage"] = language.into();

        let post_id = uuid();
        let run_id = uuid();
        let time = now();
        insert_post_row(db, &post_id, &post, &settings, &time)?;
        // Insert the closed round and publish its only event under the same
        // writer lock as the command receipt. No scheduler can claim this work.
        db.execute(
            "INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings)
             VALUES(?,?,1,?,'analysis','succeeded',?,?,?)",
            params![
                run_id,
                post_id,
                instruction,
                time,
                time,
                settings.to_string()
            ],
        )?;
        let (start, end) = if language == "en" {
            ("External work recorded", "External report")
        } else {
            ("외부 작업 등록", "외부 작업 보고")
        };
        let event = json!({
            "kind":"round.closed", "seq":1, "status":"succeeded",
            "add":[
                {"id":"S","role":"owner","title":start,"parents":[],"state":"passed"},
                {"id":"F","role":"system","title":end,"parents":["S"],"state":"passed"}
            ],
            "report":{"kind":"report","source":"external","owner":"external","summary":report}
        });
        publish(db, &run_id, &post_id, 0, &event, &json!({}), &time)?;
        Ok(json!({"postId":post_id,"runId":run_id}))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{commands, db, owner, queries};

    fn input(db: &Connection) -> Result<Value> {
        let (channel, version): (String, i64) = db.query_row(
            "SELECT b.id,p.version FROM boards b JOIN projects p ON b.projectId=p.id
              WHERE p.id='p-demo' AND b.active AND NOT b.archived LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        Ok(
            json!({"projectId":"p-demo","projectVersion":version,"boardId":channel,
            "title":"외부 결과","instruction":"회귀 검증","report":"검증 결과\n원본 미반영"}),
        )
    }

    #[test]
    fn persists_for_owner_review_without_running_a_worker() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("office.sqlite");
        let mut db = db::open(&path, false)?;
        let body = input(&db)?;
        let saved = record_external(&mut db, "register", &body)?;
        drop(db);
        let mut db = db::open(&path, false)?;
        assert!(!commands::tick(&mut db)?);
        let post = saved["postId"].as_str().unwrap();
        let run = saved["runId"].as_str().unwrap();
        let review = owner::page(&db, &json!({"section":"decisions","projectId":"p-demo"}))?;
        assert_eq!(review["total"], 1);
        let row = &review["items"][0];
        assert_eq!(row["id"], post);
        assert_eq!(row["reason"], "review");
        assert_eq!(row["external"], 1);
        assert_eq!(row["calls"], 0);
        assert_eq!(row["staff"], json!([]));
        assert_eq!(row["qaPassed"], 0);
        let replay = queries::run(&db, run, &json!({}))?;
        assert!(replay["settings"].get("live").is_none());
        assert!(replay["settings"].get("externalReport").is_none());
        assert_eq!(replay["seq"], 1);
        assert_eq!(replay["events"][0]["report"]["source"], "external");
        let detail = queries::detail(&db, post, &json!({}))?;
        let comment = &detail["comments"][0];
        assert_eq!(comment["kind"], "report");
        assert_eq!(comment["external"], 1);
        assert_eq!(comment["body"], body["report"]);
        assert_eq!(comment["read"], false);
        let decision = json!({"runId":run,"reportId":comment["id"],"expectedVersion":detail["version"],
            "expectedRevision":0,"completed":true});
        commands::completion(&mut db, "review", post, &decision)?;
        assert_eq!(
            owner::page(&db, &json!({"section":"completed"}))?["items"][0]["id"],
            post
        );
        db.execute(
            "UPDATE projects SET version=version+1 WHERE id='p-demo'",
            [],
        )?;
        assert_eq!(record_external(&mut db, "register", &body)?, saved);
        assert_eq!(
            record_external(&mut db, "stale", &body).unwrap_err().status,
            409
        );
        Ok(())
    }

    #[test]
    fn imported_claims_survive_restart_without_becoming_qa_or_approvals() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("office.sqlite");
        let mut db = db::open(&path, false)?;
        let mut body = input(&db)?;
        for invalid in [
            json!(null),
            json!({}),
            json!({"live":true}),
            json!({"summary":"😀".repeat(301)}),
            json!({"files":[{"path":"src/../a"}]}),
            json!({"files":[{"path":"C:/file"}]}),
            json!({"files":[{"path":"src/test","added":-1}]}),
            json!({"files":[{"path":"src/test","kind":"applied"}]}),
            json!({"commits":[{"id":"not-hex"}]}),
            json!({"commits":[{"id":"1234567","verified":true}]}),
            json!({"metrics":[{"name":"latency","before":"1 s"}]}),
            json!({"checks":[{"name":"browser","status":"ok"}]}),
            json!({"risks":vec!["risk"; 21]}),
            json!({"files":vec![json!({"path":"가".repeat(600)}); 20]}),
        ] {
            body["details"] = invalid;
            assert_eq!(
                record_external(&mut db, "imported", &body)
                    .unwrap_err()
                    .status,
                422
            );
        }
        body["details"] = json!({
            "summary":"Faster loading","original":"applied","next":"Review",
            "changes":["Reused results"],"risks":["Unverified on mobile"],
            "commits":[{"id":"a1b2c3d4"},{"id":"b2c3d4e5","title":"Update"}],
            "files":[{"path":"src/list.ts","kind":"modified","added":1,"removed":0}],
            "checks":[{"name":"browser","status":"failed","detail":"timeout"}],
            "metrics":[{"name":"loading","before":"2s","after":"1s"}]
        });
        let saved = record_external(&mut db, "imported", &body)?;
        drop(db);
        let mut db = db::open(&path, false)?;
        let run = queries::run(&db, saved["runId"].as_str().unwrap(), &json!({}))?;
        assert_eq!(run["settings"]["externalReport"], body["details"]);
        assert!(run["events"][0].get("changedFiles").is_none());
        assert!(run["settings"].get("live").is_none());
        body.sort_all_objects();
        assert_eq!(record_external(&mut db, "imported", &body)?, saved);
        body["details"]["original"] = json!("unchanged");
        assert_eq!(
            record_external(&mut db, "imported", &body)
                .unwrap_err()
                .status,
            409
        );
        Ok(())
    }

    #[test]
    fn validates_destination_and_rolls_back_incomplete_registration() -> Result<()> {
        let mut db = db::open(std::path::Path::new(":memory:"), false)?;
        let body = input(&db)?;
        for (name, value) in [
            ("projectId", json!("p-tools")),
            ("report", json!("  ")),
            ("title", json!("x".repeat(121))),
            ("report", json!("😀".repeat(6001))),
            ("live", json!({})),
            ("completed", json!(true)),
            ("approval", json!(true)),
            ("projectVersion", json!(-1)),
        ] {
            let mut invalid = body.clone();
            invalid[name] = value;
            assert!(
                record_external(&mut db, "register", &invalid).is_err(),
                "{name}"
            );
        }
        db.execute_batch(
            "CREATE TRIGGER abort_report BEFORE INSERT ON comments
            BEGIN SELECT RAISE(ABORT,'test rollback'); END;",
        )?;
        assert!(record_external(&mut db, "register", &body).is_err());
        for table in ["posts", "events", "runs", "commands", "task_completion"] {
            assert_eq!(
                db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                    .get::<_, i64>(0))?,
                0
            );
        }
        db.execute_batch("DROP TRIGGER abort_report")?;
        record_external(&mut db, "register", &body)?;
        let mut changed = body.clone();
        changed["title"] = "다른 제목".into();
        assert_eq!(
            record_external(&mut db, "register", &changed)
                .unwrap_err()
                .status,
            409
        );
        Ok(())
    }
}
