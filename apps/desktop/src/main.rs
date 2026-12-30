#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

use oh_my_dev_company::Running;
use std::sync::{
    Mutex,
    atomic::{AtomicUsize, Ordering},
};
use tauri::{
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder,
    async_runtime::{block_on, spawn_blocking},
    webview::{NewWindowResponse, PermissionResponse},
};

const PRODUCT_NAME: &str = "Oh My Dev Company";

type Server = Mutex<Option<Running>>;

// A launch error can occur before the webview and saved preferences exist.
// Use the Windows display language for those messages, unless the isolated
// sample was explicitly opened from the office in another language.
fn sample_language() -> Option<&'static str> {
    match std::env::var("OMDC_SAMPLE_LANGUAGE").as_deref() {
        Ok("ko") => Some("ko"),
        Ok("en") => Some("en"),
        _ => None,
    }
}

fn shell_text<'a>(ko: &'a str, en: &'a str) -> &'a str {
    if let Some(lang) = sample_language() {
        return if lang == "en" { en } else { ko };
    }
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetUserDefaultUILanguage() -> u16;
        }
        // SAFETY: No arguments or pointers. Low ten bits hold PRIMARYLANGID.
        let primary = unsafe { GetUserDefaultUILanguage() } & 0x03ff;
        if primary != 0 && primary != 0x12 {
            return en;
        }
    }
    ko
}

fn launch_error(text: &str) -> &str {
    let en = match text {
        "실행 파일과 같은 버전의 압축 파일 전체를 로컬 폴더에 풀고 omdc.exe를 실행해 주세요." => {
            "Extract the entire matching release ZIP to a local folder, then run omdc.exe."
        }
        "Windows 사용자별 앱 데이터 폴더를 확인해 주세요." => {
            "Check your Windows user app data folder."
        }
        "프로젝트에서 npm run build 후 다시 실행해 주세요." => {
            "Run npm run build in the project, then try again."
        }
        "대표실 주소를 열 수 없습니다. 기존 실행 창과 3426 포트를 확인해 주세요." => {
            "Could not connect to the office. Check whether OMDC is already running or port 3426 is in use."
        }
        "데이터와 백업 폴더에 링크나 다른 종류의 파일을 사용할 수 없습니다." => {
            "Data and backup locations cannot contain links or unexpected file types."
        }
        "이전 업무의 백업 무결성을 확인할 수 없어 이관을 중단했습니다." => {
            "Migration stopped because the backup of earlier tasks could not be verified."
        }
        "이 앱에서 지원하지 않는 저장 형식입니다." => {
            "This version of OMDC does not support the database format."
        }
        "요청 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요." => {
            "Could not confirm the result. Check the existing request before trying again."
        }
        _ => text,
    };
    shell_text(text, en)
}

fn office_page(url: &Url, port: u16) -> bool {
    url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(port)
        && url.username().is_empty()
        && url.password().is_none()
        && (url.path() == "/board"
            || url.path().strip_prefix("/runs/").is_some_and(|id| {
                !id.is_empty()
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            }))
}

fn member_settings(url: &Url, port: u16) -> bool {
    office_page(url, port)
        && url.path() == "/board"
        && url.query_pairs().any(|(k, v)| k == "panel" && v == "ai")
}

// This action accepts no executable, arguments, or paths from the webview.
// Only the primary desktop window may ask to launch our isolated example.
fn sample_window(url: &Url, port: u16, owner: bool) -> bool {
    owner
        && port == 3426
        && matches!(
            url.as_str(),
            "http://127.0.0.1:3426/board?example=demo"
                | "http://127.0.0.1:3426/board?example=demo&language=en"
                | "http://127.0.0.1:3426/board?example=demo&language=ko"
        )
}

fn open_sample(language: Option<&'static str>) {
    use std::process::{Child, Command};
    static SAMPLE: Mutex<Option<Child>> = Mutex::new(None);
    let mut slot = SAMPLE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(child) = slot.as_mut()
        && !matches!(child.try_wait(), Ok(Some(_)))
    {
        return;
    }
    match std::env::current_exe().and_then(|exe| {
        let mut child = Command::new(exe);
        if let Some(lang) = language {
            child.env("OMDC_SAMPLE_LANGUAGE", lang);
        }
        child.arg("--demo").spawn()
    }) {
        Ok(child) => *slot = Some(child),
        Err(_) => {
            drop(slot);
            report(shell_text(
                "예시 창을 열 수 없습니다. 설치 폴더와 앱 실행 권한을 확인하세요.",
                "Could not open the demo. Check the installation folder and app permissions.",
            ));
        }
    }
}

fn open_window(
    app: &AppHandle,
    label: &str,
    url: Url,
    port: u16,
    key: String,
    demo: bool,
) -> tauri::Result<()> {
    let owner = app.clone();
    let primary = !demo && label == "main";
    let sample_lang = sample_language().unwrap_or("");
    WebviewWindowBuilder::new(app, label, WebviewUrl::External(url))
        .initialization_script(format!(
            "if(location.origin==='http://127.0.0.1:{port}' && window.top===window) {{
            Object.defineProperty(window,'__omdcDesktop',{{value:'{key}'}});
            if ({demo} && '{sample_lang}') Object.defineProperty(window,'__omdcSampleLanguage',{{value:'{sample_lang}'}});
            if ({primary}) Object.defineProperty(window,'__omdcCanOpenSample',{{value:true}});
        }}"
        ))
        .title(if demo {
            shell_text("Oh My Dev Company · 예시","Oh My Dev Company · Demo")
        } else {
            PRODUCT_NAME
        })
        .inner_size(1440.0, 940.0)
        .prevent_overflow()
        .center()
        .devtools(false)
        .incognito(demo)
        .disable_drag_drop_handler()
        .on_navigation(move |url| office_page(url, port))
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_new_window(move |url, _| {
            // The employee editor opens its AI settings separately to preserve
            // unsaved edits. Never let WebView2 open an unmanaged popup.
            if sample_window(&url, port, primary) {
                let language=match url.query() {
                    Some("example=demo&language=en")=>Some("en"),
                    Some("example=demo&language=ko")=>Some("ko"),
                    _=>None,
                };
                spawn_blocking(move||open_sample(language));
            } else if member_settings(&url, port) {
                let app = owner.clone();
                let key = key.clone();
                spawn_blocking(move || {
                    static NEXT: AtomicUsize = AtomicUsize::new(1);
                    let label = format!("settings-{}", NEXT.fetch_add(1, Ordering::Relaxed));
                    if let Err(err) = open_window(&app, &label, url, port, key, demo) {
                        report(&format!("{}\n{err}",shell_text("설정 창을 열 수 없습니다.","Could not open settings.")));
                    }
                });
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

fn demo_mode(args: &[std::ffi::OsString]) -> Result<bool, String> {
    match args {
        [] => Ok(false),
        [flag] if flag == "--demo" => Ok(true),
        _ => Err(shell_text(
            "지원하지 않는 실행 옵션입니다. 예제는 omdc.exe --demo로 여세요.",
            "Unsupported launch option. Run omdc.exe --demo to open the demo.",
        )
        .into()),
    }
}

fn launch(app: &AppHandle) -> Result<(), String> {
    // start owns the only bind. Never fall through to a listener from another process.
    // A mistyped demo launch must never select the real workspace.
    let demo = demo_mode(&std::env::args_os().skip(1).collect::<Vec<_>>())?;
    let server = block_on(oh_my_dev_company::start_desktop(demo))
        .map_err(|err| launch_error(&err.to_string()).to_owned())?;
    let key = server.desktop_key.clone().ok_or(shell_text(
        "대표실 연결을 확인해 주세요.",
        "Check the connection to your office.",
    ))?;
    let url = Url::parse(&server.url).ok();
    // Only the listener created above can choose a temporary demo port.
    let port = if demo {
        url.as_ref().and_then(Url::port).unwrap_or(0)
    } else {
        3426
    };
    app.manage(Server::new(Some(server)));
    let page = url
        .filter(|url| port != 0 && office_page(url, port))
        .ok_or(shell_text(
            "로컬 업무 화면 주소를 확인할 수 없습니다.",
            "Could not verify the local task view address.",
        ))?;
    open_window(app, "main", page, port, key, demo).map_err(|err| {
        format!(
            "{}\n{err}",
            shell_text(
                "업무 창을 열 수 없습니다.",
                "Could not open the task window."
            )
        )
    })
}

fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<Server>() {
        let server = state.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(server) = server {
            block_on(server.shutdown());
        }
    }
}

fn main() {
    let app = tauri::Builder::default()
        // Existing pages use the loopback HTTP API. Do not install the IPC
        // transport or expose an invoke key, commands, plugins or capabilities.
        .invoke_system("")
        .setup(|app| {
            if let Err(err) = launch(app.handle()) {
                shutdown(app.handle());
                report(&format!(
                    "{}\n{err}",
                    shell_text(
                        "Oh My Dev Company를 시작할 수 없습니다.",
                        "Could not start Oh My Dev Company."
                    )
                ));
                app.handle().exit(1);
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|handle, event| {
            if matches!(event, RunEvent::Exit) {
                shutdown(handle);
            }
        }),
        Err(err) => {
            report(&format!(
                "{}\n{err}",
                shell_text(
                    "데스크톱 앱을 초기화할 수 없습니다.",
                    "Could not initialize the desktop app."
                )
            ));
            std::process::exit(1);
        }
    }
}

fn report(message: &str) {
    eprintln!("{message}");
    // Release builds use the Windows GUI subsystem and have no console.
    #[cfg(all(windows, not(debug_assertions)))]
    {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn MessageBoxW(
                owner: *mut std::ffi::c_void,
                text: *const u16,
                title: *const u16,
                flags: u32,
            ) -> i32;
        }
        let text: Vec<_> = message.encode_utf16().chain([0]).collect();
        let title: Vec<_> = PRODUCT_NAME.encode_utf16().chain([0]).collect();
        // SAFETY: both strings are nul-terminated and live until the modal call returns.
        unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), 0x10) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn malformed_demo_launches_do_not_open_the_owner_workspace() {
        assert_eq!(demo_mode(&[]), Ok(false));
        assert_eq!(demo_mode(&["--demo".into()]), Ok(true));
        for invalid in [
            vec!["--demo", "--demo"],
            vec!["--demo", "path"],
            vec!["--demO"],
            vec!["--debug", "--demo"],
        ] {
            assert!(demo_mode(&invalid.into_iter().map(Into::into).collect::<Vec<_>>()).is_err());
        }
    }

    #[test]
    fn sample_launch_requires_exact_owner_action_and_cannot_recurse() {
        let action = "http://127.0.0.1:3426/board?example=demo";
        let url = Url::parse(action).unwrap();
        assert!(sample_window(&url, 3426, true));
        assert!(!sample_window(&url, 3426, false));
        assert!(!sample_window(&url, 53261, true));
        for language in ["ko", "en"] {
            let url = Url::parse(&format!("{action}&language={language}")).unwrap();
            assert!(sample_window(&url, 3426, true));
            assert!(!sample_window(&url, 3426, false));
        }
        for suffix in [
            "&path=x",
            "&example=demo",
            "#x",
            "/",
            "&panel=ai",
            "&language=es",
            "&language=ko&language=en",
            "&language=en&path=x",
        ] {
            let other = Url::parse(&format!("{action}{suffix}")).unwrap();
            assert!(!sample_window(&other, 3426, true));
        }
        assert!(!sample_window(
            &Url::parse("https://example.org/board?example=demo").unwrap(),
            3426,
            true
        ));
    }

    #[test]
    fn navigation_requires_an_office_page_on_the_bound_origin() {
        for path in ["/board", "/board?project=demo", "/runs/ab-01?step=2"] {
            let url = Url::parse(&format!("http://127.0.0.1:3426{path}")).unwrap();
            assert!(office_page(&url, 3426));
            assert!(!member_settings(&url, 3426));
        }
        for blocked in [
            "https://127.0.0.1:3426/board",
            "http://127.0.0.1:3427/board",
            "http://localhost:3426/board",
            "http://127.0.0.1:3426@external.example/board",
            "http://user@127.0.0.1:3426/board",
            "http://127.0.0.1:3426/api/v1/session",
            "http://127.0.0.1:3426/runs/a/b",
            "http://127.0.0.1:3426/runs/%2F",
            "file:///C:/board",
            "javascript:alert(1)",
            "https://external.example/board?panel=ai",
        ] {
            let url = Url::parse(blocked).unwrap();
            assert!(!office_page(&url, 3426), "{blocked}");
            assert!(!member_settings(&url, 3426), "{blocked}");
        }
        let url =
            Url::parse("http://127.0.0.1:3426/board?project=demo&panel=ai&edit=lead").unwrap();
        assert!(member_settings(&url, 3426));
        let demo = Url::parse("http://127.0.0.1:53261/board?panel=ai").unwrap();
        assert!(member_settings(&demo, 53261));
        assert!(!member_settings(&demo, 3426));
        assert!(!office_page(&url, 53261));
    }
}
