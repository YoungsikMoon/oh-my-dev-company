//! Opt-in verification with a synthetic live round. The caller provisions the
//! private fixture and its baseline first. Never invoked by normal tests.
use super::*;
use std::{env, path::PathBuf, time::Duration};

#[tokio::test]
#[ignore = "requires a disposable private GitHub fixture and explicit consent"]
async fn private_actions_end_to_end() -> Result<()> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_owned();
    let qa = PathBuf::from(env::var_os("OMDC_QA_DIR").expect("qa runner"));
    assert_eq!(
        qa.parent().unwrap().canonicalize()?,
        root.join(".runtime").canonicalize()?
    );
    assert!(qa.file_name().unwrap().to_string_lossy().starts_with("qa-"));
    assert!(!crate::db::is_link(&qa.symlink_metadata()?));
    let project = qa.join("project");
    let repo = transport::remote(project.to_str().unwrap(), "origin").await?;
    assert_eq!(repo, env::var("OMDC_PRIVATE_FIXTURE").unwrap());
    let meta = transport::api(&format!("repos/{repo}")).await?;
    assert_eq!(meta["private"], true);
    assert_eq!(meta["id"].to_string(), env::var("OMDC_FIXTURE_ID").unwrap());
    let path = qa.join("verify.sqlite");
    assert!(path.is_file());
    let db = crate::db::open(&path, false)?;
    let (id,p,folder)=db.query_row("SELECT r.id,p.id,json_extract(p.folder,'$.path') FROM runs r JOIN posts t ON t.id=r.postId JOIN projects p ON t.projectId=p.id WHERE r.mode='development' AND r.status='succeeded'",[],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?)))?;
    assert_eq!(PathBuf::from(folder), project);
    let (tx, done) = tokio::sync::watch::channel(false);
    let office = crate::runtime::test_office(root.clone(), path.clone(), db, false, done.clone());
    let t = json!({"remote":"origin","branch":"trial","workflow":"verify.yml","checks":["suite"],"deployment":"none"});
    save(
        &office,
        p,
        json!({"version":0,"enabled":true,"targets":[t]}),
    )
    .await?;
    let request = |op: &'static str, key: String, b: Value| action(&office, id.clone(), op, key, b);
    let review = request("preview", crate::uuid(), json!({})).await?;
    let base = review["delivery"]["base"].clone();
    let sha = review["delivery"]["commit"].clone();
    let target = &review["targets"][0];
    assert_eq!(target["repo"], repo);
    assert_eq!(base, target["head"]);
    assert_eq!(review["delivery"]["applied"], false);
    assert!(
        request(
            "approve",
            crate::uuid(),
            json!({"approval":"unreviewed","apply":true,"deploy":false})
        )
        .await
        .is_err()
    );
    assert_eq!(transport::tip(target).await?, base);
    let key = crate::uuid();
    let approved = json!({"approval":review["approval"],"apply":true,"deploy":false});
    let job = request("approve", key.clone(), approved.clone()).await?;
    assert_eq!(job["status"], "running");
    assert_eq!(
        request("approve", key, approved).await?["revision"],
        job["revision"]
    );
    eprintln!("approval and replay verified {base} -> {sha}");
    let worker = tokio::spawn(monitor(office.clone()));
    let wait = async {
        for _ in 0..90 {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let d = get(&office, &id).await?;
            if d["status"] != "running" || d["results"][0]["commitUrl"].is_string() {
                return Ok::<Value, Error>(d);
            }
        }
        Err(bad("푸시 시간 초과"))
    };
    let d = wait.await?;
    tx.send_replace(true);
    worker.await.unwrap();
    eprintln!("delivery {} {}", d["report"], d["results"][0]["detail"]);
    assert_eq!(transport::tip(target).await?, sha);
    drop(office);
    // Reopen the persisted job on a new connection while Actions completes.
    let (stop, done) = tokio::sync::watch::channel(false);
    let reopened = crate::runtime::test_office(
        root,
        path.clone(),
        crate::db::open(&path, false)?,
        false,
        done,
    );
    let worker = tokio::spawn(monitor(reopened.clone()));
    for _ in 0..90 {
        let d = get(&reopened, &id).await?;
        if d["status"] != "running" {
            stop.send_replace(true);
            worker.await.unwrap();
            eprintln!("result {} {}", d["report"], d["results"]);
            assert_eq!(d["status"], "succeeded");
            assert_eq!(
                d["stages"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|s| s["kind"] == "push" && s["status"] == "running")
                    .count(),
                1
            );
            return Ok(());
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    Err(bad("CI 시간 초과"))
}
