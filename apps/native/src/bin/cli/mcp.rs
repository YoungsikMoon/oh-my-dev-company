//! Stdio JSON-RPC binding. Supports session-based clients as well as the
//! per-request metadata in MCP 2026-07-28. Never write diagnostics to stdout.
use super::{Command, Result, VERSION, commands, execute};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{self, BufRead, Write},
    process::ExitCode,
    time::Duration,
};
use tokio::{
    sync::mpsc,
    task::{AbortHandle, JoinSet},
    time::timeout,
};

const MODERN: &str = "2026-07-28";
const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_LINE: usize = 128 * 1024;
const MAX_IN_FLIGHT: usize = 8;

#[derive(Default)]
enum Protocol {
    #[default]
    Initial,
    Legacy(bool),
    Modern,
}

fn info() -> Value {
    json!({"name":"omdc","version":VERSION})
}

fn rpc_error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}

fn result(id: &Value, mut data: Value, modern: bool) -> Value {
    if modern {
        data["resultType"] = json!("complete");
        data["_meta"] = json!({"io.modelcontextprotocol/serverInfo":info()});
    }
    json!({"jsonrpc":"2.0","id":id,"result":data})
}

fn tool_result(id: &Value, reply: Result<Value>, modern: bool, structured: bool) -> Value {
    let failure = reply.is_err();
    let data = match reply {
        Ok(v) => json!({"ok":true,"data":v}),
        Err(e) => e.json(),
    };
    let mut output = json!({"content":[{"type":"text","text":data.to_string()}],"isError":failure});
    if structured {
        output["structuredContent"] = data;
    }
    result(id, output, modern)
}

enum Action {
    Reply(Value),
    Call(Command, bool, bool),
    Cancel(String),
    Ignore,
}
fn request_id(value: &Value) -> bool {
    value.as_str().is_some_and(|s| s.len() <= 256) || value.is_i64() || value.is_u64()
}

impl Protocol {
    fn dispatch(&mut self, msg: &Value) -> Action {
        let id = &msg["id"];
        if msg["jsonrpc"] != "2.0" || !msg["method"].is_string() {
            return Action::Reply(rpc_error(&Value::Null, -32600, "Invalid request"));
        }
        let method = msg["method"].as_str().unwrap_or("");
        let p = &msg["params"];
        if msg.get("id").is_none() {
            return if method == "notifications/cancelled" && request_id(&p["requestId"]) {
                Action::Cancel(p["requestId"].to_string())
            } else {
                Action::Ignore
            };
        }
        if !request_id(id) {
            return Action::Reply(rpc_error(&Value::Null, -32600, "Invalid id"));
        }
        let invalid = || Action::Reply(rpc_error(id, -32602, "Invalid params"));
        if msg.get("params").is_some_and(|params| !params.is_object()) {
            return invalid();
        }
        if method == "initialize" {
            if !matches!(self, Protocol::Initial) {
                return Action::Reply(rpc_error(id, -32600, "Already initialized"));
            }
            let Some(version) = p["protocolVersion"].as_str() else {
                return invalid();
            };
            let version = if LEGACY.contains(&version) {
                version
            } else {
                LEGACY[0]
            };
            *self = Protocol::Legacy(version >= LEGACY[1]);
            return Action::Reply(result(
                id,
                json!({"protocolVersion":version,"capabilities":{"tools":{"listChanged":false}},"serverInfo":info()}),
                false,
            ));
        }
        let modern = !matches!(self, Protocol::Legacy(_));
        if modern {
            let meta = &p["_meta"];
            let Some(version) = meta["io.modelcontextprotocol/protocolVersion"].as_str() else {
                return invalid();
            };
            if version != MODERN {
                let mut e = rpc_error(id, -32022, "Unsupported protocol version");
                e["error"]["data"] = json!({"supported":[MODERN],"requested":version});
                return Action::Reply(e);
            }
            if !meta["io.modelcontextprotocol/clientCapabilities"].is_object() {
                return invalid();
            }
            *self = Protocol::Modern;
        }
        let structured = modern || matches!(self, Protocol::Legacy(true));
        let respond = |v| Action::Reply(result(id, v, modern));
        match method {
            "server/discover" if modern => respond(
                json!({"supportedVersions":[MODERN],"ttlMs":60000,"cacheScope":"private","capabilities":{"tools":{}}}),
            ),
            "ping" => respond(json!({})),
            "tools/list" if p.get("cursor").is_none() => respond(if modern {
                json!({"tools":commands::tools(),"ttlMs":60000,"cacheScope":"private"})
            } else {
                json!({"tools":commands::tools()})
            }),
            "tools/list" => invalid(),
            "tools/call" => {
                if !p["name"].is_string()
                    || p.get("arguments").is_some_and(|a| !a.is_object())
                    || !commands::tools().iter().any(|t| t["name"] == p["name"])
                {
                    return invalid();
                }
                match commands::tool_call(p) {
                    Ok(cmd) => Action::Call(cmd, modern, structured),
                    Err(e) => Action::Reply(tool_result(id, Err(e), modern, structured)),
                }
            }
            _ => Action::Reply(rpc_error(id, -32601, "Method not found")),
        }
    }
}

// Consume even an oversized frame completely, without allocating the full line.
fn read_frame(input: &mut impl BufRead) -> io::Result<Option<Value>> {
    let mut line = Vec::new();
    let mut too_large = false;
    loop {
        let b = input.fill_buf()?;
        if b.is_empty() && line.is_empty() && !too_large {
            return Ok(None);
        }
        let n = b.iter().position(|v| *v == b'\n');
        let count = n.unwrap_or(b.len());
        let done = n.is_some() || b.is_empty();
        if line.len() + count > MAX_LINE {
            too_large = true;
        }
        if !too_large {
            line.extend_from_slice(&b[..count]);
        }
        input.consume(count + usize::from(n.is_some()));
        if done {
            break;
        }
    }
    if too_large {
        return Ok(Some(Value::Null));
    }
    Ok(Some(serde_json::from_slice(&line).unwrap_or(Value::Null)))
}
fn send(message: &Value) -> io::Result<()> {
    let mut out = io::stdout().lock();
    writeln!(out, "{message}")?;
    out.flush()
}

pub(super) async fn serve() -> ExitCode {
    let (sender, mut frames) = mpsc::channel(8);
    std::thread::spawn(move || {
        let mut input = io::stdin().lock();
        while let Ok(Some(msg)) = read_frame(&mut input) {
            if sender.blocking_send(msg).is_err() {
                break;
            }
        }
    });
    let mut protocol = Protocol::default();
    let mut pending = HashMap::<String, AbortHandle>::new();
    let mut tasks = JoinSet::<(String, Value)>::new();
    let mut eof = false;
    loop {
        let message = tokio::select! {
            next=frames.recv(), if !eof=>{
                let Some(msg)=next else{eof=true;continue};
                if msg.is_null(){rpc_error(&Value::Null,-32700,"Parse error")}
                else{
                    let id=&msg["id"];
                    let key=id.to_string();
                    if pending.contains_key(&key){rpc_error(id,-32600,"Request id in use")}
                    else{match protocol.dispatch(&msg){
                        Action::Reply(v)=>v,
                        Action::Ignore=>continue,
                        Action::Cancel(k)=>{
                            if let Some(handle)=pending.remove(&k){handle.abort();}
                            continue
                        }
                        Action::Call(cmd,modern,structured)=>{
                            if pending.len()>=MAX_IN_FLIGHT{rpc_error(id,-32000,"Too many running requests")}
                            else{
                                let id=id.clone();
                                let request=key.clone();
                                let handle=tasks.spawn(async move{
                                    let answer=execute(cmd,true,true).await;
                                    (request,tool_result(&id,answer,modern,structured))
                                });
                                pending.insert(key,handle);
                                continue
                            }
                        }
                    }}
                }
            }
            next=timeout(Duration::from_secs(2),tasks.join_next_with_id()),if !tasks.is_empty()=>{
                let Ok(Some(done))=next else{if eof{break}continue};
                match done{
                    Ok((task_id,(key,value)))=>{
                        if !pending.get(&key).is_some_and(|h|h.id()==task_id){continue}
                        pending.remove(&key);
                        value
                    }
                    Err(e) if e.is_cancelled()=>continue,
                    Err(_)=>return ExitCode::FAILURE
                }
            }
            else=>break,
        };
        if send(&message).is_err() {
            return ExitCode::FAILURE;
        }
    }
    tasks.abort_all();
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_and_modern_handshakes_never_interleave() {
        let mut protocol = Protocol::default();
        let req =
            |id, method, params| json!({"jsonrpc":"2.0","id":id,"method":method,"params":params});
        let response = |p: &mut Protocol, m| match p.dispatch(&m) {
            Action::Reply(reply) => reply,
            _ => panic!(),
        };
        let modern = json!({"_meta":{"io.modelcontextprotocol/protocolVersion":MODERN,"io.modelcontextprotocol/clientCapabilities":{}}});
        let init = req(1, "initialize", json!({"protocolVersion":"2025-11-25"}));
        let negotiated = response(&mut protocol, init.clone());
        assert_eq!(negotiated["result"]["serverInfo"]["version"], VERSION);
        assert!(
            response(&mut protocol, req(2, "tools/list", json!({})))["result"]["tools"].is_array()
        );
        assert_eq!(
            response(&mut protocol, req(3, "server/discover", modern.clone()))["error"]["code"],
            -32601
        );
        let mut modern_protocol = Protocol::default();
        let discovery = response(
            &mut modern_protocol,
            req(1, "server/discover", modern.clone()),
        );
        assert_eq!(discovery["result"]["resultType"], "complete");
        assert_eq!(discovery["result"]["ttlMs"], 60000);
        assert_eq!(discovery["result"]["cacheScope"], "private");
        let list = response(&mut modern_protocol, req(4, "tools/list", modern));
        assert_eq!(list["result"]["ttlMs"], 60000);
        assert_eq!(list["result"]["cacheScope"], "private");
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 6);
        assert_eq!(
            response(&mut modern_protocol, init)["error"]["code"],
            -32600
        );
        assert_eq!(
            response(&mut modern_protocol, req(2, "tools/list", json!({})))["error"]["code"],
            -32602
        );
    }
    #[test]
    fn cancellation_is_not_a_task_cancel_and_notifications_get_no_response() {
        let mut p = Protocol::default();
        let n =
            json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":2}});
        assert!(matches!(p.dispatch(&n),Action::Cancel(k) if k=="2"));
        assert!(matches!(
            p.dispatch(&json!({"jsonrpc":"2.0","method":"notifications/initialized"})),
            Action::Ignore
        ));
    }
    #[test]
    fn oversized_frame_does_not_poison_the_next_request() {
        let text = format!("{}\n{{\"id\":7}}\n", "x".repeat(MAX_LINE + 1));
        let mut bytes = text.as_bytes();
        assert_eq!(read_frame(&mut bytes).unwrap(), Some(Value::Null));
        assert_eq!(read_frame(&mut bytes).unwrap(), Some(json!({"id":7})));
        assert_eq!(read_frame(&mut bytes).unwrap(), None);
    }
}
