use crate::{Error, Result, bridge::Live, commands, db, http, installation::Installation};
use rusqlite::Connection;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    net::TcpListener,
    sync::{Semaphore, broadcast, watch},
    task::JoinHandle,
};

pub(crate) struct Office {
    pub root: PathBuf,
    pub bundled_node: Option<PathBuf>,
    pub path: PathBuf,
    pub demo: bool,
    pub demo_ready: tokio::sync::OnceCell<()>,
    pub host: String,
    pub cookie: String,
    pub desktop_key: Option<String>,
    pub agent_config: tokio::sync::Mutex<()>,
    pub changes: broadcast::Sender<Option<(&'static str, String)>>,
    pub choose: tokio::sync::Mutex<()>,
    pub connect: tokio::sync::Mutex<()>,
    pub account: tokio::sync::RwLock<()>,
    pub workers: Semaphore,
    pub live_failed: std::sync::atomic::AtomicBool,
    pub board_loaded: std::sync::atomic::AtomicBool,
    pub done: watch::Receiver<bool>,
    db: Mutex<Connection>,
    _temp: Option<tempfile::TempDir>,
}

impl Office {
    // The lock never spans an async worker, the event stream or a network call.
    pub async fn sql<T: Send + 'static>(
        self: &Arc<Self>,
        f: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let office = Arc::clone(self);
        let policy = crate::locale::current();
        tokio::task::spawn_blocking(move || {
            let mut conn = office.db.lock().map_err(|_| Error::internal())?;
            crate::locale::REQUEST.sync_scope(policy, || f(&mut conn))
        })
        .await
        .map_err(|_| Error::internal())?
    }
}
pub struct Running {
    pub url: String,
    pub desktop_key: Option<String>,
    done: watch::Sender<bool>,
    server: JoinHandle<()>,
    ticker: JoinHandle<()>,
}
impl Running {
    pub async fn shutdown(self) {
        self.done.send_replace(true);
        let _ = tokio::join!(self.server, self.ticker);
    }
}

pub(crate) async fn poll(office: Arc<Office>) {
    let mut done = office.done.clone();
    let mut ticker =
        tokio::time::interval(Duration::from_millis(if office.demo { 40 } else { 1300 }));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut live = Live::default();
    let github = tokio::spawn(crate::github::monitor(office.clone()));
    while !*done.borrow() {
        tokio::select! {
            _=done.changed()=>break,
            _=ticker.tick()=> {
                if office.demo {
                    match office.sql(commands::tick).await {
                        Ok(true)=>{let _=office.changes.send(None);}
                        Err(_)=>eprintln!("업무 진행을 저장하지 못했습니다."),
                        _=>{}
                    }
                } else if live.poll(&office).await.is_err(){
                    eprintln!("실제 업무 실행기를 확인해 주세요. 자동으로 재실행하지 않습니다.");
                }
            }
        }
    }
    live.stop().await;
    let _ = github.await;
    // A disconnected client may still have a login child stopping or a deletion
    // finishing in the background. Drain both before dropping the runtime.
    drop(office.account.write().await);
}

pub async fn start(
    demo: bool,
) -> std::result::Result<Running, Box<dyn std::error::Error + Send + Sync>> {
    launch(demo, None).await
}

pub async fn start_desktop(
    demo: bool,
) -> std::result::Result<Running, Box<dyn std::error::Error + Send + Sync>> {
    launch(demo, Some(crate::uuid())).await
}

async fn launch(
    demo: bool,
    desktop_key: Option<String>,
) -> std::result::Result<Running, Box<dyn std::error::Error + Send + Sync>> {
    let install = Installation::current()?;
    let listener = TcpListener::bind(("127.0.0.1", if demo { 0 } else { 3426 }))
        .await
        .map_err(|_| "대표실 주소를 열 수 없습니다. 기존 실행 창과 3426 포트를 확인해 주세요.")?;
    let addr = listener.local_addr()?;
    let temp = if demo {
        Some(tempfile::Builder::new().prefix("office-demo-").tempdir()?)
    } else {
        None
    };
    let dir = temp
        .as_ref()
        .map(|t| t.path().to_owned())
        .unwrap_or(install.data);
    let path = dir.join("office.sqlite");
    let db = if demo || desktop_key.is_some() {
        db::open_personal(&path)?
    } else {
        db::open(&path, false)?
    };
    if !demo && desktop_key.is_none() && crate::agent::enabled(&db)? {
        return Err("외부 AI 연결을 사용하는 대표실은 omdc.exe에서 시작해 주세요.".into());
    }
    // The exclusive listener, never a per-request worker, recovers interrupted turns.
    db.execute_batch(include_str!(
        "../../../packages/contracts/director-recover.sql"
    ))?;
    let (stop, mut done) = watch::channel(false);
    let office = Arc::new(Office {
        root: install.root,
        bundled_node: install.bundled_node,
        path,
        demo,
        demo_ready: tokio::sync::OnceCell::new(),
        host: addr.to_string(),
        desktop_key: desktop_key.clone(),
        agent_config: Default::default(),
        cookie: format!(
            "office_{}={}",
            addr.port(),
            crate::digest(&format!("{}{}", crate::uuid(), crate::uuid()))
        ),
        changes: broadcast::channel(128).0,
        db: Mutex::new(db),
        done: done.clone(),
        workers: Semaphore::new(4),
        live_failed: false.into(),
        board_loaded: false.into(),
        connect: Default::default(),
        account: Default::default(),
        choose: Default::default(),
        _temp: temp,
    });
    let ticker = tokio::spawn(poll(office.clone()));
    let router = http::router(office);
    let server = tokio::spawn(async move {
        if axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = done.changed().await;
            })
            .await
            .is_err()
        {
            eprintln!("대표실 연결이 종료되었습니다.");
        }
    });
    Ok(Running {
        url: format!("http://{addr}/board"),
        desktop_key,
        done: stop,
        server,
        ticker,
    })
}

#[cfg(test)]
pub(crate) fn test_office(
    root: PathBuf,
    path: PathBuf,
    db: Connection,
    demo: bool,
    done: watch::Receiver<bool>,
) -> Arc<Office> {
    Arc::new(Office {
        root,
        bundled_node: None,
        path,
        demo,
        demo_ready: tokio::sync::OnceCell::new_with(Some(())),
        host: "127.0.0.1:3426".into(),
        cookie: "office=fixture".into(),
        desktop_key: None,
        agent_config: Default::default(),
        changes: broadcast::channel(4).0,
        db: Mutex::new(db),
        done,
        workers: Semaphore::new(4),
        live_failed: false.into(),
        board_loaded: false.into(),
        connect: Default::default(),
        account: Default::default(),
        choose: Default::default(),
        _temp: None,
    })
}

#[cfg(test)]
#[tokio::test]
async fn account_worker_stops_on_disconnect_or_shutdown() -> Result<()> {
    use crate::bridge::request;
    use serde_json::json;
    use std::fs;
    use tokio::time::{sleep, timeout};

    // Exercise the real stdin protocol without loading the Codex client or
    // opening a user's office. The stub only records start and cancellation.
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
        if (process.argv[2] !== '--account') process.exit(1);
        const result = await readAccountCommand(process.stdin, async (req, signal) => {
          if (req.op === 'logout') return {ok:true, value:{version:req.body.version+1}};
          writeFileSync(req.key, 'running');
          await new Promise(resolve => signal.addEventListener('abort', resolve, {once:true}));
          writeFileSync(req.key, 'cancelled');
          return {ok:false, status:409, message:'cancelled'};
        });
        process.stdout.write(JSON.stringify(result));
        "#,
    )?;
    let (stop, done) = watch::channel(false);
    let office = test_office(
        root.to_owned(),
        root.join("unused.sqlite"),
        Connection::open_in_memory()?,
        false,
        done,
    );
    let mut notices = office.changes.subscribe();
    let body = json!({"version":1});
    let limit = Duration::from_secs(10);
    for key in ["disconnect", "shutdown"] {
        let mut login = Box::pin(request(&office, "login", "", key, &body));
        let marker = root.join(key);
        tokio::select! {
            result = &mut login => panic!("unexpected login result: {result:?}"),
            started = timeout(limit, async {
                while !marker.exists() { sleep(Duration::from_millis(10)).await; }
            }) => started.expect("worker did not start"),
        }
        for op in [
            "connect",
            "login",
            "logout",
            "create",
            "follow",
            "save",
            "delete-post",
        ] {
            let err = request(&office, op, "", "busy-test", &body)
                .await
                .unwrap_err();
            assert_eq!(err.status, 409, "{op}");
        }
        if key == "disconnect" {
            drop(login);
        } else {
            stop.send_replace(true);
            assert_eq!(
                timeout(limit, login).await.unwrap().unwrap_err().status,
                409
            );
        }
        drop(timeout(limit, office.account.read()).await.unwrap());
        assert_eq!(fs::read_to_string(marker)?, "cancelled");
        assert!(notices.try_recv().is_err());
        if key == "disconnect" {
            let value = timeout(limit, request(&office, "logout", "", "retry-key", &body))
                .await
                .unwrap()?;
            assert_eq!(value["version"], 2);
            assert_eq!(
                notices.try_recv().unwrap(),
                Some(("ai.changed", "2".into()))
            );
        }
    }
    Ok(())
}
