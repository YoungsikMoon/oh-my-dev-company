//! Deliberately narrow HTTP client for a fixed loopback endpoint. No proxy,
//! redirects, cookies, arbitrary paths or user-selected hosts.
use super::{
    API, Command, Error, Result,
    language::{Preferences, text},
};
use serde_json::{Value, json};
use std::{env, net::Ipv4Addr, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::timeout,
};

const PORT: u16 = 3426;
const MAX_RESPONSE: usize = 2 * 1024 * 1024;

pub(super) struct Endpoint {
    port: u16,
    demo_token: Option<String>,
}

fn valid_token(token: &str) -> bool {
    (1..=1024).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._~+/=".contains(&b))
}

fn decode(bytes: &[u8]) -> Result<Value> {
    let i = bytes
        .windows(4)
        .position(|s| s == b"\r\n\r\n")
        .ok_or_else(Error::response)?;
    if i > 16 * 1024 {
        return Err(Error::response());
    }
    let mut headers = std::str::from_utf8(&bytes[..i])
        .map_err(|_| Error::response())?
        .split("\r\n");
    let status = headers
        .next()
        .and_then(|line| line.strip_prefix("HTTP/1.1 "))
        .and_then(|s| s.split_ascii_whitespace().next())
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(Error::response)?;
    let mut length = None;
    let mut json = false;
    for line in headers {
        let (k, v) = line.split_once(':').ok_or_else(Error::response)?;
        match k.to_ascii_lowercase().as_str() {
            "content-length" if length.is_none() => {
                length = Some(v.trim().parse::<usize>().map_err(|_| Error::response())?)
            }
            "transfer-encoding" | "content-length" => return Err(Error::response()),
            "content-type" => {
                json = v
                    .split(';')
                    .next()
                    .is_some_and(|t| t.trim().eq_ignore_ascii_case("application/json"))
            }
            _ => {}
        }
    }
    let body = &bytes[(i + 4)..];
    if !json || length != Some(body.len()) || !(status == 200 || (400..600).contains(&status)) {
        return Err(Error::response());
    }
    let mut response: Value = serde_json::from_slice(body).map_err(|_| Error::response())?;
    match response["ok"].as_bool() {
        Some(true) if status == 200 && response.get("data").is_some() => {
            Ok(response["data"].take())
        }
        Some(false) => {
            let e = &response["error"];
            let code = e["code"]
                .as_str()
                .filter(|s| {
                    s.len() <= 80
                        && s.bytes()
                            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
                })
                .ok_or_else(Error::response)?;
            let message = e["message"]
                .as_str()
                .filter(|s| s.len() <= 4096)
                .ok_or_else(Error::response)?;
            Err(Error::new(code, message))
        }
        _ => Err(Error::response()),
    }
}

impl Endpoint {
    pub(super) fn new(port: Option<&str>, token: Option<&str>) -> Result<Self> {
        let invalid = || {
            Error::new(
                "invalid_arguments",
                text(
                    "데모 연결에는 별도 포트와 임시 인증값을 함께 지정하세요.",
                    "For a demo connection, specify both a dedicated port and a temporary token.",
                ),
            )
        };
        match (port, token) {
            (None, None) => Ok(Self {
                port: PORT,
                demo_token: None,
            }),
            (Some(p), Some(t)) if valid_token(t) => {
                let port = p
                    .parse::<u16>()
                    .ok()
                    .filter(|n| *n > 0 && *n != PORT)
                    .ok_or_else(invalid)?;
                Ok(Self {
                    port,
                    demo_token: Some(t.to_owned()),
                })
            }
            _ => Err(invalid()),
        }
    }
    pub(super) fn from_env() -> Result<Self> {
        let port = env::var_os("OMDC_AGENT_PORT");
        let token = env::var_os("OMDC_AGENT_TOKEN");
        if (port.is_some() || token.is_some()) && env::var_os("OMDC_QA_DIR").is_none() {
            return Err(Error::new(
                "invalid_arguments",
                text(
                    "임시 포트와 인증값은 격리된 데모에서만 사용하세요.",
                    "Use a temporary port and token only in an isolated demo.",
                ),
            ));
        }
        let p = port.as_ref().map(|v| v.to_str().unwrap_or(""));
        let t = token.as_ref().map(|v| v.to_str().unwrap_or(""));
        Self::new(p, t)
    }

    async fn connect(&self) -> Result<TcpStream> {
        let offline = || {
            Error::new(
                "offline",
                text(
                    "OMDC에 연결할 수 없습니다. 앱을 열거나 omdc-cli app start를 실행하세요.",
                    "Could not connect to OMDC. Open the app or run omdc-cli app start.",
                ),
            )
        };
        let stream = timeout(
            Duration::from_secs(4),
            TcpStream::connect((Ipv4Addr::LOCALHOST, self.port)),
        )
        .await
        .map_err(|_| offline())?
        .map_err(|_| offline())?;
        if self.demo_token.is_none() {
            #[cfg(windows)]
            let verified = super::peer::matches_app(
                self.port,
                stream.local_addr().map_err(|_| offline())?.port(),
            );
            #[cfg(not(windows))]
            let verified = false;
            if !verified {
                return Err(Error::new(
                    "wrong_instance",
                    text(
                        "같은 폴더의 OMDC 앱이 사용하는 연결인지 확인할 수 없습니다. 인증 정보는 보내지 않았습니다.",
                        "Could not verify the OMDC app in this folder owns the connection. No credentials were sent.",
                    ),
                ));
            }
        }
        Ok(stream)
    }

    pub(super) async fn call(&self, cmd: &Command, mcp: bool) -> Result<Value> {
        let mut stream = self.connect().await?;
        // Read the current credential afresh so an MCP process does not retain
        // revoked credentials. The demo branch never reads user credentials.
        let token = self
            .demo_token
            .clone()
            .or_else(oh_my_dev_company::agent_credential);
        let auth = match token.as_deref() {
            Some(t) if valid_token(t) => format!("Authorization: Bearer {t}\r\n"),
            Some(_) => {
                return Err(Error::new(
                    "unauthorized",
                    text(
                        "외부 AI 연동을 다시 연결하세요.",
                        "Reconnect external AI access.",
                    ),
                ));
            }
            None => String::new(),
        };
        let client = if mcp { "mcp" } else { "cli" };
        let body = json!({"op":cmd.op,"args":cmd.args}).to_string();
        if body.len() > 65536 {
            return Err(Error::new(
                "invalid_arguments",
                text(
                    "요청이 64 KiB를 넘습니다. 전달할 내용을 줄여 주세요.",
                    "The request exceeds 64 KiB. Send less content.",
                ),
            ));
        }
        let Preferences { display, response } = Preferences::read();
        let request = format!(
            "POST /api/v1/agent HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\nX-OMDC-API: {API}\r\nX-OMDC-Client: {client}\r\nX-OMDC-Language: {display}\r\nX-OMDC-AI-Language: {response}\r\n{auth}\r\n{body}",
            self.port,
            body.len()
        );
        let uncertain = || {
            Error::new(
                "response_lost",
                text(
                    "응답이 끊겼습니다. 현재 상태를 조회하고, 변경 요청은 같은 요청 ID로 확인하세요.",
                    "Response lost. Check the current status and verify changes with the same request ID.",
                ),
            )
        };
        stream
            .write_all(request.as_bytes())
            .await
            .map_err(|_| uncertain())?;
        let mut reply = Vec::new();
        stream
            .take(MAX_RESPONSE as u64 + 1)
            .read_to_end(&mut reply)
            .await
            .map_err(|_| uncertain())?;
        if reply.is_empty() {
            return Err(uncertain());
        }
        if reply.len() > MAX_RESPONSE {
            return Err(Error::response());
        }
        if let Some(t) = token
            && t.len() >= 16
            && reply.windows(t.len()).any(|s| s == t.as_bytes())
        {
            return Err(Error::response());
        }
        let mut data = decode(&reply)?;
        check_project_scope(cmd, &mut data)?;
        // Older API 1 servers accept task.list and silently ignore a query.
        // Never return an unfiltered inbox as if the search had matched it.
        if cmd.op == "task.list"
            && cmd.args.get("query").is_some()
            && data["scope"] != "visible_titles_and_reports"
        {
            return Err(Error::new(
                "incompatible",
                text(
                    "업무 검색을 지원하는 OMDC 데스크톱 앱이 필요합니다.",
                    "Use a version of OMDC desktop that supports task search.",
                ),
            ));
        }
        Ok(data)
    }
}

// Older API 1 servers ignore project selectors on these operations.
pub(super) fn check_project_scope(cmd: &Command, data: &mut Value) -> Result<()> {
    let system = super::commands::SYSTEM.contains(&cmd.op.as_str());
    if cmd.args.get("project").is_some() && (system || cmd.op == "project.list") {
        if !data["projectId"].is_string() {
            return Err(Error::new(
                "incompatible",
                text(
                    "프로젝트별 조회를 지원하는 OMDC 데스크톱 앱이 필요합니다.",
                    "Use a version of OMDC desktop that supports project-specific queries.",
                ),
            ));
        }
        if system
            && let Some(fields) = cmd.args["fields"].as_array()
            && !fields.iter().any(|key| key == "projectId")
            && let Some(map) = data.as_object_mut()
        {
            map.remove("projectId");
        }
    }
    Ok(())
}

pub(super) async fn start_app() -> Result<Value> {
    let endpoint = Endpoint::from_env()?;
    if endpoint.demo_token.is_some() {
        return Err(Error::usage());
    }
    match endpoint.connect().await {
        Ok(_) => return Ok(json!({"running":true,"started":false})),
        Err(e) if e.code == "offline" => {}
        Err(e) => return Err(e),
    }
    let failure = || {
        Error::new(
            "offline",
            text(
                "같은 폴더의 omdc.exe를 실행하고 다시 연결을 확인하세요.",
                "Run omdc.exe in this folder and check the connection again.",
            ),
        )
    };
    let app = env::current_exe()
        .map_err(|_| failure())?
        .with_file_name("omdc.exe");
    if !app.symlink_metadata().is_ok_and(|v| v.is_file()) {
        return Err(failure());
    }
    let mut child = std::process::Command::new(&app)
        .current_dir(app.parent().ok_or_else(failure)?)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|_| failure())?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
    loop {
        if child.try_wait().map_err(|_| failure())?.is_some() {
            return Err(failure());
        }
        if tokio::time::Instant::now() >= deadline {
            return Err(Error::timeout());
        }
        match endpoint.connect().await {
            Ok(_) => return Ok(json!({"running":true,"started":true})),
            Err(e) if e.code == "offline" => tokio::time::sleep(Duration::from_millis(250)).await,
            Err(e) => return Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn rejects_redirects_ambiguous_lengths_and_invalid_envelopes() {
        for r in [
            "HTTP/1.1 302 Found\r\nLocation: https://example.org\r\n\r\n",
            "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nContent-Length: 1\r\n\r\n",
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}",
        ] {
            assert!(super::decode(r.as_bytes()).is_err())
        }
    }
}
