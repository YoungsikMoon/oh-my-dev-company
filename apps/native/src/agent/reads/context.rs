//! External readers never open the project directory, read the local index,
//! or search raw text. Derive hints from the same task facts they can read.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

fn query(args: &Value) -> Result<Option<String>> {
    selector(args, "query")?
        .map(|s| {
            if s.chars().count() > 120 {
                return Err(invalid());
            }
            Ok(s.to_lowercase())
        })
        .transpose()
}

pub(super) struct Matches {
    pub items: BTreeMap<String, Value>,
    pub recent_only: bool,
}

// Search a bounded recent window. Never match unredacted titles or report
// bodies: even a yes/no match on a local secret would leak information.
pub(super) fn search(
    db: &Connection,
    args: &Value,
    project: Option<&str>,
) -> Result<Option<Matches>> {
    let Some(term) = query(args)? else {
        return Ok(None);
    };
    selector(args, "project")?.ok_or_else(invalid)?;
    let project = project.ok_or_else(invalid)?;
    let mut stmt=db.prepare("WITH recent AS MATERIALIZED (
        SELECT id,title,updatedAt FROM posts WHERE projectId=?1 ORDER BY updatedAt DESC,id DESC LIMIT 201
    ), searchable AS (
        SELECT id,title AS body,1 AS is_title,updatedAt,NULL AS round,NULL AS version FROM recent
        UNION ALL
        SELECT p.id,c.body,0,p.updatedAt,r.round,1 FROM recent p
          JOIN runs r ON r.postId=p.id JOIN comments c ON c.postId=p.id AND c.runId=r.id AND c.kind='report'
        UNION ALL
        SELECT p.id,a.body,0,p.updatedAt,r.round,a.version FROM recent p
          JOIN runs r ON r.postId=p.id JOIN report_addenda a ON a.postId=p.id AND a.runId=r.id
    )
    SELECT id,body,is_title,round,version FROM searchable
     ORDER BY updatedAt DESC,id DESC,is_title DESC,round DESC,version DESC")?;
    let mut rows = stmt.query([project])?;
    let mut seen = BTreeSet::new();
    let mut items = BTreeMap::new();
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        seen.insert(id.clone());
        if seen.len() > 200 {
            break;
        }
        if items.contains_key(&id) {
            continue;
        }
        let value: String = row.get(1)?;
        let title: bool = row.get(2)?;
        let displayed = if title {
            label(&value)
        } else {
            text(&value, 16_000)
        };
        if displayed.to_lowercase().contains(&term) {
            let matched = if title {
                json!({"field":"title"})
            } else {
                json!({"field":"report","round":row.get::<_,i64>(3)?,"version":row.get::<_,i64>(4)?})
            };
            items.insert(id, matched);
        }
    }
    Ok(Some(Matches {
        items,
        recent_only: seen.len() > 200,
    }))
}

pub(super) fn workspace(
    db: &Connection,
    project: &str,
    op: &str,
    args: &Value,
    page: &Page,
) -> Result<Value> {
    let term = query(args)?;
    if op == "project.sources" {
        return candidates(db, project, &term.ok_or_else(invalid)?, page);
    }
    let mut stmt = db.prepare(
        "SELECT id,text,updatedAt FROM project_memory
         WHERE projectId=?1 AND shareAgent=1 AND source='owner'
           AND postId IS NULL AND domainId IS NULL AND sourcePostId IS NULL
         ORDER BY updatedAt DESC,id DESC",
    )?;
    let mut rows = stmt.query([project])?;
    let mut items = Vec::new();
    while let Some(row) = rows.next()? {
        let raw: String = row.get(1)?;
        let note = text(&raw, if page.full { 420 } else { 120 });
        if term
            .as_ref()
            .is_some_and(|q| !note.to_lowercase().contains(q))
        {
            continue;
        }
        items.push(
            json!({"id":row.get::<_,String>(0)?,"source":"owner","text":note,
            "updatedAt":row.get::<_,String>(2)?,"redactedOrShortened":note!=raw}),
        );
    }
    let mut result = page.page(items);
    result["projectId"] = project.into();
    result["scope"] = "shared_owner_notes".into();
    Ok(result)
}

#[derive(Default)]
struct FileUse {
    selected: bool,
    read: bool,
    proposed: bool,
    changed: bool,
}

// The most recent selection/proposal per node matches the node detail view.
// attempt.started already has readFiles, even when cancelled before dispatch.
// A later finish may lack usage, so retain earlier send evidence separately.
// Final changes are frozen at round closure, not inferred from proposals.
fn paths(db: &Connection, run: &str) -> Result<BTreeMap<String, FileUse>> {
    let mut stmt = db.prepare(
        "SELECT payload->>'$.execution.node',
        payload->'$.execution.readFiles',payload->'$.execution.changedFiles',
        CASE WHEN kind='round.closed' THEN payload->'$.changedFiles' END,
        CASE WHEN kind='context.sent' OR (kind!='attempt.started' AND (
            json_type(payload,'$.execution.confirmed')='true' OR
            (json_type(payload,'$.execution.tokens')='integer' AND
             payload->>'$.execution.tokens' BETWEEN 0 AND 9007199254740991)))
        THEN 1 ELSE 0 END
        FROM events WHERE runId=?1 AND (kind='round.closed' OR payload->'$.execution' IS NOT NULL)
        ORDER BY seq DESC",
    )?;
    let mut rows = stmt.query([run])?;
    let mut seen = BTreeSet::new();
    let mut sent = BTreeSet::new();
    let mut result = BTreeMap::<String, FileUse>::new();
    while let Some(row) = rows.next()? {
        let names = |i: usize| -> Result<Vec<String>> {
            let raw: Option<String> = row.get(i)?;
            Ok(safe::paths(&serde_json::from_str(
                raw.as_deref().unwrap_or("[]"),
            )?))
        };
        for path in names(3)? {
            result.entry(path).or_default().changed = true;
        }
        let Some(node) = row.get::<_, Option<String>>(0)? else {
            continue;
        };
        let selected = names(1)?;
        if row.get::<_, bool>(4)? {
            sent.extend(selected.iter().cloned());
        }
        if !seen.insert(node) {
            continue;
        }
        for path in selected {
            result.entry(path).or_default().selected = true;
        }
        for path in names(2)? {
            result.entry(path).or_default().proposed = true;
        }
    }
    for (path, usage) in &mut result {
        usage.read = usage.selected && sent.contains(path);
    }
    Ok(result)
}

fn candidates(db: &Connection, project: &str, term: &str, page: &Page) -> Result<Value> {
    let mut stmt = db.prepare(
        "SELECT r.id,p.number,r.round,p.title,json_type(r.settings,'$.live') IS 'object'
        FROM posts p JOIN runs r ON p.id=r.postId WHERE p.projectId=?1
        ORDER BY r.createdAt DESC,r.id DESC LIMIT 51",
    )?;
    let mut rows = stmt.query([project])?;
    let mut seen = BTreeSet::new();
    let mut items = Vec::new();
    let mut count = 0;
    while let Some(row) = rows.next()? {
        count += 1;
        if count > 50 {
            break;
        }
        let name = label(&row.get::<_, String>(3)?);
        let matched = name.to_lowercase().contains(term);
        let live: bool = row.get(4)?;
        for (file, usage) in paths(db, &row.get::<_, String>(0)?)? {
            if (!matched && !file.to_lowercase().contains(term)) || !seen.insert(file.clone()) {
                continue;
            }
            let mut item = json!({"file":file,"number":row.get::<_,i64>(1)?,"round":row.get::<_,i64>(2)?,
                "live":live,"selected":usage.selected,"read":live && usage.read,
                "proposed":usage.proposed,"changed":usage.changed});
            if page.full {
                item["title"] = name.clone().into();
            }
            items.push(item)
        }
    }
    let mut out = page.page(items);
    out["scope"] = "task_history".into();
    out["recentOnly"] = (count > 50).into();
    out["projectId"] = project.into();
    out["currentFilesChecked"] = false.into();
    Ok(out)
}

// Look backwards only. Similar paths are a lead for review, not a static
// dependency or proof of a regression. Never include future work on replay.
fn prior_rounds(
    db: &Connection,
    base: &Value,
    run: &str,
    files: &BTreeMap<String, FileUse>,
) -> Result<Vec<Value>> {
    let mut result = Vec::new();
    if files.is_empty() {
        return Ok(result);
    }
    let mut stmt = db.prepare(
        "SELECT r.id,p.number,r.round FROM posts p JOIN runs r ON p.id=r.postId
        WHERE p.projectId=?1 AND r.createdAt<(SELECT createdAt FROM runs WHERE id=?2)
        ORDER BY r.createdAt DESC,r.id DESC LIMIT 50",
    )?;
    let mut rows = stmt.query(params![
        base["projectId"].as_str().ok_or_else(invalid)?,
        run
    ])?;
    while let Some(row) = rows.next()? {
        let previous = paths(db, &row.get::<_, String>(0)?)?;
        let overlap = previous
            .iter()
            .filter(|(path, usage)| usage.changed && files.contains_key(*path))
            .count();
        if overlap > 0 {
            result.push(json!({"number":row.get::<_,i64>(1)?,"round":row.get::<_,i64>(2)?,"overlap":overlap}));
            if result.len() == 3 {
                break;
            }
        }
    }
    Ok(result)
}

pub(super) fn impact(db: &Connection, base: &Value, run: &str, page: &Page) -> Result<Value> {
    let files = paths(db, run)?;
    let prior = if page.full {
        Some(prior_rounds(db, base, run, &files)?)
    } else {
        None
    };
    let mut items = Vec::new();
    let live = base["live"] == true;
    let (mut selected, mut read, mut changed, mut proposed) = (0, 0, 0, 0);
    for (file, usage) in files {
        selected += i32::from(usage.selected);
        read += i32::from(live && usage.read);
        changed += i32::from(usage.changed);
        proposed += i32::from(usage.proposed);
        items.push(
            json!({"file":file,"selected":usage.selected,"read":live && usage.read,
            "proposed":usage.proposed,"changed":usage.changed}),
        );
    }
    let mut result = json!({"scope":"execution_history","round":base["round"],"runId":run,"qa":base["qa"],
        "live":live,"selected":selected,"read":read,"proposed":proposed,"changed":changed,"closedChangesKnown":base["changedFiles"].is_number(),
        "files":page.page(items),"currentFilesChecked":false});
    if let Some(prior) = prior {
        result["priorChanges"] = prior.into();
    }
    Ok(result)
}
