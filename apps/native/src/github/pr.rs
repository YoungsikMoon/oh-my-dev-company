//! Only the approved revision may create one same-repository PR or merge
//! that exact head. Recovered requests can observe, never replay writes.
use super::*;

pub(super) fn branch(sha: &str) -> String {
    format!("omdc/{sha}")
}

fn summary(d: &Value) -> (String, String) {
    let files = d["fileCount"].as_u64().unwrap_or(0);
    let mut passed = 0;
    let mut failed = 0;
    let mut verified = 0;
    let checks = d["checks"].as_array().map_or(0, Vec::len);
    if let Some(states) = d["checkStatuses"].as_array().filter(|s| s.len() == checks) {
        for status in states {
            if status == "passed" {
                passed += 1;
                verified += 1;
            }
            if status == "failed" {
                failed += 1;
                verified += 1;
            }
        }
    }
    let sha = d["commit"].as_str().unwrap_or_default();
    let title = format!(
        "[OMDC] {} · {files} changed files",
        sha.get(..12).unwrap_or(sha)
    );
    let body = format!(
        "Reviewed commit: {sha}\nFiles changed: {files}\nRecorded local checks: {passed} passed, {failed} failed, {} unverified.\nReview the diff and required GitHub checks before merging.",
        checks - verified
    );
    (title, body)
}

fn ready(view: &Value, check: &Value) -> bool {
    view["state"] == "OPEN"
        && view["isDraft"] == false
        && view["mergeable"] == "MERGEABLE"
        && view["mergeStateStatus"] == "CLEAN"
        && view["reviewDecision"] == "APPROVED"
        && view["reviewRequests"]["totalCount"] == 0
        && view["commits"]["nodes"][0]["commit"]["statusCheckRollup"]["state"] == "SUCCESS"
        && check["status"] == "succeeded"
}

// Query only structured fields. Review prose and external PR bodies are
// neither saved as evidence nor sent to an agent.
pub(super) async fn inspect(t: &Value, d: &Value) -> Result<Value> {
    let sha = string(d, "commit")?;
    let repo = string(t, "repo")?;
    let base = string(t, "branch")?;
    let work = branch(sha);
    let (owner, name) = repo.split_once('/').ok_or_else(Error::internal)?;
    let endpoint = format!(
        "repos/{repo}/pulls?state=all&head={owner}%3Aomdc%2F{sha}&base={}&per_page=100",
        base.replace('/', "%2F")
    );
    let list = transport::api(&endpoint).await?;
    let pulls = list.as_array().ok_or_else(Error::internal)?;
    let mut state = json!({"branch":work,"base":base,"mode":"observe"});
    if pulls.is_empty() {
        let refs = transport::api(&format!("repos/{repo}/git/matching-refs/heads/{work}")).await?;
        let wanted = format!("refs/heads/{work}");
        let refs = refs.as_array().ok_or_else(Error::internal)?;
        if !refs.is_empty()
            && (refs.len() != 1 || refs[0]["ref"] != wanted || refs[0]["object"]["sha"] != sha)
        {
            return Err(Error::new(
                412,
                "PR 작업 브랜치 또는 커밋이 변경되었습니다.",
            ));
        }
        let (title, body) = summary(d);
        state["mode"] = "create".into();
        state["exists"] = (!refs.is_empty()).into();
        state["title"] = title.into();
        state["body"] = body.into();
        return Ok(state);
    }
    let item = &pulls[0];
    if pulls.len() != 1
        || item["head"]["repo"]["id"] != t["repoId"]
        || item["base"]["repo"]["id"] != t["repoId"]
        || item["base"]["ref"] != base
        || item["head"]["ref"] != work
        || item["head"]["sha"] != sha
    {
        return Err(Error::new(
            412,
            "같은 작업 브랜치의 PR 대상이나 변경 내용이 달라졌습니다.",
        ));
    }
    let number = item["number"]
        .as_u64()
        .filter(|n| *n > 0)
        .ok_or_else(Error::internal)?;
    state["number"] = number.into();
    state["url"] = format!("https://github.com/{repo}/pull/{number}").into();
    if item["state"] == "closed" {
        if !item["merged_at"].is_null() && item["merge_commit_sha"].as_str().is_some_and(oid) {
            state["merged"] = item["merge_commit_sha"].clone();
        } else {
            state["closed"] = true.into();
        }
        return Ok(state);
    }
    if item["state"] != "open" || item["base"]["sha"] != d["base"] {
        return Err(Error::new(
            412,
            "PR 기준 커밋이 변경되었습니다. 최신 원본에서 다시 검토하세요.",
        ));
    }
    let query = format!(
        r#"query {{ repository(owner:"{owner}",name:"{name}") {{ pullRequest(number:{number}) {{
        state isDraft baseRefOid headRefOid mergeable mergeStateStatus reviewDecision reviewRequests(first:1){{totalCount}}
        commits(last:1){{nodes{{commit{{statusCheckRollup{{state}}}}}}}}
    }} }} }}"#
    );
    let info = transport::request("POST", "graphql", &[("query", &query)]).await?;
    let view = &info["data"]["repository"]["pullRequest"];
    if !info["errors"].is_null()
        || view["headRefOid"] != sha
        || view["baseRefOid"] != d["base"]
        || view["state"] != "OPEN"
    {
        return Err(bad("PR 검토 결과와 승인한 커밋을 대조할 수 없습니다."));
    }
    let mut target = t.clone();
    target["branch"] = work.into();
    target["prNumber"] = number.into();
    let check = ci::check(&target, sha, 0, &Value::Null).await?;
    if t["canMerge"] == true && ready(view, &check) {
        state["mode"] = "merge".into();
    }
    state["review"] = view["reviewDecision"].clone();
    state["requested"] = view["reviewRequests"]["totalCount"].clone();
    state["mergeable"] = view["mergeable"].clone();
    state["mergeState"] = view["mergeStateStatus"].clone();
    state["draft"] = view["isDraft"].clone();
    state["checks"] = check;
    Ok(state)
}

pub(super) async fn submit(t: &Value, d: &Value, approved: &Value) -> Result<()> {
    let repo = string(t, "repo")?;
    let sha = string(d, "commit")?;
    let base = string(t, "branch")?;
    match approved["mode"].as_str() {
        Some("create") => {
            let work = branch(sha);
            let (title, body) = summary(d);
            transport::request(
                "POST",
                &format!("repos/{repo}/pulls"),
                &[
                    ("head", &work),
                    ("base", base),
                    ("title", &title),
                    ("body", &body),
                ],
            )
            .await?;
        }
        Some("merge") => {
            let number = approved["number"].as_u64().ok_or_else(Error::internal)?;
            transport::request(
                "PUT",
                &format!("repos/{repo}/pulls/{number}/merge"),
                &[("sha", sha), ("merge_method", "merge")],
            )
            .await?;
        }
        _ => return Err(bad("PR 승인 범위를 다시 확인하세요.")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn merge_needs_approved_review_exact_checks_and_no_pending_requests() {
        let view = json!({"state":"OPEN","isDraft":false,"reviewDecision":"APPROVED","reviewRequests":{"totalCount":0},"mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"SUCCESS"}}}]}});
        let ok = json!({"status":"succeeded"});
        assert!(ready(&view, &ok));
        for (key, value) in [
            ("isDraft", json!(true)),
            ("mergeable", json!("UNKNOWN")),
            ("mergeStateStatus", json!("BLOCKED")),
            ("reviewRequests", json!({"totalCount":1})),
            ("reviewDecision", json!("CHANGES_REQUESTED")),
            ("commits", Value::Null),
        ] {
            let mut other = view.clone();
            other[key] = value;
            assert!(!ready(&other, &ok));
        }
        assert!(!ready(&view, &json!({"status":"incomplete"})));
    }
}
