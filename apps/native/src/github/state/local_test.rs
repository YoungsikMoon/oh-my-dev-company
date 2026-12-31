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
    pull: bool,
    opened: Cell<bool>,
    approved: Cell<bool>,
    merged: Cell<bool>,
    candidate: String,
    base: String,
    final_commit: String,
    pushes: Cell<u8>,
    mirror: PathBuf,
    mirrored: Cell<bool>,
    denied: Cell<bool>,
    drop_probe: Cell<bool>,
}

impl Fixture {
    fn pr_reply(&self, method: &str, endpoint: &str, fields: &[(&str, &str)]) -> Result<Value> {
        let sha = &self.candidate;
        let base = &self.base;
        let work = pr::branch(sha);
        let merged = self.merged.get();
        let branch_sha = if merged { &self.final_commit } else { base };
        let get = |name: &str| fields.iter().find(|(key, _)| *key == name).unwrap().1;
        if endpoint == "user" {
            return Ok(json!({"id":1,"login":"fixture"}));
        }
        if endpoint == "graphql" {
            assert_eq!(method, "POST");
            assert!(get("query").contains("pullRequest(number:17)"));
            return Ok(json!({"data":{"repository":{"pullRequest":{
                "state":"OPEN","isDraft":false,"baseRefOid":base,"headRefOid":sha,
                "mergeable":"MERGEABLE","mergeStateStatus":"CLEAN",
                "reviewDecision":if self.approved.get(){"APPROVED"}else{"CHANGES_REQUESTED"},
                "reviewRequests":{"totalCount":0},
                "commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"SUCCESS"}}}]}
            }}}}));
        }
        let path = endpoint.strip_prefix(&format!("repos/{REPO}")).unwrap();
        if method == "POST" {
            assert_eq!(path, "/pulls");
            assert_eq!(get("head"), work);
            assert_eq!(get("base"), "trial");
            assert!(get("body").contains(sha));
            assert_eq!(git(&self.bare, &["rev-parse", &work]), *sha);
            assert_eq!(head(&self.bare), *base);
            assert!(!self.opened.replace(true), "duplicate PR submission");
            return Err(bad("synthetic lost reply after create"));
        }
        if method == "PUT" {
            assert_eq!(path, "/pulls/17/merge");
            assert_eq!(get("sha"), sha);
            assert!(self.approved.get() && self.opened.get());
            assert!(!self.merged.replace(true), "duplicate merge submission");
            return Err(bad("synthetic lost reply after merge"));
        }
        assert_eq!(method, "GET");
        Ok(match path {
            "" => {
                json!({"id":2,"full_name":REPO,"archived":false,"allow_merge_commit":true,"permissions":{"push":true,"admin":false}})
            }
            "/branches/trial" => {
                json!({"name":"trial","protected":true,"commit":{"sha":branch_sha}})
            }
            "/actions/workflows/test.yml" => {
                json!({"id":3,"state":"active","name":"CI","path":".github/workflows/test.yml"})
            }
            s if s.starts_with("/git/matching-refs/heads/omdc/") => {
                if self.pushes.get() == 0 {
                    json!([])
                } else {
                    json!([{"ref":format!("refs/heads/{work}"),"object":{"sha":git(&self.bare,&["rev-parse",&work])}}])
                }
            }
            s if s.starts_with("/pulls?") => {
                if !self.opened.get() {
                    json!([])
                } else {
                    json!([{"number":17,"state":if merged{"closed"}else{"open"},
                    "merged_at":if merged{json!("2026-04-01")}else{Value::Null},"merge_commit_sha":&self.final_commit,
                    "head":{"ref":work,"sha":sha,"repo":{"id":2}},"base":{"ref":"trial","sha":base,"repo":{"id":2}}}])
                }
            }
            s if s.starts_with("/actions/workflows/3/runs?") => {
                let checked = if merged { branch_sha } else { sha };
                assert!(s.contains(checked));
                let event = if merged { "push" } else { "pull_request" };
                assert!(s.contains(&format!("event={event}&")));
                json!({"total_count":1,"workflow_runs":[{
                    "id":if merged{22}else{21},"head_sha":checked,"event":event,"head_branch":if merged{"trial"}else{&work},
                    "workflow_id":3,"pull_requests":[{"number":17}],"repository":{"id":2,"full_name":REPO},
                    "head_repository":{"id":2},"run_number":25,"run_attempt":1,"status":"completed","conclusion":"success"
                }]})
            }
            "/actions/runs/21/attempts/1/jobs?per_page=100"
            | "/actions/runs/22/attempts/1/jobs?per_page=100" => {
                json!({"total_count":1,"jobs":[{
                    "id":5,"run_id":if merged{22}else{21},"run_attempt":1,"name":"suite","head_sha":if merged{branch_sha}else{sha},
                    "status":"completed","conclusion":"success"
                }]})
            }
            _ => panic!("unexpected fixture request {path}"),
        })
    }

    pub(in crate::github) fn destination(&self, repo: &str) -> String {
        if repo == "fixture/mirror" {
            assert!(!self.mirrored.replace(true));
            return self.mirror.to_str().unwrap().to_owned();
        }
        assert_eq!(repo, REPO);
        assert_eq!(
            self.pushes.replace(1),
            0,
            "a recovered push must not be repeated"
        );
        self.drop_probe.set(true);
        self.bare.to_str().unwrap().to_owned()
    }

    pub(in crate::github) fn reply(
        &self,
        method: &str,
        endpoint: &str,
        fields: &[(&str, &str)],
    ) -> Result<Value> {
        if self.pull {
            return self.pr_reply(method, endpoint, fields);
        }
        assert_eq!(method, "GET");
        assert!(fields.is_empty());
        if endpoint == "user" {
            return Ok(json!({"id":1,"login":"fixture"}));
        }
        let mirror = endpoint.starts_with("repos/fixture/mirror");
        let (repo, repo_id, bare) = if mirror {
            ("fixture/mirror", 20, &self.mirror)
        } else {
            (REPO, 2, &self.bare)
        };
        let path = endpoint
            .strip_prefix(&format!("repos/{repo}"))
            .expect("unexpected API");
        Ok(match path {
            "" => {
                json!({"id":repo_id,"full_name":repo,"archived":false,"permissions":{"push":true}})
            }
            "/branches/trial" => {
                if self.drop_probe.replace(false) {
                    return Err(bad("일시적인 원격 조회 실패"));
                }
                json!({"name":"trial","protected":false,"commit":{"sha":head(bare)}})
            }
            "/actions/workflows/test.yml" => {
                json!({"id":3,"state":"active","name":"CI","path":".github/workflows/test.yml"})
            }
            "/actions/runs/4/attempts/1/jobs?per_page=100" => {
                self.denied.set(true);
                return Err(Error::new(403, "synthetic denial"));
            }
            "/actions/runs/4" => json!({
                "id":4,"head_sha":head(bare),"event":"push","head_branch":"trial","workflow_id":3,
                "repository":{"id":repo_id,"full_name":repo},"head_repository":{"id":repo_id},
                "run_number":18,"run_attempt":2,"status":"completed","conclusion":"success"
            }),
            "/actions/runs/4/attempts/2/jobs?per_page=100" => json!({"total_count":1,"jobs":[{
                "id":5,"run_id":4,"run_attempt":2,"name":"suite","head_sha":head(bare),
                "started_at":"2026-01-02T10:00:00Z","completed_at":"2026-01-02T10:01:01Z",
                "status":"completed","conclusion":"success"
            }]}),
            _ => {
                let sha = head(bare);
                assert!(path.starts_with("/actions/workflows/3/runs?head_sha="));
                assert!(path.ends_with("&branch=trial&event=push&per_page=100"));
                if !path.contains(&sha) {
                    json!({"total_count":0,"workflow_runs":[]})
                } else {
                    json!({"total_count":1,"workflow_runs":[{
                        "id":4,"head_sha":sha,"event":"push","head_branch":"trial","workflow_id":3,
                        "repository":{"id":repo_id,"full_name":repo},"head_repository":{"id":repo_id},
                        "run_number":18,"run_attempt":if self.denied.get(){2}else{1},"status":"completed","conclusion":"success"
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
    exercise_delivery(false).await
}
#[tokio::test]
async fn approved_pr_head_review_merge_and_final_ci_use_different_commits() -> Result<()> {
    exercise_delivery(true).await
}
async fn exercise_delivery(pull: bool) -> Result<()> {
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
    let mirror = dir.path().join("mirror.git");
    git(
        dir.path(),
        &["clone", "--bare", "--no-hardlinks", "project", "mirror.git"],
    );
    for repo in [REPO, "fixture/mirror"].into_iter().filter(|_| !pull) {
        git(
            &project,
            &[
                "config",
                "--add",
                "remote.origin.pushurl",
                &format!("https://github.com/{repo}.git"),
            ],
        );
    }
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
        pull,
        opened: Cell::new(false),
        approved: Cell::new(false),
        merged: Cell::new(false),
        candidate: string(&manifest, "commit")?.to_owned(),
        base: string(&manifest, "base")?.to_owned(),
        final_commit: "a".repeat(40),
        pushes: Cell::new(0),
        mirror: mirror.clone(),
        mirrored: Cell::new(false),
        denied: Cell::new(false),
        drop_probe: Cell::new(false),
    };
    let exercise = async {
        let office = open(db);
        let target = json!({
            "remote":"origin","branch":"trial","workflow":"test.yml",
            "checks":["suite"],"deployment":if pull{"production"}else{"none"},"databaseChange":pull,"pullRequest":pull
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
        if pull {
            assert_eq!(review["proposal"]["mode"], "create");
            assert_eq!(review["impacts"], json!(["production", "database"]));
            let missing = action(
                &office,
                id.clone(),
                "approve",
                crate::uuid(),
                json!({
                    "approval":review["approval"],"prAction":"create","apply":true,"deploy":true,
                    "workflowConsent":false,"branchConsent":true,"impacts":["production"]
                }),
            )
            .await
            .unwrap_err();
            assert_eq!(missing.status, 409);
            assert_eq!(OFFLINE.with(|f| f.pushes.get()), 0);
            let submit = |preview: &Value, mode: &str, push: bool, apply: bool| {
                action(
                    &office,
                    id.clone(),
                    "approve",
                    crate::uuid(),
                    json!({"approval":preview["approval"],"prAction":mode,"impacts":["production","database"],"apply":apply,"branchConsent":push,"workflowConsent":false,"deploy":true}),
                )
            };
            assert_eq!(
                submit(&review, "create", false, true)
                    .await
                    .unwrap_err()
                    .status,
                409
            );
            assert_eq!(
                submit(&review, "merge", true, true)
                    .await
                    .unwrap_err()
                    .status,
                409
            );
            assert_eq!(head(&bare), manifest["base"]);
            submit(&review, "create", true, true).await?;
            let (phase, d) = office.sql(pending).await?.unwrap();
            advance(&office, &phase, d).await?;
            let opened = get(&office, &id).await?;
            assert_eq!(opened["status"], "incomplete", "{opened}");
            let proposal = &opened["results"][0]["proposal"];
            assert_eq!(proposal["review"], "CHANGES_REQUESTED");
            assert_eq!(proposal["mode"], "observe");
            assert_eq!(proposal["checks"]["runId"], 21);
            assert_eq!(OFFLINE.with(|f| f.pushes.get()), 1);
            assert!(!OFFLINE.with(|f| f.merged.get()));
            let blocked = action(&office, id.clone(), "preview", crate::uuid(), json!({})).await?;
            assert_eq!(
                submit(&blocked, "merge", false, false)
                    .await
                    .unwrap_err()
                    .status,
                409
            );
            OFFLINE.with(|f| f.approved.set(true));
            let ready = action(&office, id.clone(), "preview", crate::uuid(), json!({})).await?;
            assert_eq!(ready["proposal"]["mode"], "merge");
            assert_eq!(
                submit(&blocked, "merge", false, false)
                    .await
                    .unwrap_err()
                    .status,
                409
            );
            submit(&ready, "merge", false, false).await?;
            let (phase, d) = office.sql(pending).await?.unwrap();
            advance(&office, &phase, d).await?;
            let done = get(&office, &id).await?;
            assert_eq!(done["status"], "succeeded", "{done}");
            assert_eq!(done["results"][0]["runId"], 22);
            assert_eq!(done["results"][0]["proposal"]["merged"], "a".repeat(40));
            assert_eq!(OFFLINE.with(|f| f.pushes.get()), 1);
            assert!(OFFLINE.with(|f| f.merged.get()));
            assert!(office.sql(pending).await?.is_none());
            return Ok(());
        }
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
        let denied = get(&office, &id).await?;
        assert_eq!(denied["status"], "incomplete", "{denied}");
        assert_eq!(denied["results"][0]["issue"], "permission");
        assert_eq!(denied["results"][0]["runId"], 4);
        assert_eq!(denied["results"][0]["attempt"], 1);
        assert!(office.sql(pending).await?.is_none());
        drop(office);
        let office = open(crate::db::open(&path, false)?);
        let retry = || {
            action(
                &office,
                id.clone(),
                "reconcile",
                crate::uuid(),
                json!({"revision":denied["revision"]}),
            )
        };
        retry().await?;
        assert_eq!(retry().await.unwrap_err().status, 409);
        let (state, d) = office.sql(pending).await?.unwrap();
        assert_eq!(state, "checking");
        drop(office);
        let office = open(crate::db::open(&path, false)?);
        advance(&office, &state, d).await?;
        let result = get(&office, &id).await?;
        assert_eq!(result["status"], "incomplete", "{result}");
        assert_eq!(result["results"][0]["status"], "succeeded");
        assert_eq!(result["results"][1]["issue"], "approval");
        assert_eq!(result["results"][0]["runId"], 4);
        assert_eq!(result["results"][0]["attempt"], 2);
        assert_eq!(result["results"][0]["run"], 18);
        assert_eq!(result["results"][0]["minutes"], 2);
        assert_eq!(head(&mirror), manifest["base"]);
        assert!(office.sql(pending).await?.is_none());
        let preview = action(&office, id.clone(), "preview", crate::uuid(), json!({})).await?;
        assert_eq!(preview["targets"][0]["already"], true);
        assert_eq!(preview["targets"][1]["already"], false);
        action(
            &office,
            id.clone(),
            "approve",
            crate::uuid(),
            json!({"approval":preview["approval"],"apply":false,"deploy":false}),
        )
        .await?;
        for _ in 0..2 {
            let (state, d) = office.sql(pending).await?.unwrap();
            advance(&office, &state, d).await?;
        }
        let final_result = get(&office, &id).await?;
        assert_eq!(final_result["status"], "succeeded", "{final_result}");
        assert_eq!(head(&mirror), manifest["commit"]);
        assert_eq!(OFFLINE.with(|f| f.pushes.get()), 1);
        assert!(office.sql(pending).await?.is_none());
        Ok(())
    };
    OFFLINE.scope(fixture, exercise).await
}
