//! Anonymous release metadata only. Neither the client nor GitHub supplies
//! a destination to the shell. Downloads and installation stay with the user.
use crate::{Error, Result};
use serde_json::{Value, json};
use std::time::{Duration, Instant};
use tokio::{sync::Mutex, task::spawn_blocking, time::timeout};

const RELEASES: &str = "https://github.com/YoungsikMoon/oh-my-dev-company/releases";
const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_BYTES: usize = 256 * 1024;
type Cache = Mutex<Option<(Instant, Value)>>;
static CACHE: Cache = Mutex::const_new(None);

// Match the release channels in packages/contracts/releases.ts. Stable builds
// sort after release candidates, and all numeric parts compare as numbers.
fn version(text: &str) -> Option<[u32; 5]> {
    fn number(part: &str) -> Option<u32> {
        if (part.starts_with('0') && part.len() > 1) || !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        part.parse().ok()
    }
    let (base, stage, sequence) = match text.split_once('-') {
        None => (text, 3, 0),
        Some((base, preview)) => {
            let (channel, n) = preview.split_once('.')?;
            let stage = match channel {
                "alpha" => 0,
                "beta" => 1,
                "rc" => 2,
                _ => return None,
            };
            (base, stage, number(n)?)
        }
    };
    let mut parts = base.split('.');
    let result = [
        number(parts.next()?)?,
        number(parts.next()?)?,
        number(parts.next()?)?,
        stage,
        sequence,
    ];
    parts.next().is_none().then_some(result)
}

fn check(body: &[u8], installed: &str) -> Option<Value> {
    if body.len() > MAX_BYTES {
        return None;
    }
    let release: Value = serde_json::from_slice(body).ok()?;
    let tag = release["tag_name"].as_str()?;
    let latest = tag.strip_prefix('v').unwrap_or(tag);
    let newer = version(latest)? > version(installed)?;
    if release["draft"] != false
        || release["prerelease"] != false
        || release["html_url"] != format!("{RELEASES}/tag/{tag}")
    {
        return None;
    }
    Some(json!({"status": if newer { "available" } else { "current" }, "latestVersion":latest}))
}

async fn cached(cache: &Cache, fetch: impl FnOnce() -> Option<Vec<u8>> + Send + 'static) -> Value {
    // One check for all windows. This mutex is independent of the app DB.
    let mut state = cache.lock().await;
    if let Some((until, value)) = &*state
        && Instant::now() < *until
    {
        return value.clone();
    }
    let fresh = timeout(TIMEOUT, spawn_blocking(fetch))
        .await
        .ok()
        .and_then(|job| job.ok())
        .flatten()
        .and_then(|body| check(&body, env!("CARGO_PKG_VERSION")));
    let ttl = Duration::from_secs(if fresh.is_some() { 15 * 60 } else { 15 });
    let result = fresh.unwrap_or_else(|| json!({"status":"unavailable"}));
    *state = Some((Instant::now() + ttl, result.clone()));
    result
}

pub(crate) async fn latest() -> Value {
    cached(&CACHE, platform::fetch).await
}

pub(crate) async fn open() -> Result<Value> {
    open_address(format!("{RELEASES}/latest")).await
}

pub(crate) async fn open_address(address: String) -> Result<Value> {
    if spawn_blocking(move || platform::open(&address))
        .await
        .unwrap_or(false)
    {
        Ok(json!({"opened":true}))
    } else {
        Err(Error::new(
            422,
            "기본 브라우저에서 GitHub 페이지를 열 수 없습니다.",
        ))
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn fetch() -> Option<Vec<u8>> {
        None
    }
    pub fn open(_address: &str) -> bool {
        false
    }
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{
        ffi::c_void,
        ptr::{null, null_mut},
    };
    use windows_sys::{
        Win32::{
            Networking::WinHttp::*,
            UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
        },
        core::w,
    };

    struct Handle(*mut c_void);
    impl Handle {
        fn new(ptr: *mut c_void) -> Option<Self> {
            if ptr.is_null() { None } else { Some(Self(ptr)) }
        }
    }
    impl Drop for Handle {
        fn drop(&mut self) {
            // SAFETY: each non-null synchronous handle has exactly one owner.
            unsafe {
                WinHttpCloseHandle(self.0);
            }
        }
    }

    pub fn fetch() -> Option<Vec<u8>> {
        let deadline = Instant::now() + TIMEOUT;
        // SAFETY: WinHTTP operates synchronously on this thread. All strings
        // are static UTF-16 literals, and all buffers live through their call.
        unsafe {
            let session = Handle::new(WinHttpOpen(
                w!("OhMyDevCompany"),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                null(),
                null(),
                0,
            ))?;
            if WinHttpSetTimeouts(session.0, 1500, 2000, 1500, 2500) == 0 {
                return None;
            }
            let connection = Handle::new(WinHttpConnect(session.0, w!("api.github.com"), 443, 0))?;
            let request = Handle::new(WinHttpOpenRequest(
                connection.0,
                w!("GET"),
                w!("/repos/YoungsikMoon/oh-my-dev-company/releases/latest"),
                null(),
                null(),
                null(),
                WINHTTP_FLAG_SECURE,
            ))?;
            let disabled = WINHTTP_DISABLE_AUTHENTICATION
                | WINHTTP_DISABLE_COOKIES
                | WINHTTP_DISABLE_REDIRECTS;
            if WinHttpSetOption(
                request.0,
                WINHTTP_OPTION_DISABLE_FEATURE,
                (&raw const disabled).cast(),
                size_of::<u32>() as u32,
            ) == 0
                || WinHttpSendRequest(request.0, null(), 0, null(), 0, 0, 0) == 0
                || WinHttpReceiveResponse(request.0, null_mut()) == 0
            {
                return None;
            }
            let mut status = 0u32;
            let mut len = size_of::<u32>() as u32;
            if WinHttpQueryHeaders(
                request.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                (&raw mut status).cast(),
                &mut len,
                null_mut(),
            ) == 0
                || status != 200
            {
                return None;
            }
            let mut buffer = [0u8; 8192];
            let mut body = Vec::new();
            while Instant::now() < deadline {
                let mut n = 0;
                if WinHttpReadData(
                    request.0,
                    buffer.as_mut_ptr().cast(),
                    buffer.len() as u32,
                    &mut n,
                ) == 0
                    || body.len() + n as usize > MAX_BYTES
                {
                    return None;
                }
                if n == 0 {
                    return Some(body);
                }
                body.extend_from_slice(&buffer[..n as usize]);
            }
            None
        }
    }

    pub fn open(address: &str) -> bool {
        let url: Vec<_> = address.encode_utf16().chain([0]).collect();
        // SAFETY: server-verified GitHub HTTPS URL, fixed verb, no arguments.
        let result = unsafe {
            ShellExecuteW(
                null_mut(),
                w!("open"),
                url.as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            )
        };
        result as isize > 32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str) -> Value {
        json!({
            "tag_name":tag, "draft":false, "prerelease":false,
            "html_url":format!("{RELEASES}/tag/{tag}"),
            "body":"arbitrary release notes", "assets":[{"browser_download_url":"https://example.org"}]
        })
    }

    #[test]
    fn updates_sort_channels_and_versions_numerically() {
        let ordered = [
            "0.4.0-alpha.3",
            "0.4.0-alpha.10",
            "0.4.0-beta.1",
            "0.4.0-rc.2",
            "0.4.0",
            "0.4.1-alpha.1",
            "0.10.0",
            "1.0.0",
        ];
        for pair in ordered.windows(2) {
            assert!(version(pair[0]).unwrap() < version(pair[1]).unwrap());
        }
        for tag in [
            "1.0",
            "v1.0.0",
            "1.0.+1",
            "1.0.00",
            "1.0.0.0",
            "1.0.0-alpha.04",
            "1.0.0-alpha",
            "1.0.0-dev.3",
            "1.0.0+link",
            "2.0.0-beta.1/../../",
            "1.2.3 ",
        ] {
            assert!(version(tag).is_none(), "{tag}");
        }
    }

    #[test]
    fn updates_only_report_the_verified_version_for_the_fixed_repo() {
        let value = release("v0.4.0-alpha.3");
        let body = value.to_string();
        assert_eq!(
            check(body.as_bytes(), "0.4.0-alpha.2"),
            Some(json!({"status":"available", "latestVersion":"0.4.0-alpha.3"}))
        );
        for same_or_newer in ["0.4.0-alpha.3", "0.4.0", "0.5.0"] {
            assert_eq!(
                check(body.as_bytes(), same_or_newer).unwrap()["status"],
                "current"
            );
        }
        for (key, bad) in [
            ("draft", json!(true)),
            ("draft", Value::Null),
            ("prerelease", json!(true)),
            ("tag_name", json!("v1.2.3")),
            (
                "html_url",
                json!("https://example.org/releases/tag/v0.4.0-alpha.3"),
            ),
        ] {
            let mut invalid = value.clone();
            invalid[key] = bad;
            assert!(check(invalid.to_string().as_bytes(), "0.1.0").is_none());
        }
        assert!(check(b"not JSON", "0.1.0").is_none());
        let mut too_large = body.into_bytes();
        too_large.resize(MAX_BYTES + 1, b' ');
        assert!(check(&too_large, "0.1.0").is_none());
    }

    #[tokio::test]
    async fn updates_cache_offline_and_success_then_retry_after_expiration() {
        let cache = Cache::new(None);
        let offline = cached(&cache, || None).await;
        assert_eq!(offline, json!({"status":"unavailable"}));
        let valid = || Some(release(env!("CARGO_PKG_VERSION")).to_string().into_bytes());
        assert_eq!(cached(&cache, valid).await, offline);
        cache.lock().await.as_mut().unwrap().0 = Instant::now();
        let online = cached(&cache, valid).await;
        assert_eq!(online["status"], "current");
        assert_eq!(cached(&cache, || None).await, online);
    }
}
