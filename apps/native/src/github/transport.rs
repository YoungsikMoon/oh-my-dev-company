//! Git and gh are separate capabilities. No argument from a model or log goes to a shell.
#[cfg(test)]
use super::state::local_test::{OFFLINE, REPO};
use super::*;
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};

fn plain(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 100
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        && !s.contains("..")
        && !s.ends_with('.')
}
fn branch(s: &str) -> bool {
    s.len() <= 220
        && s.split('/')
            .all(|part| plain(part) && !part.ends_with(".lock"))
}
pub(super) fn repository(url: &str) -> Result<String> {
    let repo = url
        .strip_prefix("https://github.com/")
        .or_else(|| url.strip_prefix("git@github.com:"))
        .or_else(|| url.strip_prefix("ssh://git@github.com/"))
        .ok_or_else(|| bad("인증 정보가 없는 github.com 원격만 연결할 수 있습니다."))?;
    let repo = repo.strip_suffix(".git").unwrap_or(repo);
    if repo.split('/').count() != 2 || !repo.split('/').all(plain) {
        return Err(bad("GitHub 저장소 이름을 확인하세요."));
    }
    Ok(repo.to_owned())
}
pub(super) fn validate(targets: &Value) -> Result<()> {
    let items = targets
        .as_array()
        .filter(|t| (1..=4).contains(&t.len()))
        .ok_or_else(|| bad("반영할 대상을 1~4개 지정하세요."))?;
    let mut unique = std::collections::HashSet::new();
    for t in items {
        fields(
            t,
            &[
                "remote",
                "branch",
                "workflow",
                "checks",
                "deployment",
                "rate",
            ],
        )?;
        let name = string(t, "remote")?;
        let b = string(t, "branch")?;
        let wf = string(t, "workflow")?;
        if !plain(name)
            || !branch(b)
            || !unique.insert((name, b))
            || !plain(wf)
            || !(wf.ends_with(".yml") || wf.ends_with(".yaml"))
            || !matches!(
                t["deployment"].as_str(),
                Some("none" | "automatic" | "unknown")
            )
            || t.get("rate")
                .is_some_and(|v| !v.as_f64().is_some_and(|n| (0.0..=1000.0).contains(&n)))
        {
            return Err(bad(
                "원격 이름, 대상 브랜치, 워크플로 파일과 배포 설정을 확인하세요.",
            ));
        }
        let checks = t["checks"]
            .as_array()
            .ok_or_else(|| bad("필수 검사 이름을 확인하세요."))?;
        if checks.len() > 24
            || checks.iter().any(|s| {
                !s.as_str().is_some_and(|n| {
                    !n.trim().is_empty()
                        && n == n.trim()
                        && n.len() <= 200
                        && !n.chars().any(char::is_control)
                })
            })
        {
            return Err(bad(
                "필수 검사는 Actions 작업 이름으로 24개까지 지정하세요.",
            ));
        }
    }
    Ok(())
}
fn tool(name: &str) -> Result<PathBuf> {
    let path = std::env::var_os("PATH").ok_or_else(Error::internal)?;
    let exe = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(&exe))
        .find(|p| p.is_file())
        .ok_or_else(|| bad("Git과 GitHub CLI(gh)를 설치하고 GitHub에 로그인하세요."))
}
async fn execute(mut command: Command, seconds: u64, limit: usize, error: &str) -> Result<Vec<u8>> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let mut child = command.spawn().map_err(|_| bad(error))?;
    let stdout = child.stdout.take().ok_or_else(Error::internal)?;
    let task = async {
        let mut buf = Vec::new();
        stdout.take(limit as u64 + 1).read_to_end(&mut buf).await?;
        if buf.len() > limit || !child.wait().await?.success() {
            return Err(bad(error));
        }
        Ok(buf)
    };
    timeout(Duration::from_secs(seconds), task)
        .await
        .map_err(|_| bad("GitHub 응답이 지연됩니다. 연결과 원격 커밋을 확인하세요."))?
}
fn command(name: &str) -> Result<Command> {
    #[cfg(test)]
    if name == "gh" && OFFLINE.try_with(|_| ()).is_ok() {
        return Err(bad("로컬 검증에서는 gh를 사용할 수 없습니다."));
    }
    let mut cmd = Command::new(tool(name)?);
    cmd.current_dir(std::env::temp_dir());
    for (key, _) in std::env::vars_os() {
        let name = key.to_string_lossy().to_ascii_uppercase();
        if name.starts_with("GIT_")
            || name.starts_with("GCM_")
            || matches!(
                name.as_str(),
                "GH_DEBUG"
                    | "GH_HOST"
                    | "GH_REPO"
                    | "GH_PAGER"
                    | "GH_BROWSER"
                    | "GH_PROMPT_DISABLED"
                    | "GH_FORCE_TTY"
                    | "GH_ENTERPRISE_TOKEN"
            )
        {
            cmd.env_remove(key);
        }
    }
    cmd.env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_HOST", "github.com")
        .env("NO_COLOR", "1");
    Ok(cmd)
}
pub(super) async fn api(endpoint: &str) -> Result<Value> {
    #[cfg(test)]
    if let Ok(reply) = OFFLINE.try_with(|fixture| fixture.reply(endpoint)) {
        return reply;
    }
    let mut cmd = command("gh")?;
    cmd.args([
        "api",
        "--hostname",
        "github.com",
        "--method",
        "GET",
        endpoint,
    ]);
    let data = execute(
        cmd,
        20,
        6 * 1024 * 1024,
        "GitHub에서 확인할 수 없습니다. 연결·로그인·저장소와 Actions 읽기 권한을 확인하세요.",
    )
    .await?;
    serde_json::from_slice(&data).map_err(|_| bad("GitHub 응답을 확인할 수 없습니다."))
}
pub(super) async fn failure_class(repo: &str, id: u64, attempt: u64) -> Option<&'static str> {
    // Logs remain untrusted: keep only a fixed category, never the text or a proposed command.
    let mut cmd = command("gh").ok()?;
    cmd.args([
        "run",
        "view",
        &id.to_string(),
        "--repo",
        repo,
        "--attempt",
        &attempt.to_string(),
        "--log-failed",
    ]);
    let bytes = execute(cmd, 25, 2 * 1024 * 1024, "실패 로그를 조회할 수 없습니다.")
        .await
        .ok()?;
    Some(super::ci::classify(&String::from_utf8_lossy(&bytes)))
}
fn git() -> Result<Command> {
    let mut cmd = command("git")?;
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env(
            "GIT_CONFIG_GLOBAL",
            if cfg!(windows) { "NUL" } else { "/dev/null" },
        )
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .args([
            "--no-pager",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "protocol.allow=never",
            "-c",
            "protocol.https.allow=always",
            "-c",
            "http.followRedirects=false",
        ]);
    Ok(cmd)
}
fn root(path: &str) -> Result<PathBuf> {
    let dir = PathBuf::from(path);
    if !dir.is_absolute()
        || dir.ancestors().any(|p| unsafe_path(p, true))
        || unsafe_path(&dir.join(".git"), true)
        || unsafe_path(&dir.join(".git/config"), false)
        || unsafe_path(&dir.join(".git/objects"), true)
        || dir.join(".git/objects/info/alternates").exists()
        || dir.join(".git/shallow").exists()
    {
        return Err(bad("일반 로컬 Git 프로젝트에서만 반영할 수 있습니다."));
    }
    Ok(dir)
}
fn unsafe_path(p: &Path, directory: bool) -> bool {
    !std::fs::symlink_metadata(p)
        .is_ok_and(|m| !crate::db::is_link(&m) && if directory { m.is_dir() } else { m.is_file() })
}
async fn config(path: &Path, key: &str) -> Result<String> {
    let mut cmd = git()?;
    cmd.arg("config")
        .arg("--no-includes")
        .arg("--file")
        .arg(path.join(".git/config"))
        .args(["--get-all", key]);
    let out = execute(cmd, 5, 4096, "프로젝트 Git 원격 이름을 확인하세요.").await?;
    let out = String::from_utf8(out).map_err(|_| bad("원격 주소 형식을 확인하세요."))?;
    Ok(out.trim_end_matches(['\r', '\n']).to_owned())
}
pub(super) async fn remote(path: &str, name: &str) -> Result<String> {
    let dir = root(path)?;
    if !plain(name) {
        return Err(bad("Git 원격 이름을 확인하세요."));
    }
    let mut cmd = git()?;
    cmd.arg("config")
        .arg("--no-includes")
        .arg("--file")
        .arg(dir.join(".git/config"))
        .args(["--name-only", "--list"]);
    let list = execute(cmd, 5, 128 * 1024, "Git 설정을 읽을 수 없습니다.").await?;
    for k in String::from_utf8_lossy(&list).lines() {
        let key = k.to_ascii_lowercase();
        if key.starts_with("include.")
            || key.starts_with("includeif.")
            || key.starts_with("url.")
            || key.starts_with("filter.")
            || key.starts_with("extensions.")
            || key.starts_with("core.worktree")
            || key == format!("remote.{}.pushurl", name.to_ascii_lowercase())
            || key.ends_with(".promisor")
        {
            return Err(bad(
                "별도 푸시 주소, URL 재작성 또는 외부 Git 설정이 있는 프로젝트는 직접 확인하세요.",
            ));
        }
    }
    repository(&config(&dir, &format!("remote.{name}.url")).await?)
}
pub(super) async fn local(path: &str) -> Result<Value> {
    let dir = root(path)?;
    let mut cmd = git()?;
    cmd.arg("-C").arg(dir).args([
        "status",
        "--porcelain=v2",
        "--branch",
        "--ignore-submodules=all",
        "--untracked-files=normal",
    ]);
    let data = execute(cmd, 12, 256 * 1024, "로컬 브랜치와 변경 상태를 확인하세요.").await?;
    let out = String::from_utf8_lossy(&data);
    let get = |p: &str| {
        out.lines()
            .find_map(|l| l.strip_prefix(p))
            .unwrap_or("")
            .to_owned()
    };
    let head = get("# branch.oid ");
    let branch_name = get("# branch.head ");
    if !oid(&head) || !branch(&branch_name) || out.lines().any(|l| !l.starts_with("# ")) {
        return Err(bad(
            "변경 파일이 없는 로컬 브랜치에서만 반영할 수 있습니다.",
        ));
    }
    Ok(json!({"branch":branch_name,"head":head}))
}
pub(super) async fn snapshot(path: &str, target: &Value) -> Result<Value> {
    let repo = remote(path, string(target, "remote")?).await?;
    let login = api("user").await?;
    let r = api(&format!("repos/{repo}")).await?;
    if !string(&r, "full_name")?.eq_ignore_ascii_case(&repo)
        || r["archived"] != false
        || r["permissions"]["push"] != true
    {
        return Err(bad("해당 GitHub 저장소의 쓰기 권한과 소유자를 확인하세요."));
    }
    let branch = string(target, "branch")?;
    let b = api(&format!(
        "repos/{repo}/branches/{}",
        branch.replace('/', "%2F")
    ))
    .await?;
    let wf = string(target, "workflow")?;
    let w = api(&format!("repos/{repo}/actions/workflows/{wf}")).await?;
    if b["name"] != branch
        || !b["protected"].is_boolean()
        || !oid(string(&b["commit"], "sha")?)
        || w["state"] != "active"
        || w["path"] != format!(".github/workflows/{wf}")
        || !w["id"].is_u64()
        || !r["id"].is_u64()
    {
        return Err(bad("대상 브랜치와 활성화된 Actions 워크플로를 확인하세요."));
    }
    let mut v = target.clone();
    v["repo"] = repo.into();
    v["repoId"] = r["id"].clone();
    v["head"] = b["commit"]["sha"].clone();
    v["login"] = string(&login, "login")?.into();
    v["accountId"] = login["id"].clone();
    v["workflowName"] = string(&w, "name")?.into();
    v["workflowId"] = w["id"].clone();
    v["protected"] = b["protected"].clone();
    Ok(v)
}
pub(super) async fn tip(t: &Value) -> Result<String> {
    let repo = string(t, "repo")?;
    let b = string(t, "branch")?;
    let head = api(&format!("repos/{repo}/branches/{}", b.replace('/', "%2F"))).await?;
    let oid_value = string(&head["commit"], "sha")?;
    if head["name"] != b || !oid(oid_value) {
        return Err(bad("원격 브랜치 상태를 다시 확인하세요."));
    }
    Ok(oid_value.to_owned())
}

// A clean, disposable bare repo exposes only the verified objects. No user
// remote, push option, URL rewrite, hook or credential policy is inherited.
pub(super) async fn push(path: &str, t: &Value, commit: &str) -> Result<()> {
    let repo = string(t, "repo")?;
    let expected = string(t, "head")?;
    let b = string(t, "branch")?;
    if remote(path, string(t, "remote")?).await? != repo
        || !branch(b)
        || !oid(commit)
        || !oid(expected)
        || t["protected"] != false
    {
        return Err(bad("승인한 GitHub 대상과 일치하지 않습니다."));
    }
    #[cfg(test)]
    if repo == REPO || OFFLINE.try_with(|_| ()).is_ok() {
        // Never fall back to HTTPS if the test task context is lost.
        let url = OFFLINE
            .try_with(|fixture| fixture.destination(repo))
            .map_err(|_| Error::internal())?;
        return push_exact(&root(path)?, &url, expected, commit, b, true).await;
    }
    let url = format!("https://github.com/{repo}.git");
    push_exact(&root(path)?, &url, expected, commit, b, false).await
}
async fn push_exact(
    dir: &Path,
    url: &str,
    base: &str,
    commit: &str,
    b: &str,
    fixture: bool,
) -> Result<()> {
    if !branch(b) || !oid(commit) || !oid(base) || (fixture && !cfg!(test)) {
        return Err(bad("푸시 범위를 확인하세요."));
    }
    let tmp = tempfile::tempdir()?;
    let mut init = git()?;
    init.args(["init", "--bare", "--quiet", "--template="])
        .arg(tmp.path());
    execute(init, 8, 4096, "임시 전송 영역을 만들 수 없습니다.").await?;
    let objects = dir.join(".git/objects");
    let mut verify = git()?;
    verify
        .current_dir(tmp.path())
        .env("GIT_ALTERNATE_OBJECT_DIRECTORIES", &objects)
        .args(["rev-list", "--parents", "-n", "1", commit]);
    let buf = execute(verify, 8, 1024, "검토한 커밋을 찾을 수 없습니다.").await?;
    if String::from_utf8_lossy(&buf).trim() != format!("{commit} {base}") {
        return Err(bad("승인되지 않은 커밋이 포함되어 있습니다."));
    }
    // Git advertises the old OID to pre-push and then enforces that same old
    // OID in receive-pack. Reject even a fast-forward if the advertised tip
    // changed after approval. This constant program never evaluates input.
    let hooks = tmp.path().join("hooks");
    std::fs::create_dir_all(&hooks)?;
    let hook = hooks.join("pre-push");
    std::fs::write(&hook,b"#!/bin/sh\nIFS=' ' read -r local_ref new remote_ref old || exit 1\n[ \"$old\" = \"$OMDC_BASE\" ] && [ \"$new\" = \"$OMDC_COMMIT\" ] && [ \"$remote_ref\" = \"$OMDC_REF\" ] || exit 1\nif read -r extra; then exit 1; fi\nexit 0\n")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o700))?;
    }
    let mut cmd = git()?;
    cmd.current_dir(tmp.path())
        .env("GIT_ALTERNATE_OBJECT_DIRECTORIES", objects)
        .env("OMDC_BASE", base)
        .env("OMDC_COMMIT", commit)
        .env("OMDC_REF", format!("refs/heads/{b}"))
        .arg("-c")
        .arg(format!("core.hooksPath={}", hooks.display()));
    if fixture {
        cmd.args(["-c", "protocol.file.allow=always"]);
    } else {
        cmd.args([
            "-c",
            "credential.helper=",
            "-c",
            "credential.helper=!gh auth git-credential",
        ]);
    }
    cmd.args([
        "push",
        "--porcelain",
        "--no-follow-tags",
        "--recurse-submodules=no",
        "--",
        url,
        &format!("{commit}:refs/heads/{b}"),
    ]);
    execute(
        cmd,
        90,
        128 * 1024,
        "푸시 결과를 조회합니다. 보호 규칙이 있으면 PR을 사용하세요.",
    )
    .await?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_untrusted_destinations_and_mixed_actions() {
        for url in [
            "https://x@github.com/me/x",
            "https://github.com.evil/me/a",
            "git@github.com:me/a.git\nother",
            "https://github.com/me/../z",
            "file:///tmp/demo",
        ] {
            assert!(repository(url).is_err())
        }
        assert_eq!(
            repository("git@github.com:demo/portal.git").unwrap(),
            "demo/portal"
        );
        for b in [
            "--mirror",
            "x:y",
            "a..b",
            "*",
            "refs/bad.lock",
            "name ",
            "feature/$x",
        ] {
            assert!(!branch(b))
        }
        assert!(branch("release/1.2"));
        let t = json!({"branch":"work","remote":"origin","workflow":"qa.yml","checks":["suite"],"deployment":"none"});
        assert!(validate(&json!([t])).is_ok());
        assert!(validate(&json!([t, t])).is_err());
    }
    #[tokio::test]
    async fn real_bare_repo_only_receives_the_reviewed_child() {
        let dir = tempfile::tempdir().unwrap();
        let local = dir.path().join("local");
        let bare = dir.path().join("remote.git");
        std::fs::create_dir(&local).unwrap();
        let run = |root: &Path, args: &[&str]| {
            let r = std::process::Command::new("git")
                .current_dir(root)
                .args([
                    "-c",
                    "core.hooksPath=/dev/null",
                    "-c",
                    "user.name=Fixture",
                    "-c",
                    "user.email=demo@example.invalid",
                    "-c",
                    "commit.gpgsign=false",
                ])
                .args(args)
                .output()
                .unwrap();
            assert!(r.status.success(), "{args:?}");
            String::from_utf8(r.stdout).unwrap().trim().to_owned()
        };
        run(&local, &["init", "--template=", "-b", "sample"]);
        run(&local, &["commit", "--allow-empty", "-m", "base"]);
        let base = run(&local, &["rev-parse", "HEAD"]);
        run(
            dir.path(),
            &["clone", "--bare", "--no-hardlinks", "local", "remote.git"],
        );
        run(&local, &["commit", "--allow-empty", "-m", "reviewed"]);
        let one = run(&local, &["rev-parse", "HEAD"]);
        run(&local, &["commit", "--allow-empty", "-m", "extra"]);
        let two = run(&local, &["rev-parse", "HEAD"]);
        let url = bare.to_str().unwrap();
        assert!(
            push_exact(&local, url, &base, &two, "sample", true)
                .await
                .is_err()
        );
        assert!(
            push_exact(&local, url, &one, &two, "sample", true)
                .await
                .is_err()
        );
        assert!(
            push_exact(&local, url, &base, &one, "missing", true)
                .await
                .is_err()
        );
        assert_eq!(run(&bare, &["rev-parse", "HEAD"]), base);
        push_exact(&local, url, &base, &one, "sample", true)
            .await
            .unwrap();
        assert_eq!(run(&bare, &["rev-parse", "HEAD"]), one);
        assert_eq!(run(&local, &["rev-parse", "HEAD"]), two);
    }
}
