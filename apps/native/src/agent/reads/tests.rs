use super::*;
use std::path::Path;

fn fixture() -> Result<Connection> {
    let db = crate::db::open(Path::new(":memory:"), false)?;
    db.execute_batch(r#"
        INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
        SELECT 'post',projectId,id,'설문 검토','초대 토큰: privateKey','analysis','1','2'
        FROM boards WHERE projectId='p-demo' AND position=0;
        INSERT INTO runs(id,postId,round,instruction,mode,status,seq,createdAt,closedAt,settings)
        SELECT 'r',id,1,instruction,mode,'succeeded',2,'1','2',
          json_object('boardId',boardId,'workflow','analysis','members',json_array(),'live',json_object())
        FROM posts WHERE id='post';
        INSERT INTO comments VALUES ('c','post','r',NULL,'report','근거 확인 완료','2',NULL);
        INSERT INTO comments VALUES ('n','post','r',NULL,'note','local message','3',NULL);
        INSERT INTO commands(key,hash,postId,commentId) VALUES('receipt','hash','post','n');
        INSERT INTO comments VALUES ('a','post','r','c','reply','보완','3',NULL);
        INSERT INTO report_addenda VALUES ('add','post','r','c',2,'a','a','범위 확인 필요','3');
        INSERT INTO events(postId,runId,seq,kind,createdAt,payload,evidence) VALUES
          ('post','r',1,'task.assigned','1','{"seq":1,"status":"running","add":[{"id":"Q","role":"qa","state":"running","title":"검토","parents":[]}]}',NULL),
          ('post','r',2,'round.closed','2','{"seq":2,"status":"succeeded","changes":{"Q":"passed"},"execution":{"model":"예시","node":"Q","tokens":99}}','{"Q":"private evidence"}');
    "#)?;
    Ok(db)
}
fn grants() -> Value {
    json!({"p-demo":"read"})
}

#[test]
fn brief_keeps_owner_review_separate_and_never_reads_private_context() -> Result<()> {
    let db = fixture()?;
    let query = json!({"task":1});
    let brief = read(&db, "task.brief", &query, &grants())?;
    assert_eq!(brief["status"], "review_pending");
    assert_eq!(brief["seq"], 2);
    assert_eq!(brief["qa"], "passed");
    assert_eq!(brief["reportVersion"], 2);
    assert_eq!(brief["id"], "post");
    assert!(!brief.to_string().contains("private"));
    let tasks = read(
        &db,
        "task.list",
        &json!({"status":"review_pending"}),
        &grants(),
    )?;
    assert_eq!(tasks["items"][0]["status"], brief["status"]);
    assert_eq!(tasks["items"][0]["revision"], brief["revision"]);
    assert_eq!(brief["postVersion"], 1);
    let items = read(&db, "task.comments", &query, &grants())?;
    assert!(!items.to_string().contains("local message"));
    let report = read(&db, "task.report", &query, &grants())?;
    assert!(report.to_string().contains("근거 확인 완료"));
    assert!(report.to_string().contains("범위 확인 필요"));
    let unread: bool = db.query_row(
        "SELECT readAt IS NULL FROM comments WHERE id='c'",
        [],
        |r| r.get(0),
    )?;
    assert!(unread);
    Ok(())
}
#[test]
fn projects_and_task_handles_are_both_scoped() -> Result<()> {
    let db = fixture()?;
    let task = json!({"task":"post","project":"p-demo"});
    for g in [json!({}), json!({"p-demo":"off"}), json!({"p-demo":true})] {
        assert!(read(&db, "task.show", &task, &g).is_err());
        assert!(read(&db, "project.tree", &task, &g).is_err());
        assert_eq!(read(&db, "task.list", &json!({}), &g)?["items"], json!([]));
    }
    assert!(
        read(
            &db,
            "task.show",
            &json!({"task":"post","project":"missing"}),
            &grants()
        )
        .is_err()
    );
    assert!(read(&db, "task.show", &json!({"task":1,"round":2}), &grants()).is_err());
    assert!(
        read(
            &db,
            "task.show",
            &json!({"task":"post","project":123}),
            &grants()
        )
        .is_err()
    );
    assert!(read(&db, "task.events", &json!({"task":1,"after":3}), &grants()).is_err());
    Ok(())
}
#[test]
fn pages_and_events_are_bounded_and_resume_after_last_returned_item() -> Result<()> {
    let db = fixture()?;
    let v = read(&db, "task.events", &json!({"task":1,"limit":1}), &grants())?;
    assert_eq!(v["hasMore"], true);
    assert_eq!(v["nextAfter"], 1);
    let next = read(
        &db,
        "task.events",
        &json!({"task":"post","after":v["nextAfter"]}),
        &grants(),
    )?;
    assert_eq!(next["items"][0]["seq"], 2);
    assert_eq!(next["hasMore"], false);
    assert!(!next.to_string().contains("private evidence"));
    let same = read(
        &db,
        "task.changes",
        &json!({"task":1,"sinceRevision":next["revision"]}),
        &grants(),
    )?;
    assert_eq!(same["changed"], false);
    let report = read(
        &db,
        "task.report-history",
        &json!({"task":1,"limit":1}),
        &grants(),
    )?;
    assert_eq!(report["nextCursor"], 1);
    assert_eq!(report["items"][0]["version"], 2);
    Ok(())
}

#[test]
fn all_projections_are_scoped_and_keep_raw_payloads_private() -> Result<()> {
    let db = fixture()?;
    let query = json!({"task":1,"project":"p-demo","node":"Q","employee":"lead","full":true});
    for op in [
        "project.list",
        "project.show",
        "project.tree",
        "domain.list",
        "channel.list",
        "employee.list",
        "employee.show",
        "task.list",
        "task.show",
        "task.brief",
        "task.progress",
        "task.workflow",
        "task.nodes",
        "task.node",
        "task.workers",
        "task.blockers",
        "task.events",
        "task.comments",
        "task.report",
        "task.report-history",
        "task.files",
        "task.diff",
        "task.commits",
        "task.tests",
        "task.review",
        "task.risks",
        "task.approval",
        "github.status",
        "github.preview",
        "ci.status",
        "ci.failures",
    ] {
        let response = read(&db, op, &query, &grants())?;
        let rendered = response.to_string();
        assert!(!rendered.contains("privateKey"), "{op}");
        assert!(!rendered.contains("local message"), "{op}");
        assert!(!rendered.contains("private evidence"), "{op}");
    }
    assert!(read(&db, "task.apply", &query, &grants()).is_err());
    Ok(())
}

#[test]
fn file_diffs_are_sliced_after_secret_filtering_and_never_open_paths() -> Result<()> {
    let data = json!({"runId":"r","projectId":"p","diff":
        "diff --git a/ok.ts b/ok.ts\n--- a/ok.ts\n+++ b/ok.ts\n@@ -1 +1,2 @@\n-old\n+new\n+password = do-not-output\ndiff --git a/other b/other\n--- a/other\n+++ b/other\n@@ -1 +1 @@\n-old\n+another file\n"});
    let result = diff(&json!({"file":"ok.ts"}), &data)?;
    assert_eq!(result["added"], 2);
    assert_eq!(result["removed"], 1);
    assert_eq!(result["redactedOrShortened"], true);
    assert!(!result.to_string().contains("do-not-output"));
    assert!(!result.to_string().contains("another file"));
    assert!(diff(&json!({"file":"../ok.ts"}), &data).is_err());
    assert!(diff(&json!({"file":"omitted"}), &data).is_err());
    Ok(())
}

#[test]
fn github_observations_use_the_recorded_target_and_round_only() -> Result<()> {
    let db = fixture()?;
    let query = json!({"task":"post"});
    let url = "https://github.com/example/fixture/actions/runs/101";
    let target = json!({"repo":"example/fixture","branch":"trial","login":"private user"});
    let data = json!({"approval":"private approval","results":[
        {"target":target,"status":"failed","run":12,"url":url,
         "jobs":[{"name":"unit","status":"failure","step":"compile","log":"private log"}]},
        {"target":target,"status":"waiting","url":format!("{url}?secret=private")},
        {"target":target,"status":"succeeded","url":"https://github.com/example/other/actions/runs/101"}
    ]});
    db.execute("INSERT INTO github_runs(runId,projectId,state,revision,data) VALUES('r','p-demo','failed',7,?)",[data.to_string()])?;
    let brief = read(&db, "task.brief", &query, &grants())?;
    assert_eq!(brief["status"], "failed");
    assert_eq!(brief["githubRevision"], 7);
    let ci = read(&db, "ci.status", &query, &grants())?;
    assert_eq!(ci["items"][0]["url"], url);
    assert!(ci["items"][1]["url"].is_null());
    assert!(ci["items"][2]["url"].is_null());
    assert!(!ci.to_string().contains("private"));
    let failures = read(&db, "ci.failures", &query, &grants())?;
    assert_eq!(failures["total"], 1);
    assert_eq!(failures["items"][0]["jobs"][0]["failedStep"], "compile");
    assert!(!failures.to_string().contains("private"));
    db.execute(
        "INSERT INTO runs(id,postId,round,instruction,mode,status,seq,createdAt,settings)
        SELECT 'r2',postId,2,instruction,mode,'queued',0,'3',settings FROM runs WHERE id='r'",
        [],
    )?;
    assert_eq!(
        read(&db, "task.brief", &query, &grants())?["status"],
        "queued"
    );
    assert_eq!(read(&db, "ci.status", &query, &grants())?["status"], "idle");
    let old = read(&db, "task.brief", &json!({"task":1,"round":1}), &grants())?;
    assert_eq!(old["status"], "failed");
    assert_eq!(old["latestRound"], 2);
    Ok(())
}

#[test]
fn redaction_precedes_clipping_and_never_forwards_hidden_sections() {
    let input = "검토 시작\napi_key = private\nZ:\\fixture\\private\\doc\nBearer private\n~~~\nprivate\n~~~\n-----BEGIN TEST BLOCK-----\nprivate\n-----END TEST BLOCK-----\n검토 완료";
    let output = sanitize(input, 300);
    assert!(!output.to_ascii_lowercase().contains("private"));
    assert!(output.contains("검토 완료"));
    assert!(!sanitize("token = private", 12).contains("priv"));
    assert!(sensitive(input));
    assert!(!sensitive(
        "테스트 보고\nhttps://github.com/example/fixture/actions/runs/101"
    ));
    assert!(sensitive("로컬 파일 Z:/fixture/private/doc"));
}

#[test]
fn revisions_advance_on_reopen_and_late_comments_against_old_rounds() -> Result<()> {
    let db = fixture()?;
    let query = json!({"task":"post"});
    let brief = || read(&db, "task.brief", &query, &grants());
    let original = brief()?;
    db.execute("INSERT INTO task_completion VALUES('r','4',1)", [])?;
    let closed = brief()?;
    assert_eq!(closed["status"], "done");
    db.execute(
        "UPDATE task_completion SET completedAt=NULL,revision=revision+1 WHERE runId='r'",
        [],
    )?;
    let reopened = brief()?;
    assert_eq!(reopened["status"], original["status"]);
    assert_ne!(reopened["revision"], original["revision"]);
    assert_eq!(reopened["postVersion"], original["postVersion"]);
    db.execute(
        "INSERT INTO runs(id,postId,round,instruction,mode,status,seq,createdAt,settings)
        SELECT 'r2',postId,2,instruction,mode,'queued',0,'5',settings FROM runs WHERE id='r'",
        [],
    )?;
    let current = brief()?;
    db.execute(
        "INSERT INTO comments VALUES ('late','post','r','c','reply','과거 보고에 답글','6',NULL)",
        [],
    )?;
    let changes = read(
        &db,
        "task.changes",
        &json!({"task":1,"sinceRevision":current["revision"]}),
        &grants(),
    )?;
    assert_eq!(changes["changed"], true);
    assert_eq!(changes["runId"], "r2");
    assert_eq!(changes["lastCommentId"], "late");
    Ok(())
}
