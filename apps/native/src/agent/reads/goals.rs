//! Goal reads deliberately exclude local-only drafts and control credentials.
//! A tool can shape a proposal, but cannot save, authorize or execute it.
use super::*;
use crate::input::{fields, is_js_whitespace};

fn draft(args: &Value, base: &Value) -> Result<Value> {
    fields(
        args,
        &["project", "task", "text", "budget", "fields", "maxBytes"],
    )?;
    let budget = number(args, "budget")?.unwrap_or(1);
    let bad = || {
        Error::new(
            422,
            "첫 줄에 목표, 다음 줄에 완료 기준을 하나씩 1~6개 적으세요. 한도는 1~5회입니다.",
        )
    };
    let mut lines = args["text"]
        .as_str()
        .ok_or_else(bad)?
        .lines()
        .map(|line| line.trim_matches(is_js_whitespace));
    let objective = lines.next().ok_or_else(bad)?;
    let criteria: Vec<_> = lines.collect();
    let unsafe_line = |s: &str, max| {
        s.is_empty()
            || s.encode_utf16().count() > max
            || s.chars().any(char::is_control)
            || text(s, max) != s
    };
    if unsafe_line(objective, 240)
        || !(1..=6).contains(&criteria.len())
        || !(1..=5).contains(&budget)
        || criteria
            .iter()
            .enumerate()
            .any(|(i, line)| unsafe_line(line, 180) || criteria[..i].contains(line))
    {
        return Err(bad());
    }
    Ok(
        json!({"id":base["id"],"revision":base["revision"],"objective":objective,
        "criteria":criteria,"budget":budget,"saved":false,"executed":false}),
    )
}

// v0.7 stored only id and count in the run. Never return the local fields
// merely because the same task has a goal. Require the entire sent prefix.
fn shared_text(
    saved: &Value,
    instruction: &str,
    objective: &str,
    criteria: &[String],
) -> Option<(String, Vec<String>)> {
    let count = criteria.len();
    if saved["count"].as_u64() != Some(count as u64) {
        return None;
    }
    if let (Some(title), Some(lines)) = (saved["objective"].as_str(), saved["criteria"].as_array())
    {
        if lines.len() != count {
            return None;
        }
        return Some((
            text(title, 240),
            lines
                .iter()
                .map(|v| v.as_str().map(label))
                .collect::<Option<_>>()?,
        ));
    }
    let mut prefix = format!("목표 · {objective}\n완료 기준\n");
    for (idx, criterion) in criteria.iter().enumerate() {
        prefix.push_str(&format!("{}. {criterion}\n", idx + 1));
    }
    prefix.push_str("기준별 근거와 확인하지 못한 범위를 구분해 보고해 주세요.");
    instruction
        .strip_prefix(&prefix)
        .filter(|s| s.is_empty() || s.starts_with('\n'))
        .map(|_| {
            (
                text(objective, 240),
                criteria.iter().map(|c| label(c)).collect(),
            )
        })
}

fn review(raw: &Value, id: &str, count: usize) -> Option<Value> {
    if raw["id"] != id {
        return None;
    }
    let list = raw["checks"].as_array()?;
    if list.len() != count {
        return None;
    }
    let mut checks = Vec::with_capacity(count);
    for check in list {
        let verdict = check["verdict"].as_str()?;
        if !matches!(verdict, "verified" | "missing" | "unknown") {
            return None;
        }
        let mut item = json!({"verdict":verdict,"reason":safe::property(&check["reason"])});
        if let Some(source) = check["source"].as_str()
            && let Some((file, line)) = source.rsplit_once(':')
            && safe::file(file)
            && line.parse::<u32>().is_ok_and(|line| line > 0)
        {
            item["source"] = source.into();
        }
        checks.push(item);
    }
    let mut result = json!({"checks":checks});
    if let Some(next) = raw["next"].as_str().filter(|s| !s.is_empty()) {
        result["next"] = text(next, 240).into();
    }
    Some(result)
}

fn detail(db: &Connection, base: &Value, by_round: bool) -> Result<Value> {
    let post = base["id"].as_str().ok_or_else(invalid)?;
    let run = base["runId"].as_str().ok_or_else(invalid)?;
    let mut out = json!({"id":post,"runId":run,"round":base["round"],"revision":base["revision"],
        "status":base["status"],"shared":false,"state":"none","review":null});
    let mut stmt=db.prepare(
        "SELECT g.id,g.state,g.budget,g.objective,g.criteria,coalesce(c.automatic,0),
            coalesce(c.autoUsed,0),max(0,g.baseRound+g.budget-r.round-coalesce(c.autoUsed,0)),
            json_type(r.settings,'$.live')='object',json_extract(r.settings,'$.goal'),r.instruction,
            (SELECT json_extract(e.payload,'$.report.goalReview') FROM events e
             WHERE e.runId=r.id AND e.postId=g.postId AND e.kind='round.closed'
               AND e.payload->>'$.report.goalReview.id'=g.id ORDER BY seq DESC LIMIT 1)
        FROM task_goals g JOIN runs r ON r.id=?2 AND r.postId=g.postId
        LEFT JOIN goal_control c ON c.goalId=g.id
        WHERE g.postId=?1 AND CASE WHEN ?3 THEN r.settings->>'$.goal.id'=g.id ELSE g.state!='ended' END"
    )?;
    let mut rows = stmt.query(params![post, run, by_round])?;
    let Some(row) = rows.next()? else {
        return Ok(out);
    };
    let id: String = row.get(0)?;
    let criteria: Vec<String> = serde_json::from_str(&row.get::<_, String>(4)?)?;
    out["state"] = row.get::<_, String>(1)?.into();
    out["criteriaCount"] = criteria.len().into();
    if !by_round {
        out["budget"] = row.get::<_, i64>(2)?.into();
        out["automatic"] = row.get::<_, bool>(5)?.into();
        out["autoUsed"] = row.get::<_, i64>(6)?.into();
        out["remaining"] = row.get::<_, i64>(7)?.into();
    }
    let live = row.get::<_, Option<bool>>(8)?.unwrap_or(false);
    let saved: Value = serde_json::from_str(
        row.get::<_, Option<String>>(9)?
            .as_deref()
            .unwrap_or("null"),
    )?;
    if live
        && saved["id"] == id
        && let Some((objective, checks)) = shared_text(
            &saved,
            &row.get::<_, String>(10)?,
            &row.get::<_, String>(3)?,
            &criteria,
        )
    {
        out["shared"] = true.into();
        out["objective"] = objective.into();
        out["criteria"] = checks.into();
        if let Some(raw) = row.get::<_, Option<String>>(11)? {
            out["review"] =
                review(&serde_json::from_str(&raw)?, &id, criteria.len()).unwrap_or(Value::Null);
        }
    }
    Ok(out)
}

fn history(db: &Connection, base: &Value, round: Option<i64>, page: &Page) -> Result<Value> {
    let post = base["id"].as_str().ok_or_else(invalid)?;
    let mut query=db.prepare(
        "SELECT s.runId,r.round,s.createdAt,s.step,g.id,json_array_length(g.criteria),count(*) OVER()
         FROM goal_steps s JOIN task_goals g ON g.id=s.goalId AND g.postId=?1
         JOIN runs r ON r.id=s.runId AND r.postId=g.postId AND r.settings->>'$.goal.id'=g.id
         WHERE json_type(r.settings,'$.live')='object' AND (?2 IS NULL OR r.round=?2)
         ORDER BY s.seq DESC LIMIT ?3 OFFSET ?4"
    )?;
    let mut rows = query.query(params![post, round, page.limit, page.offset])?;
    let mut items = Vec::new();
    let mut total = 0;
    while let Some(row) = rows.next()? {
        let step: Value = serde_json::from_str(&row.get::<_, String>(3)?)?;
        let mut item = json!({"runId":row.get::<_,String>(0)?,"round":row.get::<_,i64>(1)?,
            "at":row.get::<_,String>(2)?,"attempt":step["attempt"].as_u64(),
            "node":safe::property(&step["node"]),"outcome":safe::property(&step["outcome"]),
            "reason":safe::property(&step["reason"]),"calls":step["calls"].as_u64()});
        if let Some(tokens) = step["tokens"].as_u64() {
            item["tokens"] = tokens.into();
        }
        if page.full {
            if let Some(value) = review(&step["review"], &row.get::<_, String>(4)?, row.get(5)?) {
                item["review"] = value;
            }
            if let Some(plan) = step["plan"].as_str() {
                item["plan"] = text(plan, 360).into();
            }
            if let Some(checks) = step["checks"].as_array() {
                item["checks"] = json!(
                    checks
                        .iter()
                        .take(24)
                        .map(safe::property)
                        .collect::<Vec<_>>()
                );
            }
            if step["commit"].is_string() {
                item["commit"] = safe::sha(&step["commit"]);
            }
            if step["files"].is_array() {
                item["files"] = json!(safe::paths(&step["files"]));
            }
        }
        items.push(item);
        total = row.get(6)?;
    }
    if items.is_empty() && page.offset > 0 {
        return Err(stale());
    }
    let mut result = page.window(items, total);
    result["order"] = "newest_first".into();
    result["revision"] = base["revision"].clone();
    Ok(result)
}

pub(super) fn get(
    db: &Connection,
    project: &str,
    post: &str,
    op: &str,
    args: &Value,
    page: &Page,
) -> Result<Value> {
    let round = number(args, "round")?;
    let base = detail::brief(db, project, post, round)?;
    match op {
        "task.goal-draft" => draft(args, &base),
        "task.goal" => {
            fields(args, &["project", "task", "round", "fields", "maxBytes"])?;
            detail(db, &base, round.is_some())
        }
        "task.goal-history" => {
            fields(
                args,
                &[
                    "project", "task", "round", "fields", "maxBytes", "limit", "cursor", "full",
                ],
            )?;
            history(db, &base, round, page)
        }
        _ => Err(invalid()),
    }
}
