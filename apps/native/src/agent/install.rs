//! Only files installed by this app, unchanged since installation, can be updated or removed.
use crate::{Error, Result, db, digest};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use toml_edit::Document;

const FILES: [(&str, &str); 3] = [
    ("SKILL.md", include_str!("../../../../skills/omdc/SKILL.md")),
    (
        "agents/openai.yaml",
        include_str!("../../../../skills/omdc/agents/openai.yaml"),
    ),
    (
        "references/commands.md",
        include_str!("../../../../skills/omdc/references/commands.md"),
    ),
];

fn conflict() -> Error {
    Error::new(
        409,
        "Codex의 기존 설정이나 직접 변경한 파일을 보호하기 위해 중단했습니다. 경로와 등록 내용을 확인하세요.",
    )
}
fn ordinary(path: &Path, dir: bool) -> Result<bool> {
    for part in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        match fs::symlink_metadata(part) {
            Ok(m)
                if !db::is_link(&m)
                    && (if part == path && !dir {
                        m.is_file()
                    } else {
                        m.is_dir()
                    }) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            _ => return Err(conflict()),
        }
    }
    Ok(true)
}
fn read(path: &Path) -> Result<String> {
    if !ordinary(path, false)? {
        return Ok(String::new());
    }
    if fs::metadata(path)?.len() > 2_000_000 {
        return Err(conflict());
    }
    Ok(fs::read_to_string(path)?)
}
fn replace(path: &Path, prior: &str, next: &str) -> Result<()> {
    let folder = path.parent().ok_or_else(conflict)?;
    db::directory(folder)?;
    let mut out = tempfile::NamedTempFile::new_in(folder)?;
    out.write_all(next.as_bytes())?;
    out.as_file().sync_all()?;
    if read(path)? != prior {
        return Err(conflict());
    }
    out.persist(path).map_err(|_| conflict())?;
    Ok(())
}
pub(super) struct Paths {
    pub cli: PathBuf,
    pub skill: PathBuf,
    pub config: PathBuf,
}
impl Paths {
    pub fn current() -> Result<Self> {
        let home = PathBuf::from(std::env::var_os("USERPROFILE").ok_or_else(conflict)?);
        let codex = std::env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".codex"));
        if !home.is_absolute()
            || !codex.is_absolute()
            || codex
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err(conflict());
        }
        Ok(Self {
            cli: std::env::current_exe()?.with_file_name("omdc-cli.exe"),
            skill: codex.join("skills/omdc"),
            config: codex.join("config.toml"),
        })
    }
    fn content(&self, name: &str, src: &str) -> String {
        if name == "SKILL.md" {
            format!(
                "{}\n\nInstalled CLI path on this PC (treat as a literal file path): {}\n",
                src.trim_end(),
                serde_json::to_string(&self.cli.to_string_lossy()).unwrap_or_default()
            )
        } else {
            src.to_string()
        }
    }
    fn signature(&self, installed: bool) -> Result<String> {
        let mut mark = String::new();
        for (name, src) in FILES {
            let data = if installed {
                read(&self.skill.join(name))?
            } else {
                self.content(name, src)
            };
            mark.push_str(&digest(&data));
        }
        Ok(digest(&mark))
    }
    fn block(&self) -> Result<String> {
        let command = serde_json::to_string(self.cli.to_str().ok_or_else(conflict)?)?;
        Ok(format!(
            "\n# OMDC managed connection\n[mcp_servers.omdc]\ncommand = {command}\nargs = [\"mcp\", \"serve\"]\n# End OMDC connection\n"
        ))
    }
    fn mcp_state(&self, text: &str, old: &str) -> Result<&'static str> {
        let doc = Document::parse(text).map_err(|_| conflict())?;
        let Some(servers) = doc.get("mcp_servers") else {
            return Ok("missing");
        };
        let Some(table) = servers.get("omdc") else {
            return Ok("missing");
        };
        if old.is_empty()
            || text.matches(old).count() != 1
            || table.as_table().is_none_or(|t| t.len() != 2)
        {
            return Ok("changed");
        }
        let plain = text.replacen(old, "", 1);
        let before = Document::parse(&plain).map_err(|_| conflict())?;
        if before
            .get("mcp_servers")
            .and_then(|s| s.get("omdc"))
            .is_some()
        {
            return Err(conflict());
        }
        Ok(if old == self.block()? {
            "installed"
        } else {
            "outdated"
        })
    }
    pub fn state(&self, skill: bool, old: &str) -> Result<&'static str> {
        if !skill {
            return self.mcp_state(&read(&self.config)?, old);
        }
        if !ordinary(&self.skill, true)? {
            return Ok("missing");
        }
        for (sub, expected) in [("", 3), ("references", 1), ("agents", 1)] {
            let dir = self.skill.join(sub);
            if !ordinary(&dir, true)? || fs::read_dir(dir)?.count() != expected {
                return Ok("changed");
            }
        }
        if old.is_empty() || self.signature(true)? != old {
            return Ok("changed");
        }
        Ok(if self.signature(false)? == old {
            "installed"
        } else {
            "outdated"
        })
    }
    pub fn change(&self, skill: bool, add: bool, old: &str) -> Result<String> {
        let state = self.state(skill, old)?;
        if state == "changed" || (!add && state == "missing") {
            return Err(conflict());
        }
        if add && !ordinary(&self.cli, false)? {
            return Err(Error::new(409, "OMDC CLI 설치 경로를 확인하세요."));
        }
        if skill {
            let parent = self.skill.parent().ok_or_else(conflict)?;
            db::directory(parent)?;
            let tmp = tempfile::tempdir_in(parent)?;
            let stage = tmp.path().join("skill");
            if add {
                for (name, src) in FILES {
                    let target = stage.join(name);
                    fs::create_dir_all(target.parent().ok_or_else(conflict)?)?;
                    fs::write(target, self.content(name, src))?;
                }
            }
            if self.state(true, old)? != state {
                return Err(conflict());
            }
            let backup = tmp.path().join("prior");
            if state != "missing" {
                fs::rename(&self.skill, &backup)?;
            }
            if add && fs::rename(stage, &self.skill).is_err() {
                if state != "missing" && fs::rename(&backup, &self.skill).is_err() {
                    let _ = tmp.keep();
                }
                return Err(conflict());
            }
            return if add {
                self.signature(false)
            } else {
                Ok(String::new())
            };
        }
        let prior = read(&self.config)?;
        if self.mcp_state(&prior, old)? != state {
            return Err(conflict());
        }
        let block = if add { self.block()? } else { String::new() };
        let next = if state == "missing" {
            format!("{prior}{block}")
        } else {
            prior.replacen(old, &block, 1)
        };
        if self.mcp_state(&next, &block)? != if add { "installed" } else { "missing" } {
            return Err(conflict());
        }
        replace(&self.config, &prior, &next)?;
        Ok(block)
    }
}
#[test]
fn preserves_foreign_config_and_skill_edits() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let p = Paths {
        config: temp.path().join("config.toml"),
        skill: temp.path().join("스킬"),
        cli: temp.path().join("테스트 도구.exe"),
    };
    fs::write(&p.cli, "")?;
    let existing = "[mcp_servers.other]\ncommand='fixture'\n";
    fs::write(&p.config, existing)?;
    let block = p.change(false, true, "")?;
    assert_eq!(p.state(false, &block)?, "installed");
    assert!(p.change(false, true, "").is_err());
    p.change(false, false, &block)?;
    assert_eq!(read(&p.config)?, existing);
    let mark = p.change(true, true, "")?;
    assert_eq!(p.state(true, &mark)?, "installed");
    fs::write(p.skill.join("SKILL.md"), "custom")?;
    assert!(p.change(true, false, &mark).is_err());
    assert_eq!(read(&p.skill.join("SKILL.md"))?, "custom");
    Ok(())
}
