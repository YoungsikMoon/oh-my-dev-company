use super::*;
use serde_json::json;
use std::io::Cursor;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

fn parse(args: &[&str]) -> Result<Command> {
    commands::parse(
        args.iter().map(|s| s.to_string()).collect(),
        &mut Cursor::new(""),
        false,
    )
}

#[test]
fn record_requires_a_specific_destination_and_external_report_in_cli_and_mcp() {
    let cli = commands::parse(
        [
            "task",
            "record",
            "--project",
            "예제",
            "--domain",
            "서비스",
            "--channel",
            "검토",
            "--title",
            "결과",
            "--text",
            "요청",
            "--report-stdin",
            "--dry-run",
            "--json",
        ]
        .map(str::to_owned)
        .to_vec(),
        &mut Cursor::new("\u{feff}변경 내역\n검증 통과\r\n"),
        false,
    )
    .unwrap();
    let params = json!({"name":"omdc_task_write","arguments":{
        "action":"record","project":"예제","domain":"서비스","channel":"검토",
        "title":"결과","text":"요청","report":"변경 내역\n검증 통과","dryRun":true
    }});
    let mcp = commands::tool_call(&params).unwrap();
    assert_eq!(cli.op, "task.record");
    assert_eq!(cli.op, mcp.op);
    assert_eq!(cli.args, mcp.args);
    for key in [
        "project", "domain", "channel", "title", "text", "report", "dryRun",
    ] {
        let mut missing = params.clone();
        missing["arguments"].as_object_mut().unwrap().remove(key);
        assert!(commands::tool_call(&missing).is_err(), "{key}");
    }
    for (key, value) in [
        ("action", json!("submit")),
        ("task", json!(1)),
        ("mode", json!("development")),
        ("title", json!("💡".repeat(61))),
        ("text", json!("x".repeat(3001))),
        ("report", json!("x".repeat(12001))),
        ("report", json!("bad\0text")),
        ("confirm", json!(true)),
    ] {
        let mut invalid = params.clone();
        invalid["arguments"][key] = value;
        assert!(commands::tool_call(&invalid).is_err(), "{key}");
    }
    let mut confirmed = params;
    confirmed["arguments"]["dryRun"] = false.into();
    confirmed["arguments"]["confirm"] = true.into();
    assert!(commands::tool_call(&confirmed).is_err());
    confirmed["arguments"]["requestId"] = "record-001".into();
    assert_eq!(commands::tool_call(&confirmed).unwrap().op, cli.op);
    assert!(parse(&["task", "record", "--stdin", "--report-stdin", "--dry-run"]).is_err());
    assert!(parse(&["task", "submit", "--report-stdin", "--dry-run"]).is_err());
}

#[test]
fn cli_and_mcp_import_and_select_the_same_external_fields() {
    let details = json!({"summary":"External work","checks":[{"name":"UI","status":"failed"}]});
    let args = [
        "task",
        "record",
        "--project",
        "Example",
        "--domain",
        "Product",
        "--channel",
        "Work",
        "--title",
        "Summary",
        "--text",
        "Request",
        "--report",
        "Results",
        "--dry-run",
    ];
    let raw = details.to_string();
    let cli = parse(&[&args[..], &["--details", &raw]].concat()).unwrap();
    let piped = commands::parse(
        args.into_iter()
            .chain(["--details-stdin"])
            .map(str::to_owned)
            .collect(),
        &mut Cursor::new(format!("\u{feff}{raw}\n")),
        false,
    )
    .unwrap();
    let mcp = commands::tool_call(&json!({"name":"omdc_task_write","arguments":{
        "action":"record","project":"Example","domain":"Product","channel":"Work",
        "title":"Summary","text":"Request","report":"Results","dryRun":true,"details":details
    }}))
    .unwrap();
    assert_eq!(cli.args, mcp.args);
    assert_eq!(piped.args, mcp.args);
    assert!(parse(&[&args[..], &["--details", r#"{"approved":true}"#]].concat()).is_err());
    let cli = parse(&["task", "external", "1", "--fields", "checks,risks"]).unwrap();
    let mcp = commands::tool_call(&json!({"name":"omdc_task_read","arguments":{
        "action":"external","task":1,"fields":["checks","risks"]
    }}))
    .unwrap();
    assert_eq!(cli.op, "task.external");
    assert_eq!(cli.args, mcp.args);
}

#[test]
fn project_scope_and_fields_match_for_status_tools() {
    let cli = parse(&["status", "--project", "예제", "--fields", "counts"]).unwrap();
    let mcp = commands::tool_call(&json!({"name":"omdc_status","arguments":{
        "project":"예제","fields":["counts"]
    }}))
    .unwrap();
    assert_eq!(cli.op, mcp.op);
    assert_eq!(cli.args, mcp.args);
    let mut scoped = json!({"projectId":"p-demo","counts":{"running":1}});
    transport::check_project_scope(&cli, &mut scoped).unwrap();
    assert_eq!(scoped, json!({"counts":{"running":1}}));
    for cmd in [
        mcp,
        parse(&["project", "list", "--project", "예제"]).unwrap(),
    ] {
        assert_eq!(
            transport::check_project_scope(&cmd, &mut json!({"counts":{"running":2}}))
                .unwrap_err()
                .code,
            "incompatible"
        );
    }
}

#[test]
fn context_reads_require_specific_scope_and_match_cli_mcp() {
    for action in ["knowledge", "sources"] {
        let cli = parse(&["project", action, "예제", "--query", "설문", "--limit", "4"]).unwrap();
        let mcp = commands::tool_call(&json!({"name":"omdc_workspace","arguments":{
            "action":format!("project.{action}"),"project":"예제","query":"설문","limit":4
        }}))
        .unwrap();
        assert_eq!(cli.op, mcp.op);
        assert_eq!(cli.args, mcp.args);
        assert!(parse(&["project", action, "--query", "설문"]).is_err());
    }
    for action in ["usage", "impact"] {
        let cli = parse(&["task", action, "5", "--round", "3", "--full"]).unwrap();
        let mcp = commands::tool_call(&json!({"name":"omdc_task_read","arguments":{
            "action":action,"task":5,"round":3,"full":true
        }}))
        .unwrap();
        assert_eq!(cli.args, mcp.args);
        assert_eq!(cli.op, mcp.op);
        assert!(parse(&["task", action, "5", "--confirm"]).is_err());
    }
    let cli = parse(&["task", "list", "--project", "예제", "--query", "설문"]).unwrap();
    let mcp = commands::tool_call(
        &json!({"name":"omdc_task_list","arguments":{"project":"예제","query":"설문"}}),
    )
    .unwrap();
    assert_eq!(cli.args, mcp.args);
    assert!(parse(&["task", "list", "--query", "설문"]).is_err());
    assert!(parse(&["project", "sources", "예제"]).is_err());
    assert!(parse(&["project", "knowledge", "예제", "--query", &"x".repeat(121)]).is_err());
}

#[test]
fn cli_fields_ids_and_korean_stdin() {
    let cmd = parse(&[
        "task",
        "brief",
        "1",
        "--project",
        "예제 기업",
        "--fields=status,qa",
        "--json",
    ])
    .unwrap();
    assert_eq!(cmd.op, "task.brief");
    assert_eq!(
        cmd.args,
        json!({"project":"예제 기업","task":1,"fields":["status","qa"]})
    );
    let cmd = commands::parse(
        ["task", "draft", "--project", "팀", "--stdin", "--dry-run"]
            .map(str::to_owned)
            .to_vec(),
        &mut Cursor::new("\u{feff}검토\n두 번째 줄\r\n"),
        false,
    )
    .unwrap();
    assert_eq!(cmd.args["text"], "검토\n두 번째 줄");
    assert_eq!(cmd.args["dryRun"], true);
    assert_eq!(
        parse(&["task", "node", "abc", "L2", "--round", "3"])
            .unwrap()
            .args,
        json!({"task":"abc","node":"L2","round":3})
    );
    assert!(parse(&["--json", "task", "brief", "--number", "7"]).is_ok());
}

#[test]
fn wait_accepts_revision_changes_and_projects_only_state_fields() {
    let cmd = parse(&[
        "task",
        "wait",
        "1",
        "--since-revision",
        "52",
        "--fields",
        "status,revision",
        "--max-bytes",
        "256",
    ])
    .unwrap();
    let peer = commands::tool_call(&json!({
        "name":"omdc_task_wait",
        "arguments":{"task":1,"sinceRevision":52,"fields":["status","revision"],"maxBytes":256}
    }))
    .unwrap();
    assert_eq!(cmd.op, "task.wait");
    assert_eq!(cmd.args, peer.args);
    assert_eq!(cmd.args["sinceRevision"], 52);
    assert_eq!(cmd.args["fields"], json!(["status", "revision"]));
    assert!(parse(&["ci", "wait", "1", "--fields", "status,revision"]).is_ok());
    for invalid in [
        &["ci", "wait", "1", "--since-revision", "1"][..],
        &["task", "wait", "1", "--since-revision", "1", "--after", "1"],
        &[
            "task",
            "wait",
            "1",
            "--since-revision",
            "1",
            "--until",
            "running",
        ],
    ] {
        assert!(parse(invalid).is_err(), "{invalid:?}");
    }
}

#[test]
fn no_ambiguous_or_implicit_execution() {
    for args in [
        &["task", "submit", "--project", "p", "--text", "hello"][..],
        &["task", "submit", "--confirm", "--draft", "draft-id"],
        &["task", "list", "--project", "p", "--project", "q"],
        &["task", "brief", "1", "--task", "2"],
        &["task", "wait", "1", "--timeout", "0"],
        &["task", "brief", "1", "--force"],
        &["task", "brief", "1", "--fields", "a,,b"],
        &["task", "draft", "--stdin", "--text", "test"],
        &["task", "delete", "1"],
        &["mcp", "serve", "--stdin"],
        &["task", "brief", "1", "--text", "value"],
        &["task", "node", "1"],
        &["task", "submit", "--project", "p", "--draft", "--dry-run"],
        &[
            "task",
            "submit",
            "--draft",
            "saved",
            "--text",
            "another",
            "--dry-run",
        ],
        &[
            "task",
            "complete",
            "1",
            "--confirm",
            "--request-id",
            "do-not-run",
        ],
        &["task", "wait", "1", "--timeout", "86401"],
        &["task", "brief", "1", "--max-bytes", "255"],
    ] {
        assert!(parse(args).is_err(), "{args:?}")
    }
}

#[test]
fn draft_preview_and_revision_bound_execution() {
    let d = parse(&["task", "followup", "1", "--draft", "--dry-run"]).unwrap();
    assert_eq!(d.args, json!({"task":1,"dryRun":true}));
    let c = parse(&[
        "task",
        "cancel",
        "1",
        "--request-id",
        "request-1",
        "--confirm",
        "--revision",
        "7",
    ])
    .unwrap();
    assert_eq!(
        c.args,
        json!({"task":1,"revision":7,"confirm":true,"requestId":"request-1"})
    );
    let schema = parse(&["task", "submit", "--schema"]).unwrap();
    assert_eq!(schema.args["mode"], "write");
    assert_eq!(schema.args["arguments"]["draft"]["type"], "string");
    assert_eq!(schema.args["response"]["stream"], false);
}

#[test]
fn goal_reads_and_owner_boundaries_match_in_both_clients() {
    for action in ["goal", "goal-history"] {
        let c = parse(&["task", action, "1", "--round", "2", "--fields", "status"]).unwrap();
        let m = commands::tool_call(&json!({
            "name":"omdc_task_read",
            "arguments":{"action":action,"task":1,"round":2,"fields":["status"]}
        }))
        .unwrap();
        assert_eq!(c.args, m.args);
        assert_eq!(c.op, m.op);
    }
    let cli = commands::parse(
        ["task", "goal-draft", "1", "--budget", "2", "--stdin"]
            .map(str::to_owned)
            .to_vec(),
        &mut Cursor::new("목표\n기준 A\n기준 B\n"),
        false,
    )
    .unwrap();
    let mcp = commands::tool_call(&json!({
        "name":"omdc_task_read",
        "arguments":{"action":"goal-draft","task":1,"budget":2,"text":"목표\n기준 A\n기준 B"}
    }))
    .unwrap();
    assert_eq!(cli.args, mcp.args);
    assert_eq!(cli.op, "task.goal-draft");
    assert_eq!(
        parse(&["schema", "task", "goal-draft"]).unwrap().args["mode"],
        "read"
    );
    for action in ["complete", "reopen", "goal-start", "goal-resume"] {
        assert!(
            parse(&[
                "task",
                action,
                "1",
                "--revision",
                "2",
                "--confirm",
                "--request-id",
                "old-client"
            ])
            .is_err()
        );
        assert!(commands::tool_call(&json!({
            "name":"omdc_task_write",
            "arguments":{"action":action,"project":"p","task":1,"revision":2,"requestId":"old-client","confirm":true}
        })).is_err());
    }
    assert!(parse(&["task", "goal-draft", "1", "--text", "hi", "--confirm"]).is_err());
    assert!(parse(&["task", "goal-draft", "1", "--text", "hi", "--budget", "6"]).is_err());
    assert!(parse(&["task", "goal", "1", "--text", "x"]).is_err());
}

#[test]
fn mcp_tools_are_scoped() {
    let tools = commands::tools();
    assert!(tools.len() <= 8);
    for tool in tools {
        assert_eq!(tool["inputSchema"]["additionalProperties"], false);
        assert!(tool["annotations"]["readOnlyHint"].is_boolean());
    }
    for p in [
        json!({"name":"omdc_task_read","arguments":{"action":"submit","task":1}}),
        json!({"name":"omdc_task_read","arguments":{"action":"brief","task":1,"url":"test"}}),
        json!({"name":"omdc_task_write","arguments":{"action":"apply","task":1}}),
        json!({"name":"omdc_task_write","arguments":{"action":"chat","task":1,"text":"hi","confirm":true}}),
        json!({"name":"omdc_task_read","arguments":{"action":"brief","task":0}}),
    ] {
        assert!(commands::tool_call(&p).is_err())
    }
    let c = commands::tool_call(
        &json!({"name":"omdc_task_read","arguments":{"action":"brief","task":1}}),
    )
    .unwrap();
    assert_eq!(c.op, "task.brief");
    assert_eq!(c.args, json!({"task":1}));
}

#[test]
fn endpoint_never_mixes_custom_ports_and_default_credentials() {
    assert!(transport::Endpoint::new(Some("1"), None).is_err());
    assert!(transport::Endpoint::new(None, Some("demo")).is_err());
    assert!(transport::Endpoint::new(Some("3426"), Some("demo")).is_err());
    assert!(transport::Endpoint::new(Some("5555"), Some("test\nheader")).is_err());
    assert!(transport::Endpoint::new(Some("example.org"), Some("demo")).is_err());
    assert!(transport::Endpoint::new(Some("5555"), Some("test")).is_ok());
}

#[tokio::test]
async fn transport_only_posts_to_the_agent_route_with_the_correct_headers() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port().to_string();
    let endpoint = transport::Endpoint::new(Some(&port), Some("demo-test")).unwrap();
    let expected = json!({"ok":true,"data":{"status":"검토 중"}});
    let body = expected.to_string();
    let server = tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut buf = [0; 2048];
        let mut len = 0;
        while !buf[..len].ends_with(b"}}") {
            let n = socket.read(&mut buf[len..]).await.unwrap();
            assert!(n > 0);
            len += n;
        }
        let (h, b) = std::str::from_utf8(&buf[..len])
            .unwrap()
            .split_once("\r\n\r\n")
            .unwrap();
        let h = h.to_ascii_lowercase();
        assert!(h.starts_with("post /api/v1/agent http/1.1\r\n"));
        assert!(h.contains("authorization: bearer demo-test"));
        assert!(h.contains("x-omdc-client: mcp"));
        assert!(h.contains("x-omdc-api: 1"));
        let prefs = language::Preferences::read();
        assert!(h.contains(&format!("x-omdc-language: {}", prefs.display)));
        assert!(h.contains(&format!("x-omdc-ai-language: {}", prefs.response)));
        let req: Value = serde_json::from_str(b).unwrap();
        assert_eq!(req, json!({"op":"task.brief","args":{"task":1}}));
        assert!(!b.contains("demo-test"));
        socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).as_bytes()).await.unwrap();
    });
    let cmd = parse(&["task", "brief", "1"]).unwrap();
    assert_eq!(endpoint.call(&cmd, true).await.unwrap(), expected["data"]);
    server.await.unwrap();
}
