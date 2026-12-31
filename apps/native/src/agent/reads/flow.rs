use super::*;
use safe::{paths, property, sha};
use serde_json::Map;

fn array(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

pub(super) fn target(t: &Value) -> Value {
    json!({"repo":property(&t["repo"]),"remote":property(&t["remote"]),"branch":property(&t["branch"]),"workflow":property(&t["workflow"]),
        "deployment":property(&t["deployment"]),"checks":array(&t["checks"]).iter().map(property).collect::<Vec<_>>()})
}

// Reconstruct only the GitHub Actions run link for the recorded target. Free
// text and other URLs (including query strings) never become clickable links.
fn run_url(result: &Value) -> Option<String> {
    let repo = result["target"]["repo"].as_str()?;
    let (owner, name) = repo.split_once('/')?;
    if ![owner, name].into_iter().all(|s| {
        !matches!(s, "" | "." | "..")
            && s.len() <= 100
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
    }) || label(repo) != repo
    {
        return None;
    }
    let prefix = format!("https://github.com/{repo}/actions/runs/");
    let raw = result["url"].as_str()?.strip_prefix(&prefix)?;
    let id = raw.parse::<u64>().ok()?;
    (id > 0 && raw == id.to_string()).then(|| format!("{prefix}{id}"))
}

pub(super) fn github(
    db: &Connection,
    base: &Value,
    run: &str,
    op: &str,
    page: &Page,
) -> Result<Value> {
    let project = base["projectId"].as_str().ok_or_else(Error::internal)?;
    let saved=db.query_row("SELECT state,revision,
        json_object('commit',json_extract(data,'$.commit'),'results',json_extract(data,'$.results'),
            'repairState',json_extract(data,'$.repair.state'),'updatedAt',json_extract(data,'$.updatedAt'))
        FROM github_runs WHERE projectId=?1 AND runId=?2",params![project,run],|r|{
        Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?,r.get::<_,String>(2)?))
    }).optional()?;
    let (state, revision, raw) = saved.unwrap_or_else(|| ("idle".into(), 0, "{}".into()));
    let data: Value = serde_json::from_str(&raw)?;
    let mut items = Vec::new();
    for result in array(&data["results"]) {
        if op == "ci.failures"
            && !matches!(
                result["status"].as_str(),
                Some("failed" | "cancelled" | "unknown" | "incomplete")
            )
        {
            continue;
        }
        let jobs = array(&result["jobs"]);
        let mut item = json!({"target":target(&result["target"]),"status":property(&result["status"]),
            "actionsRunId":result["runId"].as_u64(),"issue":property(&result["issue"]),
            "run":result["run"].as_u64(),"attempt":result["attempt"].as_u64(),"category":property(&result["category"]),
            "jobCount":jobs.len(),"detail":property(&result["detail"]),"estimatedMinutes":result["minutes"].as_u64(),
            "estimatedCost":result["cost"].as_f64()});
        let pr = &result["proposal"];
        if let Some(number) = pr["number"].as_u64() {
            item["pullRequest"] = json!({"number":number,"review":property(&pr["review"]),"requested":pr["requested"].as_u64(),
                "mergeState":property(&pr["mergeState"]),"checks":property(&pr["checks"]["status"]),"merged":sha(&pr["merged"])});
        }
        if let Some(url) = run_url(result) {
            item["url"] = url.into();
        }
        if page.full || op == "ci.failures" {
            let failed = jobs
                .iter()
                .filter(|job| {
                    page.full || !matches!(job["status"].as_str(), Some("success" | "skipped"))
                })
                .collect::<Vec<_>>();
            item["jobs"]=json!(failed.iter().take(24).map(|job|json!({"name":property(&job["name"]),"status":property(&job["status"]),
                "failedStep":property(&job["step"]),"seconds":job["seconds"].as_i64()})).collect::<Vec<_>>());
            item["moreJobs"] = failed.len().saturating_sub(24).into();
        }
        items.push(item);
    }
    let mut result = page.page(items);
    result["runId"] = run.into();
    result["projectId"] = base["projectId"].clone();
    result["status"] = state.into();
    result["revision"] = revision.into();
    result["commit"] = sha(&data["commit"]);
    result["updatedAt"] = property(&data["updatedAt"]);
    result["repairState"] = property(&data["repairState"]);
    result["source"] = "omdc_record".into();
    if op == "github.preview" {
        let raw=db.query_row("SELECT json_extract(data,'$.targets') FROM github_settings WHERE projectId=? AND json_extract(data,'$.enabled')=1",[project],|r|r.get::<_,String>(0)).optional()?.unwrap_or_else(||"[]".to_owned());
        let targets: Vec<Value> = serde_json::from_str(&raw)?;
        result["configuredTargets"] = json!(targets.iter().map(target).collect::<Vec<_>>());
        result["delivery"] = delivery(db, base, run, "task.approval", page)?;
        result["remoteChecked"] = false.into();
    }
    Ok(result)
}

// Only old snapshots lack explicit statuses. Never let an arbitrary check
// name override a status code, including malformed or truncated arrays.
fn check_items(source: &Value, field: &str) -> Vec<Value> {
    let checks = array(&source[field]);
    let statuses = source.get("checkStatuses");
    checks
        .iter()
        .enumerate()
        .filter_map(|(i, label_value)| {
            let check = label_value.as_str()?;
            let status = if let Some(codes) = statuses {
                match array(codes).get(i).and_then(Value::as_str) {
                    Some("passed") if array(codes).len() == checks.len() => "passed",
                    Some("failed") if array(codes).len() == checks.len() => "failed",
                    _ => "unverified",
                }
            } else {
                match check
                    .split([' ', ':', '·'])
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase()
                    .as_str()
                {
                    "통과" | "passed" => "passed",
                    "실패" | "failed" => "failed",
                    _ => "unverified",
                }
            };
            Some(json!({"status":status,"name":label(check)}))
        })
        .collect()
}

#[test]
fn stable_check_codes_take_priority_and_old_results_still_work() {
    let mut data = json!({"checks":["통과 · A","Failed · B","통과하지 않음","passed: C"]});
    let statuses = |v: &Value| {
        check_items(v, "checks")
            .into_iter()
            .map(|n| n["status"].clone())
            .collect::<Vec<_>>()
    };
    assert_eq!(
        statuses(&data),
        ["passed", "failed", "unverified", "passed"]
    );
    data["checkStatuses"] = json!(["failed", "passed", "unknown", "unverified"]);
    assert_eq!(
        statuses(&data),
        ["failed", "passed", "unverified", "unverified"]
    );
    data["checkStatuses"] = json!(["passed"]);
    assert_eq!(statuses(&data), ["unverified"; 4]);
}

pub(super) fn delivery(
    db: &Connection,
    base: &Value,
    run: &str,
    op: &str,
    page: &Page,
) -> Result<Value> {
    let raw=db.query_row("SELECT CASE WHEN r.status='succeeded' AND r.mode='development' AND json_type(r.settings,'$.live')='object'
        AND json_valid(r.plan) THEN json_extract(r.plan,'$.delivery') END FROM runs r WHERE id=?",[run],|r|r.get::<_,Option<String>>(0))?;
    let snapshot: Value = serde_json::from_str(raw.as_deref().unwrap_or("{}"))?;
    let mut result = json!({"id":base["id"],"runId":run,"projectId":base["projectId"],"round":base["round"],
        "live":base["live"],"hasDelivery":snapshot["commit"].is_string(),"originalModified":base["originalModified"]});
    match op {
        "task.files" | "task.diff" => {
            let mut items = Vec::new();
            let mut omitted = 0;
            let edited = db
                .query_row(
                    "SELECT json_extract(payload,'$.changedFiles') FROM events
               WHERE runId=? AND kind='round.closed' ORDER BY seq DESC LIMIT 1",
                    [run],
                    |r| r.get::<_, Option<String>>(0),
                )
                .optional()?
                .flatten();
            if let Some(raw) = edited {
                let values: Value = serde_json::from_str(&raw)?;
                for value in array(&values) {
                    if let Some(path) = value.as_str().filter(|s| safe::file(s)) {
                        let created = array(&snapshot["added"]).contains(value);
                        let deleted = array(&snapshot["removed"]).contains(value);
                        let mut entry = json!({"file":path,"created":created,"deleted":deleted});
                        for mv in array(&snapshot["moved"]) {
                            let (from, to) = (&mv["from"], &mv["to"]);
                            if !array(&snapshot["added"]).contains(to)
                                || !array(&snapshot["removed"]).contains(from)
                            {
                                continue;
                            }
                            if from == value
                                && to.as_str().is_some_and(safe::file)
                                && array(&values).contains(to)
                            {
                                entry["movedTo"] = to.clone();
                            }
                            if to == value
                                && from.as_str().is_some_and(safe::file)
                                && array(&values).contains(from)
                            {
                                entry["movedFrom"] = from.clone();
                            }
                        }
                        items.push(entry);
                    } else {
                        omitted += 1;
                    }
                }
            }
            result["changedFiles"] = base["changedFiles"].clone();
            result["omitted"] = omitted.into();
            result["files"] = page.page(items);
            result["contentIncluded"] = false.into();
        }
        "task.tests" => {
            let history = db
                .query_row(
                    "SELECT json_extract(payload,'$.activity') FROM events
                WHERE runId=? AND kind='integration.finished' ORDER BY seq DESC LIMIT 1",
                    [run],
                    |r| r.get::<_, Option<String>>(0),
                )
                .optional()?
                .flatten();
            let history: Value = serde_json::from_str(history.as_deref().unwrap_or("null"))?;
            let (source, field) = if snapshot["checks"].is_array() {
                (&snapshot, "checks")
            } else {
                (&history, "names")
            };
            let items = check_items(source, field);
            result["recorded"] = source[field].is_array().into();
            result["scope"] = if snapshot["checks"].is_array() {
                "reviewed_delivery"
            } else {
                "last_integration_sample"
            }
            .into();
            result["checks"] = page.page(items);
        }
        _ => {
            result["status"] = base["status"].clone();
            result["approvalPending"] = base["approvalPending"].clone();
            result["reportId"] = base["reportId"].clone();
            result["revision"] = base["revision"].clone();
            result["commit"] = sha(&snapshot["commit"]);
            result["base"] = sha(&snapshot["base"]);
            result["tree"] = sha(&snapshot["tree"]);
            result["branch"] = property(&snapshot["branch"]);
            result["qa"] = base["qa"].clone();
            result["githubState"] = base["githubState"].clone();
            result["changedFiles"] = base["changedFiles"].clone();
        }
    }
    Ok(result)
}

fn route(raw: &Value) -> Value {
    json!({"domain":property(&raw["domainName"]),"channel":property(&raw["boardName"]),
        "domainId":raw["domainId"].as_str(),"channelId":raw["boardId"].as_str()})
}

fn nodes(db: &Connection, run: &str, requested: Option<&str>) -> Result<Vec<Value>> {
    let mut nodes = Map::new();
    let mut stmt = db.prepare(
        "SELECT seq,payload,CASE WHEN ?2 IS NOT NULL THEN evidence END
          FROM events WHERE runId=?1 ORDER BY seq",
    )?;
    let mut rows = stmt.query(params![run, requested])?;
    while let Some(row) = rows.next()? {
        let seq: i64 = row.get(0)?;
        let event: Value = serde_json::from_str(&row.get::<_, String>(1)?)?;
        for raw in array(&event["add"]) {
            let Some(id) = raw["id"].as_str() else {
                continue;
            };
            let mut node = json!({"id":id,"title":property(&raw["title"]),"role":property(&raw["role"]),
                "parents":array(&raw["parents"]).iter().map(property).collect::<Vec<_>>(),"state":property(&raw["state"]),"seq":seq});
            if raw["route"].is_object() {
                node["route"] = route(&raw["route"]);
            }
            if !event["reworkOf"].is_null() {
                node["reworkOf"] = property(&event["reworkOf"]);
            }
            if requested == Some(id) {
                node["assignment"] = property(&raw["assignment"]);
                node["files"] = json!(paths(&raw["files"]));
            }
            nodes.insert(id.to_owned(), node);
        }
        if let Some(changes) = event["changes"].as_object() {
            for (id, state) in changes {
                if let Some(node) = nodes.get_mut(id) {
                    node["state"] = property(state);
                    node["seq"] = seq.into();
                }
            }
        }
        let e = &event["execution"];
        if let Some(id) = e["node"].as_str()
            && let Some(node) = nodes.get_mut(id)
        {
            node["tokens"] = e["tokens"].as_u64().into();
            node["elapsedMs"] = e["elapsedMs"].as_u64().into();
            node["model"] = property(&e["model"]);
            node["confirmed"] = e["confirmed"].as_bool().into();
            node["effort"] = property(&e["effort"]);
            if requested == Some(id) {
                node["readFiles"] = json!(paths(&e["readFiles"]));
                node["changedFiles"] = json!(paths(&e["changedFiles"]));
            }
        }
        if let Some(id) = requested
            && event["kind"] == "attempt.finished"
            && event["execution"]["node"] == id
            && let Some(node) = nodes.get_mut(id)
            && let Some(raw) = row.get::<_, Option<String>>(2)?
        {
            let evidence: Value = serde_json::from_str(&raw)?;
            if let Some(excerpt) = evidence[id].as_str() {
                // The body can contain raw source or tool output. Only the
                // first line of the human-facing result belongs in this view.
                let first = excerpt.lines().next().unwrap_or_default();
                node["summary"] = text(first, 320).into();
                node["summaryOnly"] = true.into();
            }
        }
    }
    Ok(nodes.into_iter().map(|(_, item)| item).collect())
}

pub(super) fn snapshot(
    db: &Connection,
    base: &Value,
    run: &str,
    op: &str,
    args: &Value,
    page: &Page,
) -> Result<Value> {
    let requested = if op == "task.node" {
        Some(selector(args, "node")?.ok_or_else(invalid)?)
    } else {
        None
    };
    let mut values = nodes(db, run, requested)?;
    if let Some(id) = requested {
        return values
            .into_iter()
            .find(|node| node["id"] == id)
            .ok_or_else(missing);
    }
    if op == "task.workers" {
        let mut members = Vec::new();
        let raw = db.query_row(
            "SELECT json_extract(settings,'$.members') FROM runs WHERE id=?",
            [run],
            |r| r.get::<_, Option<String>>(0),
        )?;
        let roster: Value = serde_json::from_str(raw.as_deref().unwrap_or("[]"))?;
        for m in array(&roster) {
            if m["projectId"] != base["projectId"] {
                continue;
            }
            let assigned = values
                .iter()
                .filter(|n| n["role"] == m["role"])
                .map(|n| &n["id"])
                .collect::<Vec<_>>();
            if !assigned.is_empty() {
                members.push(json!({"name":property(&m["name"]),"role":m["role"],"position":property(&m["position"]),"nodes":assigned}));
            }
        }
        return Ok(page.page(members));
    }
    let mut result = json!({"runId":run,"round":base["round"],"seq":base["seq"],"status":base["status"],
        "live":base["live"],"qa":base["qa"],"githubState":base["githubState"],"nextAction":base["nextAction"]});
    let calls = values
        .iter()
        .filter(|n| n.get("tokens").is_some())
        .collect::<Vec<_>>();
    if !calls.is_empty() {
        result["recordedExecutions"] = calls.len().into();
        result["tokens"] = calls
            .iter()
            .try_fold(0_u64, |acc, n| acc.checked_add(n["tokens"].as_u64()?))
            .into();
    }
    match op {
        "task.progress" => values.retain(|n| {
            matches!(n["state"].as_str(), Some("running" | "queued" | "waiting")) && n["id"] != "F"
        }),
        "task.review" => {
            values.retain(|n| n["role"] == "qa" || n["role"] == "security" || n["id"] == "I")
        }
        "task.blockers" | "task.risks" => {
            let waiting = matches!(
                base["status"].as_str(),
                Some("running" | "waiting" | "queued")
            );
            values.retain(|n| {
                matches!(
                    n["state"].as_str(),
                    Some("failed" | "cancelled" | "changes_requested")
                ) || (waiting && n["state"] == "waiting" && n["id"] != "F")
            });
            result["scope"] = "execution_history".into();
            result["approvalPending"] = base["approvalPending"].clone();
            result["unverifiedCount"] = Value::Null;
            result["reviewReport"] = base["reportId"].is_string().into();
        }
        _ => {}
    }
    if !page.full {
        for value in &mut values {
            if let Some(map) = value.as_object_mut() {
                for field in ["tokens", "elapsedMs", "model", "confirmed", "effort"] {
                    map.remove(field);
                }
            }
        }
    }
    result["nodes"] = page.page(values);
    Ok(result)
}
