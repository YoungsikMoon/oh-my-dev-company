use crate::{Error, Result, commands, now, presets, projects, uuid};
use rusqlite::{Connection, OpenFlags, TransactionBehavior, backup::Backup, params};
use serde_json::json;
use std::{fs, io, path::Path, time::Duration};

const SCHEMA: &str = include_str!("schema.sql");
const UNSAFE_PATH: &str = "데이터와 백업 폴더에 링크나 다른 종류의 파일을 사용할 수 없습니다.";
const INVALID: &str = "이전 업무의 백업 무결성을 확인할 수 없어 이관을 중단했습니다.";
const UNSUPPORTED: &str = "이 앱에서 지원하지 않는 저장 형식입니다.";

#[cfg(windows)]
pub(crate) fn is_link(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
    meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
pub(crate) fn is_link(meta: &fs::Metadata) -> bool {
    meta.is_symlink()
}

#[cfg(windows)]
fn single_link(path: &Path) -> io::Result<bool> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };
    let file = fs::File::open(path)?;
    let mut data = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: file owns the handle for the entire call and data is writable.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut data) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(data.nNumberOfLinks == 1)
}

#[cfg(unix)]
fn single_link(path: &Path) -> io::Result<bool> {
    use std::os::unix::fs::MetadataExt;
    Ok(fs::symlink_metadata(path)?.nlink() == 1)
}

// Walk from the root so a missing directory cannot hide a linked ancestor.
pub(crate) fn directory(path: &Path) -> Result<()> {
    for part in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        if !part.try_exists()? {
            let builder = &mut fs::DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            builder.create(part)?;
        }
        let meta = fs::symlink_metadata(part)?;
        if is_link(&meta) || !meta.is_dir() {
            return Err(Error::new(500, UNSAFE_PATH));
        }
    }
    Ok(())
}

fn check_files(path: &Path) -> Result<bool> {
    let mut exists = false;
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        let file = Path::new(&name);
        let meta = match fs::symlink_metadata(file) {
            Ok(meta) => meta,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
        };
        if is_link(&meta) || !meta.is_file() || !single_link(file)? {
            return Err(Error::new(500, UNSAFE_PATH));
        }
        if suffix.is_empty() {
            exists = true;
        } else if !exists {
            return Err(Error::new(500, INVALID));
        }
    }
    Ok(exists)
}

fn version(db: &Connection) -> Result<i64> {
    Ok(db.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

fn integrity(db: &Connection) -> Result<()> {
    if db.query_row("PRAGMA integrity_check(1)", [], |r| r.get::<_, String>(0))? != "ok"
        || db.prepare("PRAGMA foreign_key_check")?.exists([])?
    {
        return Err(Error::new(500, INVALID));
    }
    Ok(())
}

fn read_only(path: &Path) -> Result<Connection> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; BEGIN")?;
    Ok(db)
}

fn verify(source: &Connection, path: &Path) -> Result<()> {
    if !check_files(path)? {
        return Err(Error::new(500, INVALID));
    }
    let copy = read_only(path)?;
    if version(&copy)? != version(source)? {
        return Err(Error::new(500, INVALID));
    }
    integrity(&copy)?;
    // Include rowids, command hashes and the SSE high-water mark. Compare
    // records as they stream so a large history is not held in memory.
    for table in [
        "projects",
        "posts",
        "runs",
        "comments",
        "events",
        "commands",
        "sqlite_sequence",
        "sqlite_schema",
        "ai_global",
        "locale_origin",
        "ai_profiles",
        "ai_tool_contents",
        "chat_images",
        "members",
        "boards",
        "project_commands",
        "domains",
        "domain_memories",
        "task_routes",
        "task_completion",
        "task_goals",
        "goal_control",
        "goal_steps",
        "goal_dispatch",
        "project_memory",
        "project_knowledge",
        "knowledge_requests",
        "memory_receipts",
        "owner_drafts",
        "project_team_usage",
        "memory_changes",
        "memory_proposals",
        "director_messages",
        "report_addenda",
        "github_settings",
        "github_runs",
    ] {
        if !source
            .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")?
            .exists([table])?
        {
            continue;
        }
        let sql = format!("SELECT rowid,* FROM {table} ORDER BY rowid");
        let mut original = source.prepare(&sql)?;
        let mut restored = copy.prepare(&sql)?;
        let columns = original.column_count();
        let mut a = original.query([])?;
        let mut b = restored.query([])?;
        loop {
            match (a.next()?, b.next()?) {
                (None, None) => break,
                (Some(left), Some(right)) => {
                    for i in 0..columns {
                        if left.get_ref(i)? != right.get_ref(i)? {
                            return Err(Error::new(500, INVALID));
                        }
                    }
                }
                _ => return Err(Error::new(500, INVALID)),
            }
        }
    }
    Ok(())
}

// The caller owns BEGIN IMMEDIATE on a different connection. This excludes
// other writers from the first snapshot read through the migration commit.
fn backup_legacy(path: &Path) -> Result<()> {
    let source = read_only(path)?;
    let original = version(&source)?;
    if !matches!(original, 0 | 2 | 3) {
        return Err(Error::new(500, UNSUPPORTED));
    }
    integrity(&source)?;
    let dir = path
        .parent()
        .ok_or_else(|| Error::new(500, UNSAFE_PATH))?
        .join("backups");
    directory(&dir)?;
    let staging = tempfile::Builder::new()
        .prefix(".pending-")
        .tempdir_in(&dir)?;
    let file = staging.path().join("office.sqlite");
    {
        let mut copy = Connection::open(&file)?;
        let backup = Backup::new(&source, &mut copy)?;
        backup.run_to_completion(128, Duration::from_millis(1), None)?;
    }
    verify(&source, &file)?;
    let stamp = now().replace([':', '.'], "-");
    let target = dir.join(format!("office-v{original}-{stamp}-{}.sqlite", uuid()));
    directory(&dir)?;
    if check_files(&target)? {
        return Err(Error::new(500, UNSAFE_PATH));
    }
    fs::rename(file, &target)?;
    eprintln!(
        "업그레이드 전 로컬 백업을 확인했습니다. {}",
        target.display()
    );
    Ok(())
}

fn migrate(db: &Connection) -> Result<()> {
    db.execute_batch(include_str!("migrate_v2.sql"))?;
    let types = presets()
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect::<Vec<_>>();
    let colors = ["#4f46e5", "#008674", "#bf6312"];
    let ids = db
        .prepare("SELECT id FROM projects ORDER BY rowid")?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (i, id) in ids.iter().enumerate() {
        projects::initialize(db, id, &types, None)?;
        db.execute(
            "UPDATE projects SET color=? WHERE id=?",
            params![colors[i % colors.len()], id],
        )?;
        let (board, name): (String, String) = db.query_row(
            "SELECT id,name FROM boards WHERE projectId=? AND position=0",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        db.execute(
            "UPDATE posts SET boardId=?,workflow=CASE WHEN mode='development' THEN 'development' ELSE 'analysis' END WHERE projectId=?",
            params![board, id],
        )?;
        let mut members = projects::roster(db, Some(id))?;
        for m in members.as_array_mut().unwrap() {
            if m["role"] == "dev" {
                m["position"] = "개발".into();
            }
        }
        for workflow in ["development", "analysis"] {
            let settings = json!({
                "boardId":board, "boardName":name, "workflow":workflow,
                "collaboration":presets()[workflow]["collaboration"],
                "criteria":"", "restrictions":"", "members":members
            });
            db.execute(
                "UPDATE runs SET settings=? WHERE mode=? AND postId IN(SELECT id FROM posts WHERE projectId=?)",
                params![settings.to_string(), workflow, id],
            )?;
        }
    }
    if db.prepare(
        "SELECT 1 FROM posts WHERE boardId IS NULL UNION ALL SELECT 1 FROM runs WHERE settings IS NULL LIMIT 1"
    )?.exists([])? || db.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return Err(Error::new(500, "이전 업무의 연결을 확인할 수 없습니다."));
    }
    db.execute_batch(
        "CREATE TRIGGER fixed_scope BEFORE UPDATE OF projectId,boardId ON posts BEGIN SELECT RAISE(ABORT,'fixed scope'); END;
         CREATE TRIGGER frozen_settings BEFORE UPDATE OF settings ON runs BEGIN SELECT RAISE(ABORT,'fixed snapshot'); END;
         PRAGMA user_version=2;",
    )?;
    Ok(())
}

pub fn open(path: &Path, seed: bool) -> Result<Connection> {
    open_with_defaults(path, true, seed)
}

// A new personal office starts at the welcome screen. Never classify or
// remove projects in an existing office by looking at their IDs or names.
pub fn open_personal(path: &Path) -> Result<Connection> {
    open_with_defaults(path, false, false)
}

fn open_with_defaults(path: &Path, examples: bool, seed: bool) -> Result<Connection> {
    let memory = path == Path::new(":memory:");
    let path = if memory {
        path.to_owned()
    } else {
        std::path::absolute(path)?
    };
    let exists = if memory {
        false
    } else {
        directory(path.parent().ok_or_else(|| Error::new(500, UNSAFE_PATH))?)?;
        check_files(&path)?
    };
    let mut flags = OpenFlags::SQLITE_OPEN_READ_WRITE;
    if !exists {
        flags |= OpenFlags::SQLITE_OPEN_CREATE;
    }
    let mut db = Connection::open_with_flags(&path, flags)?;
    db.busy_timeout(Duration::from_secs(2))?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON")?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version = version(&tx)?;
    let has_projects = tx
        .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='projects'")?
        .exists([])?;
    let fresh = !exists && !has_projects && version == 0;
    match version {
        0 if fresh => {}
        0 | 2 | 3 if has_projects => backup_legacy(&path)?,
        4 if has_projects => {}
        _ => return Err(Error::new(500, UNSUPPORTED)),
    }
    tx.execute_batch(SCHEMA)?;
    // Record the upgrade decision once, before example creation. Reopening a
    // new profile with its first project must not classify it as a v1.0 user.
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS locale_origin (
        id INTEGER PRIMARY KEY CHECK(id=1), legacy INTEGER NOT NULL CHECK(legacy IN (0,1))
    ) STRICT;",
    )?;
    tx.execute(
        "INSERT OR IGNORE INTO locale_origin(id,legacy)
        SELECT 1, ? AND (EXISTS(SELECT 1 FROM projects) OR EXISTS(SELECT 1 FROM ai_global))",
        [!fresh],
    )?;
    tx.execute_batch(include_str!("agent/schema.sql"))?;
    tx.execute(
        "DELETE FROM chat_images WHERE expiresAt<=?",
        [crate::unix_millis(time::UtcDateTime::now())],
    )?;
    if version == 0 {
        migrate(&tx)?;
    }
    if version < 3 {
        tx.execute_batch(include_str!("../../../packages/contracts/migrate-v3.sql"))?;
    }
    if version < 4 {
        tx.execute_batch(include_str!("../../../packages/contracts/migrate-v4.sql"))?;
        if tx.prepare("PRAGMA foreign_key_check")?.exists([])? {
            return Err(Error::new(
                500,
                "기존 채널과 업무의 연결을 확인할 수 없습니다.",
            ));
        }
    }
    tx.execute_batch(include_str!("../../../packages/contracts/task-routes.sql"))?;
    tx.execute_batch(include_str!("../../../packages/contracts/task-goals.sql"))?;
    tx.execute_batch(include_str!("../../../packages/contracts/knowledge.sql"))?;
    tx.execute_batch(include_str!(
        "../../../packages/contracts/task-completion.sql"
    ))?;
    tx.execute_batch(include_str!(
        "../../../packages/contracts/director-messages.sql"
    ))?;
    tx.execute_batch(include_str!(
        "../../../packages/contracts/report-addenda.sql"
    ))?;
    tx.execute_batch(include_str!("../../../packages/contracts/drafts.sql"))?;
    tx.execute_batch(include_str!("../../../packages/contracts/team-usage.sql"))?;
    if fresh && examples {
        seed_projects(&tx)?;
    }
    if seed && fresh {
        commands::seed(&tx)?;
    }
    tx.commit()?;
    db.execute_batch("PRAGMA journal_mode=WAL")?;
    Ok(db)
}

pub fn legacy_profile(db: &Connection) -> Result<bool> {
    Ok(
        db.query_row("SELECT legacy FROM locale_origin WHERE id=1", [], |r| {
            r.get(0)
        })?,
    )
}

// Only called on a fresh, process-owned demo directory. No user rows are
// translated, replaced, or re-seeded when a different language is selected.
pub fn seed_demo(db: &mut Connection) -> Result<()> {
    let tx = db.transaction()?;
    // A disconnected first request may have completed its database job.
    if tx.prepare("SELECT 1 FROM projects")?.exists([])? {
        return Ok(());
    }
    seed_projects(&tx)?;
    commands::seed(&tx)?;
    crate::agent::prepare_demo(&tx)?;
    tx.commit()?;
    Ok(())
}

// Populate fresh examples only after schema migration. Historical v0 tasks
// keep their original fallback names when their roster snapshot is created.
fn seed_projects(tx: &Connection) -> Result<()> {
    let types = presets()
        .as_object()
        .ok_or_else(Error::internal)?
        .keys()
        .map(String::as_str)
        .collect::<Vec<_>>();
    for (id, name, color) in [
        ("p-demo", "주문 관리", "#4f46e5"),
        ("p-attendance", "근태 관리", "#008674"),
        ("p-tools", "사내 도구", "#bf6312"),
    ] {
        tx.execute(
            "INSERT INTO projects(id,name,color) VALUES(?,?,?)",
            params![id, crate::locale::current().seed(name), color],
        )?;
        projects::initialize(tx, id, &types, Some(&uuid()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::queries;

    #[test]
    fn profile_origin_survives_new_projects_and_legacy_upgrades() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("office.sqlite");
        let db = open_personal(&path)?;
        assert!(!legacy_profile(&db)?);
        db.execute("INSERT INTO ai_global(id,data) VALUES(1,'{}')", [])?;
        drop(db);
        let db = open_personal(&path)?;
        assert!(!legacy_profile(&db)?);
        db.execute_batch("DROP TABLE locale_origin")?;
        drop(db);
        let db = open_personal(&path)?;
        assert!(legacy_profile(&db)?);
        Ok(())
    }

    fn legacy(path: &Path) -> Result<Connection> {
        let db = Connection::open(path)?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;")?;
        db.execute_batch(SCHEMA)?;
        db.execute_batch(
            r#"INSERT INTO projects VALUES ('p','합성 프로젝트');
               INSERT INTO posts VALUES (8,'b','p','검색 조건','첫 지시','analysis',2,'t1','t2');
               INSERT INTO runs VALUES ('r','b',1,'첫 지시','analysis','succeeded',1,NULL,'t1','t2');
               INSERT INTO comments VALUES ('report','b','r',NULL,'report','완료 보고','t2','t3');
               INSERT INTO comments VALUES ('reply','b','r','report','reply','답글','t4',NULL);
               INSERT INTO events VALUES (41,'b','r',1,'round.closed','t2','{"seq":1,"status":"succeeded"}','{}');
               INSERT INTO events VALUES (42,'b',NULL,NULL,'comment.created','t4',NULL,NULL);
               DELETE FROM events WHERE id=42;
               INSERT INTO commands VALUES ('retry','hash','b',NULL,'reply');"#,
        )?;
        Ok(db)
    }

    #[test]
    fn upgrade_preserves_wal_commands_scope_and_deleted_event_cursor() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("office.sqlite");
        let original = legacy(&path)?;
        assert!(dir.path().join("office.sqlite-wal").exists());
        let upgraded = open(&path, true)?;
        assert_eq!(version(&upgraded)?, 4);
        assert_eq!(queries::cursor(&upgraded)?, 42);
        assert_eq!(queries::list(&upgraded, &json!({}))?["total"], 1);
        let run = queries::run(&upgraded, "r", &json!({}))?;
        assert_eq!(run["settings"]["workflow"], "analysis");
        assert_eq!(run["settings"]["boardName"], "일반 업무");
        assert_eq!(run["settings"]["members"].as_array().unwrap().len(), 10);
        assert_eq!(run["settings"]["members"][0]["name"], "한이든");
        assert!(
            upgraded
                .execute("UPDATE posts SET boardId=NULL", [])
                .is_err()
        );
        assert!(
            upgraded
                .execute("UPDATE runs SET settings=NULL", [])
                .is_err()
        );
        integrity(&upgraded)?;
        drop(original);
        drop(upgraded);
        let reopened = open(&path, true)?;
        let backups = fs::read_dir(dir.path().join("backups"))?.collect::<io::Result<Vec<_>>>()?;
        assert_eq!(backups.len(), 1);
        let copy = read_only(&backups[0].path())?;
        assert_eq!(version(&copy)?, 0);
        for conn in [&copy, &reopened] {
            let row: (String, String, String) = conn.query_row(
                "SELECT a.readAt,c.body,k.hash FROM commands k JOIN comments c ON k.commentId=c.id
                 JOIN comments a ON c.parentId=a.id WHERE k.key='retry'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            assert_eq!(row, ("t3".into(), "답글".into(), "hash".into()));
            assert_eq!(queries::cursor(conn)?, 42);
        }
        Ok(())
    }

    #[test]
    fn upgrade_v3_backs_up_assigned_and_unassigned_channels_once() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("office.sqlite");
        let original = legacy(&path)?;
        migrate(&original)?;
        original.execute_batch("BEGIN IMMEDIATE")?;
        original.execute_batch(include_str!("../../../packages/contracts/migrate-v3.sql"))?;
        original.execute_batch(
            r#"INSERT INTO domains VALUES('shared','p','기본',0,0,'{"share":true}');
            UPDATE boards SET domainId='shared' WHERE position=1;
            INSERT INTO domain_memories(id,domainId,text,updatedAt) VALUES('m','shared','자료','1');
            COMMIT"#,
        )?;
        let upgraded = open(&path, false)?;
        assert_eq!(version(&upgraded)?, 4);
        assert!(
            !upgraded
                .prepare("SELECT 1 FROM boards WHERE domainId IS NULL")?
                .exists([])?
        );
        assert!(
            upgraded
                .prepare("SELECT 1 FROM boards WHERE position=1 AND domainId='shared'")?
                .exists([])?
        );
        assert!(upgraded.prepare("SELECT 1 FROM boards b JOIN domains d ON d.id=b.domainId WHERE b.position=0 AND json_extract(d.settings,'$.share')=0")?.exists([])?);
        assert!(
            upgraded
                .execute("UPDATE boards SET domainId=NULL", [])
                .is_err()
        );
        drop(upgraded);
        integrity(&open(&path, false)?)?;
        let backups = fs::read_dir(dir.path().join("backups"))?.collect::<io::Result<Vec<_>>>()?;
        assert_eq!(backups.len(), 1);
        let copy = read_only(&backups[0].path())?;
        assert_eq!(version(&copy)?, 3);
        assert!(
            copy.prepare("SELECT 1 FROM boards WHERE domainId IS NULL")?
                .exists([])?
        );
        assert!(
            copy.prepare("SELECT 1 FROM domain_memories WHERE domainId='shared'")?
                .exists([])?
        );
        Ok(())
    }

    #[test]
    fn upgrade_v2_keeps_channels_and_settings_and_rolls_back_a_failed_rebuild() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("office.sqlite");
        let original = legacy(&path)?;
        migrate(&original)?;
        let snapshot = queries::run(&original, "r", &json!({}))?;
        original.execute_batch("CREATE INDEX root_board_name ON projects(name)")?;
        assert!(open(&path, false).is_err());
        assert_eq!(version(&original)?, 2);
        assert!(original.prepare("SELECT domainId FROM boards").is_err());
        original.execute_batch("DROP INDEX root_board_name")?;
        let upgraded = open(&path, false)?;
        assert_eq!(version(&upgraded)?, 4);
        assert!(
            upgraded
                .prepare("SELECT 1 FROM boards WHERE domainId IS NOT NULL AND id=?")?
                .exists([snapshot["settings"]["boardId"].as_str().unwrap()])?
        );
        assert!(
            upgraded
                .prepare("SELECT 1 FROM domains WHERE json_extract(settings,'$.share')=0")?
                .exists([])?
        );
        assert_eq!(queries::run(&upgraded, "r", &json!({}))?, snapshot);
        integrity(&upgraded)?;
        let backups = fs::read_dir(dir.path().join("backups"))?.collect::<io::Result<Vec<_>>>()?;
        assert_eq!(backups.len(), 2);
        for file in backups {
            assert!(file.file_name().to_string_lossy().starts_with("office-v2-"));
            assert_eq!(version(&read_only(&file.path())?)?, 2);
        }
        Ok(())
    }

    #[test]
    fn failed_upgrade_rolls_back_and_rejects_invalid_sources() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("office.sqlite");
        let db = legacy(&path)?;
        db.execute_batch("PRAGMA user_version=99")?;
        assert!(open(&path, false).is_err());
        db.execute_batch(
            "PRAGMA user_version=0; PRAGMA foreign_keys=OFF; UPDATE commands SET postId='missing'",
        )?;
        assert!(open(&path, false).is_err());
        assert!(!dir.path().join("backups").exists());
        db.execute_batch("UPDATE commands SET postId='b'; CREATE TABLE old_events(x TEXT)")?;
        assert!(open(&path, false).is_err());
        assert_eq!(version(&db)?, 0);
        assert_eq!(queries::cursor(&db)?, 42);
        assert!(db.prepare("SELECT boardId FROM posts").is_err());
        assert!(dir.path().join("backups").exists());
        Ok(())
    }

    #[test]
    fn first_personal_launch_is_empty_and_existing_offices_keep_all_projects() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let personal = dir.path().join("personal.sqlite");
        for _ in 0..2 {
            let db = open_personal(&personal)?;
            assert_eq!(projects::list(&db)?, serde_json::json!([]));
        }
        let existing = dir.path().join("existing.sqlite");
        let before = projects::list(&open(&existing, true)?)?;
        assert_eq!(before.as_array().unwrap().len(), 3);
        assert_eq!(projects::list(&open_personal(&existing)?)?, before);
        Ok(())
    }

    #[test]
    fn empty_workspace_stays_empty_and_hard_links_are_rejected() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("office.sqlite");
        let db = open(&path, false)?;
        db.execute_batch(
            "DELETE FROM boards; DELETE FROM domains; DELETE FROM members; DELETE FROM projects",
        )?;
        drop(db);
        let db = open(&path, true)?;
        assert!(!db.prepare("SELECT 1 FROM projects")?.exists([])?);
        drop(db);
        fs::hard_link(&path, dir.path().join("alias.sqlite"))?;
        assert!(open(&path, false).is_err());
        Ok(())
    }
}
