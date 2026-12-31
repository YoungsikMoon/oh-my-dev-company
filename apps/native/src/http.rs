use crate::{
    Error, Result, bridge, commands,
    input::{self, MAX, fields, number, query, text},
    projects, queries,
    runtime::Office,
    updates,
};
use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, Method, StatusCode, Uri, header::*},
    response::{
        IntoResponse, Response,
        sse::{Event, KeepAlive, Sse},
    },
};
use serde_json::{Value, json};
use std::{convert::Infallible, sync::Arc, time::Duration};
use tokio::sync::broadcast::error::RecvError;

pub fn router(office: Arc<Office>) -> Router {
    Router::new().fallback(handle).with_state(office)
}
fn not_found() -> Error {
    Error::new(404, "대상을 찾을 수 없습니다.")
}
fn malformed() -> Error {
    Error::new(400, "요청 형식을 확인해 주세요.")
}
async fn handle(State(office): State<Arc<Office>>, req: Request) -> Response {
    let policy = crate::locale::Policy::from_headers(req.headers());
    let mut res = crate::locale::REQUEST
        .scope(policy, async move {
            dispatch(office, req)
                .await
                .unwrap_or_else(IntoResponse::into_response)
        })
        .await;
    let h = res.headers_mut();
    h.insert(X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
    h.insert(CACHE_CONTROL, "no-store".parse().unwrap());
    h.insert(CONTENT_SECURITY_POLICY,
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'".parse().unwrap());
    res
}

fn guard(office: &Office, headers: &HeaderMap, path: &str) -> Result<()> {
    let denied = || Error::new(403, "이 PC에서 실행한 대표실 주소로 접속해 주세요.");
    for name in [
        "host",
        "origin",
        "sec-fetch-site",
        "x-office-client",
        "x-omdc-desktop",
        "x-omdc-client",
        "x-omdc-api",
        "x-omdc-language",
        "x-omdc-language-probe",
        "x-omdc-ai-language",
        "authorization",
        "idempotency-key",
        "content-type",
    ] {
        if headers.get_all(name).iter().count() > 1 {
            return Err(denied());
        }
    }
    if headers.get(HOST).is_none_or(|h| h != office.host.as_str())
        || headers
            .get(ORIGIN)
            .is_some_and(|v| v != format!("http://{}", office.host).as_str())
        || headers
            .get("sec-fetch-site")
            .is_some_and(|v| v != "none" && v != "same-origin")
    {
        return Err(denied());
    }
    if path == "/api/v1/agent" {
        if headers.contains_key(ORIGIN)
            || headers.contains_key(COOKIE)
            || headers.contains_key("sec-fetch-site")
            || headers.contains_key("x-office-client")
        {
            return Err(denied());
        }
        return Ok(());
    }
    if path.starts_with("/api/v1/") {
        if path == "/api/v1/session"
            && office.desktop_key.as_ref().is_some_and(|key| {
                headers
                    .get("x-omdc-desktop")
                    .is_none_or(|h| h != key.as_str())
            })
        {
            return Err(denied());
        }
        if path != "/api/v1/events" && headers.get("x-office-client").is_none_or(|v| v != "board") {
            return Err(Error::new(403, "대표실에서 다시 시도해 주세요."));
        }
        if path != "/api/v1/session"
            && !headers
                .get(COOKIE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|s| s.split(';').any(|v| v.trim() == office.cookie))
        {
            return Err(Error::new(
                401,
                "연결이 만료됐습니다. 대표실에 다시 연결해 주세요.",
            ));
        }
    }
    Ok(())
}
async fn dispatch(office: Arc<Office>, req: Request) -> Result<Response> {
    let (parts, body) = req.into_parts();
    let path = parts.uri.path();
    guard(&office, &parts.headers, path)?;
    // Let a new visitor choose a language before the first session fixes the
    // demo's names and immutable task history. This grants no session cookie.
    if let Some(probe) = parts.headers.get("x-omdc-language-probe") {
        if path != "/api/v1/session" || parts.method != Method::GET || probe != "1" {
            return Err(malformed());
        }
        query(&parts.uri, &[])?;
        let legacy = !office.demo && office.sql(|db| crate::db::legacy_profile(db)).await?;
        return Ok(Json(json!({ "legacyProfile": legacy })).into_response());
    }
    if office.demo
        && ((path == "/api/v1/session" && parts.method == Method::GET)
            || (path == "/api/v1/agent" && parts.method == Method::POST))
    {
        office
            .demo_ready
            .get_or_try_init(|| async { office.sql(crate::db::seed_demo).await })
            .await?;
    }
    // A local readiness probe must not need or issue representative credentials.
    if path == "/health" && parts.method == Method::GET && parts.uri.query().is_none() {
        return Ok(Json(json!({
            "version":env!("CARGO_PKG_VERSION"),
            "demo":office.demo,
            "ready":office.board_loaded.load(std::sync::atomic::Ordering::Relaxed)
        }))
        .into_response());
    }
    if path == "/api/v1/agent" {
        if parts.method != Method::POST || parts.uri.query().is_some() {
            return Err(malformed());
        }
        return Ok(crate::agent::handle(office, &parts.headers, body).await);
    }
    let Some(api) = path.strip_prefix("/api/v1/") else {
        if parts.method != Method::GET {
            return Err(not_found());
        }
        return asset(office, path).await;
    };
    let route = api.split('/').collect::<Vec<_>>();
    for item in &route {
        if item.is_empty()
            || item.len() > 200
            || !item
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
        {
            return Err(not_found());
        }
    }
    if parts.method == Method::GET {
        return get(office, &route, &parts.uri, &parts.headers).await;
    }
    if parts.method != Method::POST {
        return Err(not_found());
    }
    if matches!(
        route.as_slice(),
        ["updates", "open"] | ["runs", _, "github", _] | ["projects", _, "github"]
    ) {
        // The caller cannot provide a URL. Require an explicit same-origin
        // browser action as well as the usual session and board headers.
        if !parts.headers.contains_key(ORIGIN) {
            return Err(Error::new(403, "대표실에서 다시 시도해 주세요."));
        }
        query(&parts.uri, &[])?;
    }
    if !parts
        .headers
        .get(CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|s| {
            s.split(';')
                .next()
                .unwrap_or("")
                .trim()
                .eq_ignore_ascii_case("application/json")
        })
    {
        return Err(Error::new(415, "요청 형식을 확인해 주세요."));
    }
    let size = if matches!(
        route.as_slice(),
        ["ai", "skill-run" | "skill-frames"]
            | ["posts", _, "director" | "chat-images"]
            | ["projects", _, "task-plan"]
    ) {
        3 * 1024 * 1024
    } else if matches!(route.as_slice(), ["external-posts"]) {
        128 * 1024
    } else if matches!(
        route.as_slice(),
        ["projects", _, "ai", ..] | ["projects", _, "domains"] | ["ai", ..]
    ) {
        256 * 1024
    } else {
        32768
    };
    let bytes = tokio::time::timeout(Duration::from_secs(15), to_bytes(body, size))
        .await
        .map_err(|_| Error::new(408, "요청 시간이 초과되었습니다."))?
        .map_err(|_| Error::new(413, "요청 크기를 확인해 주세요."))?;
    let data = serde_json::from_slice::<Value>(&bytes).map_err(|_| malformed())?;
    let key = parts
        .headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim();
    if route.first() != Some(&"folders")
        && (!(8..=128).contains(&key.len())
            || !key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
    {
        return Err(Error::new(422, "요청 번호가 올바르지 않습니다."));
    }
    if let ["projects", id, "task-plan"] = route.as_slice() {
        query(&parts.uri, &[])?;
        fields(
            &data,
            &[
                "purpose",
                "version",
                "projectVersion",
                "boardId",
                "domainId",
                "messages",
                "images",
                "shareImages",
                "files",
                "shareFiles",
            ],
        )?;
        if !matches!(data["purpose"].as_str(), Some("discuss" | "draft"))
            || !data["version"].is_u64()
            || !data["projectVersion"].is_u64()
            || data["messages"].as_array().is_none_or(Vec::is_empty)
        {
            return Err(Error::new(
                422,
                "기술이사에게 보낼 지시 내용을 확인해 주세요.",
            ));
        }
        let mut frames = bridge::task_plan(office, id, key, data)?;
        let stream = async_stream::stream! {
            while let Some(frame) = frames.recv().await {
                yield Ok::<_, Infallible>(format!("{frame}\n"));
            }
        };
        return Ok((
            [
                ("content-type", "application/x-ndjson; charset=utf-8"),
                ("x-accel-buffering", "no"),
            ],
            Body::from_stream(stream),
        )
            .into_response());
    }
    let knowledge_read =
        matches!(route.as_slice(), ["projects", _, "knowledge"]) && data["op"] == "read";
    let value = post(&office, &route, key.to_owned(), data).await?;
    let notice = match route.as_slice() {
        ["projects", _, "delete"] => Some(("project.deleted", value["projectId"].to_string())),
        ["ai", ..] | ["projects", _, "director-setting"] => {
            Some(("ai.changed", value["version"].to_string()))
        }
        _ => None,
    };
    if !knowledge_read
        && !matches!(
            route.as_slice(),
            [
                "projects",
                _,
                "source-preview"
                    | "check-environment"
                    | "choose-source"
                    | "domain-assist"
                    | "drafts"
            ] | ["posts", _, "director" | "delete"]
                | ["updates", "open"]
                | [
                    "ai",
                    "login"
                        | "logout"
                        | "skill-run"
                        | "skill-export"
                        | "skill-local"
                        | "skill-frames"
                ]
        )
    {
        let _ = office.changes.send(notice);
    }
    let code = if matches!(
        route.as_slice(),
        ["posts"] | ["external-posts"] | ["projects"] | ["posts", _, "comments" | "follow-ups"]
    ) {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((code, Json(value)).into_response())
}

async fn asset(office: Arc<Office>, path: &str) -> Result<Response> {
    let dist = office.root.join("dist");
    let (file, kind) = match path
        .trim_start_matches('/')
        .split('/')
        .collect::<Vec<_>>()
        .as_slice()
    {
        [""] | ["board"] | ["runs", _] => (dist.join("index.html"), "text/html; charset=utf-8"),
        ["assets", name]
            if name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_')) =>
        {
            let kind = match name.rsplit_once('.').map(|p| p.1) {
                Some("js") => "text/javascript",
                Some("css") => "text/css",
                Some("svg") => "image/svg+xml",
                Some("woff2") => "font/woff2",
                _ => return Err(not_found()),
            };
            (dist.join("assets").join(name), kind)
        }
        _ => return Err(not_found()),
    };
    let data = tokio::task::spawn_blocking(move || {
        if !file.symlink_metadata().is_ok_and(|m| m.is_file()) {
            return Err(not_found());
        }
        std::fs::read(file).map_err(|_| not_found())
    })
    .await
    .map_err(|_| Error::internal())??;
    Ok(([(CONTENT_TYPE, kind)], data).into_response())
}

async fn get(office: Arc<Office>, route: &[&str], uri: &Uri, h: &HeaderMap) -> Result<Response> {
    let result = match route {
        ["session"] => {
            let (cursor, legacy) = office
                .sql(|db| Ok((queries::cursor(db)?, crate::db::legacy_profile(db)?)))
                .await?;
            let cookie = format!("{}; HttpOnly; SameSite=Strict; Path=/api/v1", office.cookie);
            return Ok((
                [(SET_COOKIE, cookie)],
                Json(json!({
                    "cursor":cursor, "version":env!("CARGO_PKG_VERSION"), "synthetic":office.demo, "readOnlyCodex":true,
                    "demo":office.demo, "liveDevelopment":!office.demo, "updates":true,
                    "legacyProfile":!office.demo && legacy
                })),
            )
                .into_response());
        }
        ["updates"] => {
            query(uri, &[])?;
            updates::latest().await
        }
        ["events"] => {
            let after = if let Some(last) = h.get("last-event-id") {
                number(
                    &Value::from(last.to_str().map_err(|_| malformed())?),
                    0,
                    MAX,
                )?
            } else {
                query(uri, &["after"])?["after"].as_i64().unwrap_or(0)
            };
            return events(office, after).await;
        }
        ["projects"] => office.sql(|db| projects::list(db)).await?,
        ["owner", "quality"] => {
            let q = query(uri, &["projectId"])?;
            office.sql(move |db| crate::owner::quality(db, &q)).await?
        }
        ["owner"] => {
            let q = query(uri, &["projectId", "section", "offset", "limit"])?;
            office.sql(move |db| crate::owner::page(db, &q)).await?
        }
        ["agent-settings"] => crate::agent::settings(&office, None).await?,
        ["ai"] => office.sql(|db| queries::global_ai(db)).await?,
        ["ai", "diagnostics"] => {
            query(uri, &[])?;
            if office.demo {
                json!({"state":"demo"})
            } else {
                bridge::request(&office, "codex-diagnostics", "", "", &json!({})).await?
            }
        }
        ["projects", id, "ai"] => {
            let id = id.to_string();
            office.sql(move |db| queries::ai(db, &id)).await?
        }
        ["posts"] => {
            let q = query(
                uri,
                &[
                    "projectId",
                    "domainId",
                    "boardId",
                    "status",
                    "assignee",
                    "sort",
                    "q",
                    "offset",
                    "limit",
                ],
            )?;
            let data = office.sql(move |db| queries::list(db, &q)).await?;
            office
                .board_loaded
                .store(true, std::sync::atomic::Ordering::Relaxed);
            data
        }
        ["posts", id] => {
            let q = query(uri, &["projectId", "domainId", "boardId"])?;
            let id = id.to_string();
            office.sql(move |db| queries::detail(db, &id, &q)).await?
        }
        [
            "posts",
            id,
            "comments",
            comment,
            kind @ ("images" | "files"),
        ] => {
            query(uri, &[])?;
            let ids = [id.to_string(), comment.to_string()];
            let files = *kind == "files";
            office
                .sql(move |db| queries::comment_attachments(db, ids, files))
                .await?
        }
        ["projects", id, "github"] => {
            query(uri, &[])?;
            crate::github::settings(&office, id).await?
        }
        ["runs", id, "github"] => {
            query(uri, &[])?;
            crate::github::get(&office, id).await?
        }
        ["runs", id, "delivery"] => {
            query(uri, &[])?;
            bridge::request(&office, "delivery", id, "", &json!({})).await?
        }
        ["runs", id, "browser-evidence"] => {
            let q = query(uri, &["summary"])?;
            bridge::request(&office, "browser-evidence", id, "", &q).await?
        }
        ["runs", id, "source"] => {
            let q = query(uri, &["path", "line"])?;
            bridge::request(&office, "run-source", id, "", &q).await?
        }
        ["runs", id] | ["runs", id, "events"] => {
            let history = route.len() == 3;
            let q = query(
                uri,
                &[
                    "projectId",
                    "domainId",
                    "boardId",
                    "postId",
                    if history { "after" } else { "at" },
                ],
            )?;
            let after = q["after"].as_i64().unwrap_or(0);
            let id = id.to_string();
            let mut run = office.sql(move |db| queries::run(db, &id, &q)).await?;
            if history {
                let mut events = run["events"].take();
                events
                    .as_array_mut()
                    .ok_or_else(Error::internal)?
                    .retain(|e| e["seq"].as_i64().unwrap_or_default() > after);
                json!({"seq":run["seq"],"events":events})
            } else {
                run
            }
        }
        _ => return Err(not_found()),
    };
    Ok(Json(result).into_response())
}

pub(crate) async fn post(
    office: &Arc<Office>,
    route: &[&str],
    key: String,
    mut b: Value,
) -> Result<Value> {
    let id = route.get(1).copied().unwrap_or("").to_owned();
    match route {
        ["projects", _, "github"] => crate::github::save(office, id, b).await,
        ["agent-settings"] => crate::agent::settings(office, Some(b)).await,
        ["runs", _, "github", action] => crate::github::action(office, id, action, key, b).await,
        ["updates", "open"] => {
            fields(&b, &[])?;
            updates::open().await
        }
        ["folders", "choose"] | ["folders", "inspect"] => {
            if id == "inspect" {
                fields(&b, &["path"])?;
                b["path"] = text(&b["path"], 1024)?.into();
            } else {
                fields(&b, &[])?
            }
            bridge::request(office, &id, "", "", &b).await
        }
        ["projects"] => {
            let (k, input) = (key.clone(), b.clone());
            if let Some(value) = office
                .sql(move |db| projects::prior(db, &k, "create", None, &input))
                .await?
            {
                return Ok(value);
            }
            let path = projects::create_path(&b)?;
            let folder = bridge::request(office, "inspect", "", "", &json!({"path":path})).await?;
            office
                .sql(move |db| projects::configure(db, &key, "create", None, &b, Some(&folder)))
                .await
        }
        [
            "projects",
            _,
            action @ ("settings" | "boards" | "order" | "members" | "delete"),
        ] => {
            let action = action.to_string();
            office
                .sql(move |db| projects::configure(db, &key, &action, Some(&id), &b, None))
                .await
        }
        ["projects", _, "domains"] => bridge::request(office, "domains", &id, &key, &b).await,
        ["ai", "login" | "logout"] => {
            fields(&b, &["version"])?;
            bridge::request(office, &id, "", &key, &b).await
        }
        [
            "ai",
            "skill-run" | "skill-export" | "skill-local" | "skill-frames",
        ] => bridge::request(office, &id, "", &key, &b).await,
        ["ai"] | ["ai", "discover" | "connect" | "mcp"] => {
            bridge::request(office, route.get(1).unwrap_or(&"save"), "", &key, &b).await
        }
        ["projects", _, "choose-source"] => {
            fields(&b, &[])?;
            bridge::request(office, "choose-source", &id, &key, &b).await
        }
        ["projects", _, "drafts"] => {
            office
                .sql(move |db| crate::drafts::access(db, &id, &key, &b))
                .await
        }
        ["projects", _, "knowledge"] => bridge::request(office, "knowledge", &id, &key, &b).await,
        ["projects", _, "check-environment"] => {
            fields(&b, &[])?;
            bridge::request(office, "check-environment", &id, &key, &b).await
        }
        ["projects", _, "source-preview"] => {
            bridge::request(office, "source-preview", &id, &key, &b).await
        }
        ["projects", _, "domain-assist"] => {
            bridge::request(office, "domain-assist", &id, &key, &b).await
        }
        ["projects", _, "director-setting"] => {
            fields(&b, &["version", "enabled"])?;
            if !b["version"].is_u64() || !b["enabled"].is_boolean() {
                return Err(Error::new(422, "기술이사 대화 설정을 확인해 주세요."));
            }
            bridge::request(office, "director-setting", &id, &key, &b).await
        }
        ["projects", _, "ai"] | ["projects", _, "ai", "discover"] => {
            bridge::request(office, route.get(3).unwrap_or(&"save"), &id, &key, &b).await
        }
        ["external-posts"] => {
            office
                .sql(move |db| commands::record_external(db, &key, &b))
                .await
        }
        ["posts"] | ["posts", _, "follow-ups"] => {
            let follow = route.len() == 3;
            input::normalize(&mut b, follow, office.demo)?;
            if office.demo && !follow && b.get("goal").is_some() {
                return bridge::request(office, "create", "", &key, &b).await;
            }
            if !office.demo {
                if office
                    .live_failed
                    .load(std::sync::atomic::Ordering::Acquire)
                {
                    // Recorded requests still go through the worker's hash check.
                    let saved_key = key.clone();
                    let saved = office
                        .sql(move |db| {
                            Ok(db.query_row(
                                "SELECT EXISTS(SELECT 1 FROM commands WHERE key=?)",
                                [saved_key],
                                |row| row.get::<_, bool>(0),
                            )?)
                        })
                        .await?;
                    if !saved {
                        return Err(Error::new(
                            409,
                            "실행기가 중단되었습니다. 대표실을 다시 시작하고 기존 업무 상태를 확인해 주세요.",
                        ));
                    }
                }
                return bridge::request(
                    office,
                    if follow { "follow" } else { "create" },
                    &id,
                    &key,
                    &b,
                )
                .await;
            }
            office
                .sql(move |db| {
                    if follow {
                        commands::follow_up(db, &key, &id, &b)
                    } else {
                        commands::create(db, &key, &b)
                    }
                })
                .await
        }
        ["posts", _, "completion"] => {
            input::completion(&b)?;
            office
                .sql(move |db| commands::completion(db, &key, &id, &b))
                .await
        }
        ["posts", _, "delete"] => {
            input::delete_post(&b)?;
            // Finish cleanup and notify other windows even if this client disconnects.
            let office = office.clone();
            tokio::spawn(
                crate::locale::REQUEST.scope(crate::locale::current(), async move {
                    let result = bridge::request(&office, "delete-post", &id, &key, &b).await?;
                    let _ = office
                        .changes
                        .send(Some(("post.deleted", result["postId"].to_string())));
                    Ok(result)
                }),
            )
            .await
            .map_err(|_| Error::internal())?
        }
        ["posts", _, "chat-images"] => {
            fields(&b, &["images", "files"])?;
            bridge::request(office, "chat-images", &id, &key, &b).await
        }
        ["posts", _, "director-cancel"] => {
            fields(&b, &["commentId", "requestKey"])?;
            let comment = text(&b["commentId"], 200)?.to_owned();
            let request = text(&b["requestKey"], 128)?.to_owned();
            office
                .sql(move |db| commands::cancel_director(db, &key, &id, &comment, &request))
                .await
        }
        ["posts", _, "goal"] => bridge::request(office, "task-goal", &id, &key, &b).await,
        ["posts", _, "report-addenda"] => {
            fields(
                &b,
                &[
                    "runId",
                    "reportId",
                    "answerId",
                    "expectedVersion",
                    "expectedReportVersion",
                    "expectedLastCommentId",
                ],
            )?;
            bridge::request(office, "report-addenda", &id, &key, &b).await
        }
        ["posts", _, "director"] => {
            fields(
                &b,
                &[
                    "purpose",
                    "durable",
                    "shareCommentId",
                    "retryCommentId",
                    "text",
                    "parentId",
                    "version",
                    "projectVersion",
                    "expectedVersion",
                    "runId",
                    "lastCommentId",
                    "images",
                    "shareImages",
                    "files",
                    "shareFiles",
                ],
            )?;
            if !matches!(b["purpose"].as_str(), Some("chat" | "draft")) || !b["text"].is_string() {
                return Err(Error::new(422, "기술이사에게 보낼 요청을 확인해 주세요."));
            }
            bridge::request(office, "director", &id, &key, &b).await
        }
        ["posts", _, "comments"] => {
            fields(&b, &["body", "parentId", "chatImagesId"])?;
            if let Some(v) = b.get_mut("chatImagesId") {
                *v = text(v, 200)?.into();
            }
            b["body"] = text(&b["body"], 2000)?.into();
            if let Some(v) = b.get_mut("parentId") {
                *v = text(v, 200)?.into()
            }
            office
                .sql(move |db| commands::comment(db, &key, &id, &b))
                .await
        }
        ["reports", _, "read"] => {
            fields(&b, &[])?;
            office.sql(move |db| commands::read(db, &key, &id)).await
        }
        ["runs", _, "apply"] => {
            let approval = ["base", "commit", "tree", "reportId"];
            fields(&b, &["base", "commit", "tree", "reportId", "approvalScope"])?;
            if let Some(scope) = b.get("approvalScope") {
                text(scope, 64)?;
            }
            for name in approval {
                text(&b[name], 200)?;
            }
            bridge::request(office, "apply", &id, &key, &b).await
        }
        ["runs", _, "cancel"] => {
            fields(&b, &[])?;
            let run = id.clone();
            if office.sql(move |db| commands::is_live(db, &run)).await? {
                bridge::request(office, "cancel", &id, &key, &b).await
            } else {
                office.sql(move |db| commands::cancel(db, &key, &id)).await
            }
        }
        _ => Err(not_found()),
    }
}

async fn events(office: Arc<Office>, mut after: i64) -> Result<Response> {
    let mut changes = office.changes.subscribe();
    let mut done = office.done.clone();
    let cursor = office.sql(|db| queries::cursor(db)).await?;
    let stream = async_stream::stream! {
        yield Ok::<_,Infallible>(Event::default().retry(Duration::from_millis(1500)));
        if after>cursor{
            yield Ok(Event::default().event("reset").data("{}"));
            return
        }
        while !*done.borrow(){
            let Ok(rows)=office.sql(move|db|queries::changes(db,after)).await else {return};
            let more=rows.len()==200;
            for row in rows {
                let Some(id)=row["id"].as_i64() else{return};
                after=id;
                yield Ok(Event::default().id(id.to_string()).data(row.to_string()));
            }
            if more {continue}
            tokio::select!{
                _=done.changed()=>return,
                change=changes.recv()=>match change{
                    Ok(Some((kind,data)))=>yield Ok(Event::default().event(kind).data(data)),
                    Ok(None)=>{},
                    Err(RecvError::Lagged(_))=>{
                        yield Ok(Event::default().event("reset").data("{}"));
                        return
                    }
                    Err(RecvError::Closed)=>return,
                },
                // The local Codex worker also commits durable events.
                _=tokio::time::sleep(Duration::from_millis(1300))=>{}
            }
        }
    };
    Ok((
        [("x-accel-buffering", "no")],
        Sse::new(stream).keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(12))
                .text("ping"),
        ),
    )
        .into_response())
}

#[cfg(test)]
#[tokio::test]
async fn language_probe_preserves_the_uninitialized_demo_and_desktop_gate() -> Result<()> {
    let (_stop, done) = tokio::sync::watch::channel(false);
    let mut office = crate::runtime::test_office(
        Default::default(),
        Default::default(),
        crate::db::open_personal(std::path::Path::new(":memory:"))?,
        true,
        done,
    );
    let state = Arc::get_mut(&mut office).unwrap();
    state.demo_ready = tokio::sync::OnceCell::new();
    state.desktop_key = Some("fixture".to_owned());
    let probe = || {
        Request::get("/api/v1/session")
            .header(HOST, "127.0.0.1:3426")
            .header("x-office-client", "board")
            .header("x-omdc-language-probe", "1")
    };
    let denied = probe().body(Body::empty()).unwrap();
    assert_eq!(
        dispatch(office.clone(), denied).await.unwrap_err().status,
        403
    );
    let request = probe()
        .header("x-omdc-desktop", "fixture")
        .body(Body::empty())
        .unwrap();
    let response = dispatch(office.clone(), request).await?;
    assert!(!response.headers().contains_key(SET_COOKIE));
    let value: Value = serde_json::from_slice(&to_bytes(response.into_body(), 200).await.unwrap())?;
    assert_eq!(value, json!({ "legacyProfile": false }));
    assert!(office.demo_ready.get().is_none());
    assert_eq!(office.sql(|db| projects::list(db)).await?, json!([]));
    Ok(())
}

#[cfg(test)]
#[tokio::test]
async fn desktop_session_is_separate_from_readiness_and_agent_access() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("fixture.sqlite");
    let db = crate::db::open(&path, true)?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let mut office = crate::runtime::test_office(temp.path().to_owned(), path, db, true, done);
    Arc::get_mut(&mut office).unwrap().desktop_key = Some("fixture".to_owned());
    let req = |path: &str| {
        Request::get(path)
            .header(HOST, "127.0.0.1:3426")
            .header("x-office-client", "board")
    };
    for name in ["", "fake"] {
        let r = req("/api/v1/session")
            .header("x-omdc-desktop", name)
            .body(Body::empty())
            .unwrap();
        assert_eq!(dispatch(office.clone(), r).await.unwrap_err().status, 403);
    }
    let session = dispatch(
        office.clone(),
        req("/api/v1/session")
            .header("x-omdc-desktop", "fixture")
            .body(Body::empty())
            .unwrap(),
    )
    .await?;
    assert!(session.headers().contains_key(SET_COOKIE));
    let with_cookie = |path: &str| {
        req(path)
            .header(COOKIE, "office=fixture")
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(
        dispatch(office.clone(), with_cookie("/api/v1/agent"))
            .await
            .unwrap_err()
            .status,
        403
    );
    for (path, status) in [
        ("/api/v1/runs/example/browser-evidence?summary=1", 403),
        ("/api/v1/runs/example/browser-evidence?path=other", 422),
    ] {
        assert_eq!(
            dispatch(office.clone(), with_cookie(path))
                .await
                .unwrap_err()
                .status,
            status
        );
    }
    for ready in [false, true] {
        if ready {
            assert!(
                dispatch(office.clone(), with_cookie("/api/v1/posts"))
                    .await?
                    .status()
                    .is_success()
            );
        }
        let result = dispatch(office.clone(), req("/health").body(Body::empty()).unwrap()).await?;
        assert!(!result.headers().contains_key(SET_COOKIE));
        let value: Value =
            serde_json::from_slice(&to_bytes(result.into_body(), 200).await.unwrap())?;
        assert_eq!(
            value,
            json!({"version":env!("CARGO_PKG_VERSION"),"demo":true,"ready":ready})
        );
    }
    Ok(())
}

#[cfg(test)]
#[tokio::test]
async fn task_plan_checks_session_scope_and_limits_before_starting() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let mut office = crate::runtime::test_office(
        temp.path().to_owned(),
        temp.path().join("unused.sqlite"),
        rusqlite::Connection::open_in_memory()?,
        true,
        done,
    );
    let post = |path: &str, data: Value| {
        Request::post(path)
            .header(HOST, "127.0.0.1:3426")
            .header(COOKIE, "office=fixture")
            .header(ORIGIN, "http://127.0.0.1:3426")
            .header("x-office-client", "board")
            .header("idempotency-key", "plan-check")
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(data.to_string()))
            .unwrap()
    };
    let path = "/api/v1/projects/project/task-plan";
    let data = json!({"purpose":"discuss", "version":1, "projectVersion":1,
        "messages":[{"role":"user","text":"확인해 주세요."}]});
    let mut anonymous = post(path, data.clone());
    anonymous.headers_mut().remove(COOKIE);
    let mut cross = post(path, data.clone());
    cross
        .headers_mut()
        .insert(ORIGIN, "https://example.org".parse().unwrap());
    let mut unkeyed = post(path, data.clone());
    unkeyed.headers_mut().remove("idempotency-key");
    let mut image = data.clone();
    image["images"] = json!(["x".repeat(50000)]);
    let mut document = data.clone();
    document["files"] = json!([{"name":"자료.md","text":"의논할 내용"}]);
    document["shareFiles"] = json!(true);
    for (request, code) in [
        (anonymous, 401),
        (cross, 403),
        (unkeyed, 422),
        (post(path, json!({"purpose":"run"})), 422),
        (post(&format!("{path}?other=1"), data.clone()), 422),
        (post(path, json!({"images":["x".repeat(3*1024*1024)]})), 413),
        (post(path, image), 403), // valid envelope, but demo mode forbids AI
        (post(path, document), 403),
    ] {
        assert_eq!(
            dispatch(office.clone(), request).await.unwrap_err().status,
            code
        );
    }
    Arc::get_mut(&mut office).unwrap().demo = false;
    // Holding the lock forces a safe worker conflict without starting Codex.
    let _guard = office.account.read().await;
    let res = handle(State(office.clone()), post(path, data)).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert_eq!(
        res.headers()[CONTENT_TYPE],
        "application/x-ndjson; charset=utf-8"
    );
    assert_eq!(res.headers()[CACHE_CONTROL], "no-store");
    let bytes = to_bytes(res.into_body(), 4096).await.unwrap();
    assert!(bytes.ends_with(b"\n"));
    assert_eq!(serde_json::from_slice::<Value>(&bytes)?["type"], "error");
    Ok(())
}

#[cfg(test)]
#[path = "director_tests.rs"]
mod director_tests;

#[cfg(test)]
#[tokio::test]
async fn planning_runs_the_real_worker_without_starting_a_job_or_sharing_data() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("office.sqlite");
    let db = crate::db::open(&path, true)?;
    let cursor = queries::cursor(&db)?;
    let profile = queries::ai(&db, "p-demo")?;
    assert_ne!(profile["project"]["directorEnabled"], true);
    let version: i64 = db.query_row("SELECT version FROM projects WHERE id='p-demo'", [], |r| {
        r.get(0)
    })?;
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .unwrap();
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = crate::runtime::test_office(root.to_owned(), path, db, false, done);
    let mut notices = office.changes.subscribe();
    let req = Request::post("/api/v1/projects/p-demo/task-plan")
        .header(HOST, &office.host)
        .header(COOKIE, &office.cookie)
        .header(ORIGIN, format!("http://{}", office.host))
        .header("x-office-client", "board")
        .header("idempotency-key", "plan-disabled")
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({
                "purpose":"discuss","version":profile["version"],"projectVersion":version,
                "messages":[{"role":"user","text":"주문 검색을 개선하고 싶어요."}]
            })
            .to_string(),
        ))
        .unwrap();
    let res = handle(State(office.clone()), req).await;
    assert_eq!(res.status(), StatusCode::OK);
    let data = to_bytes(res.into_body(), 4096).await.unwrap();
    let records = std::str::from_utf8(&data)
        .unwrap()
        .lines()
        .map(serde_json::from_str::<Value>)
        .collect::<serde_json::Result<Vec<_>>>()?;
    assert_eq!(records.len(), 2);
    assert_eq!(records[0]["type"], "status");
    assert_eq!(records[1]["type"], "error");
    assert!(records[1]["message"].as_str().unwrap().contains("기술이사"));
    assert!(notices.try_recv().is_err());
    assert_eq!(office.sql(|db| queries::cursor(db)).await?, cursor);
    Ok(())
}

#[cfg(test)]
#[tokio::test]
async fn updates_reject_untrusted_requests_before_opening_or_checking() -> Result<()> {
    use axum::body::Body;
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("office.sqlite");
    let db = crate::db::open(&path, true)?;
    let (_stop, done) = tokio::sync::watch::channel(false);
    let office = crate::runtime::test_office(temp.path().to_owned(), path, db, true, done);
    let same = format!("http://{}", office.host);
    let post = |url: &str, origin: Option<&str>, body: Value| {
        let mut req = Request::post(url)
            .header(HOST, &office.host)
            .header(COOKIE, &office.cookie)
            .header("x-office-client", "board")
            .header("idempotency-key", "update-check")
            .header(CONTENT_TYPE, "application/json");
        if let Some(origin) = origin {
            req = req.header(ORIGIN, origin)
        }
        req.body(Body::from(body.to_string())).unwrap()
    };
    let open = "/api/v1/updates/open";
    for (request, code) in [
        (post(open, None, json!({})), 403),
        (post(open, Some("https://example.org"), json!({})), 403),
        (
            post(open, Some(&same), json!({"url":"https://example.org"})),
            422,
        ),
        (
            post("/api/v1/updates/open?url=other", Some(&same), json!({})),
            422,
        ),
        (
            Request::get("/api/v1/updates")
                .header(HOST, &office.host)
                .header("x-office-client", "board")
                .body(Body::empty())
                .unwrap(),
            401,
        ),
        (
            Request::get("/api/v1/updates?repo=other")
                .header(HOST, &office.host)
                .header("x-office-client", "board")
                .header(COOKIE, &office.cookie)
                .body(Body::empty())
                .unwrap(),
            422,
        ),
    ] {
        assert_eq!(
            dispatch(office.clone(), request).await.unwrap_err().status,
            code
        );
    }
    Ok(())
}

#[cfg(test)]
#[tokio::test]
async fn delete_post_routes_demo_and_normal_through_the_same_worker() -> Result<()> {
    use axum::body::Body;
    use std::path::Path;

    for demo in [true, false] {
        // Exercise both routing modes with a disposable seeded DB, never the user's office.
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("office.sqlite");
        let db = crate::db::open(&path, true)?;
        let snapshot = queries::detail(&db, "b26", &json!({}))?;
        let cursor = queries::cursor(&db)?;
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .ancestors()
            .nth(2)
            .unwrap();
        let (stop, done) = tokio::sync::watch::channel(false);
        let office = crate::runtime::test_office(root.to_owned(), path, db, demo, done);
        let mut changes = office.changes.subscribe();
        let request = |number: Value| {
            let body = json!({
                "confirmNumber":number, "expectedVersion":snapshot["version"],
                "expectedRound":snapshot["round"],
                "expectedLastCommentId":snapshot["comments"].as_array().unwrap().last().unwrap()["id"]
            });
            Request::post("/api/v1/posts/b26/delete")
                .header(HOST, &office.host)
                .header(COOKIE, &office.cookie)
                .header("x-office-client", "board")
                .header("idempotency-key", "delete-sample")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from(body.to_string()))
                .unwrap()
        };
        let stale = dispatch(office.clone(), request(json!(999)))
            .await
            .unwrap_err();
        assert_eq!(stale.status, 409);
        assert!(changes.try_recv().is_err());
        for _ in 0..2 {
            let response = dispatch(office.clone(), request(snapshot["number"].clone())).await?;
            assert_eq!(response.status(), StatusCode::OK);
            let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
            assert_eq!(
                serde_json::from_slice::<Value>(&bytes)?,
                json!({"deleted":true,"postId":"b26","projectId":"p-demo","removedWorkspaces":0})
            );
            assert_eq!(
                changes.try_recv().unwrap(),
                Some(("post.deleted", json!("b26").to_string()))
            );
        }
        stop.send_replace(true);
        let closing = dispatch(office.clone(), request(snapshot["number"].clone()))
            .await
            .unwrap_err();
        assert_eq!(closing.status, 409);
        assert!(changes.try_recv().is_err());
        office
            .sql(move |db| {
                assert_eq!(
                    queries::detail(db, "b26", &json!({})).unwrap_err().status,
                    404
                );
                let notices = queries::changes(db, cursor)?;
                assert_eq!(notices.len(), 1);
                assert_eq!(notices[0]["kind"], "project.changed");
                Ok(())
            })
            .await?;
    }
    Ok(())
}
