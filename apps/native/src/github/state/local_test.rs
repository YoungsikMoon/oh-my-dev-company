//! Offline contract test across Rust, the real Node worker, SQLite and Git.
//! Only the GitHub responses are synthetic. No global PATH or transport override.
use super::*;
use std::{
    cell::Cell,
    path::{Path, PathBuf},
    process::Command,
};

pub(in crate::github) const REPO: &str = "fixture/omdc-offline";

tokio::task_local! {
    pub(in crate::github) static OFFLINE: Fixture;
}

pub(in crate::github) struct Fixture {
    bare: PathBuf,
    pushes: Cell<u8>,
    drop_probe: Cell<bool>,
}

impl Fixture {
    pub(in crate::github) fn destination(&self, repo: &str) -> String {
        assert_eq!(repo, REPO);
        assert_eq!(
            self.pushes.replace(1),
            0,
            "a recovered push must not be repeated"
        );
        self.drop_probe.set(true);
        self.bare.to_str().unwrap().to_owned()
    }

    pub(in crate::github) fn reply(&self, endpoint: &str) -> Result<Value> {
        if endpoint == "user" {
            return Ok(json!({"id":1,"login":"fixture"}));
        }
        let path = endpoint
            .strip_prefix("repos/fixture/omdc-offline")
            .expect("unexpected API");
        Ok(match path {
            "" => json!({"id":2,"full_name":REPO,"archived":false,"permissions":{"push":true}}),
            "/branches/trial" => {
                if self.drop_probe.replace(false) {
                    return Err(bad("일시적인 원격 조회 실패"));
                }
                json!({"name":"trial","protected":false,"commit":{"sha":head(&self.bare)}})
            }
            "/actions/workflows/test.yml" => {
                json!({"id":3,"state":"active","name":"CI","path":".github/workflows/test.yml"})
            }
            "/actions/runs/4/attempts/1/jobs?per_page=100" => json!({"total_count":1,"jobs":[{
                "id":5,"run_id":4,"run_attempt":1,"name":"suite","head_sha":head(&self.bare),
                "started_at":"2026-01-02T10:00:00Z","completed_at":"2026-01-02T10:01:01Z",
                "status":"completed","conclusion":"success"
            }]}),
            _ => {
                let sha = head(&self.bare);
                assert!(path.starts_with("/actions/workflows/3/runs?head_sha="));
                assert!(path.ends_with("&branch=trial&event=push&per_page=100"));
                if !path.contains(&sha) {
                    json!({"total_count":0,"workflow_runs":[]})
                } else {
                    json!({"total_count":1,"workflow_runs":[{
                        "id":4,"head_sha":sha,"event":"push","head_branch":"trial","workflow_id":3,
                        "repository":{"id":2,"full_name":REPO},"head_repository":{"id":2},
                        "run_number":18,"run_attempt":1,"status":"completed","conclusion":"success"
                    }]})
                }
            }
        })
    }
}

fn git(dir: &Path, args: &[&str]) -> String {
    let mut cmd = Command::new("git");
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy().to_ascii_uppercase().starts_with("GIT_") {
            cmd.env_remove(k);
        }
    }
    let out = cmd
        .current_dir(dir)
        .env(
            "GIT_CONFIG_GLOBAL",
            if cfg!(windows) { "NUL" } else { "/dev/null" },
        )
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_ALLOW_PROTOCOL", "file")
        .args([
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "user.name=fixture",
            "-c",
            "user.email=fixture@example.invalid",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap().trim().to_owned()
}

fn head(dir: &Path) -> String {
    git(dir, &["rev-parse", "HEAD"])
}

fn candidate(root: &Path, project: &Path, copy: &Path) -> Result<Value> {
    // Generate a candidate with the real workspace and manifest helpers.
    let child = Command::new("node").current_dir(root)
        .env_remove("NODE_OPTIONS").env_remove("NODE_PATH")
        .args(["--experimental-strip-types","--input-type=module","-e",r#"
            import {join} from 'node:path';
            import {writeFileSync} from 'node:fs';
            import {digest} from './apps/server/analysisPolicy.ts';
            import {prepareWorkspace,inspectWorkspace,commitWorkspace} from './apps/server/developmentGit.ts';
            const [root,copy] = process.argv.slice(1), paths = ['price.ts'];
            const {base,branch} = prepareWorkspace(root,copy,paths);
            writeFileSync(join(copy,paths[0]), 'export const rate = 2;\n');
            const {tree,diff} = inspectWorkspace(copy,base,paths);
            const commit = commitWorkspace(copy,base,tree,paths);
            process.stdout.write(JSON.stringify({root,base,branch,paths,commit,tree,checks:[],diffHash:digest(diff)}));
        "#])
        .arg(project).arg(copy).output()?;
    assert!(
        child.status.success(),
        "{}",
        String::from_utf8_lossy(&child.stderr)
    );
    Ok(serde_json::from_slice(&child.stdout)?)
}

#[tokio::test]
async fn combined_delivery_reopens_and_observes_a_bare_push() -> Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .unwrap();
    let qa = PathBuf::from(std::env::var_os("OMDC_QA_DIR").expect("use npm run native:test"));
    assert_eq!(
        qa.parent().unwrap().canonicalize()?,
        root.join(".runtime").canonicalize()?
    );
    assert!(qa.file_name().unwrap().to_string_lossy().starts_with("qa-"));
    assert!(!crate::db::is_link(&qa.symlink_metadata()?));
    let dir = tempfile::tempdir_in(qa)?;
    let project = dir.path().join("project");
    let bare = dir.path().join("origin.git");
    std::fs::create_dir(&project)?;
    git(&project, &["init", "--template=", "--initial-branch=trial"]);
    std::fs::write(project.join("price.ts"), "export const rate = 1;\n")?;
    git(&project, &["add", "--", "price.ts"]);
    git(&project, &["commit", "-m", "base"]);
    git(
        dir.path(),
        &["clone", "--bare", "--no-hardlinks", "project", "origin.git"],
    );
    git(
        &project,
        &[
            "config",
            "remote.origin.url",
            &format!("https://github.com/{REPO}.git"),
        ],
    );
    let id = crate::uuid();
    let manifest = candidate(
        root,
        &project,
        &dir.path().join(format!("development-{id}")),
    )?;
    let path = dir.path().join("office.sqlite");
    let db = crate::db::open(&path, false)?;
    db.execute(
        "UPDATE projects SET folder=? WHERE id='p-demo'",
        [json!({"path":project}).to_string()],
    )?;
    db.execute_batch(r#"
        INSERT INTO ai_profiles VALUES('p-demo','{"project":{"enabled":true,"sources":["price.ts"]}}');
        INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
        SELECT 'test',projectId,id,'가격','수정','development','1','2'
        FROM boards WHERE projectId='p-demo' AND position=0;"#)?;
    db.execute(r#"INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings,plan)
        VALUES (?,'test',1,'수정','development','succeeded','1','2','{"live":{}}',?)"#,
        params![id,json!({"delivery":manifest}).to_string()])?;
    db.execute(
        "INSERT INTO comments VALUES('report','test',?,NULL,'report','검토 완료','2',NULL)",
        [&id],
    )?;
    let (_shutdown, done) = tokio::sync::watch::channel(false);
    let open =
        |db| crate::runtime::test_office(root.to_owned(), path.clone(), db, false, done.clone());
    let fixture = Fixture {
        bare: bare.clone(),
        pushes: Cell::new(0),
        drop_probe: Cell::new(false),
    };
    let exercise = async {
        let office = open(db);
        let target = json!({
            "remote":"origin","branch":"trial","workflow":"test.yml",
            "checks":["suite"],"deployment":"none"
        });
        save(
            &office,
            "p-demo".into(),
            json!({"enabled":true,"version":0,"targets":[target]}),
        )
        .await?;
        let review = action(&office, id.clone(), "preview", crate::uuid(), json!({})).await?;
        assert_eq!(review["delivery"]["commit"], manifest["commit"]);
        let key = crate::uuid();
        let approve = |token: Value| {
            action(
                &office,
                id.clone(),
                "approve",
                key.clone(),
                json!({"approval":token,"apply":true,"deploy":false}),
            )
        };
        assert_eq!(approve("invalid".into()).await.unwrap_err().status, 409);
        assert_eq!(head(&project), manifest["base"]);
        assert_eq!(head(&bare), manifest["base"]);
        let accepted = approve(review["approval"].clone()).await?;
        let repeated = approve(review["approval"].clone()).await?;
        assert_eq!(accepted["revision"], repeated["revision"]);
        let (state, d) = office.sql(pending).await?.unwrap();
        advance(&office, &state, d).await?;
        let record = get(&office, &id).await?;
        assert_eq!(record["status"], "unknown", "{record}");
        assert_eq!(head(&project), manifest["commit"]);
        assert_eq!(head(&bare), manifest["commit"]);
        drop(office);

        let office = open(crate::db::open(&path, false)?);
        action(
            &office,
            id.clone(),
            "reconcile",
            crate::uuid(),
            json!({"revision":record["revision"]}),
        )
        .await?;
        let (state, d) = office.sql(pending).await?.unwrap();
        assert_eq!(state, "unknown");
        advance(&office, &state, d).await?;
        let result = get(&office, &id).await?;
        assert_eq!(result["status"], "succeeded", "{result}");
        assert_eq!(result["results"][0]["run"], 18);
        assert_eq!(result["results"][0]["minutes"], 2);
        assert_eq!(OFFLINE.with(|f| f.pushes.get()), 1);
        assert!(office.sql(pending).await?.is_none());
        Ok(())
    };
    OFFLINE.scope(fixture, exercise).await
}
