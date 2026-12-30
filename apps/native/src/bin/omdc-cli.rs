//! Official client. Both transports use the same allow-list and backend.
//! The CLI never opens the OMDC database or launches a shell.
#[path = "cli/commands.rs"]
mod commands;
#[path = "cli/language.rs"]
mod language;
#[path = "cli/mcp.rs"]
mod mcp;
#[cfg(windows)]
#[path = "cli/peer.rs"]
mod peer;
#[cfg(test)]
#[path = "cli/tests.rs"]
mod tests;
#[path = "cli/transport.rs"]
mod transport;

use serde_json::{Value, json};
use std::{
    env,
    io::{self, IsTerminal, Write},
    process::ExitCode,
    time::Duration,
};
use tokio::time::{Instant, sleep, timeout_at};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const API: u8 = 1;

#[derive(Debug)]
struct Error {
    code: String,
    message: String,
}
type Result<T> = std::result::Result<T, Error>;

impl Error {
    fn new(code: &str, message: &str) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
    fn usage() -> Self {
        Self::new(
            "invalid_arguments",
            language::text(
                "명령과 옵션을 확인하세요. omdc-cli --help 또는 해당 명령 뒤에 --help를 사용하세요.",
                "Check the command and options. Run omdc-cli --help or add --help after a command.",
            ),
        )
    }
    fn response() -> Self {
        Self::new(
            "invalid_response",
            language::text(
                "OMDC 응답을 확인할 수 없습니다. 앱과 CLI의 버전을 확인하세요.",
                "Could not verify the OMDC response. Check the app and CLI versions.",
            ),
        )
    }
    fn timeout() -> Self {
        Self::new(
            "timeout",
            language::text(
                "대기 시간이 끝났습니다. 업무를 다시 시작하지 말고 현재 상태를 조회하세요.",
                "Wait timed out. Check the current status without restarting the task.",
            ),
        )
    }
    fn json(&self) -> Value {
        json!({"ok":false,"error":{"code":self.code,"message":self.message}})
    }
    fn exit(&self) -> ExitCode {
        ExitCode::from(match self.code.to_ascii_lowercase().as_str() {
            "invalid_arguments" | "bad_request" | "invalid_input" => 2,
            "offline" | "invalid_response" | "wrong_instance" | "incompatible" => 3,
            "unauthorized" | "not_connected" | "forbidden" | "disabled" | "not_allowed"
            | "denied" => 4,
            "not_found" | "ambiguous" => 5,
            "conflict" | "stale" | "stale_revision" => 6,
            "timeout" => 7,
            "cancelled" => 130,
            _ => 1,
        })
    }
}

#[derive(Debug)]
struct Command {
    op: String,
    args: Value,
    timeout: Duration,
}

fn human(value: &Value, depth: usize, out: &mut String) {
    let pad = "  ".repeat(depth);
    match value {
        Value::Object(map) if !map.is_empty() => {
            for (key, v) in map {
                out.push_str(&pad);
                out.push_str(key);
                if v.is_array() || v.is_object() {
                    out.push('\n');
                    human(v, depth + 1, out)
                } else {
                    out.push_str("  ");
                    human(v, 0, out)
                }
            }
        }
        Value::Array(list) if !list.is_empty() => {
            for (i, v) in list.iter().enumerate() {
                if i > 0 {
                    out.push('\n')
                }
                human(v, depth, out)
            }
        }
        _ => {
            out.push_str(&pad);
            if let Some(s) = value.as_str() {
                out.push_str(s)
            } else {
                out.push_str(&value.to_string())
            }
            out.push('\n')
        }
    }
}

fn emit(data: Value, machine: bool) -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    if machine {
        writeln!(stdout, "{}", json!({"ok":true,"data":data}))?;
    } else {
        let mut output = String::new();
        human(&data, 0, &mut output);
        output.retain(|c| !c.is_control() || matches!(c, '\n' | '\t'));
        write!(stdout, "{output}")?;
    }
    stdout.flush()
}

async fn wait(
    endpoint: &transport::Endpoint,
    cmd: &mut Command,
    mcp: bool,
    deadline: Instant,
) -> Result<Value> {
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(Error::timeout());
        }
        cmd.args["timeout"] = json!(left.as_secs().clamp(1, 20));
        let start = Instant::now();
        let data = endpoint.call(cmd, mcp).await?;
        match data["matched"].as_bool() {
            Some(true) => return Ok(data),
            Some(false) if data["terminal"] == true => return Ok(data),
            Some(false) => {
                // A change between two long polls must still be observable.
                if cmd.args["until"] == "changed"
                    && cmd.args.get("after").is_none()
                    && cmd.args.get("sinceRevision").is_none()
                {
                    let key = if cmd.op == "ci.wait" {
                        "revision"
                    } else {
                        "seq"
                    };
                    let cursor = data["state"][key].as_u64().ok_or_else(Error::response)?;
                    cmd.args["after"] = json!(cursor);
                }
                if let Some(delay) = Duration::from_millis(400).checked_sub(start.elapsed()) {
                    sleep(delay).await;
                }
            }
            None => return Err(Error::response()),
        }
    }
}

async fn watch(
    endpoint: &transport::Endpoint,
    cmd: &mut Command,
    machine: bool,
    deadline: Instant,
) -> Result<Value> {
    // Pin the round after the first page. A newly submitted follow-up must
    // never silently reset the cursor of an already open event stream.
    cmd.op = "task.events".into();
    loop {
        let data = endpoint.call(cmd, false).await?;
        let after = data["nextAfter"].as_u64().ok_or_else(Error::response)?;
        let round = data["round"].as_u64().ok_or_else(Error::response)?;
        let more = data["hasMore"].as_bool().ok_or_else(Error::response)?;
        let status = data["status"].as_str().ok_or_else(Error::response)?;
        if !more && !matches!(status, "queued" | "running") {
            return Ok(data);
        }
        if data["items"].as_array().is_some_and(|a| !a.is_empty()) {
            emit(data, machine).map_err(|_| {
                Error::new(
                    "cancelled",
                    language::text("출력 연결이 종료되었습니다.", "Output connection closed."),
                )
            })?;
        }
        if more && after <= cmd.args["after"].as_u64().unwrap_or(0) {
            return Err(Error::response());
        }
        cmd.args["after"] = json!(after);
        cmd.args["round"] = json!(round);
        if !more {
            let mut changed = Command {
                op: "task.wait".into(),
                args: cmd.args.clone(),
                timeout: cmd.timeout,
            };
            changed
                .args
                .as_object_mut()
                .ok_or_else(Error::usage)?
                .retain(|k, _| matches!(k.as_str(), "project" | "task" | "round" | "after"));
            changed.args["until"] = json!("changed");
            wait(endpoint, &mut changed, false, deadline).await?;
        }
    }
}

async fn execute(mut cmd: Command, mcp: bool, machine: bool) -> Result<Value> {
    let endpoint = transport::Endpoint::from_env()?;
    let deadline = Instant::now() + cmd.timeout;
    timeout_at(deadline, async {
        match cmd.op.as_str() {
            "task.wait" | "ci.wait" => wait(&endpoint, &mut cmd, mcp, deadline).await,
            "task.watch" => watch(&endpoint, &mut cmd, machine, deadline).await,
            _ => endpoint.call(&cmd, mcp).await,
        }
    })
    .await
    .map_err(|_| Error::timeout())?
}

async fn run(args: Vec<String>, machine: bool) -> Result<Value> {
    let cmd = commands::parse(args, &mut io::stdin().lock(), io::stdin().is_terminal())?;
    match cmd.op.as_str() {
        "version" => Ok(json!({"cli":VERSION,"api":API})),
        "schema" | "help" => Ok(cmd.args),
        "app.start" => transport::start_app().await,
        _ => tokio::select! {
            result=execute(cmd,false,machine)=>result,
            _=tokio::signal::ctrl_c()=>Err(Error::new("cancelled",language::text("클라이언트 요청만 중단했습니다. 업무 취소 여부는 앱에서 확인하세요.","Only the client request stopped. Check the task status in the app."))),
        },
    }
}

#[tokio::main(worker_threads = 2)]
async fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args == ["mcp", "serve"] {
        return mcp::serve().await;
    }
    let machine = args
        .iter()
        .any(|s| matches!(s.as_str(), "--json" | "--compact"));
    match run(args, machine).await {
        Ok(data) => {
            if emit(data, machine).is_ok() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        Err(e) => {
            if machine {
                let _ = writeln!(io::stdout(), "{}", e.json());
            } else {
                let _ = writeln!(io::stderr(), "{} · {}", e.code, e.message.escape_debug());
            }
            e.exit()
        }
    }
}
