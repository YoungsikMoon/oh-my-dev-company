use super::*;

pub(super) fn scope(
    db: &Connection,
    args: &Value,
    project: Option<&str>,
) -> Result<(Option<String>, Option<String>)> {
    let mut domain = None;
    if let Some(value) = selector(args, "domain")? {
        domain=Some(unique(db.prepare("SELECT id FROM domains WHERE projectId=?1 AND archived=0 AND (id=?2 OR name=?2 COLLATE NOCASE) LIMIT 2")?
            .query_map(params![project,value],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?)?);
    }
    let mut channel = None;
    if let Some(value) = selector(args, "channel")? {
        channel=Some(unique(db.prepare("SELECT b.id FROM boards b JOIN domains d ON d.projectId=b.projectId AND d.id=b.domainId
            WHERE b.projectId=?1 AND b.archived=0 AND d.archived=0 AND (?2 IS NULL OR b.domainId=?2)
            AND (b.id=?3 OR b.name=?3 COLLATE NOCASE) LIMIT 2")?
            .query_map(params![project,domain,value],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?)?);
    }
    Ok((domain, channel))
}

fn workspace(db: &Connection, op: &str, args: &Value, id: &str, page: &Page) -> Result<Value> {
    let (domain, channel) = scope(db, args, Some(id))?;
    let mut domains = Vec::new();
    let mut channels = Vec::new();
    let mut stmt=db.prepare("SELECT d.id,d.name,json_extract(d.settings,'$.description'),b.id,b.name,b.workflow,b.description,b.active
        FROM domains d LEFT JOIN boards b ON b.projectId=d.projectId AND b.domainId=d.id AND b.archived=0
        WHERE d.projectId=?1 AND d.archived=0 AND (?2 IS NULL OR d.id=?2) AND (?3 IS NULL OR b.id=?3)
        ORDER BY d.position,b.position")?;
    let mut rows = stmt.query(params![id, domain, channel])?;
    while let Some(row) = rows.next()? {
        let area: String = row.get(0)?;
        if op != "channel.list" && domains.last().is_none_or(|v: &Value| v["id"] != area) {
            let mut item = json!({"id":area,"name":label(&row.get::<_,String>(1)?)});
            if page.full {
                item["description"] =
                    text(&row.get::<_, Option<String>>(2)?.unwrap_or_default(), 500).into();
            }
            if op == "project.tree" {
                item["channels"] = json!([]);
            }
            domains.push(item);
        }
        if op == "domain.list" {
            continue;
        }
        if let Some(channel) = row.get::<_, Option<String>>(3)? {
            let mut item = json!({"id":channel,"name":label(&row.get::<_,String>(4)?),
                "workflow":row.get::<_,String>(5)?,"active":row.get::<_,bool>(7)?});
            if page.full {
                item["description"] = text(&row.get::<_, String>(6)?, 500).into();
            }
            if op == "channel.list" {
                item["domainId"] = area.into();
                channels.push(item);
            } else {
                domains
                    .last_mut()
                    .and_then(|d| d["channels"].as_array_mut())
                    .ok_or_else(Error::internal)?
                    .push(item);
            }
        }
    }
    let mut out = page.page(if op == "channel.list" {
        channels
    } else {
        domains
    });
    out["projectId"] = id.into();
    Ok(out)
}

fn show(db: &Connection, id: &str, access: &Value, page: &Page) -> Result<Value> {
    let mut overview=db.query_row("SELECT name,version,description,folder IS NOT NULL FROM projects WHERE id=?",[id],|row|Ok(json!({
        "id":id,"name":label(&row.get::<_,String>(0)?),"revision":row.get::<_,i64>(1)?,
        "description":text(&row.get::<_,String>(2)?,500),"folderLinked":row.get::<_,bool>(3)?,"access":access
    })))?;
    let query="SELECT json_extract(a.data,'$.project.enabled'),json_extract(a.data,'$.project.directorEnabled'),
            json_extract(a.data,'$.project.autoSkills'),json_extract(a.data,'$.project.instructions'),
            json_extract(a.data,'$.project.localChecks'),json_extract(a.data,'$.project.languageChecks'),
            json_extract(a.data,'$.project.fileOperations'),json_extract(a.data,'$.project.createFiles'),json_extract(a.data,'$.project.browserChecks') FROM ai_profiles a WHERE a.projectId=?";
    let policy = db
        .query_row(query, [id], |row| {
            let mut policy = json!({"sourcesEnabled":row.get::<_,Option<bool>>(0)?.unwrap_or(false),
            "directorEnabled":row.get::<_,Option<bool>>(1)?.unwrap_or(false),
            "autoSkills":row.get::<_,Option<bool>>(2)?,"localChecks":row.get::<_,Option<bool>>(4)?,
            "languageChecks":row.get::<_,Option<bool>>(5)?.unwrap_or(false),
            "fileOperations":row.get::<_,Option<bool>>(6)?.unwrap_or(false),
            "browserChecks":row.get::<_,Option<bool>>(8)?.unwrap_or(false),
            "createFiles":row.get::<_,Option<bool>>(7)?.unwrap_or(false)});
            if page.full {
                policy["instructions"] =
                    text(&row.get::<_, Option<String>>(3)?.unwrap_or_default(), 1800).into();
            }
            Ok(policy)
        })
        .optional()?
        .unwrap_or_else(|| json!({"sourcesEnabled":false,"directorEnabled":false}));
    overview["policy"] = policy;
    if page.full {
        // Only explicitly shared names. No endpoints, MCP values, skills'
        // contents, profile paths, or tool definitions from another scope.
        let tools=db.prepare("WITH local AS (SELECT data d FROM ai_profiles WHERE projectId=?1),
            common AS (SELECT data d FROM ai_global WHERE id=1),
            allowed AS (SELECT j.value id FROM local,json_each(local.d,'$.project.allow') j),
            inventory AS (
              SELECT j.value v FROM local,json_each(local.d,'$.inventory.items') j WHERE json_extract(j.value,'$.projectId')=?1
              UNION ALL
              SELECT j.value FROM common,json_each(common.d,'$.inventory.items') j WHERE json_extract(j.value,'$.projectId') IS NULL
                AND json_extract(j.value,'$.id') IN (SELECT t.value FROM common,json_each(common.d,'$.system.allow') t))
            SELECT DISTINCT json_extract(v,'$.kind'),json_extract(v,'$.name') FROM inventory
            WHERE json_extract(v,'$.id') IN (SELECT id FROM allowed) AND coalesce(json_extract(v,'$.enabled'),1)=1
            AND json_type(v,'$.name')='text' ORDER BY 1,2")?
            .query_map([id], |row|Ok(json!({"kind":row.get::<_,String>(0)?,"name":label(&row.get::<_,String>(1)?)})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        overview["allowedCatalog"] = page.page(tools);
    }
    Ok(overview)
}

pub(super) fn get(
    db: &Connection,
    op: &str,
    args: &Value,
    grants: &Value,
    page: &Page,
) -> Result<Value> {
    if op == "project.list" {
        let selected = if args.get("project").is_some() {
            Some(resolve_project(db, args, grants)?)
        } else {
            None
        };
        let ids = selected
            .as_ref()
            .map(|id| json!([id]).to_string())
            .unwrap_or_else(|| visible(grants));
        let items=db.prepare("SELECT id,name,version,(SELECT COUNT(*) FROM posts WHERE projectId=p.id)
            FROM projects p WHERE archived=0 AND id IN (SELECT value FROM json_each(?1)) ORDER BY rowid")?
            .query_map([ids],|row|{
                let id:String=row.get(0)?;
                Ok(json!({"id":id,"name":label(&row.get::<_,String>(1)?),"revision":row.get::<_,i64>(2)?,
                    "tasks":row.get::<_,i64>(3)?,"access":grants[&id]}))
            })?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut result = page.page(items);
        if let Some(id) = selected {
            result["projectId"] = id.into();
        }
        return Ok(result);
    }
    let id = resolve_project(db, args, grants)?;
    match op {
        "project.show" => show(db, &id, &grants[&id], page),
        "project.tree" | "domain.list" | "channel.list" => workspace(db, op, args, &id, page),
        "github.status" | "github.preview" => {
            let state=db.query_row("SELECT json_extract(data,'$.enabled'),json_extract(data,'$.targets') FROM github_settings WHERE projectId=?",
                [&id],|r|Ok((r.get::<_,bool>(0)?,r.get::<_,String>(1)?))).optional()?;
            let (enabled, targets) = state.unwrap_or_else(|| (false, "[]".to_owned()));
            let values = serde_json::from_str::<Vec<Value>>(&targets)?;
            Ok(
                json!({"projectId":id,"enabled":enabled,"targets":values.iter().map(flow::target).collect::<Vec<_>>(),"remoteChecked":false}),
            )
        }
        "employee.list" | "employee.show" => {
            let selected = op == "employee.show";
            let key = selector(args, "employee")?;
            if selected && key.is_none() {
                return Err(invalid());
            }
            let rows=db.prepare("SELECT id,role,profile FROM members WHERE projectId=?1 AND
                (?2 IS NULL OR id=?2 OR role=?2 OR json_extract(profile,'$.name')=?2 COLLATE NOCASE) ORDER BY rowid")?
                .query_map(params![id,key],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            let mut items = Vec::new();
            for (member, role, profile) in rows {
                let p: Value = serde_json::from_str(&profile)?;
                let mut item = json!({"id":member,"role":role,"name":safe::property(&p["name"]),"position":safe::property(&p["position"]),"active":p["active"].as_bool()});
                if selected || page.full {
                    for k in ["specialty", "responsibility", "manager"] {
                        item[k] = safe::property(&p[k]);
                    }
                }
                items.push(item);
            }
            let mut result = if selected {
                unique(items)?
            } else {
                page.page(items)
            };
            result["projectId"] = id.into();
            Ok(result)
        }
        _ => Err(invalid()),
    }
}
