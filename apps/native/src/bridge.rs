//! Keep the existing folder and Codex policy checks in one place. Only trusted
//! operation names reach the child. No auxiliary HTTP listener or command shell.
use crate::{Error, Result, runtime::Office};
use serde_json::{Value, json};
use std::{
    process::{Output, Stdio},
    sync::{Arc, atomic::Ordering},
    time::Duration,
};
use tokio::{
    io::AsyncWriteExt,
    process::{Child, Command},
    sync::{RwLockWriteGuard, SemaphorePermit, oneshot},
    time::timeout,
};

mod planning;
pub use planning::task_plan;

fn worker(office: &Office) -> Command {
    let mut cmd = if let Some(node) = &office.bundled_node {
        // Never fall back to a global Node or allow an inherited preload in a release.
        let mut cmd = Command::new(node);
        cmd.env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .env_remove("NODE_COMPILE_CACHE")
            .arg("--no-global-search-paths");
        cmd
    } else {
        Command::new("node")
    };
    cmd.current_dir(&office.root)
        .args([
            "--no-warnings",
            "--experimental-strip-types",
            "apps/server/native-worker.ts",
        ])
        .stdin(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd
}

pub async fn request(
    office: &Arc<Office>,
    op: &str,
    id: &str,
    key: &str,
    body: &Value,
) -> Result<Value> {
    // The shared worker validates the goal and inserts it in the same transaction
    // as a synthetic first round. A demo must never admit a live dispatch.
    let demo_goal = op == "create" && body.get("live").is_none() && body.get("goal").is_some();
    let demo_knowledge = op == "knowledge" && body["op"] != "refresh";
    if office.demo
        && !demo_goal
        && !demo_knowledge
        && !matches!(
            op,
            "inspect" | "save" | "chat-images" | "domains" | "delete-post" | "task-goal"
        )
    {
        return Err(Error::new(
            403,
            "테스트 모드에서는 Codex 연결과 실행, 원본 반영을 사용할 수 없습니다.",
        ));
    }
    let policy = crate::locale::current();
    let data = serde_json::to_vec(
        &json!({"op":if office.demo && demo_goal { "demo-goal" } else { op },"id":id,"key":key,"body":body,"database":office.path,
            "language":policy.language,"aiLanguage":policy.ai_language}),
    )?;
    if matches!(
        op,
        "login" | "logout" | "skill-run" | "director" | "domain-assist"
    ) {
        let skill = op == "skill-run";
        let director = matches!(op, "director" | "domain-assist");
        let durable = op == "director" && body["durable"] == true && body["purpose"] == "chat";
        let identity = durable.then(|| (id.to_owned(), key.to_owned()));
        // The office owns the worker even after the window leaves this task.
        let (mut tx, rx) = oneshot::channel();
        let office = office.clone();
        tokio::spawn(async move {
            let mut started = false;
            let result = timeout(
                Duration::from_secs(if skill { 600 } else { 340 }),
                account(&office, data, &mut tx, durable, &mut started),
            )
            .await
            .unwrap_or_else(|_| Err(Error::internal()));
            // Recover hard worker errors and the outer deadline as well as an
            // interrupted shutdown. A rejected duplicate never owned this turn.
            if started
                && result.is_err()
                && let Some((post, request)) = identity
            {
                let _ = office.sql(move |db| {
                    let tx = db.transaction()?;
                    let time = crate::now();
                    if tx.execute(
                        "UPDATE director_messages SET state='failed',preview='',updatedAt=?,
                            error='기술이사 연결이 끊겼습니다. 대화에서 다시 시도해 주세요.'
                         WHERE postId=? AND requestKey=? AND state IN ('reading','writing')",
                        rusqlite::params![time,post,request],
                    )? == 1 {
                        tx.execute("INSERT INTO events(postId,kind,createdAt) VALUES(?,'director.failed',?)",
                            rusqlite::params![post,time])?;
                    }
                    tx.commit()?;
                    Ok(())
                }).await;
                let _ = office.changes.send(None);
            }
            // A comment or settings change can commit just before a disconnect.
            if let Ok(value) = &result {
                if director {
                    if value["commentId"].is_string() {
                        let _ = office.changes.send(None);
                    }
                } else if !skill {
                    let _ = office
                        .changes
                        .send(Some(("ai.changed", value["version"].to_string())));
                }
            }
            let _ = tx.send(result);
        });
        return rx.await.map_err(|_| Error::internal())?;
    }
    // Like cancel, task-goal is local to the database. A running director
    // conversation must not block withdrawal of automatic repair consent.
    let _account = match op {
        "create" | "follow" | "connect" | "save" | "discover" | "mcp" | "director-setting"
        | "delete-post" | "ci-repair" | "report-addenda" => {
            Some(office.account.try_read().map_err(|_| {
                Error::new(
                    409,
                    "계정 변경, 기술이사 대화 또는 스킬 실행이 진행 중입니다.",
                )
            })?)
        }
        _ => None,
    };
    // Check under the read lock so shutdown cannot miss a detached deletion.
    if op == "delete-post" && *office.done.borrow() {
        return Err(Error::new(409, "앱을 종료하는 중입니다. 다시 열어 주세요."));
    }
    let _guard = match op {
        "connect" => Some(
            office
                .connect
                .try_lock()
                .map_err(|_| Error::new(409, "연결 확인이 진행 중입니다."))?,
        ),
        "choose" | "choose-source" => Some(
            office
                .choose
                .try_lock()
                .map_err(|_| Error::new(409, "선택 창이 이미 열려 있습니다."))?,
        ),
        _ => None,
    };
    let permit = office
        .workers
        .try_acquire()
        .map_err(|_| Error::new(503, crate::UNKNOWN))?;
    let mut child = worker(office).stdout(Stdio::piped()).spawn()?;
    let output = timeout(
        Duration::from_secs(if op == "choose" { 330 } else { 120 }),
        async move {
            let mut input = child.stdin.take().ok_or_else(Error::internal)?;
            input.write_all(&data).await?;
            drop(input);
            child.wait_with_output().await.map_err(Error::from)
        },
    )
    .await
    .map_err(|_| Error::internal())??;
    drop(permit);
    decode(output)
}

fn account_worker(
    office: &Office,
    closed: bool,
) -> Result<(RwLockWriteGuard<'_, ()>, SemaphorePermit<'_>, Child)> {
    let account = office.account.try_write().map_err(|_| {
        Error::new(
            409,
            "다른 창에서 업무를 등록하거나 AI 설정을 변경하고 있습니다.",
        )
    })?;
    if *office.done.borrow() || closed {
        return Err(Error::internal());
    }
    let permit = office
        .workers
        .try_acquire()
        .map_err(|_| Error::new(503, crate::UNKNOWN))?;
    let child = worker(office)
        .arg("--account")
        .stdout(Stdio::piped())
        .spawn()?;
    Ok((account, permit, child))
}

async fn account(
    office: &Office,
    mut data: Vec<u8>,
    tx: &mut oneshot::Sender<Result<Value>>,
    durable: bool,
    started: &mut bool,
) -> Result<Value> {
    let mut done = office.done.clone();
    // A durable turn belongs to the office. Switching tabs can drop the HTTP
    // receiver, but only explicit cancellation or office shutdown stops work.
    let (_account, _permit, mut child) = account_worker(office, !durable && tx.is_closed())?;
    *started = true;
    let mut input = child.stdin.take().ok_or_else(Error::internal)?;
    data.push(b'\n');
    // Drain stdout concurrently; even a large settings response must not
    // deadlock waiting for the parent to close the cancellation pipe.
    let wait = child.wait_with_output();
    tokio::pin!(wait);
    tokio::select! {
        biased;
        _ = tx.closed(), if !durable => {},
        _ = done.changed() => {},
        output = async {
            input.write_all(&data).await?;
            wait.as_mut().await
        } => return decode(output?),
    }
    drop(input);
    // If the account already changed, allow the final model check and
    // settings write to finish, still within the outer operation deadline.
    decode(
        timeout(Duration::from_secs(45), wait)
            .await
            .map_err(|_| Error::internal())??,
    )
}

fn decode(output: Output) -> Result<Value> {
    if !output.status.success() {
        return Err(Error::internal());
    }
    decode_response(serde_json::from_slice(&output.stdout)?)
}

fn decode_response(mut response: Value) -> Result<Value> {
    if response["ok"] == true {
        return Ok(response["value"].take());
    }
    if let Some(status @ (403 | 404 | 409 | 422 | 503)) = response["status"].as_u64() {
        return Err(Error::new(
            status as u16,
            response["message"]
                .as_str()
                .unwrap_or("요청을 확인해 주세요."),
        ));
    }
    Err(Error::internal())
}

// One owner of live.poll/recover. A worker exits when the queue is idle. Do
// not loop on unexpected exits or restart an uncertain Codex call blindly.
#[derive(Default)]
pub struct Live {
    child: Option<Child>,
    checked_receipts: bool,
}

// A durable review can outlive the worker between Git and its SQLite receipt.
// Only check these closed rounds once per app startup. The worker reconciles
// them before polling, without dispatching Codex or starting a new merge.
fn has_pending_receipt(db: &rusqlite::Connection) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM runs WHERE status='succeeded' AND mode='development'
         AND closedAt IS NOT NULL AND json_extract(plan,'$.localApplication')='pending')",
        [],
        |row| row.get(0),
    )?)
}

#[test]
fn wake_for_unconfirmed_local_application_without_queued_tasks() -> Result<()> {
    let db = rusqlite::Connection::open_in_memory()?;
    db.execute_batch(r#"CREATE TABLE runs(status TEXT,mode TEXT,closedAt TEXT,plan TEXT);
        INSERT INTO runs VALUES('succeeded','development','done','{"localApplication":"pending"}');"#)?;
    assert!(has_pending_receipt(&db)?);
    for outcome in ["applied", "held", "uncertain"] {
        db.execute(
            "UPDATE runs SET plan=json_object('localApplication',?1)",
            [outcome],
        )?;
        assert!(!has_pending_receipt(&db)?);
    }
    Ok(())
}
impl Live {
    pub async fn poll(&mut self, office: &Arc<Office>) -> Result<()> {
        if office.live_failed.load(Ordering::Acquire) || office.demo {
            return Ok(());
        }
        if let Some(child) = self.child.as_mut() {
            match child.try_wait()? {
                None => return Ok(()),
                Some(status) if !status.success() => {
                    office.live_failed.store(true, Ordering::Release);
                    return Err(Error::internal());
                }
                _ => self.child = None,
            }
        }
        let pending=office.sql(|db|Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM runs WHERE closedAt IS NULL AND status IN ('queued','running','cancelling') AND json_extract(settings,'$.live') IS NOT NULL)",
            [],|row|row.get::<_,bool>(0))?)).await?;
        let receipt = if self.checked_receipts {
            false
        } else {
            let found = office.sql(|db| has_pending_receipt(db)).await?;
            self.checked_receipts = true;
            found
        };
        if pending || receipt {
            let child = worker(office)
                .arg("--live")
                .arg(&office.path)
                .stdout(Stdio::null())
                .spawn();
            if child.is_err() {
                office.live_failed.store(true, Ordering::Release);
            }
            self.child = Some(child?);
        }
        Ok(())
    }
    pub async fn stop(self) {
        if let Some(mut child) = self.child {
            drop(child.stdin.take());
            if timeout(Duration::from_secs(20), child.wait())
                .await
                .is_err()
            {
                let _ = child.kill().await;
            }
        }
    }
}
