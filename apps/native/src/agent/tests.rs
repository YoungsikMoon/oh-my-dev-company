use super::*;
use crate::{db, http, runtime::test_office};
use std::path::Path;
fn workspace() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .unwrap()
}
#[tokio::test]
async fn project_scope_limits_status_and_grant_metadata_before_projection() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("fixture.sqlite");
    let db = db::open(&path, true)?;
    let hash = digest(&uuid());
    db.execute("UPDATE agent_settings SET keyHash=?", [&hash])?;
    db.execute(
        "INSERT INTO agent_grants VALUES('p-demo','work',1),('p-tools','read',0)",
        [],
    )?;
    let access = Access::get(&db, hash.clone())?;
    let expected = crate::queries::list(&db, &json!({"projectId":"p-demo","limit":1}))?;
    let name: String = db.query_row("SELECT name FROM projects WHERE id='p-tools'", [], |r| {
        r.get(0)
    })?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().into(), path, db, true, done);
    let all = dispatch(&office, &access, "status", &json!({})).await?;
    assert_eq!(all["grants"], access.grants);
    assert_eq!(all["counts"]["pendingReview"], 1);
    for k in ["running", "pendingReview", "approval"] {
        assert_eq!(all["counts"][k], expected["statusCounts"][k]);
    }
    let scoped = json!({"project":name});
    for op in COMMON {
        let result = dispatch(&office, &access, op, &scoped).await?;
        assert_eq!(result["grants"], json!({"p-tools":"read"}));
        assert_eq!(result["diff"], json!({"p-tools":false}));
        if matches!(*op, "status" | "doctor") {
            assert_eq!(
                result["counts"],
                json!({"running":0,"pendingReview":0,"approval":0})
            );
        }
    }
    let list = dispatch(&office, &access, "project.list", &scoped).await?;
    assert_eq!(list["projectId"], "p-tools");
    assert_eq!(list["total"], 1);
    assert_eq!(list["items"][0]["id"], "p-tools");
    for op in ["status", "doctor", "project.list", "auth.status"] {
        assert_eq!(
            dispatch(
                &office,
                &access,
                op,
                &json!({"project":"inaccessible","fields":["counts"]})
            )
            .await
            .unwrap_err()
            .status,
            404
        );
    }
    let selected = dispatch(
        &office,
        &access,
        "status",
        &json!({"project":"p-demo","fields":["counts"]}),
    )
    .await?;
    assert_eq!(
        selected,
        json!({"projectId":"p-demo","counts":all["counts"]})
    );
    // Archiving does not bump the agent settings revision. A request that
    // started before the change must not return the old grants or results.
    let current = office
        .sql(move |db| {
            db.execute("UPDATE projects SET archived=1 WHERE id='p-demo'", [])?;
            Access::get(db, hash)
        })
        .await?;
    for op in ["status", "auth.status", "project.list"] {
        assert_eq!(
            dispatch(&office, &access, op, &json!({}))
                .await
                .unwrap_err()
                .status,
            403
        );
    }
    let remaining = dispatch(&office, &current, "status", &json!({})).await?;
    assert_eq!(remaining["grants"], json!({"p-tools":"read"}));
    assert_eq!(remaining["counts"]["pendingReview"], 0);
    assert_eq!(
        dispatch(&office, &current, "status", &json!({"project":"p-demo"}))
            .await
            .unwrap_err()
            .status,
        404
    );
    Ok(())
}

#[tokio::test]
async fn external_record_requires_work_access_and_creates_one_review_without_ai() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("external.sqlite");
    let db = db::open(&path, true)?;
    let hash = digest(&uuid());
    db.execute("UPDATE agent_settings SET keyHash=?", [&hash])?;
    db.execute("INSERT INTO agent_grants VALUES('p-demo','chat',0)", [])?;
    let chat = Access::get(&db, hash.clone())?;
    let (channel,domain):(String,String) = db.query_row(
        "SELECT id,domainId FROM boards WHERE projectId='p-demo' AND active AND NOT archived LIMIT 1",
        [], |r|Ok((r.get(0)?,r.get(1)?))
    )?;
    let cursor = crate::queries::cursor(&db)?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().into(), path, db, true, done);
    let mut notices = office.changes.subscribe();
    let op = "task.record";
    let mut request = json!({"project":"p-demo","domain":domain,"channel":channel,
        "title":"외부 검토","text":"검증해 주세요","report":"외부 검증 결과\n원본 미반영","dryRun":true});
    assert_eq!(
        dispatch(&office, &chat, op, &request)
            .await
            .unwrap_err()
            .status,
        403
    );
    let auth = office.sql(move |db| {
        db.execute_batch("UPDATE agent_settings SET revision=revision+1; UPDATE agent_grants SET access='work'")?;
        Access::get(db,hash)
    }).await?;
    for (key, value) in [
        ("project", json!("p-tools")),
        ("domain", json!("no-domain")),
        ("channel", json!("no-channel")),
        ("mode", json!("development")),
        ("task", json!(1)),
        ("draft", json!("request-id")),
        ("report", json!("password=fixture")),
        (
            "details",
            json!({"checks":[{"name":"test","status":"failed","detail":"password=fixture"}]}),
        ),
        ("details", json!({"verified":true})),
        ("report", json!("😃".repeat(6001))),
        ("text", json!("bad\0text")),
        ("confirm", json!(true)),
    ] {
        let mut invalid = request.clone();
        invalid[key] = value;
        assert!(
            dispatch(&office, &auth, op, &invalid).await.is_err(),
            "{key}"
        );
    }
    let preview = dispatch(&office, &auth, op, &request).await?;
    assert_eq!(preview["channelId"], channel);
    assert_eq!(preview["domainId"], domain);
    assert!(preview["projectVersion"].as_i64().is_some_and(|n| n > 0));
    assert_eq!(preview["executed"], false);
    assert_eq!(preview["recorded"], false);
    assert_eq!(preview["callLimit"], 0);
    assert_eq!(preview["selectedFiles"], 0);
    request.as_object_mut().unwrap().remove("dryRun");
    assert_eq!(
        dispatch(&office, &auth, op, &request)
            .await
            .unwrap_err()
            .status,
        403
    );
    request["confirm"] = true.into();
    assert!(dispatch(&office, &auth, op, &request).await.is_err());
    assert!(notices.try_recv().is_err());
    request["requestId"] = uuid().into();
    let (first, second) = tokio::join!(
        dispatch(&office, &auth, op, &request),
        dispatch(&office, &auth, op, &request)
    );
    let receipt = first.or(second)?;
    assert_eq!(receipt["recorded"], true);
    assert_eq!(receipt["aiExecuted"], false);
    assert!(receipt.get("report").is_none());
    assert_eq!(dispatch(&office, &auth, op, &request).await?, receipt);
    assert!(matches!(notices.try_recv(), Ok(None)));
    assert!(notices.try_recv().is_err());
    let events = office
        .sql(move |db| crate::queries::changes(db, cursor))
        .await?;
    assert_eq!(events.len(), 1);
    assert_eq!(events[0]["kind"], "round.closed");
    assert_eq!(events[0]["postId"], receipt["postId"]);
    let list = dispatch(
        &office,
        &auth,
        "task.list",
        &json!({"project":"p-demo","channel":channel,"domain":domain}),
    )
    .await?;
    assert!(
        list["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["id"] == receipt["postId"] && t["external"] == true)
    );
    let scope = json!({"project":"p-demo","task":receipt["postId"]});
    let legacy = dispatch(&office, &auth, "task.external", &scope).await?;
    assert_eq!(legacy, json!({"external":true,"available":false,"round":1}));
    let brief = dispatch(&office, &auth, "task.brief", &scope).await?;
    assert_eq!(brief["status"], "review_pending");
    assert_eq!(brief["nextAction"], "owner_review");
    assert_eq!(brief["external"], true);
    assert_eq!(brief["live"], false);
    assert_eq!(brief["originalModified"], false);
    assert_eq!(brief["workers"], 0);
    assert!(brief["qa"].is_null());
    let usage = dispatch(&office, &auth, "task.usage", &scope).await?;
    assert_eq!(usage["external"], true);
    assert_eq!(usage["calls"], 0);
    for op in ["task.report", "task.report-history", "task.comments"] {
        let data = dispatch(&office, &auth, op, &scope).await?;
        assert_eq!(data["items"][0]["external"], true, "{op}");
        assert_eq!(data["items"][0]["body"], request["report"], "{op}");
    }
    let mut different = request.clone();
    different["report"] = "바뀐 결과".into();
    assert_eq!(
        dispatch(&office, &auth, op, &different)
            .await
            .unwrap_err()
            .status,
        409
    );
    office.sql(|db| {
        db.execute("UPDATE agent_requests SET status=500,postId=NULL,result=NULL WHERE op='task.record'",[])?;
        Ok(())
    }).await?;
    let recovered = dispatch(&office, &auth, op, &request).await?;
    assert_eq!(recovered["recovered"], true);
    assert_eq!(recovered["postId"], receipt["postId"]);
    assert!(notices.try_recv().is_err());
    request["requestId"] = uuid().into();
    let sha = "a1".repeat(20);
    request["details"] = json!({
        "summary":"Author's findings", "original":"applied",
        "commits":[{"id":sha}],
        "files":[{"path":"src/list.ts"},{"path":".hidden"}],
        "checks":[{"name":"browser","status":"failed","detail":"~~~\nprivate code\n~~~"}]
    });
    let second = dispatch(&office, &auth, op, &request).await?;
    request.sort_all_objects();
    assert_eq!(dispatch(&office, &auth, op, &request).await?, second);
    assert!(second.get("details").is_none());
    let mut scope = json!({"project":"p-demo","task":second["postId"]});
    let brief = dispatch(&office, &auth, "task.brief", &scope).await?;
    assert_eq!(brief["originalModified"], false);
    assert!(brief["qa"].is_null());
    let summary = dispatch(&office, &auth, "task.external", &scope).await?;
    assert_eq!(summary["original"], "applied");
    assert_eq!(summary["counts"]["failed"], 1);
    assert!(summary.get("checks").is_none());
    scope["fields"] = json!(["commits", "files", "checks"]);
    let selected = dispatch(&office, &auth, "task.external", &scope).await?;
    assert_eq!(selected["available"], true);
    assert_eq!(selected["external"], true);
    assert_eq!(selected["commits"][0]["id"], sha);
    assert_eq!(selected["omittedFiles"], 1);
    assert_eq!(selected["checks"][0]["status"], "failed");
    assert_eq!(selected["redactedOrShortened"], true);
    assert!(!selected.to_string().contains("private code"));
    assert!(selected.get("summary").is_none());
    scope["project"] = "p-tools".into();
    assert!(
        dispatch(&office, &auth, "task.external", &scope)
            .await
            .is_err()
    );
    Ok(())
}

#[tokio::test]
async fn isolated_grants_cannot_be_escalated_and_pending_requests_are_not_replayed() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("fixture.sqlite");
    let db = db::open(&path, true)?;
    let hash = digest(&uuid());
    assert!(Access::get(&db, hash.clone()).is_err());
    db.execute("UPDATE agent_settings SET keyHash=?", [&hash])?;
    db.execute("INSERT INTO agent_grants VALUES('p-demo','read',0)", [])?;
    let a = Access::get(&db, hash.clone())?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().into(), path, db, true, done);
    let args = json!({"project":"p-demo","text":"격리 검토","mode":"analysis","requestId":uuid(),"confirm":true});
    for op in [
        "task.submit",
        "task.preview",
        "task.complete",
        "task.reopen",
        "task.comment",
        "task.chat",
        "task.delete",
        "github.push",
        "agent-settings",
        "runs.apply",
    ] {
        assert!(dispatch(&office, &a, op, &args).await.is_err(), "{op}");
    }
    assert!(
        dispatch(&office, &a, "project.tree", &json!({"project":"p-tools"}))
            .await
            .is_err()
    );
    let next=office.sql(move|db|{
    db.execute_batch("UPDATE agent_settings SET revision=revision+1; UPDATE agent_grants SET access='work'")?;
    Access::get(db,hash)
 }).await?;
    assert!(
        dispatch(&office, &a, "task.list", &json!({}))
            .await
            .is_err()
    );
    let private =
        json!({"project":"p-demo","text":"password=fixture","requestId":uuid(),"confirm":true});
    assert_eq!(
        dispatch(&office, &next, "task.draft", &private)
            .await
            .unwrap_err()
            .status,
        422
    );
    let draft = dispatch(
        &office,
        &next,
        "task.draft",
        &json!({"project":"p-demo","text":"요구 사항 검토","requestId":uuid(),"confirm":true}),
    )
    .await?;
    let preview = dispatch(
        &office,
        &next,
        "task.preview",
        &json!({"project":"p-demo","draft":draft["draftId"]}),
    )
    .await?;
    assert_eq!(preview["executed"], false);
    assert_eq!(preview["instruction"], "요구 사항 검토");
    let (first, second) = tokio::join!(
        dispatch(&office, &next, "task.submit", &args),
        dispatch(&office, &next, "task.submit", &args)
    );
    assert!(first.is_ok() || second.is_ok());
    let receipt = dispatch(&office, &next, "task.submit", &args).await?;
    assert_eq!(receipt, first.or(second)?);
    let mut different = args.clone();
    different["text"] = "다른 지시".into();
    assert_eq!(
        dispatch(&office, &next, "task.submit", &different)
            .await
            .unwrap_err()
            .status,
        409
    );
    let total = dispatch(&office, &next, "task.list", &json!({})).await?;
    assert_eq!(total["total"], 2);
    let fail = json!({"task":receipt["postId"],"revision":100,"requestId":uuid(),"confirm":true});
    assert_eq!(
        dispatch(&office, &next, "task.cancel", &fail)
            .await
            .unwrap_err()
            .status,
        409
    );
    let cursor = json!({"task":receipt["postId"],"after":9999});
    assert!(
        dispatch(&office, &next, "task.events", &cursor)
            .await
            .is_err()
    );
    let query = json!({"task":receipt["postId"],"timeout":8,"until":"changed"});
    let change = async {
        tokio::time::sleep(Duration::from_millis(60)).await;
        office
            .sql(|db| {
                db.execute(
                    "UPDATE agent_settings SET keyHash='',revision=revision+1",
                    [],
                )?;
                Ok(())
            })
            .await?;
        let _ = office.changes.send(None);
        Ok::<_, Error>(())
    };
    let (waiting, revoke) = tokio::join!(dispatch(&office, &next, "task.wait", &query), change);
    revoke?;
    assert_eq!(waiting.unwrap_err().status, 403);
    // A request authenticated before revocation must no longer receive the earlier 422.
    assert_eq!(
        dispatch(&office, &next, "task.draft", &private)
            .await
            .unwrap_err()
            .status,
        403
    );
    Ok(())
}

#[tokio::test]
async fn lost_submit_reply_recovers_only_a_matching_receipt_after_restart() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("receipt.sqlite");
    let db = db::open(&path, true)?;
    db.execute("UPDATE agent_settings SET keyHash='fixture'", [])?;
    db.execute("INSERT INTO agent_grants VALUES('p-demo','work',0)", [])?;
    let auth = Access::get(&db, "fixture".into())?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().into(), path.clone(), db, true, done.clone());
    let args = json!({"project":"p-demo","text":"원격 대조","mode":"analysis","requestId":uuid(),"confirm":true});
    let accepted = dispatch(&office, &auth, "task.submit", &args).await?;
    drop(office);

    // Simulate the worker committing the command but losing its response before
    // the native server can store the post ID and result in the outer ledger.
    let db = db::open(&path, true)?;
    db.execute(
        "UPDATE agent_requests SET status=500,postId=NULL,result=NULL WHERE op='task.submit'",
        [],
    )?;
    let office = test_office(workspace().into(), path, db, true, done);
    let recovered = dispatch(&office, &auth, "task.submit", &args).await?;
    assert_eq!(recovered["recovered"], true);
    assert_eq!(recovered["postId"], accepted["postId"]);
    assert_eq!(recovered["runId"], accepted["runId"]);
    assert!(recovered.get("title").is_none());
    let mut changed = args.clone();
    changed["text"] = "다른 지시".into();
    assert_eq!(
        dispatch(&office, &auth, "task.submit", &changed)
            .await
            .unwrap_err()
            .status,
        409
    );
    // A definitive rejection must not become a success on retry, even when
    // the command table contains a receipt under the same request key.
    office
        .sql(|db| {
            db.execute(
                "UPDATE agent_requests SET status=403 WHERE op='task.submit'",
                [],
            )?;
            Ok(())
        })
        .await?;
    assert_eq!(
        dispatch(&office, &auth, "task.submit", &args)
            .await
            .unwrap_err()
            .status,
        403
    );
    // A lost reply without a receipt is still unknown. Keep the reservation.
    office
        .sql(|db| {
            db.execute(
                "UPDATE agent_requests SET status=504 WHERE op='task.submit'",
                [],
            )?;
            assert_eq!(
                db.execute(
                    "DELETE FROM commands WHERE key IN (SELECT id FROM agent_requests)",
                    []
                )?,
                1
            );
            Ok(())
        })
        .await?;
    assert_eq!(
        dispatch(&office, &auth, "task.submit", &args)
            .await
            .unwrap_err()
            .status,
        504
    );
    assert_eq!(
        dispatch(&office, &auth, "task.list", &json!({})).await?["total"],
        2
    );
    Ok(())
}

#[tokio::test]
async fn replay_keeps_expired_draft_reservation_but_removes_body() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("replay.sqlite");
    let db = db::open(&path, true)?;
    db.execute("UPDATE agent_settings SET keyHash='fixture'", [])?;
    db.execute("INSERT INTO agent_grants VALUES('p-demo','chat',0)", [])?;
    let auth = Access::get(&db, "fixture".into())?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().into(), path, db, true, done);
    let args = json!({"project":"p-demo","text":"격리 초안","requestId":uuid(),"confirm":true});
    let original = dispatch(&office, &auth, "task.draft", &args).await?;
    assert_eq!(original["draft"]["instruction"], "격리 초안");
    office
        .sql(|db| {
            db.execute(
                "UPDATE agent_requests SET createdAt=datetime('now','-2 days')",
                [],
            )?;
            Ok(())
        })
        .await?;
    assert_eq!(
        dispatch(&office, &auth, "task.draft", &args)
            .await
            .unwrap_err()
            .status,
        409
    );
    let cleared = office
        .sql(|db| {
            Ok(db.query_row(
                "SELECT result IS NULL FROM agent_requests WHERE op='task.draft' AND status=200",
                [],
                |r| r.get::<_, bool>(0),
            )?)
        })
        .await?;
    assert!(cleared);
    Ok(())
}

#[tokio::test]
async fn wait_for_post_revision_keeps_state_and_sequence_distinct() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("wait.sqlite");
    let db = db::open(&path, true)?;
    let hash = digest(&uuid());
    db.execute("UPDATE agent_settings SET keyHash=?", [&hash])?;
    db.execute("INSERT INTO agent_grants VALUES('p-demo','work',0)", [])?;
    let a = Access::get(&db, hash)?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().into(), path, db, true, done);
    let task = dispatch(&office, &a, "task.list", &json!({})).await?["items"][0]["id"].clone();
    let brief = dispatch(&office, &a, "task.brief", &json!({"task":task})).await?;
    let revision = brief["revision"].as_u64().unwrap();
    let mut opts =
        json!({"task":task,"sinceRevision":revision,"fields":["status","revision"],"timeout":0});
    let unchanged = dispatch(&office, &a, "task.wait", &opts).await?;
    assert_eq!(
        unchanged,
        json!({"matched":false,"timedOut":true,"terminal":false,
        "state":{"status":brief["status"],"revision":revision}})
    );
    let write = json!({"project":"p-demo","task":task,"revision":revision,"confirm":true,"requestId":uuid(),"text":"추가 확인"});
    dispatch(&office, &a, "task.comment", &write).await?;
    let after = dispatch(&office, &a, "task.brief", &json!({"task":task})).await?;
    assert_eq!(after["seq"], brief["seq"]);
    assert!(after["revision"].as_u64().unwrap() > revision);
    let changed = dispatch(&office, &a, "task.wait", &opts).await?;
    assert_eq!(changed["matched"], true);
    assert_eq!(changed["timedOut"], false);
    assert_eq!(
        changed["state"],
        json!({"status":after["status"],"revision":after["revision"]})
    );
    opts["sinceRevision"] = (after["revision"].as_u64().unwrap() + 1).into();
    assert_eq!(
        dispatch(&office, &a, "task.wait", &opts)
            .await
            .unwrap_err()
            .status,
        409
    );
    for bad in [
        json!({"after":1}),
        json!({"until":"running"}),
        json!({"sinceRevision":-1}),
    ] {
        let mut query = opts.clone();
        query
            .as_object_mut()
            .unwrap()
            .extend(bad.as_object().unwrap().clone());
        assert_eq!(
            dispatch(&office, &a, "task.wait", &query)
                .await
                .unwrap_err()
                .status,
            422
        );
    }
    let ci = dispatch(
        &office,
        &a,
        "ci.wait",
        &json!({"task":task,"fields":["status"],"timeout":0}),
    )
    .await?;
    assert_eq!(ci["state"], json!({"status":"idle"}));
    assert_eq!(ci["timedOut"], true);
    Ok(())
}

#[test]
fn revoked_projects_do_not_keep_private_drafts_or_repopulate_them_on_late_completion() -> Result<()>
{
    let mut db = db::open(Path::new(":memory:"), false)?;
    db.execute_batch(
        "
        UPDATE agent_settings SET keyHash='fixture';
        INSERT INTO agent_grants VALUES ('p-demo','work',0),('p-tools','chat',0);
        INSERT INTO agent_requests(id,op,fingerprint,projectId,createdAt,result,status) VALUES
            ('draft','task.draft','1','p-demo',datetime('now'),'draft',200),
            ('pending','task.draft','2','p-demo',datetime('now'),NULL,NULL),
            ('other','task.chat','3','p-tools',datetime('now'),'other',200),
            ('receipt','task.submit','4','p-demo',datetime('now'),'receipt',200);",
    )?;
    let old = Access::get(&db, "fixture".into())?;
    let has_result = |db: &Connection, id: &str| {
        db.query_row(
            "SELECT result IS NOT NULL FROM agent_requests WHERE id=? AND status=200",
            [id],
            |r| r.get::<_, bool>(0),
        )
    };
    let tx = db.transaction()?;
    tx.execute_batch(
        "UPDATE agent_grants SET access='read' WHERE projectId='p-demo';
        UPDATE agent_settings SET revision=revision+1;",
    )?;
    writes::clear_private(&tx, false)?;
    tx.commit()?;
    assert!(!has_result(&db, "draft")?);
    assert!(has_result(&db, "other")?);
    assert!(has_result(&db, "receipt")?);
    // Restoring the permission cannot revive a response authorized by an older grant.
    db.execute_batch(
        "UPDATE agent_grants SET access='chat' WHERE projectId='p-demo';
        UPDATE agent_settings SET revision=revision+1;",
    )?;
    writes::record(&db, &old, "pending", 200, Some("late"), None)?;
    assert!(!has_result(&db, "pending")?);
    assert!(!has_result(&db, "draft")?);
    writes::clear_private(&db, true)?;
    assert!(!has_result(&db, "other")?);
    assert!(has_result(&db, "receipt")?);
    Ok(())
}

#[tokio::test]
async fn goal_state_and_counts_are_scoped_and_paused_or_spent_follow_ups_are_refused() -> Result<()>
{
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("goal.sqlite");
    let db = db::open(&path, true)?;
    let hash = digest(&uuid());
    db.execute("UPDATE agent_settings SET keyHash=?", [&hash])?;
    db.execute("INSERT INTO agent_grants VALUES('p-demo','work',0)", [])?;
    let auth = Access::get(&db, hash)?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().into(), path, db, true, done);
    let task = dispatch(&office, &auth, "task.list", &json!({})).await?["items"][0]["id"].clone();
    let arg = json!({"task":task});
    let previous = dispatch(&office, &auth, "task.brief", &arg).await?;
    assert!(previous.get("goal").is_none());
    let locked =
        json!({"task":task,"revision":previous["revision"],"confirm":true,"requestId":uuid()});
    for op in ["task.complete", "task.reopen"] {
        assert_eq!(
            dispatch(&office, &auth, op, &locked)
                .await
                .unwrap_err()
                .status,
            403
        );
    }
    for field in ["automatic", "goal", "goalConsent"] {
        let mut injected = locked.clone();
        injected[field] = true.into();
        injected["text"] = "작업".into();
        assert_eq!(
            dispatch(&office, &auth, "task.submit", &injected)
                .await
                .unwrap_err()
                .status,
            422
        );
    }
    let original = dispatch(&office, &auth, "task.brief", &arg).await?;
    assert_eq!(previous, original);
    let id = task.as_str().unwrap().to_owned();
    office.sql(move |db| {
        db.execute("INSERT INTO task_goals(id,postId,objective,criteria,baseRound,budget,state,updatedAt)
          VALUES('goal-id',?,'private objective','[\"private criterion\",\"second criterion\"]',1,1,'paused','1')",[&id])?;
        db.execute("UPDATE posts SET version=version+1 WHERE id=?",[id])?;
        Ok(())
    }).await?;
    let now = dispatch(&office,&auth,"task.wait",&json!({"task":task,"sinceRevision":previous["revision"],"fields":["goal","revision"],"timeout":0})).await?;
    assert_eq!(now["matched"], true);
    assert_eq!(
        now["state"]["goal"],
        json!({"state":"paused","budget":1,"remaining":1,"criteriaCount":2,"review":null})
    );
    let mut request = json!({"task":task,"text":"진행 확인","revision":now["state"]["revision"],"confirm":true,"requestId":uuid()});
    for op in ["task.preview", "task.submit"] {
        assert_eq!(
            dispatch(&office, &auth, op, &request)
                .await
                .unwrap_err()
                .status,
            409
        );
    }
    office
        .sql(|db| {
            db.execute("UPDATE task_goals SET state='active'", [])?;
            db.execute(
                "INSERT INTO goal_control(goalId,automatic) VALUES('goal-id',1)",
                [],
            )?;
            Ok(())
        })
        .await?;
    for op in ["task.preview", "task.submit"] {
        assert_eq!(
            dispatch(&office, &auth, op, &request)
                .await
                .unwrap_err()
                .status,
            409
        );
    }
    office
        .sql(|db| {
            db.execute("UPDATE goal_control SET automatic=0", [])?;
            Ok(())
        })
        .await?;
    assert_eq!(
        dispatch(&office, &auth, "task.preview", &request).await?["executed"],
        false
    );
    let sent = dispatch(&office, &auth, "task.submit", &request).await?;
    assert_eq!(
        dispatch(&office, &auth, "task.submit", &request).await?,
        sent
    );
    let run = sent["runId"].as_str().unwrap().to_owned();
    office.sql(move |db| {
        let review = json!({"id":"goal-id","next":"private next","checks":[{"verdict":"verified","reason":"private reason"},{"verdict":"unknown","reason":"private reason"}]});
        let payload = json!({"kind":"round.closed","report":{"goalReview":review}});
        db.execute("INSERT INTO events(postId,runId,seq,kind,createdAt,payload) SELECT postId,id,seq+1,'round.closed','2',?2 FROM runs WHERE id=?1",params![run,payload.to_string()])?;
        Ok(())
    }).await?;
    let next = dispatch(&office, &auth, "task.brief", &arg).await?;
    assert_eq!(
        next["goal"],
        json!({"state":"active","budget":1,"remaining":0,"criteriaCount":2,
        "review":{"verified":1,"missing":0,"unknown":1}})
    );
    assert!(!next.to_string().contains("private"));
    let old = dispatch(
        &office,
        &auth,
        "task.brief",
        &json!({"task":task,"round":1}),
    )
    .await?;
    assert!(old.get("goal").is_none());
    request["requestId"] = uuid().into();
    request["revision"] = next["revision"].clone();
    for op in ["task.preview", "task.submit"] {
        assert_eq!(
            dispatch(&office, &auth, op, &request)
                .await
                .unwrap_err()
                .status,
            409
        );
    }
    Ok(())
}

#[tokio::test]
async fn preview_matches_project_budget_and_scopes_domain() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("fixture.sqlite");
    let db = db::open(&path, true)?;
    let hash = digest(&uuid());
    db.execute("UPDATE agent_settings SET keyHash=?", [&hash])?;
    db.execute("INSERT INTO agent_grants VALUES('p-demo','work',0)", [])?;
    db.execute(
        "INSERT INTO ai_profiles(projectId,data) VALUES('p-demo',?)",
        [json!({"project":{"turnBudget":5,"dailyTeamCalls":20}}).to_string()],
    )?;
    db.execute(
        "INSERT INTO project_team_usage(projectId,day,calls) VALUES('p-demo',date('now','+9 hours'),18)",
        [],
    )?;
    let auth = Access::get(&db, hash)?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().into(), path, db, false, done);
    let mut preview = json!({"project":"p-demo","text":"작성할 일"});
    let data = dispatch(&office, &auth, "task.preview", &preview).await?;
    assert_eq!(data["callLimit"], 5);
    assert_eq!(data["dailyBlocked"], true);
    assert!(
        data["dailyWarning"]
            .as_str()
            .is_some_and(|s| s.contains("QA"))
    );
    assert!(data.get("teamUsage").is_none());
    preview["domain"] = data["domainId"].clone();
    preview["dryRun"] = true.into();
    let plan = dispatch(&office, &auth, "task.draft", &preview).await?;
    assert_eq!(plan["domainId"], data["domainId"]);
    assert!(plan["domainId"].is_string());
    assert!(plan["channelId"].is_null());
    preview.as_object_mut().unwrap().remove("domain");
    preview["turns"] = 12.into();
    assert_eq!(
        dispatch(&office, &auth, "task.preview", &preview)
            .await
            .unwrap_err()
            .status,
        409
    );
    Ok(())
}

// Restricted to a new synthetic repository inside the QA runner. Requires the
// installed Codex account, so ordinary builds and CI never run it.
#[tokio::test]
#[ignore = "explicit live isolated development only"]
async fn live_cli_development() -> Result<()> {
    let qa = std::path::PathBuf::from(std::env::var_os("OMDC_QA_DIR").expect("QA launcher"));
    assert_eq!(qa.parent(), Some(workspace().join(".runtime").as_path()));
    assert!(qa.file_name().unwrap().to_str().unwrap().starts_with("qa-"));
    let repo = tempfile::tempdir_in(&qa)?;
    let original = "export const isPositive = (value: number) => value >= 0;\n";
    let source = repo.path().join("number.ts");
    std::fs::write(&source, original)?;
    let git = |args: &[&str]| {
        let r = std::process::Command::new("git")
            .current_dir(repo.path())
            .env("GIT_CONFIG_GLOBAL", "NUL")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(args)
            .output()
            .unwrap();
        assert!(r.status.success());
        r.stdout
    };
    git(&["init", "--quiet", "--template=", "--initial-branch=fixture"]);
    git(&["add", "--", "number.ts"]);
    git(&[
        "-c",
        "user.name=fixture",
        "-c",
        "user.email=fixture@localhost",
        "commit",
        "-qm",
        "fixture",
    ]);
    let head = git(&["rev-parse", "HEAD"]);
    let path = qa.join("live-cli.sqlite");
    let db = db::open(&path, false)?;
    let (stop, done) = tokio::sync::watch::channel(false);
    let mut office = test_office(workspace().into(), path, db, false, done);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?;
    let state = Arc::get_mut(&mut office).unwrap();
    state.host = addr.to_string();
    state.desktop_key = Some(uuid());
    let created=http::post(&office,&["projects"],uuid(),json!({"name":"경계값 예제","path":repo.path(),"description":"","icon":"folder","color":"#4f46e5","presets":["development"]})).await?;
    let project = created["projectId"].as_str().unwrap();
    let global = office.sql(|db| crate::queries::global_ai(db)).await?;
    let _connected = http::post(
        &office,
        &["ai", "connect"],
        uuid(),
        json!({"version":global["version"]}),
    )
    .await?;
    let mut profile = http_profile(&office, project).await?;
    profile["project"]["enabled"] = true.into();
    profile["project"]["sources"] = json!(["number.ts"]);
    profile["project"]["turnBudget"] = 5.into();
    let _saved = http::post(
        &office,
        &["projects", project, "ai"],
        uuid(),
        json!({"project":profile["project"],"version":profile["version"],"members":{}}),
    )
    .await?;
    let token = digest(&uuid());
    let hash = digest(&token);
    let id = project.to_owned();
    office
        .sql(move |db| {
            db.execute("UPDATE agent_settings SET keyHash=?", [hash])?;
            db.execute("INSERT INTO agent_grants VALUES(?,'work',1)", [id])?;
            Ok(())
        })
        .await?;
    let router = http::router(office.clone());
    let server = tokio::spawn(async move { axum::serve(listener, router).await });
    let ticker = tokio::spawn(crate::runtime::poll(office.clone()));
    let cli = |args: Vec<String>| {
        let mut cmd = tokio::process::Command::new(
            workspace().join(".runtime/rust-local/target/debug/omdc-cli.exe"),
        );
        cmd.env("OMDC_AGENT_PORT", addr.port().to_string())
            .env("OMDC_AGENT_TOKEN", &token)
            .args(args)
            .arg("--json");
        async move {
            let result = cmd.output().await.unwrap();
            let decoded: Value = serde_json::from_slice(&result.stdout).unwrap();
            assert!(result.status.success(), "{}", decoded["error"]);
            decoded["data"].clone()
        }
    };
    let input = "number.ts의 isPositive가 0을 양수로 처리합니다. 기존 파일에서 >= 한 곳만 > 로 수정하세요. 추가 파일 없이 백엔드 개발자 한 명이 수정하고 QA가 음수와 0과 양수의 결과를 검토하세요. 원본 반영 및 외부 작업 금지.";
    let posted = cli([
        "task",
        "submit",
        "--project",
        project,
        "--text",
        input,
        "--mode",
        "development",
        "--turns",
        "5",
        "--confirm",
        "--request-id",
        &uuid(),
    ]
    .into_iter()
    .map(String::from)
    .collect())
    .await;
    let task = posted["postId"].as_str().unwrap();
    let step = cli(["task", "wait", task, "--timeout", "300"]
        .into_iter()
        .map(String::from)
        .collect())
    .await;
    let report = cli(["task", "report", task]
        .into_iter()
        .map(String::from)
        .collect())
    .await;
    let brief = cli(["task", "brief", task]
        .into_iter()
        .map(String::from)
        .collect())
    .await;
    let usage = cli([
        "task",
        "usage",
        task,
        "--fields",
        "live,calls,known,tokens,input,output,cachedInput",
    ]
    .into_iter()
    .map(String::from)
    .collect())
    .await;
    let impact = cli(["task", "impact", task]
        .into_iter()
        .map(String::from)
        .collect())
    .await;
    println!(
        "live CLI status {} QA {} matched {} usage {usage} selected {} sent {} changed {}",
        brief["status"],
        brief["qa"],
        step["matched"],
        impact["selected"],
        impact["read"],
        impact["changed"]
    );
    stop.send_replace(true);
    ticker.await.unwrap();
    server.abort();
    assert_eq!(head, git(&["rev-parse", "HEAD"]));
    assert_eq!(std::fs::read_to_string(source)?, original);
    if brief["status"] != "approval_pending" {
        println!(
            "report {}",
            report.to_string().chars().take(560).collect::<String>()
        );
    }
    assert_eq!(brief["status"], "approval_pending");
    assert_eq!(brief["qa"], "passed");
    assert_eq!(usage["live"], true);
    assert!(
        usage["calls"]
            .as_u64()
            .is_some_and(|n| (3..=5).contains(&n))
    );
    assert_eq!(usage["calls"], usage["known"]);
    assert!(usage["tokens"].as_u64().is_some_and(|n| n > 0));
    assert_eq!(impact["selected"], 1);
    assert_eq!(impact["read"], 1);
    assert_eq!(impact["changed"], 1);
    Ok(())
}
async fn http_profile(office: &Arc<Office>, project: &str) -> Result<Value> {
    let id = project.to_owned();
    office.sql(move |db| crate::queries::ai(db, &id)).await
}
