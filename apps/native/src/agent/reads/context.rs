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

// Match Date.toISOString() exactly. SQLite's permissive date conversions can
// accept offsets, invalid days and rounded fractions. Invalid values must not
// be discoverable, even indirectly through a search count or cursor.
fn note_millis(stamp: &str) -> Option<i128> {
    let canonical = b"0000-00-00T00:00:00.000Z";
    if stamp.len() != canonical.len()
        || !stamp.bytes().zip(canonical).all(|(byte, &part)| {
            if part == b'0' {
                byte.is_ascii_digit()
            } else {
                byte == part
            }
        })
    {
        return None;
    }
    let date = time::Date::from_calendar_date(
        stamp[..4].parse().ok()?,
        time::Month::try_from(stamp[5..7].parse::<u8>().ok()?).ok()?,
        stamp[8..10].parse().ok()?,
    )
    .ok()?;
    let instant = date
        .with_hms_milli(
            stamp[11..13].parse().ok()?,
            stamp[14..16].parse().ok()?,
            stamp[17..19].parse().ok()?,
            stamp[20..23].parse().ok()?,
        )
        .ok()?
        .assume_utc();
    Some(instant.unix_timestamp_nanos() / 1_000_000)
}

fn recent_note(stamp: &str, now_ms: i128) -> bool {
    note_millis(stamp).is_some_and(|updated| (0..=90 * 86_400_000).contains(&(now_ms - updated)))
}

#[test]
fn note_window_is_inclusive_to_the_millisecond_and_rejects_ambiguous_dates() {
    const VALID: &str = "2024-02-29T23:59:59.999Z";
    let now = note_millis(VALID).unwrap();
    assert!(recent_note(VALID, now));
    assert!(!recent_note(VALID, now - 1));
    assert!(recent_note(VALID, now + 90 * 86_400_000));
    assert!(!recent_note(VALID, now + 90 * 86_400_000 + 1));
    for bad in [
        "2025-02-29T23:59:59.999Z",
        "2024-02-29T24:00:00.000Z",
        "2024-02-29T23:59:60.000Z",
        "2024-02-29T23:59:59Z",
        "2024-02-29T23:59:59.999+00:00",
        "2024-02-29 23:59:59.999Z",
        "2024-02-29T23:59:59.999z",
        "2024-02-29T23:59:59.+99Z",
        "2024-02-29T23:59:59.한Z",
    ] {
        assert!(note_millis(bad).is_none());
    }
}

// Match server memoryPolicy.ts's narrow opposing-directive vocabulary. Build
// the index from eligible *public* notes only, before query and pagination.
// A private note must never make an otherwise visible item disappear.
type Directive = (usize, String);
fn directives(raw: &str, seen: &mut BTreeMap<Directive, u8>) -> Vec<Directive> {
    let plain: String = raw
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    let mut keys = vec![];
    for (pair, (a, b)) in [
        ("제외", "포함"),
        ("허용", "금지"),
        ("비활성화", "활성화"),
        ("필수", "선택"),
        ("include", "exclude"),
        ("allow", "deny"),
    ]
    .into_iter()
    .enumerate()
    {
        let (hit, side) = if plain.contains(a) {
            (a, 1)
        } else if plain.contains(b) {
            (b, 2)
        } else {
            continue;
        };
        let subject = plain.replacen(hit, "_", 1);
        if subject.contains(a) || subject.contains(b) || subject.encode_utf16().count() <= 4 {
            continue;
        }
        let key = (pair, subject);
        *seen.entry(key.clone()).or_default() |= side;
        keys.push(key);
    }
    keys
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
    let now_ms = time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000;
    let mut eligible = vec![];
    let mut seen = BTreeMap::new();
    while let Some(row) = rows.next()? {
        let Ok(stamp) = row.get_ref(2)?.as_str() else {
            continue;
        };
        if !recent_note(stamp, now_ms) {
            continue;
        }
        let (Ok(id), Ok(raw)) = (row.get_ref(0)?.as_str(), row.get_ref(1)?.as_str()) else {
            continue;
        };
        if id.is_empty()
            || id.len() > 128
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            || raw.trim().is_empty()
            || raw.encode_utf16().count() > 420
            || text(raw, 420) != raw
        {
            continue;
        }
        eligible.push((
            id.to_owned(),
            raw.to_owned(),
            stamp.to_owned(),
            directives(raw, &mut seen),
        ));
    }
    for (id, raw, stamp, keys) in eligible {
        if keys.iter().any(|key| seen.get(key) == Some(&3)) {
            continue;
        }
        let note = text(&raw, if page.full { 420 } else { 120 });
        if term
            .as_ref()
            .is_some_and(|q| !note.to_lowercase().contains(q))
        {
            continue;
        }
        items.push(json!({"id":id,"source":"owner","text":note,
            "updatedAt":stamp,"redactedOrShortened":note!=raw}));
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
