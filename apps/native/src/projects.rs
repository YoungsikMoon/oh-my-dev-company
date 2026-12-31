//! Project configuration and immutable, per-run workspace snapshots.
use crate::{Error, Result, digest, now, presets, uuid};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde_json::{Map, Value, json};
use std::{collections::HashSet, path::PathBuf};

fn invalid(message: &str) -> Error {
    Error::new(422, message)
}

fn conflict(message: &str) -> Error {
    Error::new(409, message)
}

fn missing() -> Error {
    Error::new(404, "항목을 찾을 수 없습니다.")
}

fn fields(body: &Value, allowed: &[&str]) -> Result<()> {
    if !body
        .as_object()
        .is_some_and(|obj| obj.keys().all(|k| allowed.contains(&k.as_str())))
    {
        return Err(invalid("요청 항목을 확인해 주세요."));
    }
    Ok(())
}

// Web clients measure string limits in UTF-16 code units before trimming.
fn text(value: &Value, max: usize, required: bool) -> Result<&str> {
    value
        .as_str()
        .filter(|s| !s.contains('\0') && s.encode_utf16().count() <= max)
        .map(|s| s.trim_matches(crate::input::is_js_whitespace))
        .filter(|s| !required || !s.is_empty())
        .ok_or_else(|| invalid("필수 내용과 글자 수를 확인해 주세요."))
}

pub fn create_path(body: &Value) -> Result<&str> {
    text(&body["path"], 1024, true)
}

fn flag(value: &Value) -> Result<bool> {
    value
        .as_bool()
        .ok_or_else(|| invalid("사용 여부를 확인해 주세요."))
}

fn workflow(value: &Value) -> Result<&str> {
    value
        .as_str()
        .filter(|&s| presets().get(s).is_some())
        .ok_or_else(|| invalid("업무 유형을 확인해 주세요."))
}

fn appearance(body: &Value) -> Result<(&str, &str, &str)> {
    let icon = text(&body["icon"], 60, true)?;
    if !matches!(
        icon,
        "folder"
            | "list"
            | "code"
            | "bug"
            | "search"
            | "palette"
            | "light"
            | "star"
            | "box"
            | "book"
    ) {
        return Err(invalid("아이콘을 선택해 주세요."));
    }
    let name = text(&body["name"], 60, true)?;
    let description = if body["description"].is_null() {
        ""
    } else {
        text(&body["description"], 500, false)?
    };
    Ok((name, icon, description))
}

fn project_color(body: &Value) -> Result<&str> {
    let color = text(&body["color"], 60, true)?;
    if color.len() != 7
        || !color.starts_with('#')
        || !color[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(invalid("색상을 확인해 주세요."));
    }
    Ok(color)
}

// Roles are stable across projects. Employee IDs and editable profiles are not shared.
pub fn initialize(db: &Connection, id: &str, types: &[&str], parent: Option<&str>) -> Result<()> {
    // No translations during the legacy v0 migration or on subsequent reads.
    let english = parent.is_some() && crate::locale::current().language == "en";
    let team = crate::CONTRACT["defaultTeam"]
        .as_object()
        .expect("generated team profiles");
    let mut member =
        db.prepare("INSERT INTO members(id,projectId,role,profile) VALUES(?,?,?,?)")?;
    for (role, defaults) in team {
        let mut profile = defaults.clone();
        if parent.is_none() {
            // An older task without a recorded roster used the historical aliases.
            profile["name"] = crate::CONTRACT["legacyTeamNames"][role].clone();
        } else if english {
            crate::locale::localize_defaults(&mut profile);
        }
        profile["instructions"] = "".into();
        profile["skills"] = json!([]);
        profile["active"] = true.into();
        member.execute(params![uuid(), id, role, profile.to_string()])?;
    }
    let mut board = db.prepare(if let Some(parent) = parent {
        db.execute(include_str!("../../../packages/contracts/default-domain.sql"), [parent, id])?;
        if english {
            db.execute("UPDATE domains SET name=? WHERE id=? AND projectId=?",
               params![crate::locale::english("기본"),parent,id])?;
        }
        "INSERT INTO boards(id,projectId,name,position,icon,workflow,collaboration,domainId) VALUES(?,?,?,?,?,?,?,?)"
    } else {
        // The legacy v0 -> v2 step precedes domains. v4 assigns these channels.
        "INSERT INTO boards(id,projectId,name,position,icon,workflow,collaboration) VALUES(?,?,?,?,?,?,?)"
    })?;
    let count = board.parameter_count();
    for (index, &flow) in types.iter().enumerate() {
        let mut preset = presets()[flow].clone();
        if english {
            crate::locale::localize_defaults(&mut preset);
        }
        board.execute(
            &params![
                uuid(),
                id,
                preset["name"].as_str(),
                index as i64,
                preset["icon"].as_str(),
                flow,
                preset["collaboration"].as_str(),
                parent
            ][..count],
        )?;
    }
    Ok(())
}

fn members(db: &Connection, id: Option<&str>) -> Result<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT id,projectId,role,profile FROM members WHERE ?1 IS NULL OR projectId=?1 ORDER BY rowid"
    )?;
    let mut rows = stmt.query([id])?;
    let mut all = Vec::new();
    while let Some(row) = rows.next()? {
        let mut member = Map::new();
        for key in ["id", "projectId", "role"] {
            member.insert(key.to_owned(), Value::String(row.get(key)?));
        }
        let mut profile: Map<String, Value> =
            serde_json::from_str(&row.get::<_, String>("profile")?)?;
        member.append(&mut profile);
        all.push(Value::Object(member));
    }
    Ok(all)
}

pub fn roster(db: &Connection, id: Option<&str>) -> Result<Value> {
    Ok(Value::Array(members(db, id)?))
}

pub fn list(db: &Connection) -> Result<Value> {
    // All reads must agree on domain and board ownership and counts.
    let tx = if db.is_autocommit() {
        Some(db.unchecked_transaction()?)
    } else {
        None
    };
    let mut all = Map::new();
    let mut stmt = db.prepare("SELECT * FROM projects ORDER BY rowid")?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let folder: Option<String> = r.get("folder")?;
        let folder: Option<Value> = folder.as_deref().map(serde_json::from_str).transpose()?;
        let id: String = r.get("id")?;
        let project = json!({
            "id":id, "name":r.get::<_,String>("name")?, "icon":r.get::<_,String>("icon")?,
            "color":r.get::<_,String>("color")?, "description":r.get::<_,String>("description")?,
            "version":r.get::<_,i64>("version")?, "folder":folder, "archived":r.get::<_,bool>("archived")?,
            "total":0, "running":0, "unread":0, "unreadReports":0, "boards":[], "members":[], "domains":[]
        });
        all.insert(id, project);
    }
    for member in members(db, None)? {
        let project = all
            .get_mut(member["projectId"].as_str().ok_or_else(missing)?)
            .ok_or_else(missing)?;
        project["members"].as_array_mut().unwrap().push(member);
    }
    let mut stmt = db.prepare(include_str!("../../../packages/contracts/domains.sql"))?;
    let mut rows = stmt.query([None::<&str>; 2])?;
    while let Some(r) = rows.next()? {
        let owner: String = r.get("projectId")?;
        let project = all.get_mut(&owner).ok_or_else(missing)?;
        let domain = serde_json::from_str(&r.get::<_, String>("domain")?)?;
        project["domains"].as_array_mut().unwrap().push(domain);
    }
    let mut stmt = db.prepare(include_str!("../../../packages/contracts/board-totals.sql"))?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let owner: String = r.get("projectId")?;
        let project = all.get_mut(&owner).ok_or_else(missing)?;
        let mut board = json!({
            "id":r.get::<_,String>("id")?, "name":r.get::<_,String>("name")?,
            "description":r.get::<_,String>("description")?, "projectId":owner, "icon":r.get::<_,String>("icon")?,
            "domainId":r.get::<_,Option<String>>("domainId")?,
            "position":r.get::<_,i64>("position")?, "workflow":r.get::<_,String>("workflow")?,
            "collaboration":r.get::<_,String>("collaboration")?,
            "archived":r.get::<_,bool>("archived")?, "active":r.get::<_,bool>("active")?
        });
        workflow(&board["workflow"])?;
        board["domainCounts"] = json!({"running":r.get::<_,i64>("domainRunning")?,
             "unreadReports":r.get::<_,i64>("domainUnreadReports")?});
        for (field, aggregate) in [
            ("total", "projectTotal"),
            ("running", "projectRunning"),
            ("unread", "projectUnread"),
            ("unreadReports", "projectUnreadReports"),
        ] {
            board[field] = r.get::<_, i64>(field)?.into();
            project[field] = r.get::<_, i64>(aggregate)?.into();
        }
        project["boards"].as_array_mut().unwrap().push(board);
    }
    if let Some(tx) = tx {
        tx.commit()?;
    }
    Ok(Value::Array(all.into_iter().map(|(_, p)| p).collect()))
}

pub fn active_board(db: &Connection, project_id: &str, board_id: Option<&str>) -> Result<Value> {
    let board = db.query_row(
        "SELECT b.id,b.domainId,b.name,b.workflow,b.collaboration,b.active,b.archived,
         d.name AS domainName,(p.archived OR d.archived) AS inactive,p.folder
         FROM boards b JOIN projects p ON b.projectId=p.id
         JOIN domains d ON d.id=b.domainId AND d.projectId=p.id
         WHERE p.id=?1 AND (b.id=?2 OR (?2 IS NULL AND b.position=0))",
        params![project_id, board_id],
        |r| Ok(json!({
            "id":r.get::<_,String>("id")?, "name":r.get::<_,String>("name")?,
            "domainId":r.get::<_,String>("domainId")?, "domainName":r.get::<_,String>("domainName")?,
            "workflow":r.get::<_,String>("workflow")?, "collaboration":r.get::<_,String>("collaboration")?,
            "active":r.get::<_,i64>("active")?, "archived":r.get::<_,i64>("archived")?,
            "inactive":r.get::<_,i64>("inactive")?, "folder":r.get::<_,Option<String>>("folder")?
        }))
    ).optional()?.ok_or_else(missing)?;
    if board_id.is_none() && !board["folder"].is_null() {
        return Err(missing());
    }
    if board["active"] == 0 || board["archived"] == 1 || board["inactive"] == 1 {
        return Err(conflict(
            "보관 또는 사용 중지된 업무 공간입니다. 설정에서 복원해 주세요.",
        ));
    }
    Ok(board)
}

pub fn snapshot(
    db: &Connection,
    project_id: &str,
    board_id: Option<&str>,
    input: &Value,
) -> Result<Value> {
    let board = active_board(db, project_id, board_id)?;
    let flow = workflow(if input["workflow"].is_null() {
        &board["workflow"]
    } else {
        &input["workflow"]
    })?;
    let collaboration = if board["workflow"] == flow {
        // A saved collaboration description may have been edited. Keep it
        // intact even if it looks exactly like a built-in label.
        board["collaboration"].clone()
    } else {
        let mut fallback = presets()[flow]["collaboration"].clone();
        if crate::locale::current().language == "en" {
            crate::locale::localize_defaults(&mut fallback);
        }
        fallback
    };
    let mut active = members(db, Some(project_id))?;
    active.retain(|member| member["active"] == true);
    Ok(json!({
        "boardId":board["id"], "boardName":board["name"], "workflow":flow, "collaboration":collaboration,
        "route":{"domainId":board["domainId"],"domainName":board["domainName"],"boardId":board["id"],"boardName":board["name"]},
        "criteria":input["criteria"].as_str().unwrap_or_default(),
        "restrictions":input["restrictions"].as_str().unwrap_or_default(), "members":active
    }))
}

fn update_member(db: &Connection, id: &str, b: &Value) -> Result<()> {
    fields(
        b,
        &[
            "id",
            "name",
            "role",
            "position",
            "projectId",
            "manager",
            "specialty",
            "responsibility",
            "skills",
            "instructions",
            "active",
        ],
    )?;
    let all = members(db, Some(id))?;
    let member = all
        .iter()
        .find(|m| m["id"] == b["id"] && m["role"] == b["role"] && m["projectId"] == b["projectId"])
        .ok_or_else(missing)?;
    let active = flag(&b["active"])?;
    let manager = if b.get("manager") == Some(&Value::Null) {
        None
    } else {
        Some(text(&b["manager"], 60, true)?)
    };
    let role = member["role"].as_str().ok_or_else(missing)?;
    if role == "lead" && (!active || manager.is_some()) {
        return Err(invalid(
            "기술이사는 활성 상태로 유지하고 상급자를 두지 않습니다.",
        ));
    }
    if role != "lead" && manager.is_none() {
        return Err(invalid("상위 책임자를 선택해 주세요."));
    }
    let mut seen = HashSet::from([role]);
    let mut current = manager;
    while let Some(parent) = current {
        if !seen.insert(parent) {
            return Err(invalid("본인 또는 하위 직원에게 보고할 수 없습니다."));
        }
        let supervisor = all
            .iter()
            .find(|m| m["role"] == parent)
            .ok_or_else(missing)?;
        current = supervisor["manager"].as_str();
    }
    let raw = b["skills"]
        .as_array()
        .filter(|a| a.len() <= 20)
        .ok_or_else(|| invalid("스킬은 20개까지 설정할 수 있습니다."))?;
    let mut skills = Vec::new();
    for skill in raw {
        let name = text(skill, 80, true)?;
        if !skills.contains(&name) {
            skills.push(name);
        }
    }
    let profile = json!({
        "name":text(&b["name"],40,true)?, "position":text(&b["position"],40,true)?,
        "specialty":text(&b["specialty"],500,false)?,
        "responsibility":text(&b["responsibility"],500,false)?,
        "instructions":text(&b["instructions"],2000,false)?,
        "active":active, "manager":manager, "skills":skills
    });
    db.execute(
        "UPDATE members SET profile=? WHERE projectId=? AND id=?",
        params![profile.to_string(), id, member["id"].as_str()],
    )?;
    Ok(())
}

fn save_board(db: &Connection, id: &str, b: &Value) -> Result<String> {
    let (name, icon, description) = appearance(b)?;
    let existing = b.get("boardId");
    let board_id = match existing {
        Some(v) => text(v, 60, true)?.to_owned(),
        None => uuid(),
    };
    let active = flag(&b["active"])?;
    let archived = flag(&b["archived"])?;
    let prior: Option<String> = if existing.is_some() {
        db.query_row(
            "SELECT domainId FROM boards WHERE projectId=? AND id=?",
            params![id, board_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(missing)?
    } else {
        None
    };
    let domain_id = match b.get("domainId") {
        None => prior.as_deref(),
        Some(Value::Null) => None,
        Some(value) => Some(text(value, 60, true)?),
    };
    if existing.is_some() && prior.as_deref() != domain_id {
        return Err(conflict("채널 위치는 이동 메뉴에서 변경해 주세요."));
    }
    let domain_id = domain_id.ok_or_else(|| invalid("채널이 속할 도메인을 선택해 주세요."))?;
    let domain_archived: bool = db
        .query_row(
            "SELECT archived FROM domains WHERE projectId=? AND id=?",
            [id, domain_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(missing)?;
    if domain_archived {
        return Err(conflict("보관된 도메인입니다. 복원한 뒤 변경해 주세요."));
    }
    if db
        .prepare("SELECT 1 FROM boards WHERE projectId=? AND name=? AND id<>? AND domainId IS ?")?
        .exists(params![id, name, board_id, domain_id])?
    {
        return Err(conflict(
            "같은 이름의 채널이 있습니다. 보관된 채널도 확인해 주세요.",
        ));
    }
    if archived || !active {
        if !db
            .prepare(
                "SELECT 1 FROM boards WHERE projectId=? AND id<>? AND active=1 AND archived=0 AND (domainId IS NULL OR domainId IN (SELECT id FROM domains WHERE archived=0))",
            )?
            .exists(params![id, board_id])?
        {
            return Err(conflict("사용 중인 채널을 하나 이상 남겨 주세요."));
        }
        if db
            .prepare("SELECT 1 FROM active_work WHERE boardId=?")?
            .exists([&board_id])?
        {
            return Err(conflict("진행 중인 업무가 있는 채널은 닫을 수 없습니다."));
        }
    }
    let flow = workflow(&b["workflow"])?;
    let collaboration = text(&b["collaboration"], 500, true)?;
    let sql = if existing.is_some() {
        "UPDATE boards SET name=?,description=?,icon=?,active=?,archived=?,workflow=?,collaboration=? WHERE id=? AND projectId=? AND domainId IS ?"
    } else {
        "INSERT INTO boards(name,description,icon,active,archived,workflow,collaboration,id,projectId,domainId,position)
         VALUES(?,?,?,?,?,?,?,?,?,?,(SELECT count(*) FROM boards WHERE projectId=?9))"
    };
    db.execute(
        sql,
        params![
            name,
            description,
            icon,
            active,
            archived,
            flow,
            collaboration,
            board_id,
            id,
            domain_id
        ],
    )?;
    Ok(board_id)
}

fn reorder(db: &Connection, id: &str, ids: &Value) -> Result<()> {
    let mut stmt = db.prepare("SELECT id FROM boards WHERE projectId=?")?;
    let mut existing = stmt
        .query_map([id], |r| r.get(0))?
        .collect::<rusqlite::Result<HashSet<String>>>()?;
    let ids = ids
        .as_array()
        .filter(|a| {
            a.len() == existing.len()
                && a.iter()
                    .all(|v| v.as_str().is_some_and(|s| existing.remove(s)))
        })
        .ok_or_else(|| invalid("현재 프로젝트의 모든 채널을 한 번씩 선택해 주세요."))?;
    // Move all old positions out of the destination range before swapping.
    db.execute(
        "UPDATE boards SET position=-position-1 WHERE projectId=?",
        [id],
    )?;
    let mut update = db.prepare("UPDATE boards SET position=? WHERE projectId=? AND id=?")?;
    for (i, board) in ids.iter().enumerate() {
        update.execute(params![i as i64, id, board.as_str()])?;
    }
    Ok(())
}

fn check_name(db: &Connection, name: &str, id: &str) -> Result<()> {
    if db
        .prepare("SELECT 1 FROM projects WHERE name=? COLLATE NOCASE AND id<>?")?
        .exists([name, id])?
    {
        return Err(conflict("같은 이름의 프로젝트가 있습니다."));
    }
    Ok(())
}

fn roots(folder: &Value) -> Vec<PathBuf> {
    ["path", "gitRoot", "gitCommon"]
        .into_iter()
        .filter_map(|k| folder[k].as_str().filter(|p| !p.is_empty()))
        .map(|s| {
            if cfg!(windows) {
                PathBuf::from(s.to_lowercase())
            } else {
                PathBuf::from(s)
            }
        })
        .collect()
}

fn create(db: &Connection, id: &str, b: &Value, folder: Option<&Value>) -> Result<Value> {
    create_path(b)?;
    let folder = folder
        .filter(|f| f["path"].as_str().is_some_and(|p| !p.is_empty()))
        .ok_or_else(|| invalid("읽을 수 있는 로컬 프로젝트 폴더를 선택해 주세요."))?;
    let color = project_color(b)?;
    let (name, icon, description) = appearance(b)?;
    let selected = b["presets"]
        .as_array()
        .filter(|a| {
            !a.is_empty()
                && a.len() <= presets().as_object().map_or(0, Map::len)
                && a.iter().enumerate().all(|(i, v)| !a[..i].contains(v))
        })
        .ok_or_else(|| invalid("기본 채널을 하나 이상 중복 없이 선택해 주세요."))?;
    let types = selected.iter().map(workflow).collect::<Result<Vec<_>>>()?;
    check_name(db, name, id)?;

    // Inspection returned canonical paths. Check ownership again under the write lock
    // using path components so sibling folders such as repo and repo2 stay distinct.
    let requested = roots(folder);
    let mut stmt = db.prepare("SELECT folder FROM projects WHERE folder IS NOT NULL")?;
    for raw in stmt.query_map([], |r| r.get::<_, String>(0))? {
        let existing = roots(&serde_json::from_str(&raw?)?);
        if requested.iter().any(|a| {
            existing
                .iter()
                .any(|b| a.starts_with(b) || b.starts_with(a))
        }) {
            return Err(conflict(
                "등록한 프로젝트와 폴더가 겹치거나 같은 Git 저장소를 사용합니다.",
            ));
        }
    }
    db.execute(
        "INSERT INTO projects(id,name,description,folder,icon,color) VALUES(?,?,?,?,?,?)",
        params![id, name, description, folder.to_string(), icon, color],
    )?;
    initialize(db, id, &types, Some(&uuid()))?;
    db.execute(
        include_str!("../../../packages/contracts/inherit-autonomy.sql"),
        [id],
    )?;
    Ok(json!({"projectId":id,"version":1}))
}

fn has_open_run(db: &Connection, id: &str) -> Result<bool> {
    Ok(db
        .prepare("SELECT 1 FROM active_work WHERE projectId=?")?
        .exists([id])?)
}

fn delete_archived(db: &Connection, id: &str) -> Result<()> {
    // Keep consumed keys without retaining payloads. A late registration retry
    // cannot recreate the project. No project files are touched.
    db.execute("UPDATE project_commands SET hash='',result='{}' WHERE json_extract(result,'$.projectId')=?", [id])?;
    db.execute(
        "INSERT INTO project_commands(key,hash,result)
        SELECT key,'','{}' FROM commands WHERE postId IN (SELECT id FROM posts WHERE projectId=?)",
        [id],
    )?;
    for table in ["commands", "events", "comments", "runs"] {
        db.execute(
            &format!(
                "DELETE FROM {table} WHERE postId IN (SELECT id FROM posts WHERE projectId=?)"
            ),
            [id],
        )?;
    }
    for table in [
        "events",
        "posts",
        "boards",
        "domains",
        "members",
        "ai_profiles",
    ] {
        db.execute(&format!("DELETE FROM {table} WHERE projectId=?"), [id])?;
    }
    db.execute("DELETE FROM projects WHERE id=?", [id])?;
    Ok(())
}

fn safe_integer(value: &Value) -> Option<i64> {
    value
        .as_f64()
        .filter(|v| v.fract() == 0.0 && v.abs() <= 9_007_199_254_740_991.0)
        .map(|v| v as i64)
}

fn edit(db: &Connection, action: &str, id: &str, b: &Value) -> Result<Value> {
    let (version, archived, name): (i64, bool, String) = db
        .query_row(
            "SELECT version,archived,name FROM projects WHERE id=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .ok_or_else(missing)?;
    if version != safe_integer(&b["version"]).ok_or_else(|| invalid("설정 버전이 필요합니다."))?
    {
        return Err(conflict(
            "다른 창에서 설정이 바뀌었습니다. 최신 내용을 확인해 주세요.",
        ));
    }
    let mut result = json!({"projectId":id,"version":version+1});
    if action == "delete" {
        if !archived {
            return Err(conflict(
                "보관함에 있는 프로젝트만 영구 삭제할 수 있습니다.",
            ));
        }
        if b["confirmName"] != name {
            return Err(invalid("프로젝트 이름을 정확히 입력해 주세요."));
        }
        if has_open_run(db, id)? {
            return Err(conflict(
                "진행 중인 업무가 있는 프로젝트는 삭제할 수 없습니다.",
            ));
        }
        delete_archived(db, id)?;
        return Ok(result);
    }
    if archived && action != "settings" {
        return Err(conflict("보관된 프로젝트입니다. 복원한 뒤 변경해 주세요."));
    }
    match action {
        "settings" => {
            let color = project_color(b)?;
            let (name, icon, description) = appearance(b)?;
            let archived = flag(&b["archived"])?;
            check_name(db, name, id)?;
            if archived && has_open_run(db, id)? {
                return Err(conflict(
                    "진행 중인 업무가 있는 프로젝트는 보관할 수 없습니다.",
                ));
            }
            db.execute(
                "UPDATE projects SET name=?,description=?,color=?,icon=?,archived=? WHERE id=?",
                params![name, description, color, icon, archived, id],
            )?;
        }
        "boards" => result["boardId"] = save_board(db, id, b)?.into(),
        "order" => reorder(db, id, &b["ids"])?,
        "members" => update_member(db, id, &b["member"])?,
        _ => return Err(missing()),
    }
    db.execute(
        "UPDATE projects SET version=version+1,orderChanges=orderChanges+? WHERE id=?",
        params![action == "order", id],
    )?;
    Ok(result)
}

// Accepted configuration keys are ASCII and the only numeric field is version.
// Match the original server's recursively sorted JSON.stringify, including
// undefined projectId becoming null in the registration tuple.
fn request_hash(action: &str, id: Option<&str>, body: &Value) -> Result<String> {
    let allowed: &[&str] = match action {
        "create" => &["name", "description", "icon", "path", "color", "presets"],
        "settings" => &[
            "name",
            "description",
            "icon",
            "color",
            "archived",
            "version",
        ],
        "delete" => &["version", "confirmName"],
        "boards" => &[
            "domainId",
            "name",
            "description",
            "icon",
            "active",
            "archived",
            "workflow",
            "collaboration",
            "boardId",
            "version",
        ],
        "order" => &["ids", "version"],
        "members" => &["member", "version"],
        _ => return Err(missing()),
    };
    fields(body, allowed)?;
    let mut tuple = json!([action, id, body]);
    if let Some(version) = safe_integer(&body["version"]) {
        tuple[2]["version"] = version.into();
    }
    tuple.sort_all_objects();
    Ok(digest(&tuple.to_string()))
}

fn replay(db: &Connection, key: &str, hash: &str) -> Result<Option<Value>> {
    let row: Option<(String, String)> = db
        .query_row(
            "SELECT hash,result FROM project_commands WHERE key=?",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((old, result)) = row else {
        return Ok(None);
    };
    if old.is_empty() {
        return Err(conflict("영구 삭제된 프로젝트의 요청입니다."));
    }
    if old != hash {
        return Err(conflict("같은 요청 키에 다른 설정이 전달됐습니다."));
    }
    Ok(Some(serde_json::from_str(&result)?))
}

// Check before filesystem inspection. A retry must still work if the folder moved.
pub fn prior(
    db: &Connection,
    key: &str,
    action: &str,
    id: Option<&str>,
    body: &Value,
) -> Result<Option<Value>> {
    replay(db, key, &request_hash(action, id, body)?)
}

pub fn configure(
    db: &mut Connection,
    key: &str,
    action: &str,
    id: Option<&str>,
    body: &Value,
    folder: Option<&Value>,
) -> Result<Value> {
    let hash = request_hash(action, id, body)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(result) = replay(&tx, key, &hash)? {
        return Ok(result);
    }
    if tx
        .prepare("SELECT 1 FROM commands WHERE key=?")?
        .exists([key])?
    {
        return Err(conflict("이미 사용한 요청 키입니다."));
    }
    let project_id = id.map(str::to_owned).unwrap_or_else(uuid);
    let result = if action == "create" {
        create(&tx, &project_id, body, folder)?
    } else {
        edit(&tx, action, &project_id, body)?
    };
    tx.execute(
        "INSERT INTO project_commands(key,hash,result) VALUES(?,?,?)",
        params![key, hash, result.to_string()],
    )?;
    if action != "delete" {
        tx.execute(
            "INSERT INTO events(projectId,kind,createdAt) VALUES(?,'project.changed',?)",
            params![project_id, now()],
        )?;
    }
    tx.commit()?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn registration() -> Value {
        json!({"name":"물류","path":"/native/warehouse","color":"#335577","icon":"box","presets":["general","development"]})
    }

    fn fixture() -> Result<(Connection, String)> {
        let mut db = crate::db::open(Path::new(":memory:"), false)?;
        let folder = json!({"path":"/native/warehouse","gitRoot":"/native/warehouse","gitCommon":"/native/warehouse/.git","branch":"main","guides":[],"skills":[]});
        let created = configure(
            &mut db,
            "create",
            "create",
            None,
            &registration(),
            Some(&folder),
        )?;
        Ok((db, created["projectId"].as_str().unwrap().to_owned()))
    }

    fn project(db: &Connection, id: &str) -> Result<Value> {
        Ok(list(db)?
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == id)
            .unwrap()
            .clone())
    }

    #[test]
    fn nested_keys_match_node_request_digest() -> Result<()> {
        // Generated with the original Object.keys(...).sort() replacer and Node SHA-256.
        let body = json!({"version":1.0,"member":{"role":"dev","skills":["검토","검토","분석"],"active":true,"name":"유진"}});
        assert_eq!(
            request_hash("members", Some("p-demo"), &body)?,
            "31bbf043b42e3f17ee4e4a9ca390cb6c6840a9d0dae5d4aadea5a445a1627b49"
        );
        Ok(())
    }

    #[test]
    fn only_new_projects_inherit_explicit_autonomy_for_their_registered_folder() -> Result<()> {
        let (mut db, old) = fixture()?;
        let policy = json!({
            "enabled":true,"inherit":true,"discover":true,"share":true,"parallel":true,
            "review":true,"repair":false,"commit":false,"apply":false
        });
        db.execute(
            "INSERT INTO ai_global(id,data) VALUES(1,?)",
            [json!({"version":2,"system":{"autonomy":policy}}).to_string()],
        )?;
        let mut body = registration();
        body["name"] = "새 프로젝트".into();
        body["path"] = "/native/new".into();
        let folder = json!({"path":"/native/new","gitRoot":"/native/new"});
        let result = configure(&mut db, "new", "create", None, &body, Some(&folder))?;
        let id = result["projectId"].as_str().unwrap();
        let data = crate::queries::ai(&db, id)?;
        assert_eq!(data["project"]["autonomy"], policy);
        assert_eq!(data["project"]["discoveryFolders"], json!(["."]));
        assert_eq!(data["project"]["enabled"], true);
        assert!(data.get("autonomyRoot").is_none());
        assert_eq!(crate::queries::ai(&db, &old)?["project"]["enabled"], false);
        db.execute(
            "UPDATE projects SET folder=? WHERE id=?",
            [json!({"path":"/native/moved"}).to_string(), id.to_owned()],
        )?;
        let moved = crate::queries::ai(&db, id)?;
        assert_eq!(moved["project"]["enabled"], false);
        assert!(moved["project"].get("discoveryFolders").is_none());
        Ok(())
    }

    #[test]
    fn registration_replay_and_git_ownership_are_checked_before_writing() -> Result<()> {
        let (mut db, id) = fixture()?;
        let replayed = configure(&mut db, "create", "create", None, &registration(), None)?;
        assert_eq!(replayed["projectId"], id);
        let mut other = registration();
        other["name"] = "다른 프로젝트".into();
        other["path"] = "/native/other".into();
        assert!(prior(&db, "create", "create", None, &other).is_err());
        let folder = json!({"path":"/native/other","gitCommon":"/native/warehouse/.git"});
        assert!(configure(&mut db, "other", "create", None, &other, Some(&folder)).is_err());
        let count: i64 = db.query_row(
            "SELECT count(*) FROM events WHERE projectId=?",
            [&id],
            |r| r.get(0),
        )?;
        assert_eq!(count, 1);
        Ok(())
    }

    #[test]
    fn board_order_and_member_changes_preserve_previous_snapshot() -> Result<()> {
        let (mut db, id) = fixture()?;
        let p = project(&db, &id)?;
        let first = &p["boards"][0]["id"];
        let second = &p["boards"][1]["id"];
        assert!(active_board(&db, &id, None).is_err());
        let before = snapshot(&db, &id, first.as_str(), &json!({}))?;
        assert_eq!(p["domains"][0]["share"], false);
        assert_eq!(p["boards"][0]["domainId"], p["domains"][0]["id"]);
        assert_eq!(before["route"]["domainId"], p["domains"][0]["id"]);
        assert_eq!(before["route"]["boardId"], *first);
        let duplicate = json!({"ids":[first,first],"version":1});
        assert!(configure(&mut db, "order", "order", Some(&id), &duplicate, None).is_err());
        let reorder = json!({"ids":[second,first],"version":1});
        configure(&mut db, "order", "order", Some(&id), &reorder, None)?;
        assert_eq!(project(&db, &id)?["boards"][0]["id"], *second);
        let mut dev = p["members"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["role"] == "dev")
            .unwrap()
            .clone();
        dev["manager"] = "dev".into();
        let invalid = json!({"member":dev,"version":2});
        assert!(configure(&mut db, "member", "members", Some(&id), &invalid, None).is_err());
        dev["manager"] = "lead".into();
        dev["active"] = false.into();
        dev["skills"] = json!(["검토", " 검토 ", "분석"]);
        let change = json!({"member":dev,"version":2});
        configure(&mut db, "member", "members", Some(&id), &change, None)?;
        let after = snapshot(&db, &id, first.as_str(), &json!({"workflow":"idea"}))?;
        assert_eq!(before["members"].as_array().unwrap().len(), 10);
        assert_eq!(after["members"].as_array().unwrap().len(), 9);
        assert_eq!(after["collaboration"], presets()["idea"]["collaboration"]);
        let current = project(&db, &id)?;
        let updated = current["members"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["role"] == "dev")
            .unwrap();
        assert_eq!(updated["skills"], json!(["검토", "분석"]));
        Ok(())
    }

    #[test]
    fn archive_and_delete_protect_running_work_and_retire_all_keys() -> Result<()> {
        let (mut db, id) = fixture()?;
        let board = &project(&db, &id)?["boards"][0]["id"];
        db.execute(
            "INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
                    VALUES('work',?,?,'물류','검토','analysis','t','t')",
            params![id, board.as_str()],
        )?;
        db.execute_batch(
            "INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt)
             VALUES('done','work',1,'검토','analysis','succeeded','t','t'),
                   ('open','work',2,'검토','analysis','running','t',NULL);
             INSERT INTO comments(id,postId,runId,kind,body,createdAt)
             VALUES('a','work','done','report','보고','t');
             INSERT INTO commands(key,hash,postId,runId) VALUES('task-key','h','work','open');",
        )?;
        let archive =
            json!({"version":1,"name":"물류","color":"#335577","icon":"box","archived":true});
        assert!(configure(&mut db, "archive", "settings", Some(&id), &archive, None).is_err());
        assert_eq!(project(&db, &id)?["running"], 1);
        db.execute_batch(
            "UPDATE runs SET status='succeeded',closedAt='t' WHERE id='open';
             INSERT INTO comments(id,postId,runId,kind,body,createdAt)
             VALUES('b','work','open','report','보고','t');",
        )?;
        let totals = project(&db, &id)?;
        assert_eq!(totals["total"], 1);
        assert_eq!(totals["unread"], 1);
        assert_eq!(totals["unreadReports"], 2);
        configure(&mut db, "archive", "settings", Some(&id), &archive, None)?;
        let wrong = json!({"confirmName":"물류 ","version":2});
        assert!(configure(&mut db, "delete", "delete", Some(&id), &wrong, None).is_err());
        let confirmed = json!({"confirmName":"물류","version":2});
        let deleted = configure(&mut db, "delete", "delete", Some(&id), &confirmed, None)?;
        assert_eq!(
            prior(&db, "delete", "delete", Some(&id), &confirmed)?,
            Some(deleted)
        );
        assert!(prior(&db, "create", "create", None, &registration()).is_err());
        let keys: i64 = db.query_row(
            "SELECT count(*) FROM project_commands WHERE key IN ('create','archive','task-key') AND hash='' AND result='{}'",
            [], |r| r.get(0)
        )?;
        assert_eq!(keys, 3);
        assert!(
            !db.prepare("SELECT 1 FROM projects WHERE id=?")?
                .exists([&id])?
        );
        assert!(!db.prepare("PRAGMA foreign_key_check")?.exists([])?);
        Ok(())
    }
}
