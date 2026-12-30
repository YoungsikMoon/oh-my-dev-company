use super::*;
use std::path::Path;

fn fixture() -> Result<Connection> {
    snapshot(None, Value::Null, Value::Null)
}
fn snapshot(instruction: Option<&str>, goal: Value, review: Value) -> Result<Connection> {
    snapshot_with_mode(instruction, goal, review, true)
}
fn snapshot_with_mode(
    instruction: Option<&str>,
    goal: Value,
    review: Value,
    live: bool,
) -> Result<Connection> {
    let db = crate::db::open(Path::new(":memory:"), false)?;
    db.execute_batch(
        r#"
        INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
        SELECT 'post',projectId,id,'설문 검토','초대 토큰: privateKey','analysis','1','2'
        FROM boards WHERE projectId='p-demo' AND position=0;
    "#,
    )?;
    db.execute(r#"
        INSERT INTO runs(id,postId,round,instruction,mode,status,seq,createdAt,closedAt,settings)
        SELECT 'r',id,1,coalesce(?1,instruction),mode,'succeeded',2,'1','2',
          json_patch(json_object('boardId',boardId,'workflow','analysis','members',json_array(),'goal',json(?2)),?3)
        FROM posts WHERE id='post'"#,params![instruction,goal.to_string(),if live {r#"{"live":{}}"#} else {"{}"}])?;
    db.execute_batch(
        r#"
        INSERT INTO comments VALUES ('c','post','r',NULL,'report','근거 확인 완료','2',NULL);
        INSERT INTO comments VALUES ('n','post','r',NULL,'note','local message','3',NULL);
        INSERT INTO commands(key,hash,postId,commentId) VALUES('receipt','hash','post','n');
        INSERT INTO comments VALUES ('a','post','r','c','reply','보완','3',NULL);
        INSERT INTO report_addenda VALUES ('add','post','r','c',2,'a','a','범위 확인 필요','3');
    "#,
    )?;
    db.execute(r#"INSERT INTO events(postId,runId,seq,kind,createdAt,payload,evidence) VALUES
          ('post','r',1,'task.assigned','1','{"seq":1,"status":"running","add":[{"id":"Q","role":"qa","state":"running","title":"검토","parents":[]}]}',NULL),
          ('post','r',2,'round.closed','2',json_set('{"seq":2,"status":"succeeded","changes":{"Q":"passed"},"execution":{"model":"예시","node":"Q","tokens":99}}','$.report.goalReview',json(?1)),'{"Q":"private evidence"}');
    "#,[review.to_string()])?;
    Ok(db)
}
fn grants() -> Value {
    json!({"p-demo":"read"})
}

#[test]
fn context_reads_only_explicitly_shared_owner_memory() -> Result<()> {
    let db = fixture()?;
    db.execute_batch(r#"
       INSERT INTO project_memory(id,projectId,text,source,shareAI,shareAgent,updatedAt,evidence) VALUES
         ('shared','p-demo','지표 수집 기준','owner',0,1,strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 minute'),'private evidence'),
         ('a','p-demo','private model only','verified',1,0,'3',NULL),
         ('b','p-demo','private inference','inferred',0,0,'2',NULL),
         ('c','p-demo','private local','owner',0,0,'1',NULL);
    "#)?;
    let args = json!({"project":"p-demo","full":true});
    let result = read(&db, "project.knowledge", &args, &grants())?;
    assert_eq!(result["total"], 1);
    assert_eq!(result["items"][0]["text"], "지표 수집 기준");
    assert!(!result.to_string().contains("private"));
    assert!(read(&db, "project.knowledge", &args, &json!({})).is_err());
    let query = json!({"project":"p-demo","query":"private"});
    assert_eq!(
        read(&db, "project.knowledge", &query, &grants())?["total"],
        0
    );
    db.execute("UPDATE project_memory SET shareAgent=0", [])?;
    assert_eq!(
        read(&db, "project.knowledge", &args, &grants())?["total"],
        0
    );
    Ok(())
}

#[test]
fn context_reads_only_fresh_notes_before_search_and_pagination() -> Result<()> {
    let db = fixture()?;
    db.execute_batch(r#"
       INSERT INTO project_memory(id,projectId,text,source,shareAI,shareAgent,updatedAt) VALUES
         ('recent','p-demo','newest','owner',0,1,strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 minute')),
         ('valid','p-demo','older','owner',1,1,strftime('%Y-%m-%dT%H:%M:%fZ','now','-89 days')),
         ('old','p-demo','hidden old','owner',1,1,strftime('%Y-%m-%dT%H:%M:%fZ','now','-91 days')),
         ('future','p-demo','hidden future','owner',0,1,strftime('%Y-%m-%dT%H:%M:%fZ','now','+1 day')),
         ('offset','p-demo','hidden offset','owner',0,1,strftime('%Y-%m-%dT%H:%M:%f+00:00','now','-1 day')),
         ('invalid','p-demo','hidden malformed','owner',0,1,'not a date');
    "#)?;
    let lookup = |args: Value| read(&db, "project.knowledge", &args, &grants());
    let first = lookup(json!({"project":"p-demo","limit":1,"full":true}))?;
    assert_eq!(first["total"], 2);
    assert_eq!(first["items"][0]["id"], "recent");
    assert_eq!(first["nextCursor"], 1);
    let next = lookup(json!({"project":"p-demo","limit":1,"cursor":1}))?;
    assert_eq!(next["items"][0]["id"], "valid");
    assert!(next["nextCursor"].is_null());
    assert_eq!(
        lookup(json!({"project":"p-demo","query":"hidden"}))?["total"],
        0
    );
    db.execute(
        "UPDATE project_memory SET shareAgent=0 WHERE id='recent'",
        [],
    )?;
    db.execute("DELETE FROM project_memory WHERE id='valid'", [])?;
    assert_eq!(lookup(json!({"project":"p-demo","full":true}))?["total"], 0);
    db.execute("UPDATE project_memory SET updatedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id='old'",[])?;
    assert_eq!(
        lookup(json!({"project":"p-demo","query":"hidden"}))?["total"],
        1
    );
    Ok(())
}

#[test]
fn context_reads_hide_legacy_conflicts_without_revealing_private_notes() -> Result<()> {
    let db = fixture()?;
    let add = |id: &str, note: &str, shared: bool, when: &str| -> Result<()> {
        db.execute(
            "INSERT INTO project_memory(id,projectId,text,source,shareAI,shareAgent,updatedAt)
             VALUES(?1,'p-demo',?2,'owner',0,?3,strftime('%Y-%m-%dT%H:%M:%fZ','now',?4))",
            params![id, note, shared, when],
        )?;
        Ok(())
    };
    for (i, (a, b)) in [
        ("제외", "포함"),
        ("허용", "금지"),
        ("활성화", "비활성화"),
        ("필수", "선택"),
        ("Include", "Exclude"),
        ("ALLOW", "deny"),
    ]
    .iter()
    .enumerate()
    {
        add(
            &format!("a{i}"),
            &format!("배포 작업 {i} {a}."),
            true,
            "-1 minute",
        )?;
        add(
            &format!("b{i}"),
            &format!("배포-작업{i} {b}"),
            true,
            "-2 minutes",
        )?;
    }
    add("public", "외부 검사 허용", true, "-1 minute")?;
    add("private", "외부 검사 금지", false, "-1 minute")?;
    add("old", "외부 검사 금지", true, "-120 days")?;
    add("secret", "secret = synthetic-value", true, "-1 minute")?;
    add("large", &"🧪".repeat(211), true, "-1 minute")?;
    add(
        "arbitrary",
        "quoted\"},\"shareAgent\":true,\"x\":\"",
        true,
        "-1 minute",
    )?;
    let lookup = |query: &str| {
        read(
            &db,
            "project.knowledge",
            &json!({"project":"p-demo","query":query,"full":true}),
            &grants(),
        )
    };
    for term in [
        "배포",
        "허용.\n",
        "ALLOW",
        "비활성화",
        "synthetic-value",
        "' OR 1=1 --",
    ] {
        assert_eq!(lookup(term)?["total"], 0);
    }
    let public = lookup("외부")?;
    assert_eq!(public["total"], 1);
    assert_eq!(public["items"][0]["id"], "public");
    let arbitrary = lookup("quoted")?;
    assert!(arbitrary["items"][0].get("shareAgent").is_none());
    let all = read(
        &db,
        "project.knowledge",
        &json!({"project":"p-demo"}),
        &grants(),
    )?;
    assert_eq!(all["total"], 2);
    db.execute("UPDATE project_memory SET shareAgent=0 WHERE id='b0'", [])?;
    assert_eq!(lookup("배포")?["items"][0]["id"], "a0");
    Ok(())
}

#[test]
fn context_reads_search_only_visible_reports_and_titles() -> Result<()> {
    let db = fixture()?;
    let changes = db.total_changes();
    let search = |term: &str| {
        read(
            &db,
            "task.list",
            &json!({"project":"p-demo","query":term}),
            &grants(),
        )
    };
    for term in ["설문", "근거", "범위"] {
        assert_eq!(search(term)?["total"], 1);
    }
    let detail = read(
        &db,
        "task.list",
        &json!({"project":"p-demo","query":"범위","full":true}),
        &grants(),
    )?;
    assert_eq!(
        detail["items"][0]["matched"],
        json!({"field":"report","round":1,"version":2})
    );
    for term in ["privateKey", "local message", "%", "_"] {
        assert_eq!(search(term)?["total"], 0);
    }
    db.execute(
        "UPDATE comments SET body='password=maskedvalue' WHERE id='c'",
        [],
    )?;
    assert_eq!(search("maskedvalue")?["total"], 0);
    assert!(read(&db, "task.list", &json!({"query":"설문"}), &grants()).is_err());
    assert!(
        read(
            &db,
            "task.list",
            &json!({"project":"p-demo","query":"설문"}),
            &json!({})
        )
        .is_err()
    );
    assert_eq!(changes + 1, db.total_changes());
    Ok(())
}

#[test]
fn context_reads_separate_selection_from_observed_transmission() -> Result<()> {
    let args = json!({"project":"p-demo","query":"src/"});
    for live in [true, false] {
        let db = snapshot_with_mode(None, Value::Null, Value::Null, live)?;
        db.execute_batch(r#"
        UPDATE runs SET seq=8;
        UPDATE events SET seq=8,payload=json_remove(json_set(payload,'$.seq',8),'$.execution') WHERE seq=2;
        INSERT INTO events(postId,runId,seq,kind,createdAt,payload) VALUES
        ('post','r',2,'attempt.started','1','{"execution":{"node":"C","readFiles":["src/cancelled.ts"]}}'),
        ('post','r',3,'attempt.started','1','{"execution":{"node":"S","readFiles":["src/sent.ts"]}}'),
        ('post','r',4,'context.sent','1','{"execution":{"node":"S","readFiles":["src/sent.ts"]}}'),
        ('post','r',5,'attempt.finished','1','{"execution":{"node":"S","readFiles":["src/sent.ts"],"confirmed":false}}'),
        ('post','r',6,'attempt.finished','1','{"execution":{"node":"A","readFiles":["src/answer.ts"],"confirmed":true}}'),
        ('post','r',7,'attempt.finished','1','{"execution":{"node":"N","readFiles":["src/unknown.ts"],"confirmed":false,"tokens":-1}}');
    "#)?;
        let impact = read(&db, "task.impact", &json!({"task":1}), &grants())?;
        let hint = read(&db, "project.sources", &args, &grants())?;
        assert_eq!(impact["live"], live);
        assert_eq!(impact["selected"], 4);
        assert_eq!(impact["read"], if live { 2 } else { 0 });
        assert_eq!(hint["total"], 4);
        for item in hint["items"].as_array().unwrap() {
            assert_eq!(item["live"], live);
            assert_eq!(item["selected"], true);
            let sent =
                live && matches!(item["file"].as_str(), Some("src/sent.ts" | "src/answer.ts"));
            assert_eq!(item["read"], sent);
            let detail = impact["files"]["items"]
                .as_array()
                .unwrap()
                .iter()
                .find(|f| f["file"] == item["file"])
                .unwrap();
            assert_eq!(detail["selected"], true);
            assert_eq!(detail["read"], sent);
        }
    }
    Ok(())
}

#[test]
fn context_reads_return_execution_paths_not_plans_or_content() -> Result<()> {
    let db = fixture()?;
    db.execute_batch(
        r#"UPDATE events SET payload=json_set(payload,
        '$.changedFiles',json('["app/menu.ts","../secret","C:/private","bad\\dir","src/.env"]'),
        '$.execution.readFiles',json('["app/menu.ts","src/helper.ts"]'),
        '$.execution.changedFiles',json('["proposed.ts"]')) WHERE seq=2"#,
    )?;
    let changes = db.total_changes();
    let args = json!({"project":"p-demo","query":"menu"});
    let hint = read(&db, "project.sources", &args, &grants())?;
    assert_eq!(hint["total"], 1);
    assert_eq!(hint["items"][0]["file"], "app/menu.ts");
    assert_eq!(hint["items"][0]["number"], 1);
    assert_eq!(hint["items"][0]["round"], 1);
    let impact = read(&db, "task.impact", &json!({"task":1,"round":1}), &grants())?;
    assert_eq!(impact["files"]["total"], 3);
    assert_eq!(impact["changed"], 1);
    assert_eq!(impact["read"], 2);
    assert_eq!(impact["selected"], 2);
    assert_eq!(impact["proposed"], 1);
    for item in [hint, impact] {
        for marker in ["private", "secret", "bad", ".env", "evidence"] {
            assert!(!item.to_string().contains(marker));
        }
    }
    assert!(read(&db, "project.sources", &args, &json!({})).is_err());
    assert!(read(&db, "task.impact", &json!({"task":1}), &json!({})).is_err());
    assert_eq!(changes, db.total_changes());
    Ok(())
}

#[test]
fn context_reads_impact_only_matches_changes_from_earlier_rounds() -> Result<()> {
    let db = fixture()?;
    db.execute_batch(r#"
        UPDATE events SET payload=json_set(payload,'$.changedFiles',json('["search.ts"]')) WHERE seq=2;
        INSERT INTO runs(id,postId,round,instruction,mode,status,seq,createdAt,closedAt,settings)
        SELECT 'r2',postId,2,instruction,mode,status,1,'3','4',settings FROM runs WHERE id='r';
        INSERT INTO events(postId,runId,seq,kind,createdAt,payload)
        VALUES('post','r2',1,'round.closed','4','{"changedFiles":["search.ts"]}');
    "#)?;
    let impact = |round| {
        read(
            &db,
            "task.impact",
            &json!({"task":1,"round":round,"full":true}),
            &grants(),
        )
    };
    assert_eq!(
        impact(2)?["priorChanges"],
        json!([{"number":1,"round":1,"overlap":1}])
    );
    assert_eq!(impact(1)?["priorChanges"], json!([]));
    Ok(())
}

#[test]
fn context_reads_only_count_observed_calls_and_preserve_unknowns() -> Result<()> {
    let db = fixture()?;
    db.execute_batch(r#"UPDATE events SET payload=json_set(payload,'$.attempt',json('{"id":"first","node":"Q"}')) WHERE seq=1;
        UPDATE events SET payload=json_set(payload,'$.finish','first','$.execution',json('{"node":"Q"}')) WHERE seq=2"#)?;
    let args = json!({"task":1,"full":true});
    let first = read(&db, "task.usage", &args, &grants())?;
    assert_eq!(first["calls"], 0);
    assert_eq!(first["attempts"], 1);
    assert!(first["tokens"].is_null());
    db.execute(r#"UPDATE events SET kind='context.sent',payload=json_set(payload,'$.execution',json('{"node":"Q"}')) WHERE seq=1"#,[])?;
    let sent = read(&db, "task.usage", &args, &grants())?;
    assert_eq!(sent["calls"], 1);
    assert_eq!(sent["known"], 0);
    assert!(sent["tokens"].is_null());
    assert!(sent["cachedInput"].is_null());
    Ok(())
}

#[test]
fn context_reads_avoid_double_counting_ticks_and_partial_usage() -> Result<()> {
    let db = fixture()?;
    db.execute_batch(r#"UPDATE events SET payload=json_set(payload,'$.attempt',json('{"id":"one","node":"Q"}'),'$.execution',json('{"node":"Q","tokens":10}')) WHERE seq=1;
    UPDATE events SET payload=json_set(payload,'$.finish','one','$.execution',json('{"node":"Q","model":"test","tokens":90,"tokenSplit":{"input":75,"output":15,"cachedInput":9},"promptBytes":1000,"contextUse":{"memoryCount":2,"savedBytes":77,"excludedSourceCount":3,"excludedSourceBytes":600,"secret":"private"},"toolCalls":[{"kind":"search","tokens":10,"tokenSplit":{"input":7,"output":3,"cachedInput":0},"promptBytes":400}]}')) WHERE seq=2;"#)?;
    let args = json!({"task":1,"full":true});
    let usage = read(&db, "task.usage", &args, &grants())?;
    assert_eq!(usage["attempts"], 1);
    assert_eq!(usage["calls"], 2);
    assert_eq!(usage["tokens"], 100);
    assert_eq!(usage["input"], 82);
    assert_eq!(usage["output"], 18);
    assert_eq!(usage["cachedInput"], 9);
    assert_eq!(usage["promptBytes"], 1400);
    assert_eq!(usage["memoryCount"], 2);
    assert_eq!(usage["savedBytes"], 77);
    let context = &usage["details"]["items"][0]["contextUse"];
    assert_eq!(context["excludedSourceCount"], 3);
    assert_eq!(context["excludedSourceBytes"], 600);
    assert!(!usage.to_string().contains("private"));
    db.execute_batch(r#"UPDATE events SET payload=json_remove(payload,'$.execution.toolCalls[0].tokens','$.execution.toolCalls[0].tokenSplit') WHERE seq=2"#)?;
    let usage = read(&db, "task.usage", &args, &grants())?;
    assert_eq!(usage["known"], 1);
    assert_eq!(usage["knownTokens"], 90);
    assert!(usage["tokens"].is_null());
    assert!(usage["input"].is_null());
    assert!(read(&db, "task.usage", &args, &json!({})).is_err());
    Ok(())
}

#[test]
fn goal_drafts_are_scoped_read_only_and_reject_unsafe_input() -> Result<()> {
    let db = fixture()?;
    let changes = db.total_changes();
    let args = json!({"task":1,"text":"검색 유지\r\n태그 유지\r\n페이지 유지","budget":2});
    let draft = read(&db, "task.goal-draft", &args, &grants())?;
    assert_eq!(draft["objective"], "검색 유지");
    assert_eq!(draft["criteria"], json!(["태그 유지", "페이지 유지"]));
    assert_eq!(draft["budget"], 2);
    assert_eq!(draft["executed"], false);
    assert_eq!(draft["saved"], false);
    assert!(draft.get("draftId").is_none());
    assert_eq!(
        read(&db, "task.goal-draft", &args, &json!({}))
            .unwrap_err()
            .status,
        404
    );
    for text in [
        "No checks",
        "Goal\nitem\nitem",
        "Goal\n   ",
        "Goal\npassword=fixture",
        "Goal\n1\n2\n3\n4\n5\n6\n7",
        &format!("Goal\n{}", "😀".repeat(91)),
    ] {
        let bad = json!({"task":1,"text":text});
        assert_eq!(
            read(&db, "task.goal-draft", &bad, &grants())
                .unwrap_err()
                .status,
            422
        );
    }
    for (k, v) in [
        ("automatic", json!(true)),
        ("confirm", json!(true)),
        ("budget", json!(0)),
        ("budget", json!(6)),
    ] {
        let mut bad = args.clone();
        bad[k] = v;
        assert_eq!(
            read(&db, "task.goal-draft", &bad, &grants())
                .unwrap_err()
                .status,
            422
        );
    }
    assert_eq!(changes, db.total_changes());
    Ok(())
}

#[test]
fn goal_details_only_disclose_the_sent_revision_and_final_review() -> Result<()> {
    let db = fixture()?;
    let args = json!({"task":1});
    db.execute_batch(r#"
        INSERT INTO task_goals VALUES('g','post','Sensitive local goal','["Unsent local criterion"]',1,2,'active','1');
    "#)?;
    let local = read(&db, "task.goal", &args, &grants())?;
    assert_eq!(local["shared"], false);
    assert!(!local.to_string().contains("local"));
    assert_eq!(
        read(&db, "task.goal", &args, &json!({}))
            .unwrap_err()
            .status,
        404
    );
    let sent = json!({"id":"g","count":1,"objective":"검색 유지","criteria":["기존 필터 보존"]});
    let review = json!({"id":"g","checks":[{"verdict":"verified","source":"search.ts:8","reason":"필터가 유지됩니다.","private":"should not leak"}],"next":"password=fixture"});
    let db = snapshot(None, sent, review)?;
    db.execute_batch(
        r#"
        INSERT INTO task_goals VALUES('g','post','검색 유지','["기존 필터 보존"]',1,2,'active','1');
    "#,
    )?;
    let detail = read(&db, "task.goal", &args, &grants())?;
    assert_eq!(detail["shared"], true);
    assert_eq!(detail["objective"], "검색 유지");
    assert_eq!(detail["criteria"][0], "기존 필터 보존");
    assert_eq!(detail["review"]["checks"][0]["source"], "search.ts:8");
    for marker in ["should not leak", "fixture", "private", "local"] {
        assert!(!detail.to_string().contains(marker), "{marker}");
    }
    assert_eq!(
        read(&db, "task.brief", &args, &grants())?["goal"]["review"]["verified"],
        1
    );
    db.execute_batch(r#"
        UPDATE task_goals SET state='ended';
        INSERT INTO task_goals VALUES('new','post','Revised, private','["private"]',1,1,'active','2');
    "#)?;
    let fresh = read(&db, "task.goal", &args, &grants())?;
    assert_eq!(fresh["shared"], false);
    assert!(fresh["review"].is_null());
    let historical = read(&db, "task.goal", &json!({"task":1,"round":1}), &grants())?;
    assert_eq!(historical["objective"], "검색 유지");
    assert_eq!(historical["review"]["checks"][0]["verdict"], "verified");
    Ok(())
}

#[test]
fn goal_history_tracks_used_attempts_and_omits_private_details() -> Result<()> {
    let db = snapshot(
        Some(
            "목표 · 검색 유지\n완료 기준\n1. 필터 보존\n기준별 근거와 확인하지 못한 범위를 구분해 보고해 주세요.\n추가 조건",
        ),
        json!({"id":"g","count":1}),
        Value::Null,
    )?;
    db.execute_batch(r#"
        INSERT INTO task_goals VALUES('g','post','검색 유지','["필터 보존"]',1,3,'active','1');
        INSERT INTO goal_control VALUES('g',1,2);
        INSERT INTO goal_steps(goalId,runId,step,createdAt) VALUES
           ('g','r','{"attempt":0,"node":"Q","outcome":"missing","reason":"초기 검증 미달","calls":3,"tokens":123,"review":{"id":"g","checks":[{"verdict":"missing","reason":"필터 초기화"}]}}','2'),
           ('g','r','{"attempt":1,"node":"C","outcome":"repair","reason":"재검토","calls":4,"files":["hello.ts","../outside"],"secret":"private","plan":"password=fixture"}','3');
    "#)?;
    let args = json!({"task":1});
    let summary = read(&db, "task.brief", &args, &grants())?;
    assert_eq!(summary["goal"]["remaining"], 1);
    assert_eq!(summary["goal"]["autoUsed"], 2);
    assert_eq!(summary["goal"]["automatic"], true);
    assert_eq!(summary["goal"]["lastOutcome"], "repair");
    assert!(summary["goal"]["review"].is_null());
    let goal = read(&db, "task.goal", &args, &grants())?;
    assert_eq!(goal["objective"], "검색 유지");
    assert_eq!(goal["criteria"], json!(["필터 보존"]));
    let page = read(
        &db,
        "task.goal-history",
        &json!({"task":1,"full":true,"limit":1}),
        &grants(),
    )?;
    assert_eq!(page["total"], 2);
    assert_eq!(page["nextCursor"], 1);
    assert_eq!(page["items"][0]["attempt"], 1);
    assert_eq!(page["items"][0]["files"], json!(["hello.ts"]));
    for raw in ["private", "fixture", "outside"] {
        assert!(!page.to_string().contains(raw));
    }
    let older = read(
        &db,
        "task.goal-history",
        &json!({"task":1,"cursor":1,"full":true}),
        &grants(),
    )?;
    assert_eq!(
        older["items"][0]["review"]["checks"][0]["reason"],
        "필터 초기화"
    );
    assert_eq!(older["items"][0]["tokens"], 123);
    assert!(older["nextCursor"].is_null());
    assert_eq!(
        read(&db, "task.goal-history", &args, &json!({}))
            .unwrap_err()
            .status,
        404
    );
    Ok(())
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
fn file_projection_links_only_reviewed_safe_moves() -> Result<()> {
    let db = fixture()?;
    db.execute_batch(r#"
        UPDATE runs SET mode='development', plan='{"delivery":{
          "added":["src/new.rs"],"removed":["old.rs","legacy.py","test.py"],
          "moved":[{"from":"old.rs","to":"src/new.rs"},{"from":"legacy.py","to":"unrelated.py"},{"from":"test.py","to":".hidden"}]}}';
        UPDATE events SET payload=json_set(payload,'$.changedFiles',json('["old.rs","src/new.rs","legacy.py","test.py",".hidden"]')) WHERE kind='round.closed';
    "#)?;
    let result = read(&db, "task.files", &json!({"task":1}), &grants())?;
    let files = &result["files"]["items"];
    assert_eq!(files[0]["deleted"], true);
    assert_eq!(files[0]["movedTo"], "src/new.rs");
    assert_eq!(files[1]["created"], true);
    assert_eq!(files[1]["movedFrom"], "old.rs");
    assert_eq!(result["omitted"], 1);
    assert!(!result.to_string().contains("unrelated.py"));
    assert!(!result.to_string().contains(".hidden"));
    Ok(())
}

#[test]
fn all_projections_are_scoped_and_keep_raw_payloads_private() -> Result<()> {
    let db = fixture()?;
    let query = json!({"task":1,"project":"p-demo","node":"Q","employee":"lead","full":true,"query":"설문"});
    for op in [
        "project.list",
        "project.show",
        "project.tree",
        "project.knowledge",
        "project.sources",
        "task.impact",
        "task.usage",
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
