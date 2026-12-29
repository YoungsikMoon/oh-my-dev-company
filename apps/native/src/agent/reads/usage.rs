//! Count each attempt once, replacing cumulative ticks. A stage can also
//! invoke extra tools: these calls have separate, non-overlapping counters.
use super::*;
use std::collections::BTreeMap;

fn counter(value: &Value) -> Option<u64> {
    value.as_u64().filter(|&n| n <= 9_007_199_254_740_991)
}

#[derive(Default)]
struct Attempt {
    node: String,
    role: Option<String>,
    execution: Value,
    tokens: Option<u64>,
    finished: bool,
    sent: bool,
}

fn collect(db: &Connection, run: &str) -> Result<Vec<Attempt>> {
    let mut active = BTreeMap::<String, usize>::new();
    let mut by_id = BTreeMap::<String, usize>::new();
    let mut attempts = Vec::<Attempt>::new();
    let mut stmt=db.prepare("SELECT payload->'$.attempt', payload->'$.execution',
      payload->>'$.activity.node',payload->'$.activity.tokens',payload->>'$.finish',kind='context.sent'
      FROM events WHERE runId=?1 ORDER BY seq")?;
    let mut rows = stmt.query([run])?;
    while let Some(row) = rows.next()? {
        let value = |i: usize| -> Result<Value> {
            let raw: Option<String> = row.get(i)?;
            Ok(serde_json::from_str(raw.as_deref().unwrap_or("null"))?)
        };
        let start = value(0)?;
        if let (Some(id), Some(node)) = (start["id"].as_str(), start["node"].as_str())
            && !by_id.contains_key(id)
        {
            active.insert(node.to_owned(), attempts.len());
            by_id.insert(id.to_owned(), attempts.len());
            attempts.push(Attempt {
                node: node.to_owned(),
                role: start["role"].as_str().map(label),
                ..Attempt::default()
            });
        }
        let execution = value(1)?;
        let activity: Option<String> = row.get(2)?;
        let node = execution["node"].as_str().or(activity.as_deref());
        let finish: Option<String> = row.get(4)?;
        // A delayed finish from an older attempt can never change a new one.
        let index = match &finish {
            Some(id) => by_id.get(id),
            None => node.and_then(|n| active.get(n)),
        };
        let Some(&index) = index else { continue };
        let attempt = &mut attempts[index];
        if attempt.finished || node.is_some_and(|n| n != attempt.node) {
            continue;
        }
        let sample = if execution.is_object() {
            let tokens = counter(&execution["tokens"]);
            attempt.execution = execution;
            tokens
        } else {
            counter(&value(3)?)
        };
        attempt.sent |=
            row.get::<_, bool>(5)? || attempt.execution["confirmed"] == true || sample.is_some();
        if sample.is_some() {
            attempt.tokens = sample;
        }
        if finish.is_some() {
            attempt.finished = true;
            if active.get(&attempt.node) == Some(&index) {
                active.remove(&attempt.node);
            }
        }
    }
    Ok(attempts)
}

// Keep unknown values distinct from zero. Cached input is a subset of input.
fn call(source: &Value, tokens: Option<u64>) -> Value {
    let split = &source["tokenSplit"];
    let pair = counter(&split["input"])
        .zip(counter(&split["output"]))
        .filter(|(i, o)| tokens == Some(i + o));
    let cached = counter(&split["cachedInput"]).filter(|&n| pair.is_some_and(|(i, _)| n <= i));
    json!({"tokens":tokens,"input":pair.map(|p|p.0),"output":pair.map(|p|p.1),
       "cachedInput":cached,"promptBytes":counter(&source["promptBytes"])})
}

fn sum(calls: &[Value], key: &str) -> Option<u64> {
    if calls.is_empty() {
        return None;
    }
    calls
        .iter()
        .try_fold(0u64, |sum, v| sum.checked_add(counter(&v[key])?))
        .filter(|&n| n <= 9_007_199_254_740_991)
}

pub(super) fn read_usage(db: &Connection, base: &Value, run: &str, page: &Page) -> Result<Value> {
    let attempts = collect(db, run)?;
    let elapsed: Option<i64> = db.query_row(
        "SELECT CAST(round((julianday(max(CASE WHEN kind='round.closed' THEN createdAt END))-
        julianday(min(CASE WHEN kind='attempt.started' THEN createdAt END)))*86400000) AS INTEGER)
        FROM events WHERE runId=?1",
        [run],
        |r| r.get(0),
    )?;
    let repairs: i64 = db.query_row(
        "SELECT count(*) FROM goal_steps WHERE runId=?1 AND step->>'$.outcome'='repair'",
        [run],
        |r| r.get(0),
    )?;
    let mut calls = Vec::new();
    let mut context = Vec::new();
    let mut details = Vec::new();
    for a in &attempts {
        let exec = &a.execution;
        let main = call(exec, a.tokens);
        if a.sent {
            calls.push(main.clone());
        }
        let mut tools = Vec::new();
        for tool in exec["toolCalls"].as_array().into_iter().flatten() {
            let mut item = call(tool, counter(&tool["tokens"]));
            item["kind"] = tool["kind"]
                .as_str()
                .filter(|s| matches!(*s, "review" | "search"))
                .into();
            tools.push(item.clone());
            calls.push(item);
        }
        let mut use_data = json!({});
        for k in [
            "memoryCount",
            "handoffCount",
            "sourceCount",
            "sourceBytes",
            "savedBytes",
        ] {
            use_data[k] = counter(&exec["contextUse"][k]).into();
        }
        if page.full
            && let Some(data) = exec["contextUse"].as_object()
        {
            for key in ["excludedSourceCount", "excludedSourceBytes"] {
                use_data[key] = data.get(key).map_or(Some(0), counter).into();
            }
        }
        if a.sent {
            context.push(use_data.clone());
        }
        if page.full {
            details.push(
                json!({"node":label(&a.node),"role":a.role,"finished":a.finished,"sent":a.sent,
                "model":safe::property(&exec["model"]),"confirmed":exec["confirmed"].as_bool(),
                "effort":safe::property(&exec["effort"]),"elapsedMs":counter(&exec["elapsedMs"]),
                "primary":main,"tools":tools,"contextUse":use_data}),
            );
        }
    }
    let known = calls
        .iter()
        .filter(|v| v["tokens"].is_number())
        .cloned()
        .collect::<Vec<_>>();
    let mut result = json!({"scope":"recorded_attempts","runId":run,"round":base["round"],"seq":base["seq"],"live":base["live"],
        "attempts":attempts.len(),"calls":calls.len(),"known":known.len(),"toolCalls":calls.len()-context.len(),
        "elapsedMs":elapsed.filter(|&ms|ms>=0),"repairs":repairs,
        "tokens":sum(&calls,"tokens"),"input":sum(&calls,"input"),"output":sum(&calls,"output"),
        "cachedInput":sum(&calls,"cachedInput"),"promptBytes":sum(&calls,"promptBytes"),
        "memoryCount":sum(&context,"memoryCount"),"handoffCount":sum(&context,"handoffCount"),"savedBytes":sum(&context,"savedBytes")});
    if !known.is_empty() && known.len() != calls.len() {
        result["knownTokens"] = sum(&known, "tokens").into();
    }
    if page.full {
        result["details"] = page.page(details);
    }
    Ok(result)
}
