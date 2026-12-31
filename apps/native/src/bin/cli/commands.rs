//! One set of operations, argument checks and schemas for both entry points.
use super::{
    API, Command, Error, Result, VERSION,
    language::{description, text},
};
use oh_my_dev_company::external_report;
use serde_json::{Value, json};
use std::{io::Read, time::Duration};

pub(super) const SYSTEM: &[&str] = &[
    "status",
    "doctor",
    "capabilities",
    "auth.status",
    "config.show",
];
const WORKSPACE: &[&str] = &[
    "project.list",
    "project.show",
    "project.tree",
    "project.knowledge",
    "project.sources",
    "domain.list",
    "channel.list",
    "employee.list",
    "employee.show",
];
const READ: &[&str] = &[
    "brief",
    "show",
    "progress",
    "workflow",
    "nodes",
    "node",
    "workers",
    "blockers",
    "events",
    "changes",
    "comments",
    "report",
    "external",
    "report-history",
    "goal",
    "goal-history",
    "goal-draft",
    "usage",
    "impact",
    "files",
    "diff",
    "commits",
    "tests",
    "review",
    "risks",
    "approval",
    "github.status",
    "github.preview",
    "ci.status",
    "ci.failures",
];
const WRITE: &[&str] = &[
    "preview",
    "draft",
    "discuss",
    "submit",
    "record",
    "comment",
    "chat",
    "reply",
    "followup",
    "cancel",
    "report-apply",
];
const COMMON: &str = "project fields limit cursor maxBytes full timeout";
const WAIT_ARGS: &str = "project task round after until timeout fields maxBytes";
const READ_ARGS: &str = "task round node after sinceRevision file";
const WRITE_ARGS: &str = "project task domain channel title text message revision requestId dryRun confirm draft mode turns timeout";
const RECORD_ARGS: &str =
    "project domain channel title text report details requestId dryRun confirm timeout";
const MAX_TEXT: usize = 64 * 1024;

fn operations() -> Vec<String> {
    let mut names: Vec<_> = SYSTEM
        .iter()
        .chain(WORKSPACE)
        .map(|s| s.to_string())
        .collect();
    for op in ["list", "wait", "watch"].iter().chain(READ).chain(WRITE) {
        names.push(if op.contains('.') {
            op.to_string()
        } else {
            format!("task.{op}")
        });
    }
    names.push("ci.wait".into());
    names
}

fn writes(op: &str) -> bool {
    op.strip_prefix("task.").is_some_and(|s| WRITE.contains(&s))
}

fn keys(op: &str) -> String {
    match op {
        "task.list" => format!("{COMMON} status domain channel query"),
        "project.knowledge" | "project.sources" => format!("{COMMON} query"),
        "task.usage" | "task.impact" => format!("{COMMON} task round"),
        "task.goal" => "project task round fields maxBytes timeout".into(),
        "task.external" => "project task round fields full maxBytes timeout".into(),
        "task.goal-history" => format!("{COMMON} task round"),
        "task.goal-draft" => "project task text budget fields maxBytes timeout".into(),
        "employee.show" => format!("{COMMON} employee"),
        "domain.list" | "channel.list" | "project.tree" => format!("{COMMON} domain"),
        "task.wait" => format!("{WAIT_ARGS} sinceRevision"),
        "ci.wait" => WAIT_ARGS.into(),
        "task.watch" => "project task after round timeout limit maxBytes".into(),
        "task.record" => RECORD_ARGS.into(),
        _ if writes(op) => WRITE_ARGS.into(),
        _ if SYSTEM.contains(&op) || WORKSPACE.contains(&op) => COMMON.into(),
        _ => format!("{COMMON} {READ_ARGS}"),
    }
}

fn schema(key: &str) -> Value {
    match key {
        "task" => json!({"oneOf":[{"type":"integer","minimum":1},{"type":"string","minLength":1}]}),
        "limit" => json!({"type":"integer","minimum":1,"maximum":100}),
        "query" => json!({"type":"string","minLength":1,"maxLength":120}),
        "budget" => json!({"type":"integer","minimum":1,"maximum":5}),
        "maxBytes" => json!({"type":"integer","minimum":256,"maximum":262144}),
        "round" | "turns" => json!({"type":"integer","minimum":1}),
        "cursor" | "after" | "sinceRevision" | "revision" => json!({"type":"integer","minimum":0}),
        "timeout" => {
            json!({"type":"integer","minimum":1,"maximum":86400,"description":description("초 단위","seconds")})
        }
        "dryRun" | "confirm" | "full" => json!({"type":"boolean"}),
        "fields" => {
            json!({"type":"array","items":{"type":"string","minLength":1},"minItems":1,"maxItems":48})
        }
        "requestId" => json!({"type":"string","pattern":"^[a-zA-Z0-9._:-]{8,120}$"}),
        "report" => {
            json!({"type":"string","minLength":1,"maxLength":12000,"description":description(
            "record 전용. 외부에서 끝낸 작업의 결과와 검증 내역",
            "For record only. Results and checks from work completed elsewhere.")})
        }
        "details" => {
            let mut details = external_report::SCHEMA.clone();
            details["description"] = description(
                "record 전용 외부 제출 자료입니다. 경로는 상대 경로로 쓰세요. 최대 32 KiB입니다.",
                "External claims for record only. Use relative paths. Up to 32 KiB.",
            )
            .into();
            details
        }
        "draft" => {
            json!({"type":"string","description":description("이전 초안의 requestId","requestId of a previous draft")})
        }
        "mode" => json!({"type":"string","enum":["analysis","development"]}),
        _ => json!({"type":"string","minLength":1}),
    }
}

fn properties(keys: &str) -> Value {
    let mut p = json!({});
    for k in keys.split_whitespace() {
        p[k] = schema(k);
    }
    p
}

fn cli_key(k: &str) -> &str {
    match k {
        "number" => "task",
        "request-id" => "requestId",
        "dry-run" => "dryRun",
        "since-revision" => "sinceRevision",
        "max-bytes" => "maxBytes",
        "stdin" => "text",
        "report-stdin" => "report",
        "details-stdin" => "details",
        _ => k,
    }
}

fn field_list(value: &str) -> Value {
    Value::Array(value.split(',').map(|s| json!(s.trim())).collect())
}
fn parse_value(key: &str, s: &str) -> Result<Value> {
    if key == "details" {
        return serde_json::from_str(s).map_err(|_| Error::usage());
    }
    if key == "fields" {
        return Ok(field_list(s));
    }
    if schema(key)["type"] == "integer" || (key == "task" && s.bytes().all(|c| c.is_ascii_digit()))
    {
        return s
            .parse::<u64>()
            .map(|n| json!(n))
            .map_err(|_| Error::usage());
    }
    Ok(json!(s))
}

fn valid(k: &str, v: &Value) -> bool {
    let text = |v: &Value| {
        v.as_str()
            .is_some_and(|s| !s.trim().is_empty() && s.len() <= MAX_TEXT && !s.contains('\0'))
    };
    let integer =
        |v: &Value, min: u64, max: u64| v.as_u64().is_some_and(|n| (min..=max).contains(&n));
    let max = 9_007_199_254_740_991;
    match k {
        "details" => external_report::valid(v),
        "task" => text(v) || integer(v, 1, max),
        "timeout" => integer(v, 1, 86400),
        "limit" => integer(v, 1, 100),
        "budget" => integer(v, 1, 5),
        "query" => v.as_str().is_some_and(|s| {
            !s.trim().is_empty() && s.chars().count() <= 120 && !s.contains(char::is_control)
        }),
        "maxBytes" => integer(v, 256, 262144),
        "round" | "turns" => integer(v, 1, max),
        "cursor" | "after" | "sinceRevision" | "revision" => integer(v, 0, max),
        "dryRun" | "confirm" | "full" => v.is_boolean(),
        "requestId" => v.as_str().is_some_and(|s| {
            (8..=120).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
        }),
        "mode" => matches!(v.as_str(), Some("analysis" | "development")),
        "fields" => v
            .as_array()
            .is_some_and(|a| !a.is_empty() && a.len() <= 48 && a.iter().all(text)),
        _ => text(v),
    }
}

fn validate(op: String, mut args: Value) -> Result<Command> {
    if !operations().contains(&op) {
        return Err(Error::usage());
    }
    let allowed = keys(&op);
    let map = args.as_object_mut().ok_or_else(Error::usage)?;
    for (key, val) in map.iter() {
        if !allowed.split_whitespace().any(|k| k == key) || !valid(key, val) {
            return Err(Error::usage());
        }
    }
    let has = |k| map.contains_key(k);
    if op == "task.record" {
        for (key, limit) in [
            ("project", 120),
            ("domain", 120),
            ("channel", 120),
            ("title", 120),
            ("text", 3000),
            ("report", 12000),
        ] {
            if !map
                .get(key)
                .and_then(Value::as_str)
                .is_some_and(|s| s.encode_utf16().count() <= limit)
            {
                return Err(Error::usage());
            }
        }
    }
    if (op.starts_with("task.")
        && !matches!(
            op.as_str(),
            "task.list"
                | "task.preview"
                | "task.draft"
                | "task.discuss"
                | "task.submit"
                | "task.record"
        )
        || op.starts_with("ci.")
        || op == "github.preview")
        && !has("task")
        || op == "task.node" && !has("node")
        || op == "employee.show" && !has("employee")
        || (matches!(
            op.as_str(),
            "project.show" | "project.tree" | "project.sources" | "project.knowledge"
        ) || has("query"))
            && !has("project")
        || op == "project.sources" && !has("query")
        || op == "task.usage"
            && (has("limit") || has("cursor"))
            && map.get("full") != Some(&Value::Bool(true))
        || has("node") && op != "task.node"
        || has("file") && op != "task.diff"
        || op == "task.changes" && !has("sinceRevision")
        || op == "task.wait"
            && has("sinceRevision")
            && (has("after") || map.get("until").is_some_and(|target| target != "changed"))
        || matches!(op.as_str(), "task.reply" | "task.report-apply") && !has("message")
        || matches!(op.as_str(), "task.preview" | "task.submit") && (has("text") == has("draft"))
        || matches!(
            op.as_str(),
            "task.goal-draft"
                | "task.draft"
                | "task.discuss"
                | "task.chat"
                | "task.reply"
                | "task.comment"
        ) && !has("text")
    {
        return Err(Error::usage());
    }
    if writes(&op) && op != "task.preview" {
        let dry = map.get("dryRun") == Some(&Value::Bool(true));
        let confirmed = map.get("confirm") == Some(&Value::Bool(true));
        if !dry && (!confirmed || !has("requestId")) {
            return Err(Error::new(
                "invalid_arguments",
                text(
                    "실행하려면 --request-id와 --confirm이 필요합니다. 미리 확인하려면 --dry-run을 사용하세요.",
                    "Use --request-id and --confirm to execute, or --dry-run to preview.",
                ),
            ));
        }
        if dry && confirmed {
            return Err(Error::usage());
        }
        if !dry && has("task") && !has("revision") {
            return Err(Error::new(
                "invalid_arguments",
                text(
                    "task brief로 최신 상태를 확인한 뒤 --revision을 함께 지정하세요.",
                    "Check task brief for the current revision and supply --revision.",
                ),
            ));
        }
    }
    let default_timeout = match op.as_str() {
        "task.wait" | "task.watch" | "ci.wait" => 60,
        _ if writes(&op) => 180,
        _ => 30,
    };
    let seconds = map
        .remove("timeout")
        .and_then(|n| n.as_u64())
        .unwrap_or(default_timeout);
    Ok(Command {
        op,
        args,
        timeout: Duration::from_secs(seconds),
    })
}

fn help(path: &[String]) -> Result<Value> {
    let prefix = path.join(".");
    let mut supported = operations();
    supported.extend(["version", "app.start", "mcp.serve"].map(String::from));
    let found: Vec<_> = supported
        .iter()
        .filter(|op| prefix.is_empty() || **op == prefix || op.starts_with(&(prefix.clone() + ".")))
        .collect();
    if found.is_empty() {
        return Err(Error::usage());
    }
    let mut data = json!({
        "cli":VERSION,"api":API,
        "usage":"omdc-cli <group> <action> [task] [--project NAME] [--json]",
        "commands":found.iter().map(|op|op.replace('.', " ")).collect::<Vec<_>>(),
        "options":format!("--help --json --compact --no-color | --stdin (UTF-8) | --fields status,qa | --timeout <{}> | --limit --cursor --max-bytes",text("초","seconds")),
        "example":"omdc-cli task brief 1 --project Demo --json",
        "schema":"omdc-cli schema task brief --json",
        "write":text("--dry-run 또는 --request-id <id> --confirm · 기존 업무는 --revision <버전> 필요 · 같은 요청은 같은 ID로 확인하세요.","Use --dry-run or --request-id <id> --confirm. Include --revision <version> for an existing task. Reuse the same ID to check a request."),
        "language":text("도움말과 오류는 OMDC_LANGUAGE=ko|en, AI 답변은 OMDC_AI_LANGUAGE=display|auto|ko|en 환경 변수로 설정합니다.","Set OMDC_LANGUAGE=ko|en for help and errors. Set OMDC_AI_LANGUAGE=display|auto|ko|en for AI responses.")
    });
    if found.len() == 1 && operations().contains(&prefix) {
        data["arguments"] = properties(&keys(&prefix));
        data["flags"] = json!(
            keys(&prefix)
                .split_whitespace()
                .map(|k| match k {
                    "requestId" => "--request-id".to_owned(),
                    "dryRun" => "--dry-run".to_owned(),
                    "sinceRevision" => "--since-revision".to_owned(),
                    "maxBytes" => "--max-bytes".to_owned(),
                    _ => format!("--{k}"),
                })
                .collect::<Vec<_>>()
        );
        data["response"] = json!({"success":["ok","data"],"failure":["ok","error.code","error.message"],"stream":prefix=="task.watch"});
        data["mode"] = json!(if writes(&prefix) && prefix != "task.preview" {
            "write"
        } else {
            "read"
        });
        if prefix == "task.record" {
            data["example"] = json!(
                "omdc-cli task record --project Demo --domain Product --channel Review --title Summary --text Request --report Results --dry-run --json"
            );
            data["options"] = json!(text(
                "AI 실행 없이 대표 검토를 요청합니다. --report에 외부 결과를 쓰고 --details로 선택 자료를 JSON으로 추가하세요. UTF-8 표준 입력은 --report-stdin 또는 --details-stdin 중 하나에 쓸 수 있습니다.",
                "Record external work for owner review without AI. Supply --report and optional --details JSON. Use UTF-8 stdin for either --report-stdin or --details-stdin."
            ));
        }
        if prefix == "task.external" {
            data["example"] = json!(
                "omdc-cli task external 1 --project Demo --fields summary,risks,checks --json"
            );
            data["options"] = json!(text(
                "제출자가 작성한 요약과 위험을 확인합니다. --fields로 changes, commits, files, checks, metrics, original, next, counts 등을 선택하세요. OMDC의 검증 결과는 task tests에서 확인하세요.",
                "Read the author's summary and risks. Select changes, commits, files, checks, metrics, original, next or counts with --fields. See task tests for OMDC checks."
            ));
        }
    }
    Ok(data)
}

fn position(op: &str, i: usize) -> Result<&'static str> {
    match (op, i) {
        (
            "project.show" | "project.tree" | "project.knowledge" | "project.sources"
            | "domain.list" | "channel.list" | "github.status",
            0,
        ) => Ok("project"),
        ("employee.show", 0) => Ok("employee"),
        ("task.preview" | "task.discuss" | "task.draft" | "task.submit" | "task.record", 0) => {
            Ok("text")
        }
        ("task.node", 1) => Ok("node"),
        ("task.chat" | "task.reply" | "task.comment" | "task.followup" | "task.goal-draft", 1) => {
            Ok("text")
        }
        (_, 0) if op.starts_with("task.") || op.starts_with("ci.") || op == "github.preview" => {
            Ok("task")
        }
        _ => Err(Error::usage()),
    }
}

pub(super) fn parse(
    tokens: Vec<String>,
    stdin: &mut impl Read,
    interactive: bool,
) -> Result<Command> {
    let mut args = json!({});
    let mut words = Vec::new();
    let mut request_help = false;
    let mut it = tokens.into_iter().peekable();
    let mut stdin_key = None;
    while let Some(token) = it.next() {
        match token.as_str() {
            "--help" | "-h" | "--schema" => {
                request_help = true;
                continue;
            }
            "--version" | "-V" => {
                words.push("version".to_string());
                continue;
            }
            "--no-color" | "--json" | "--compact" => continue,
            _ => {}
        }
        let Some(flag) = token.strip_prefix("--") else {
            words.push(token);
            continue;
        };
        let (name, inline) = flag
            .split_once('=')
            .map_or((flag, None), |(k, v)| (k, Some(v)));
        let key = cli_key(name);
        if args.get(key).is_some() {
            return Err(Error::usage());
        }
        let bool_flag = matches!(
            name,
            "full" | "dry-run" | "confirm" | "stdin" | "report-stdin" | "details-stdin"
        ) || name == "draft"
            && inline.is_none()
            && it.peek().is_none_or(|v| v.starts_with("--"));
        if bool_flag {
            if inline.is_some() {
                return Err(Error::usage());
            }
            if matches!(name, "stdin" | "report-stdin" | "details-stdin")
                && stdin_key.replace(key.to_owned()).is_some()
            {
                return Err(Error::usage());
            }
            args[key] = json!(true);
        } else {
            let s = inline
                .map(str::to_owned)
                .or_else(|| it.next().filter(|v| !v.starts_with("--")))
                .ok_or_else(Error::usage)?;
            args[key] = parse_value(key, &s)?;
        }
    }
    if matches!(words.first().map(String::as_str), Some("schema" | "help")) {
        words.remove(0);
        request_help = true;
    }
    let timeout = Duration::from_secs(0);
    let count = if matches!(
        words.first().map(String::as_str),
        Some(
            "task"
                | "employee"
                | "domain"
                | "channel"
                | "project"
                | "github"
                | "ci"
                | "app"
                | "mcp"
                | "auth"
                | "config"
        )
    ) {
        2
    } else {
        1
    };
    if words.len() < count || request_help {
        return Ok(Command {
            op: "help".into(),
            args: help(&words[..words.len().min(count)])?,
            timeout,
        });
    }
    let op = words[..count].join(".");
    // "task followup" is draft-only by design. Accept the explicit flag as
    // a reminder, never as an instruction to schedule another run.
    if op == "task.followup" && args["draft"] == true {
        args.as_object_mut()
            .ok_or_else(Error::usage)?
            .remove("draft");
    }
    for (i, s) in words[count..].iter().enumerate() {
        let key = position(&op, i)?;
        if args.get(key).is_some() {
            return Err(Error::usage());
        }
        args[key] = parse_value(key, s)?;
    }
    if matches!(op.as_str(), "version" | "app.start") && args == json!({}) {
        return Ok(Command { op, args, timeout });
    }
    if let Some(stdin_key) = stdin_key {
        if stdin_key != "text" && op != "task.record" {
            return Err(Error::usage());
        }
        if interactive || (!writes(&op) && op != "task.goal-draft") {
            return Err(Error::new(
                "invalid_arguments",
                text(
                    "--stdin에는 UTF-8 텍스트를 파이프로 전달하세요.",
                    "Pipe UTF-8 text to --stdin.",
                ),
            ));
        }
        let mut text = String::new();
        stdin
            .take(MAX_TEXT as u64 + 1)
            .read_to_string(&mut text)
            .map_err(|_| Error::usage())?;
        if text.len() > MAX_TEXT {
            return Err(Error::usage());
        }
        args[&stdin_key] = parse_value(
            &stdin_key,
            text.trim_start_matches('\u{feff}')
                .trim_end_matches(['\r', '\n']),
        )?;
    }
    validate(op, args)
}

struct Tool {
    name: &'static str,
    description: &'static str,
    actions: &'static [&'static str],
    keys: String,
    required: &'static [&'static str],
    read_only: bool,
}

fn catalog() -> [Tool; 6] {
    [
        Tool {
            name: "omdc_status",
            description: description(
                "연결 상태와 권한, 사용 가능 기능을 확인합니다. 프로젝트와 필드를 선택하세요.",
                "Status, access and capabilities. Scope by project and select fields.",
            ),
            actions: SYSTEM,
            keys: "project fields maxBytes timeout".into(),
            required: &[],
            read_only: true,
        },
        Tool {
            name: "omdc_workspace",
            description: description(
                "프로젝트, 직원, 공유 메모와 과거 파일을 조회합니다. sources에는 query가 필요합니다.",
                "Projects, staff, shared notes and past files (sources needs query).",
            ),
            actions: WORKSPACE,
            keys: format!("{COMMON} domain employee query"),
            required: &["action"],
            read_only: true,
        },
        Tool {
            name: "omdc_task_list",
            description: description(
                "project와 query로 제목과 보고서를 검색합니다.",
                "Search titles and reports with project + query.",
            ),
            actions: &[],
            keys: format!("{COMMON} domain channel status query"),
            required: &[],
            read_only: true,
        },
        Tool {
            name: "omdc_task_read",
            description: description(
                "brief로 시작하세요. external은 제출자의 자료입니다. fields로 checks, risks 등을 선택하세요. usage는 호출 수, impact는 파일 목록입니다. goal-draft는 목표와 기준 1~6줄을 저장 없이 검토합니다.",
                "Brief first. external reads author claims by fields such as checks or risks. usage counts calls, impact lists files. goal-draft checks goal + 1–6 lines without saving.",
            ),
            actions: READ,
            keys: format!("{COMMON} {READ_ARGS} text budget"),
            required: &["task", "action"],
            read_only: true,
        },
        Tool {
            name: "omdc_task_wait",
            description: description(
                "상태 필드를 선택하세요. 업무 sinceRevision에는 댓글도 포함됩니다. 시간 초과로 업무가 취소되지는 않습니다.",
                "Select state fields. Task sinceRevision includes comments. Timeout never cancels work.",
            ),
            actions: &["task", "ci"],
            keys: format!("{WAIT_ARGS} sinceRevision"),
            required: &["task"],
            read_only: true,
        },
        Tool {
            name: "omdc_task_write",
            description: description(
                "외부 완료 건은 record에 domain, channel, title, text, report를 넣어 AI 실행 없이 등록하세요. 그 외에는 AI 사용료가 발생할 수 있습니다. preview 또는 dryRun 후 동의, confirm, 동일 requestId와 기존 업무 revision이 필요합니다. Git 승인은 불가합니다.",
                "Use record with domain, channel, title, text and report for completed external work without AI. Other actions may cost. Preview or dryRun first. Require consent, confirm, stable requestId and existing task revision. No git approvals.",
            ),
            actions: WRITE,
            keys: format!("{WRITE_ARGS} report details"),
            required: &["action", "project"],
            read_only: false,
        },
    ]
}

pub(super) fn tools() -> Vec<Value> {
    catalog().into_iter().map(|t|{
        let mut props=properties(&t.keys);
        if !t.actions.is_empty(){props["action"]=json!({"type":"string","enum":t.actions});}
        json!({
            "name":t.name,"description":t.description,
            "inputSchema":{"type":"object","properties":props,"required":t.required,"additionalProperties":false},
            "annotations":{"readOnlyHint":t.read_only,"destructiveHint":!t.read_only,"openWorldHint":!t.read_only}
        })
    }).collect()
}

pub(super) fn tool_call(params: &Value) -> Result<Command> {
    let t = catalog()
        .into_iter()
        .find(|t| params["name"] == t.name)
        .ok_or_else(Error::usage)?;
    let mut values = params
        .get("arguments")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let args = values.as_object_mut().ok_or_else(Error::usage)?;
    if t.required.iter().any(|k| !args.contains_key(*k))
        || args
            .keys()
            .any(|k| k != "action" && !t.keys.split_whitespace().any(|key| key == k))
    {
        return Err(Error::usage());
    }
    let action = args.remove("action");
    let a = match action.as_ref() {
        Some(Value::String(s)) if t.actions.contains(&s.as_str()) => s.as_str(),
        None => t.actions.first().copied().unwrap_or_default(),
        _ => return Err(Error::usage()),
    };
    let op = match t.name {
        "omdc_status" | "omdc_workspace" => a.into(),
        "omdc_task_list" => "task.list".into(),
        "omdc_task_wait" => format!("{a}.wait"),
        "omdc_task_read" if a.contains('.') => a.to_owned(),
        _ => format!("task.{a}"),
    };
    validate(op, values)
}
