//! Locate an installed build relative to the executable, never the caller's cwd.
use crate::db::is_link;
use std::{
    fs,
    path::{Component, Path, PathBuf},
};

pub(crate) struct Installation {
    pub root: PathBuf,
    pub bundled_node: Option<PathBuf>,
    pub data: PathBuf,
}

const INVALID: &str =
    "실행 파일과 같은 버전의 압축 파일 전체를 로컬 폴더에 풀고 omdc.exe를 실행해 주세요.";

fn ordinary(path: &Path, directory: bool) -> bool {
    fs::symlink_metadata(path)
        .is_ok_and(|m| !is_link(&m) && if directory { m.is_dir() } else { m.is_file() })
}

fn local_absolute(path: &Path) -> bool {
    #[cfg(windows)]
    if !matches!(
        path.components().next(),
        Some(Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_))
    ) {
        return false;
    }
    path.is_absolute() && !path.components().any(|p| p == Component::ParentDir)
}

impl Installation {
    pub fn current() -> Result<Self, &'static str> {
        let exe = std::env::current_exe().map_err(|_| INVALID)?;
        let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
        Self::resolve(&exe, local.as_deref())
    }

    fn resolve(exe: &Path, local: Option<&Path>) -> Result<Self, &'static str> {
        let dir = exe.parent().ok_or(INVALID)?;
        let marker = dir.join("omdc-portable.json");
        if marker.try_exists().map_err(|_| INVALID)? {
            if !local_absolute(dir)
                || !dir.ancestors().all(|p| ordinary(p, true))
                || !ordinary(&marker, false)
                || fs::metadata(&marker).map_err(|_| INVALID)?.len() > 4096
            {
                return Err(INVALID);
            }
            let manifest: serde_json::Value =
                serde_json::from_slice(&fs::read(marker).map_err(|_| INVALID)?)
                    .map_err(|_| INVALID)?;
            if manifest["format"] != 1
                || manifest["version"] != env!("CARGO_PKG_VERSION")
                || ![
                    "runtime",
                    "apps",
                    "apps/server",
                    "dist",
                    "packages",
                    "packages/contracts",
                    "examples",
                    "node_modules",
                ]
                .iter()
                .all(|item| ordinary(&dir.join(item), true))
                || ![
                    "runtime/node.exe",
                    "omdc-check.exe",
                    "package.json",
                    "dist/index.html",
                    "apps/server/native-worker.ts",
                    "apps/server/checkedVitest.cjs",
                    "packages/contracts/product.ts",
                    "examples/order-flow.json",
                ]
                .iter()
                .all(|item| ordinary(&dir.join(item), false))
            {
                return Err(INVALID);
            }
            let local = local
                .filter(|p| local_absolute(p) && ordinary(p, true))
                .ok_or("Windows 사용자별 앱 데이터 폴더를 확인해 주세요.")?;
            return Ok(Self {
                root: dir.to_owned(),
                bundled_node: Some(dir.join("runtime/node.exe")),
                data: local.join("Oh My Dev Company").join("ai-office-os-data"),
            });
        }

        // A source build keeps its previous sibling data directory. A loose
        // executable outside a known Cargo output layout does not qualify.
        let target = dir.parent().ok_or(INVALID)?;
        let root = target
            .ancestors()
            .nth(3)
            .filter(|root| {
                [
                    ".runtime/rust-local/target",
                    "apps/native/target",
                    "apps/desktop/target",
                ]
                .iter()
                .any(|path| root.join(path) == target)
            })
            .ok_or(INVALID)?;
        if !root.join("dist/index.html").is_file()
            || !root.join("apps/server/native-worker.ts").is_file()
        {
            return Err("프로젝트에서 npm run build 후 다시 실행해 주세요.");
        }
        Ok(Self {
            root: root.to_owned(),
            bundled_node: None,
            data: root.parent().ok_or(INVALID)?.join("ai-office-os-data"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(root: &Path, name: &str) {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "").unwrap();
    }

    #[test]
    fn source_does_not_use_portable_profile_or_caller_directory() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("project");
        touch(&root, "apps/server/native-worker.ts");
        touch(&root, "dist/index.html");
        let source = root.join(".runtime/rust-local/target/release/omdc.exe");
        let install = Installation::resolve(&source, None).unwrap();
        assert_eq!(install.root, root);
        assert_eq!(install.data, temp.path().join("ai-office-os-data"));
        assert_eq!(install.bundled_node, None);
        assert!(Installation::resolve(&root.join("omdc.exe"), Some(temp.path())).is_err());
    }

    #[test]
    fn portable_requires_complete_matching_files_and_uses_version_independent_data() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("한글 폴더");
        let exe = root.join("omdc.exe");
        for name in [
            "runtime/node.exe",
            "omdc-check.exe",
            "package.json",
            "dist/index.html",
            "apps/server/native-worker.ts",
            "apps/server/checkedVitest.cjs",
            "packages/contracts/product.ts",
            "examples/order-flow.json",
        ] {
            touch(&root, name);
        }
        fs::create_dir(root.join("node_modules")).unwrap();
        let marker = root.join("omdc-portable.json");
        fs::write(&marker, r#"{"format":1,"version":"other"}"#).unwrap();
        assert!(Installation::resolve(&exe, Some(temp.path())).is_err());
        let manifest = serde_json::json!({"format": 1,"version":env!("CARGO_PKG_VERSION")});
        fs::write(&marker, manifest.to_string()).unwrap();
        assert!(Installation::resolve(&exe, None).is_err());
        assert!(Installation::resolve(&exe, Some(Path::new("relative"))).is_err());
        let install = Installation::resolve(&exe, Some(temp.path())).unwrap();
        assert_eq!(install.root, root);
        assert_eq!(install.bundled_node, Some(root.join("runtime/node.exe")));
        assert_eq!(
            install.data,
            temp.path().join("Oh My Dev Company/ai-office-os-data")
        );
        fs::remove_file(root.join("runtime/node.exe")).unwrap();
        assert!(Installation::resolve(&exe, Some(temp.path())).is_err());
    }
}
