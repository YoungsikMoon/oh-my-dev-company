use super::post;
use crate::{
    Result, db, queries,
    runtime::{Office, test_office},
    uuid,
};
use serde_json::{Value, json};
use std::{path::Path, sync::Arc, time::Duration};

async fn snapshot(office: &Arc<Office>) -> Result<Value> {
    office
        .sql(|db| queries::detail(db, "b26", &json!({})))
        .await
}

fn workspace() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .unwrap()
}

#[tokio::test]
async fn restart_preserves_questions_and_only_cancels_the_selected_attempt() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("office.sqlite");
    let mut db = db::open(&path, true)?;
    let local = crate::commands::comment(&mut db, "note-local", "b26", &json!({"body":"비공개"}))?;
    let comment = local["commentId"].as_str().unwrap();
    db.execute("INSERT INTO director_messages(commentId,postId,runId,requestKey,requestHash,state,preview,updatedAt)
                VALUES(?,'b26','r1','attempt-a','first','writing','미완성','1')",[comment])?;
    drop(db);
    let db = db::open(&path, false)?;
    db.execute_batch(include_str!(
        "../../../packages/contracts/director-recover.sql"
    ))?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().to_owned(), path, db, false, done);
    let reopened = snapshot(&office).await?;
    let record = &reopened["directorMessages"][0];
    assert_eq!(record["state"], "failed");
    assert_eq!(record["preview"], "");
    assert!(record.get("requestHash").is_none());
    assert_eq!(
        reopened["comments"].as_array().unwrap().last().unwrap()["localOnly"],
        true
    );
    office
        .sql(|db| {
            db.execute(
                "UPDATE director_messages SET state='reading',requestKey='attempt-b'",
                [],
            )?;
            Ok(())
        })
        .await?;
    let cancel = |attempt: &str, key: &str| {
        post(
            &office,
            &["posts", "b26", "director-cancel"],
            key.into(),
            json!({"commentId":comment,"requestKey":attempt}),
        )
    };
    assert_eq!(
        cancel("attempt-a", "cancel-old").await.unwrap_err().status,
        409
    );
    assert_eq!(
        snapshot(&office).await?["directorMessages"][0]["state"],
        "reading"
    );
    let receipt = cancel("attempt-b", "cancel-new").await?;
    assert_eq!(cancel("attempt-b", "cancel-new").await?, receipt);
    assert_eq!(
        snapshot(&office).await?["directorMessages"][0]["state"],
        "cancelled"
    );
    Ok(())
}

#[tokio::test]
async fn leaving_the_window_keeps_the_turn_alive_until_office_shutdown() -> Result<()> {
    use std::fs;
    use tokio::time::{sleep, timeout};
    let temp = tempfile::tempdir()?;
    let root = temp.path();
    let server = root.join("apps/server");
    fs::create_dir_all(&server)?;
    fs::copy(
        workspace().join("apps/server/native-account.ts"),
        server.join("native-account.ts"),
    )?;
    // Wait for the real control pipe to close instead of making a paid call.
    fs::write(
        server.join("native-worker.ts"),
        r#"
        import {writeFileSync} from 'node:fs';
        import {readAccountCommand} from './native-account.ts';
        const result = await readAccountCommand(process.stdin, async (req,signal) => {
            writeFileSync('started','ready');
            await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
            writeFileSync('stopped','closed');
            return {ok:false,status:409,message:'cancelled'};
        });
        process.stdout.write(JSON.stringify(result));
    "#,
    )?;
    let path = root.join("office.sqlite");
    let db = db::open(&path, true)?;
    db.execute_batch(
        "INSERT INTO comments VALUES ('owner','b26','r1',NULL,'note','검토 요청','1',NULL);
        INSERT INTO director_messages(commentId,postId,runId,requestKey,requestHash,state,updatedAt)
        VALUES('owner','b26','r1','durable-turn','first','reading','1');",
    )?;
    let (stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(root.to_owned(), path, db, false, done);
    let mut changes = office.changes.subscribe();
    let body = json!({"purpose":"chat","text":"검토 요청","durable":true});
    let mut request = Box::pin(crate::bridge::request(
        &office,
        "director",
        "b26",
        "durable-turn",
        &body,
    ));
    let limit = Duration::from_secs(15);
    tokio::select! {
        result = &mut request => panic!("worker returned early {result:?}"),
        ready = timeout(limit, async {
            while !root.join("started").exists() { sleep(Duration::from_millis(20)).await; }
        }) => ready.unwrap(),
    }
    drop(request);
    assert!(
        timeout(Duration::from_millis(400), office.account.read())
            .await
            .is_err()
    );
    assert!(!root.join("stopped").exists());
    stop.send_replace(true);
    timeout(limit, changes.recv()).await.unwrap().unwrap();
    assert!(root.join("stopped").exists());
    let after = snapshot(&office).await?;
    assert_eq!(after["directorMessages"][0]["state"], "failed");
    assert_eq!(
        after["comments"].as_array().unwrap().last().unwrap()["body"],
        "검토 요청"
    );
    Ok(())
}

// This exercises the Rust bridge, Node account worker and a real Codex account.
// Only the QA launcher's synthetic, isolated office is eligible. Four turns max.
#[tokio::test]
#[ignore = "explicit live Codex QA only"]
async fn live_director_review() -> Result<()> {
    let qa =
        std::path::PathBuf::from(std::env::var_os("OMDC_QA_DIR").expect("use the QA launcher"));
    assert_eq!(qa.parent(), Some(workspace().join(".runtime").as_path()));
    assert!(qa.file_name().unwrap().to_str().unwrap().starts_with("qa-"));
    let temp = tempfile::tempdir_in(&qa)?;
    let path = temp.path().join("fixture.sqlite");
    let db = db::open(&path, true)?;
    let profile = queries::ai(&db, "p-demo")?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = test_office(workspace().to_owned(), path, db, false, done);
    let conn = post(
        &office,
        &["ai", "connect"],
        uuid(),
        json!({"version":profile["version"]}),
    )
    .await?;
    assert_eq!(
        conn["connection"]["ready"], true,
        "Codex needs a ready ChatGPT session"
    );
    let settings = post(
        &office,
        &["projects", "p-demo", "director-setting"],
        uuid(),
        json!({"enabled":true,"version":conn["version"]}),
    )
    .await?;
    let note=post(&office,&["posts","b26","comments"],uuid(),json!({"body":"추가 검증 결과를 공유합니다. 대표가 직접 확인한 모의 시나리오에서 검사 17개가 통과했습니다. 최종 보고에 보완할 근거로 정리해 주세요."})).await?;
    let original = snapshot(&office).await?;
    let report = original["comments"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["kind"] == "report")
        .unwrap();
    for (turn, text) in [
        "",
        "방금 공유한 검사 통과 건수와 근거의 출처는 무엇인가요?",
        "그럼 방금 논의한 내용을 바탕으로 회귀 검증을 위한 후속 작업 프롬프트 주세요.",
        "고마워요. 수고했어요.",
    ]
    .iter()
    .enumerate()
    {
        let before = snapshot(&office).await?;
        let comments = before["comments"].as_array().unwrap();
        let mut body = json!({"purpose":"chat","durable":true,"version":settings["version"],"text":text,
            "runId":before["runId"],"expectedVersion":before["version"],"lastCommentId":comments.last().unwrap()["id"]});
        if turn == 0 {
            body["shareCommentId"] = note["commentId"].clone();
        }
        let key = uuid();
        let task = post(&office, &["posts", "b26", "director"], key.clone(), body);
        tokio::pin!(task);
        let mut seen = 0;
        let answer = loop {
            tokio::select! {
                value=&mut task=>break value?,
                _=tokio::time::sleep(Duration::from_millis(180))=>{
                    let current=snapshot(&office).await?;
                    let state=&current["directorMessages"][turn];
                    if state["requestKey"]==key && state["state"]=="writing" && state["preview"].as_str().is_some_and(|s|!s.is_empty()) {
                        seen+=1;
                    }
                }
            }
        };
        let after = snapshot(&office).await?;
        let message = &after["directorMessages"][turn];
        assert_eq!(message["state"], "completed");
        assert_eq!(message["answerId"], answer["answerId"]);
        assert_eq!(
            after["comments"].as_array().unwrap().len(),
            comments.len() + if turn == 0 { 1 } else { 2 }
        );
        println!(
            "Synthetic live turn {} kind={} preview samples={}",
            turn + 1,
            answer["kind"],
            seen
        );
        match turn {
            0 => {
                assert_eq!(answer["kind"], "supplement");
                assert_eq!(answer["commentId"], note["commentId"]);
                post(&office,&["posts","b26","report-addenda"],uuid(),json!({
                    "runId":before["runId"],"reportId":report["id"],"answerId":answer["answerId"],
                    "expectedVersion":after["version"],"expectedReportVersion":1,"expectedLastCommentId":answer["answerId"]
                })).await?;
                let accepted = snapshot(&office).await?;
                assert_eq!(accepted["addenda"][0]["version"], 2);
                assert_eq!(
                    accepted["comments"][0]["body"],
                    original["comments"][0]["body"]
                );
                assert!(accepted["completedAt"].is_null());
            }
            1 => assert!(answer["text"].as_str().unwrap().contains("17")),
            2 => {
                assert_eq!(answer["kind"], "draft");
                post(&office,&["posts","b26","completion"],uuid(),json!({
                    "runId":after["runId"],"reportId":report["id"],"expectedVersion":after["version"],
                    "expectedRevision":after["completionRevision"],"completed":true
                })).await?;
            }
            _ => {
                assert_eq!(answer["kind"], "answer");
                assert!(after["completedAt"].is_string());
                assert_eq!(after["round"], 1);
            }
        }
    }
    Ok(())
}
