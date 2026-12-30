//! Windows-only helper. The Codex options are independent of the disposable
//! AppContainer launcher and never accept a user-provided command or package.
#[cfg(windows)]
#[path = "../private_session.rs"]
mod private_session;

#[cfg(not(windows))]
fn main() {
    std::process::exit(125);
}

#[cfg(windows)]
fn main() {
    match windows::start() {
        Ok(code) => std::process::exit(code as i32),
        Err((op, code)) => {
            eprintln!("omdc-check {op} {code}");
            std::process::exit(125);
        }
    }
}

#[cfg(windows)]
mod windows {
    use std::{
        env,
        fs::File,
        io,
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
        path::{Component, Path},
        ptr::{null, null_mut},
    };
    use windows_sys::Win32::{
        Foundation::{
            DUPLICATE_SAME_ACCESS, DuplicateHandle, HANDLE, LocalFree, WAIT_OBJECT_0, WAIT_TIMEOUT,
        },
        Security::{
            Authorization::ConvertSidToStringSidW,
            FreeSid,
            Isolation::{
                CreateAppContainerProfile, DeleteAppContainerProfile,
                DeriveAppContainerSidFromAppContainerName,
            },
            PSID, SECURITY_CAPABILITIES,
        },
        System::{JobObjects::*, Threading::*},
    };

    type Result<T> = std::result::Result<T, (&'static str, i32)>;
    const INVALID: (&str, i32) = ("input", 87);

    fn last(op: &'static str) -> (&'static str, i32) {
        (op, io::Error::last_os_error().raw_os_error().unwrap_or(-1))
    }

    fn check(ok: i32, op: &'static str) -> Result<()> {
        if ok == 0 { Err(last(op)) } else { Ok(()) }
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    fn codex_location() -> Result<u32> {
        use windows_sys::Win32::Storage::Packaging::Appx::{
            FindPackagesByPackageFamily, GetPackagePathByFullName, PACKAGE_FILTER_HEAD,
            PACKAGE_FULL_NAME_MAX_LENGTH,
        };
        // The current user's main package only. A second match or an oversized
        // name cannot fit and must fail closed. Node independently checks the
        // Store path, architecture, publisher and executable digest.
        let family = wide("OpenAI.Codex_2p2nqsd0c76g0");
        let mut full_name = null_mut();
        let mut names = [0u16; PACKAGE_FULL_NAME_MAX_LENGTH as usize + 1];
        let mut count = 1;
        let mut size = names.len() as u32;
        let code = unsafe {
            FindPackagesByPackageFamily(
                family.as_ptr(),
                PACKAGE_FILTER_HEAD,
                &mut count,
                &mut full_name,
                &mut size,
                names.as_mut_ptr(),
                null_mut(),
            )
        };
        if code != 0 {
            return Err(("package", code as i32));
        }
        if count == 0 {
            return Ok(0);
        }
        if count != 1 || full_name.is_null() {
            return Err(INVALID);
        }
        let mut path = [0u16; 512];
        size = path.len() as u32;
        // full_name points into names, which stays alive for this call.
        let code = unsafe { GetPackagePathByFullName(full_name, &mut size, path.as_mut_ptr()) };
        if code != 0 {
            return Err(("package-path", code as i32));
        }
        let end = path.iter().position(|c| *c == 0).ok_or(INVALID)?;
        let location = String::from_utf16(&path[..end]).map_err(|_| INVALID)?;
        println!("{location}");
        Ok(0)
    }

    fn login_link(input: impl io::Read) -> Option<String> {
        use std::io::Read;
        let mut url = String::new();
        input.take(8193).read_to_string(&mut url).ok()?;
        if url.len() > 8192
            || !(url.starts_with("https://auth.openai.com/")
                || url.starts_with("https://chatgpt.com/"))
            || url
                .bytes()
                .any(|b| !b.is_ascii_graphic() || matches!(b, b'\\' | b'"' | b'<' | b'>'))
        {
            return None;
        }
        Some(url)
    }

    fn codex_browser() -> bool {
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let Some(url) = login_link(io::stdin().lock()) else {
            return false;
        };
        let result = unsafe {
            ShellExecuteW(
                null_mut(),
                wide("open").as_ptr(),
                wide(&url).as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            )
        };
        result as isize > 32
    }

    #[test]
    fn login_link_is_limited_to_official_https_hosts_and_bounded_stdin() {
        for prefix in ["https://auth.openai.com/", "https://chatgpt.com/"] {
            let url = format!("{prefix}oauth?state=qa&redirect_uri=http%3A%2F%2Flocalhost");
            assert_eq!(login_link(url.as_bytes()), Some(url));
        }
        for url in [
            "http://auth.openai.com/",
            "https://auth.openai.com.example.com/",
            "https://chatgpt.com@other.example/",
            "https://chatgpt.com:1234/",
            "https://chatgpt.com/\\other",
            "https://chatgpt.com/a b",
            "https://chatgpt.com/\"",
            "https://chatgpt.com/\0",
            "https://chatgpt.com/\r\n",
        ] {
            assert!(login_link(url.as_bytes()).is_none());
        }
        let mut url = "https://chatgpt.com/".to_string();
        url.push_str(&"a".repeat(8192 - url.len()));
        assert!(login_link(url.as_bytes()).is_some());
        url.push('b');
        assert!(login_link(url.as_bytes()).is_none());
    }

    struct Sid(PSID);
    impl Drop for Sid {
        fn drop(&mut self) {
            unsafe {
                FreeSid(self.0);
            }
        }
    }

    // Tool, executable, flags and entry points are fixed together. Test file
    // names and project instructions never become launcher arguments.
    fn program(tool: &str, args: &[String]) -> Result<(&'static str, Vec<String>)> {
        let (file, flags): (_, &[&str]) = match tool {
            "run" if !args.is_empty() => return Ok(("node.exe", args.to_owned())),
            "pytest" if args.is_empty() => (
                "python/python.exe",
                &[
                    "-I",
                    "-B",
                    "-S",
                    "-X",
                    "utf8",
                    "-c",
                    "import sys, os, runpy; runpy.run_path(os.path.join(os.path.dirname(sys.executable),'check.py'))",
                ],
            ),
            "cargo-test" if args.is_empty() => (
                "rust/bin/cargo.exe",
                &[
                    "test",
                    "--manifest-path",
                    "Cargo.toml",
                    "--offline",
                    "--frozen",
                    "--jobs",
                    "1",
                    "--message-format=json",
                    "--color=never",
                    "--",
                    "--test-threads=1",
                ],
            ),
            _ => return Err(INVALID),
        };
        Ok((file, flags.iter().map(|s| (*s).to_owned()).collect()))
    }

    #[test]
    fn project_tools_do_not_accept_arguments_from_the_caller() {
        for tool in ["pytest", "cargo-test"] {
            assert!(program(tool, &[]).is_ok());
            assert!(program(tool, &["--help".to_owned()]).is_err());
        }
        assert!(program("other", &[]).is_err());
        assert!(program("run", &[]).is_err());
    }

    // GNU ld uses the legacy Windows code page. Keep compiler inputs and
    // outputs below the disposable root relative even for Unicode user paths.
    // This entry point cannot run outside the capability-free AppContainer.
    fn linker(exe: &Path) -> Result<u32> {
        use windows_sys::Win32::Security::{GetTokenInformation, TOKEN_QUERY, TokenIsAppContainer};
        let mut token = null_mut();
        let mut sandboxed = 0u32;
        let mut len = 0;
        unsafe {
            check(
                OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token),
                "token",
            )?;
            let token = OwnedHandle::from_raw_handle(token);
            check(
                GetTokenInformation(
                    token.as_raw_handle(),
                    TokenIsAppContainer,
                    (&raw mut sandboxed).cast(),
                    4,
                    &mut len,
                ),
                "isolated",
            )?;
        }
        if sandboxed != 1 || len != 4 {
            return Err(INVALID);
        }
        let root = exe.ancestors().nth(3).ok_or(INVALID)?;
        let cwd = env::current_dir().map_err(|_| last("link-cwd"))?;
        let relative = cwd.strip_prefix(root).map_err(|_| INVALID)?;
        if !relative.starts_with("project") {
            return Err(INVALID);
        }
        let up = r"..\".repeat(relative.components().count());
        let prefix = format!("{}\\", root.to_str().ok_or(INVALID)?);
        let args = env::args().skip(1).map(|arg| arg.replace(&prefix, &up));
        let ld = root.join(r"rust\lib\rustlib\x86_64-pc-windows-gnu\bin\self-contained\ld.exe");
        let status = std::process::Command::new(ld)
            .args(args)
            .status()
            .map_err(|_| last("link"))?;
        Ok(status.code().unwrap_or(1) as u32)
    }

    pub fn start() -> Result<u32> {
        let exe = env::current_exe().map_err(|_| last("launcher"))?;
        if exe
            .file_name()
            .is_some_and(|name| name == "omdc-rust-ld.exe")
        {
            return linker(&exe);
        }
        let args: Vec<_> = env::args().skip(1).collect();
        if args == ["codex-location"] {
            return codex_location();
        }
        if args == ["codex-session"] {
            return super::private_session::serve()
                .map(|_| 0)
                .map_err(|error| ("session", error.raw_os_error().unwrap_or(-1)));
        }
        if args.first().is_some_and(|option| option == "codex-browser") {
            // Never write a URL, including malformed input, to either stream.
            return Ok(if args.len() == 1 && codex_browser() {
                0
            } else {
                125
            });
        }
        let id = uuid::Uuid::parse_str(args.get(1).ok_or(INVALID)?).map_err(|_| INVALID)?;
        let name = wide(&format!("omdc-{id}"));
        let mut raw = null_mut();
        let hr = unsafe { DeriveAppContainerSidFromAppContainerName(name.as_ptr(), &mut raw) };
        if hr < 0 {
            return Err(("sid", hr));
        }
        let sid = Sid(raw);
        match args[0].as_str() {
            "sid" if args.len() == 2 => {
                let mut text = null_mut();
                // ConvertSidToStringSidW returns a LocalAlloc'd, nul-terminated string.
                unsafe {
                    check(ConvertSidToStringSidW(sid.0, &mut text), "sid-text")?;
                    let mut len = 0;
                    while *text.add(len) != 0 {
                        len += 1;
                    }
                    let value = String::from_utf16_lossy(std::slice::from_raw_parts(text, len));
                    LocalFree(text.cast());
                    println!("{value}");
                }
                Ok(0)
            }
            "run" | "pytest" | "cargo-test" if args.len() >= 3 => {
                let (file, flags) = program(&args[0], &args[3..])?;
                let mut profile = null_mut();
                let hr = unsafe {
                    CreateAppContainerProfile(
                        name.as_ptr(),
                        name.as_ptr(),
                        name.as_ptr(),
                        null(),
                        0,
                        &mut profile,
                    )
                };
                if hr < 0 {
                    return Err(("profile", hr));
                }
                let result = run(Sid(profile), &args[2], file, &flags);
                let hr = unsafe { DeleteAppContainerProfile(name.as_ptr()) };
                if hr < 0 {
                    return Err(("cleanup", hr));
                }
                result
            }
            _ => Err(INVALID),
        }
    }

    // Quote one argv entry using the Windows C runtime backslash rules.
    fn quote(arg: &str) -> String {
        let mut output = String::from("\"");
        let mut slashes = 0;
        for c in arg.chars() {
            if c == '\\' {
                slashes += 1;
                continue;
            }
            if c == '"' {
                slashes = slashes * 2 + 1;
            }
            output.extend(std::iter::repeat_n('\\', slashes));
            slashes = 0;
            output.push(c);
        }
        output.extend(std::iter::repeat_n('\\', slashes * 2));
        output.push('"');
        output
    }

    fn inherited(handle: HANDLE) -> Result<OwnedHandle> {
        // These three duplicates are the only handles passed to the child.
        unsafe {
            let this = GetCurrentProcess();
            let mut duplicate = null_mut();
            check(
                DuplicateHandle(
                    this,
                    handle,
                    this,
                    &mut duplicate,
                    0,
                    1,
                    DUPLICATE_SAME_ACCESS,
                ),
                "stdio",
            )?;
            Ok(OwnedHandle::from_raw_handle(duplicate))
        }
    }

    fn run(sid: Sid, folder: &str, file: &str, args: &[String]) -> Result<u32> {
        let root = env::current_dir().map_err(|_| last("cwd"))?;
        let relative = Path::new(folder);
        if !relative.starts_with("project")
            || relative
                .components()
                .any(|part| !matches!(part, Component::Normal(_)))
        {
            return Err(INVALID);
        }
        let cwd = wide(root.join(relative).to_str().ok_or(INVALID)?);
        let exe = root.join(file);
        let binary = exe.to_str().ok_or(INVALID)?;
        let app = wide(binary);
        let mut command = wide(
            &std::iter::once(binary)
                .chain(args.iter().map(String::as_str))
                .map(quote)
                .collect::<Vec<_>>()
                .join(" "),
        );
        let stdin = File::open("NUL").map_err(|_| last("null"))?;
        let handles = [
            inherited(stdin.as_raw_handle())?,
            inherited(io::stdout().as_raw_handle())?,
            inherited(io::stderr().as_raw_handle())?,
        ];
        let streams = handles.each_ref().map(AsRawHandle::as_raw_handle);
        let caps = SECURITY_CAPABILITIES {
            AppContainerSid: sid.0,
            ..Default::default()
        };
        // Install isolation, process limits and job membership at creation. There
        // is no unsandboxed start or fallback, even if the parent is interrupted.
        unsafe {
            let job = CreateJobObjectW(null(), null());
            if job.is_null() {
                return Err(last("job"));
            }
            let owned = OwnedHandle::from_raw_handle(job);
            let limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
                BasicLimitInformation: JOBOBJECT_BASIC_LIMIT_INFORMATION {
                    LimitFlags: JOB_OBJECT_LIMIT_ACTIVE_PROCESS
                        | JOB_OBJECT_LIMIT_JOB_MEMORY
                        | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
                    ActiveProcessLimit: 20,
                    ..Default::default()
                },
                JobMemoryLimit: usize::try_from(8u64 << 30).map_err(|_| INVALID)?,
                ..Default::default()
            };
            check(
                SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    size_of_val(&limits) as u32,
                ),
                "limits",
            )?;

            // Attribute storage and all values stay alive until CreateProcessW returns.
            let entries = [
                (
                    PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                    (&raw const caps).cast(),
                    size_of_val(&caps),
                ),
                (
                    PROC_THREAD_ATTRIBUTE_JOB_LIST,
                    (&raw const job).cast(),
                    size_of_val(&job),
                ),
                (
                    PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                    streams.as_ptr().cast(),
                    size_of_val(&streams),
                ),
            ];
            let count = entries.len() as u32;
            let mut bytes = 0;
            InitializeProcThreadAttributeList(null_mut(), count, 0, &mut bytes);
            if bytes == 0 {
                return Err(last("attributes-size"));
            }
            let mut buffer = vec![0usize; bytes.div_ceil(size_of::<usize>())];
            let list = buffer.as_mut_ptr().cast();
            check(
                InitializeProcThreadAttributeList(list, count, 0, &mut bytes),
                "attributes",
            )?;
            let mut process = PROCESS_INFORMATION::default();
            let mut create = || -> Result<()> {
                for (key, value, len) in entries {
                    check(
                        UpdateProcThreadAttribute(
                            list,
                            0,
                            key as usize,
                            value,
                            len,
                            null_mut(),
                            null(),
                        ),
                        "attribute",
                    )?;
                }
                let startup = STARTUPINFOEXW {
                    StartupInfo: STARTUPINFOW {
                        cb: size_of::<STARTUPINFOEXW>() as u32,
                        dwFlags: STARTF_USESTDHANDLES,
                        hStdInput: streams[0],
                        hStdOutput: streams[1],
                        hStdError: streams[2],
                        ..Default::default()
                    },
                    lpAttributeList: list,
                };
                check(
                    CreateProcessW(
                        app.as_ptr(),
                        command.as_mut_ptr(),
                        null(),
                        null(),
                        1,
                        EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW,
                        null(),
                        cwd.as_ptr(),
                        &startup.StartupInfo,
                        &mut process,
                    ),
                    "create",
                )
            };
            let result = create();
            DeleteProcThreadAttributeList(list);
            result?;
            let child = OwnedHandle::from_raw_handle(process.hProcess);
            drop(OwnedHandle::from_raw_handle(process.hThread));
            // The parent holds the write end only while this run is authorized.
            // EOF also cancels the job if the worker exits unexpectedly.
            let cancelled =
                std::thread::spawn(|| std::io::Read::read(&mut io::stdin(), &mut [0u8]));
            let start = std::time::Instant::now();
            loop {
                match WaitForSingleObject(child.as_raw_handle(), 100) {
                    WAIT_OBJECT_0 => break,
                    WAIT_TIMEOUT => {
                        if cancelled.is_finished() || start.elapsed().as_secs() >= 360 {
                            drop(owned);
                            WaitForSingleObject(child.as_raw_handle(), 2_000);
                            return Err(("cancel", 258));
                        }
                    }
                    _ => return Err(last("wait")),
                }
            }
            let mut code = 0;
            check(GetExitCodeProcess(child.as_raw_handle(), &mut code), "exit")?;
            drop(owned);
            Ok(code)
        }
    }
}
