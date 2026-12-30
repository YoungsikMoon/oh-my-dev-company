//! One conversation turn per worker. Only progress and the reviewed assistant
//! response cross this pipe. No database event or background task is created.
use super::{account_worker, decode_response};
use crate::{Error, Result, runtime::Office};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader},
    sync::mpsc,
    time::timeout,
};

pub fn task_plan(
    office: Arc<Office>,
    id: &str,
    key: &str,
    body: Value,
) -> Result<mpsc::Receiver<Value>> {
    if office.demo {
        return Err(Error::new(
            403,
            "테스트 모드에서는 AI 기술이사에게 전송할 수 없습니다.",
        ));
    }
    let policy = crate::locale::current();
    let mut data = serde_json::to_vec(&json!({
        "language":policy.language,"aiLanguage":policy.ai_language,
        "op":"task-plan","id":id,"key":key,"body":body,"database":office.path
    }))?;
    data.push(b'\n');
    let (tx, rx) = mpsc::channel(32);
    tokio::spawn(async move {
        let frame = match run(&office, data, &tx).await {
            Ok(value) => json!({"type":"result","value":value}),
            Err(err) => json!({"type":"error","message":err.public_message(policy.language)}),
        };
        let _ = timeout(Duration::from_secs(10), tx.send(frame)).await;
    });
    Ok(rx)
}

async fn run(office: &Office, data: Vec<u8>, tx: &mpsc::Sender<Value>) -> Result<Value> {
    let mut done = office.done.clone();
    let (_account, _permit, mut child) = account_worker(office, tx.is_closed())?;
    let mut input = child.stdin.take().ok_or_else(Error::internal)?;
    let mut output = child.stdout.take().ok_or_else(Error::internal)?;
    let result = tokio::select! {
        biased;
        _ = tx.closed() => Err(Error::new(409, "기술이사와의 대화를 취소했습니다.")),
        _ = done.changed() => Err(Error::new(409, "앱을 종료하는 중입니다.")),
        answer = timeout(Duration::from_secs(200), async {
            input.write_all(&data).await?;
            let response = frames(&mut output, tx).await?;
            if !child.wait().await?.success() {
                return Err(Error::internal());
            }
            decode_response(response)
        }) => answer.unwrap_or_else(|_| Err(Error::new(409, "응답 시간이 길어 기술이사 요청을 중단했습니다."))),
    };
    // EOF cancels the Codex turn. Keep draining until Node finishes cleanup
    // even if the browser was disconnected while blocked on a full channel.
    drop(input);
    if result.is_err() {
        let _ = timeout(Duration::from_secs(20), async {
            let _ = tokio::io::copy(&mut output, &mut tokio::io::sink()).await;
            let _ = child.wait().await;
        })
        .await;
    }
    result
}

async fn frames(output: impl AsyncRead + Unpin, tx: &mpsc::Sender<Value>) -> Result<Value> {
    // Read complete UTF-8 records even if a character spans two pipe writes.
    // Bound the input before searching for a newline, including malformed lines.
    const LIMIT: u64 = 1024 * 1024;
    let mut reader = BufReader::new(output.take(LIMIT + 1));
    let mut line = Vec::new();
    let mut terminal = None;
    while reader.read_until(b'\n', &mut line).await? > 0 {
        if line.last() != Some(&b'\n')
            || line.len() > 128 * 1024
            || reader.get_ref().limit() == 0
            || terminal.is_some()
        {
            return Err(Error::internal());
        }
        let record: Value = serde_json::from_slice(&line)?;
        if record["ok"].is_boolean() {
            if record["ok"] == true && !record["value"].is_object() {
                return Err(Error::internal());
            }
            terminal = Some(record);
        } else {
            if !matches!(record["type"].as_str(), Some("status" | "delta"))
                || !record["text"].is_string()
                || record.as_object().is_none_or(|map| map.len() != 2)
            {
                return Err(Error::internal());
            }
            tx.send(record).await.map_err(|_| Error::internal())?;
        }
        line.clear();
    }
    terminal.ok_or_else(Error::internal)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::test_office;
    use std::fs;
    use tokio::sync::watch;

    #[tokio::test]
    async fn reject_unframed_private_and_duplicate_records() {
        let (sender, mut receiver) = mpsc::channel(8);
        for invalid in [
            "unframed output\n",
            "{\"type\":\"reasoning\",\"text\":\"private\"}\n",
            "{\"type\":\"delta\",\"text\":\"ok\",\"extra\":\"secret\"}\n",
            "{\"ok\":true,\"value\":{}}",
            "{\"ok\":true,\"value\":{}}\n{\"ok\":true,\"value\":{}}\n",
            "{\"ok\":true,\"value\":{}}\n{\"type\":\"delta\",\"text\":\"too late\"}\n",
            &"x".repeat(1024 * 1024 + 1),
        ] {
            assert!(frames(invalid.as_bytes(), &sender).await.is_err());
        }
        assert!(receiver.try_recv().is_err());
    }

    #[tokio::test]
    async fn streaming_worker_is_cancelled_on_disconnect_and_shutdown() -> Result<()> {
        // The stub holds the pipe open after its first delta. Seeing that delta
        // before cancellation proves that the parent is not buffering the reply.
        let temp = tempfile::tempdir()?;
        let root = temp.path();
        let server = root.join("apps/server");
        fs::create_dir_all(&server)?;
        fs::copy(
            concat!(env!("CARGO_MANIFEST_DIR"), "/../server/native-account.ts"),
            server.join("native-account.ts"),
        )?;
        fs::write(
            server.join("native-worker.ts"),
            r#"
            import { writeFileSync } from 'node:fs';
            import { readAccountCommand } from './native-account.ts';
            const outcome = await readAccountCommand(process.stdin, async (req, signal) => {
              if (process.argv[2] !== '--account' || req.op !== 'task-plan' || req.id !== 'project') process.exit(2);
              if (req.key === 'english') {
                if (req.language !== 'en' || req.aiLanguage !== 'auto') process.exit(3);
                return {ok:false, status:409, message:'요청 항목을 확인해 주세요.'};
              }
              if (req.key === 'rejected') return {ok:false, status:409, message:'busy'};
              process.stdout.write('{"type":"status","text":"검토 중"}\n');
              const line = Buffer.from('{"type":"delta","text":"메모"}\n');
              const index = line.indexOf('메') + 1;
              process.stdout.write(line.subarray(0, index));
              await new Promise(resolve => setTimeout(resolve, 20));
              process.stdout.write(line.subarray(index));
              if (req.key === 'complete') return {ok:true,value:{kind:'answer',text:'메모',options:[]}};
              await new Promise(resolve => signal.addEventListener('abort', resolve, {once:true}));
              writeFileSync(req.key, 'cancelled');
              return {ok:false,status:409,message:'cancelled'};
            });
            process.stdout.write(JSON.stringify(outcome) + '\n');
            "#,
        )?;
        let (stop, done) = watch::channel(false);
        let office = test_office(
            root.to_owned(),
            root.join("unused.sqlite"),
            rusqlite::Connection::open_in_memory()?,
            false,
            done,
        );
        let mut notices = office.changes.subscribe();
        let limit = Duration::from_secs(10);
        let mut english = crate::locale::REQUEST.sync_scope(
            crate::locale::Policy {
                language: "en",
                ai_language: "auto",
            },
            || task_plan(office.clone(), "project", "english", json!({})),
        )?;
        let first = timeout(limit, english.recv()).await.unwrap().unwrap();
        assert_eq!(
            first,
            json!({"type":"error","message":"Check the request fields."})
        );
        assert!(english.recv().await.is_none());
        for key in ["rejected", "complete", "disconnect", "shutdown"] {
            let mut rx = task_plan(office.clone(), "project", key, json!({}))?;
            let first = timeout(limit, rx.recv()).await.unwrap().unwrap();
            if key == "rejected" {
                assert_eq!(first, json!({"type":"error","message":"busy"}));
                assert!(rx.recv().await.is_none());
                continue;
            }
            assert_eq!(first, json!({"type":"status","text":"검토 중"}));
            assert_eq!(
                timeout(limit, rx.recv()).await.unwrap().unwrap(),
                json!({"type":"delta","text":"메모"})
            );
            if key == "complete" {
                let result = timeout(limit, rx.recv()).await.unwrap().unwrap();
                assert_eq!(result["type"], "result");
                assert_eq!(result["value"]["text"], "메모");
                assert!(rx.recv().await.is_none());
                continue;
            }
            assert!(office.account.try_read().is_err());
            if key == "disconnect" {
                drop(rx);
            } else {
                stop.send_replace(true);
                assert_eq!(
                    timeout(limit, rx.recv()).await.unwrap().unwrap()["type"],
                    "error"
                );
            }
            drop(timeout(limit, office.account.read()).await.unwrap());
            assert_eq!(fs::read_to_string(root.join(key))?, "cancelled");
        }
        assert!(notices.try_recv().is_err());
        Ok(())
    }
}
