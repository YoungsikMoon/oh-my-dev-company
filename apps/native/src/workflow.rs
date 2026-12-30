//! Synthetic runs only. A full script is frozen before publishing its first
//! event, so edits to the roster or templates cannot change an in-flight run.
use crate::{Error, Result, templates, workflows};
use serde_json::{Value, json};
use std::collections::HashSet;

fn excerpt(text: &Value, limit: usize) -> String {
    let normalized = text
        .as_str()
        .unwrap_or_default()
        .split(crate::input::is_js_whitespace)
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let mut chars = normalized.chars();
    let mut result: String = chars.by_ref().take(limit).collect();
    if chars.next().is_some() {
        result.push('…');
    }
    result
}

// Only first rounds created without a board in an untouched demo workspace
// use the original graph. Follow-ups use the current assignment policy.
pub(super) fn legacy(input: &Value, sample: bool, english: bool) -> Result<Value> {
    let mut plan: Value = serde_json::from_str(include_str!("../../../examples/order-flow.json"))?;
    plan.as_object_mut()
        .unwrap()
        .retain(|key, _| key == "events" || key == "evidence");
    if english {
        crate::locale::localize_defaults(&mut plan);
    }
    if sample {
        return Ok(plan);
    }
    let analysis = input["mode"] == "analysis";
    let title = excerpt(&input["title"], 60);
    let request = excerpt(&input["instruction"], 140);
    let subject = format!("「{title}」 1차 {}", if analysis { "분석" } else { "개발" });
    let draft = if analysis { "analysis" } else { "tree" };
    let check = if analysis { "basis" } else { "test" };
    let draft_title = if analysis {
        "분석 초안"
    } else {
        "변경안 예시"
    };
    let titles = if english {
        json!({
            "L": "Scope and acceptance criteria", "U": "User review",
            "D": if analysis { "Draft analysis" } else { "Propose changes" },
            "Q": "Independent review", "D2": if analysis { "Add evidence" } else { "Handle edge cases" },
            "Q2": "Review the revision"
        })
    } else {
        json!({
            "L": "요청 범위와 완료 기준", "U": "사용자 관점 검토",
            "D": if analysis { "분석 초안" } else { "변경안 작성" },
            "Q": "독립 검토", "D2": if analysis { "분석 근거 보완" } else { "예외 처리 보완" },
            "Q2": "보완안 재검토"
        })
    };
    plan["evidence"] = if english {
        json!({
            "criteria-1": format!("Review criteria for “{title}” · {request}"),
            "list-1": format!("Separate common and edge cases for “{title}”."),
            (format!("{draft}-1")): format!("Draft · {request}"),
            (format!("{check}-1")): "Example of the expected result for a common case.",
            "qa-1": "Please add the expected behavior for edge cases and explain how to check it.",
            (format!("{draft}-2")): format!("Revised example for “{title}” including edge cases."),
            (format!("{check}-2")): "The revised example distinguishes common and edge cases.",
            "qa-2": "The simulated review covered both scenarios. Actual behavior remains unverified."
        })
    } else {
        json!({
            "criteria-1": format!("{subject}의 검토 기준은 “{request}”입니다."),
            "list-1": format!("「{title}」의 일반 사용 상황과 예외 상황을 구분합니다."),
            (format!("{draft}-1")): format!("{draft_title} — {request}"),
            (format!("{check}-1")): "기본 상황에서 기대하는 결과를 정리한 예시입니다.",
            "qa-1": "예외 상황에서 기대하는 결과와 판단 근거를 추가해 주세요.",
            (format!("{draft}-2")): format!("「{title}」의 예외 상황을 포함한 보완안 예시입니다."),
            (format!("{check}-2")): "일반 상황과 예외 상황의 기대 결과를 구분한 예시입니다.",
            "qa-2": "모의 재검토에서 두 상황을 구분했습니다. 실제 동작은 확인하지 않았습니다."
        })
    };
    for event in plan["events"].as_array_mut().unwrap() {
        for node in event
            .get_mut("add")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            if let Some(title) = titles.get(node["id"].as_str().unwrap_or_default()) {
                node["title"] = title.clone();
            }
        }
        if event["message"].is_object() {
            event["message"]["text"] = if english {
                "Check both common and edge cases."
            } else {
                "기본 상황 외에 예외 상황도 검토해 주세요."
            }
            .into();
        }
        if analysis {
            for key in event
                .get_mut("evidence")
                .and_then(Value::as_array_mut)
                .into_iter()
                .flatten()
            {
                *key = key
                    .as_str()
                    .unwrap_or_default()
                    .replacen("tree-", "analysis-", 1)
                    .replacen("test-", "basis-", 1)
                    .into();
            }
            event.as_object_mut().unwrap().shift_remove("verifiedTree");
        }
        if event["kind"] == "commit.recorded" {
            if analysis {
                event["kind"] = "analysis.recorded".into();
                event.as_object_mut().unwrap().shift_remove("commit");
                event.as_object_mut().unwrap().shift_remove("tree");
            } else {
                event["commit"] = "demo-commit-1".into();
            }
        }
        if event["report"].is_object() {
            let report = &mut event["report"];
            let disclaimer = if analysis {
                report.as_object_mut().unwrap().shift_remove("commit");
                "실제 자료 분석이나 검증은 수행하지 않았습니다."
            } else {
                report["commit"] = "demo-commit-1".into();
                "실제 코드 수정, 검사, 커밋 및 원본 반영은 수행하지 않았습니다."
            };
            report["evidence"] = json!(["list-1", format!("{check}-2"), "qa-2"]);
            report["summary"] = if english { format!(
                "[Simulation] {title} · “{request}”\nThe team revised the example and reviewed edge cases. No actual analysis, changes, checks or commits were performed."
            )} else {format!(
                "[합성 보고] {subject} 요청 “{request}”에 대한 모의 실행입니다. 예외 상황을 보완하고 다시 검토하는 흐름을 예시로 보여 드렸습니다. {disclaimer}"
            )}.into();
        }
    }
    Ok(plan)
}

fn roles(task: &Value) -> impl Iterator<Item = &str> {
    task["roles"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

fn assign<'a>(
    settings: &Value,
    template: &'a Value,
    name: &str,
) -> Result<(&'a str, Option<&'a str>)> {
    let active: HashSet<_> = settings["members"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["active"] == true)
        .filter_map(|m| m["role"].as_str())
        .collect();
    if !active.contains("lead") {
        return Err(Error::new(409, "업무를 배정할 기술이사를 활성화해 주세요."));
    }
    if !active.contains("qa") {
        return Err(Error::new(
            409,
            "독립 검토를 맡을 품질 검증 담당자를 활성화해 주세요.",
        ));
    }
    let available = |role: &str| active.contains(role) && !matches!(role, "lead" | "qa");
    for author in roles(&template["author"]).filter(|r| available(r)) {
        let specialist = roles(&template["specialist"]).find(|&r| r != author && available(r));
        if template["specialist"].is_null() || specialist.is_some() {
            return Ok((author, specialist));
        }
    }
    let tasks = ["specialist", "author"]
        .iter()
        .filter_map(|&k| template[k]["title"].as_str())
        .collect::<Vec<_>>()
        .join(" 및 ");
    Err(Error::new(
        409,
        format!("{name} 업무의 {tasks}에 필요한 담당자를 활성화해 주세요."),
    ))
}

fn node(id: &str, role: &str, title: &Value, parents: &[&str]) -> Value {
    json!({"id": id, "role": role, "title": title, "parents": parents, "state": "queued"})
}

struct Script {
    events: Vec<Value>,
    verified_tree: Option<String>,
}

impl Script {
    fn record(&mut self, mut step: Value) {
        step["seq"] = (self.events.len() + 1).into();
        step["status"] = match step["kind"].as_str() {
            Some("round.created") => "queued",
            Some("analysis.recorded" | "commit.recorded") => "finalizing",
            Some("round.closed") => "succeeded",
            _ => "running",
        }
        .into();
        self.events.push(step);
    }

    fn start(&mut self, task: &Value) {
        let id = task["id"].as_str().unwrap();
        self.record(json!({
            "kind": "attempt.started", "changes": {(id): "running"},
            "attempt": {"id": format!("a-{id}"), "node": id, "role": task["role"]}
        }));
    }

    fn finish(&mut self, id: &str, evidence: Value, add: &[&Value]) {
        let rework = id == "Q" && !add.is_empty();
        let mut step = json!({
            "kind": "attempt.finished", "finish": format!("a-{id}"),
            "changes": {(id): if rework { "changes_requested" } else { "passed" }},
            "evidence": evidence
        });
        if !add.is_empty() {
            step["add"] = json!(add);
        }
        if rework {
            step["reworkOf"] = "D".into();
        } else if matches!(id, "Q" | "Q2") && self.verified_tree.is_some() {
            step["verifiedTree"] = json!(self.verified_tree);
        }
        self.record(step);
    }
}

pub(super) fn simulate(input: &Value, round: i64, settings: &Value) -> Result<Value> {
    let flow = settings["workflow"].as_str().unwrap_or_default();
    let english = settings["responseLanguage"] == "en";
    let say = |ko: &'static str, en: &'static str| if english { en } else { ko };
    let mut template = templates()[flow].clone();
    if english {
        crate::locale::localize_defaults(&mut template);
    }
    let name = workflows()[flow]
        .as_str()
        .ok_or_else(|| Error::new(422, "업무 유형을 확인해 주세요."))?;
    let (author, specialist) = assign(settings, &template, name)?;
    let parallel = template["parallel"] == true;
    let recheck = flow == "development";
    let revision = if recheck { 2 } else { 1 };
    let analysis = input["mode"] == "analysis";
    let (draft, check) = if analysis {
        ("analysis", "basis")
    } else {
        ("tree", "test")
    };
    let title = excerpt(&input["title"], 60);
    let instruction = excerpt(&input["instruction"], 140);
    let subject = if english {
        format!("{title} · Round {round} · {}", crate::locale::english(name))
    } else {
        format!("「{title}」 {round}차 {name}")
    };
    let mut criteria = format!("{subject}\n{instruction}");
    for (field, label) in [
        ("collaboration", say("협업 방식", "Collaboration")),
        ("criteria", say("완료 기준", "Acceptance criteria")),
        ("restrictions", say("제한 사항", "Constraints")),
    ] {
        if let Some(value) = settings[field].as_str().filter(|s| !s.is_empty()) {
            criteria.push_str(&format!("\n{label} · {value}"));
        }
    }
    let target = settings["criteria"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(&instruction);
    let result = template["author"]["result"].as_str().unwrap();
    let mut evidence = json!({
        "criteria-1": criteria,
        (format!("{draft}-1")): format!("{subject} · {result}"),
        (format!("{check}-1")): format!("{} · {target}",say("확인 기준","Verification criteria")),
        "qa-1": template["check"]
    });
    let mut script = Script {
        events: Vec::new(),
        verified_tree: (!analysis).then(|| format!("tree-{revision}")),
    };
    script.record(json!({"kind": "round.created", "add": [
        {"id": "S", "role": "owner", "title": say("업무 지시","Task request"), "parents": [], "state": "passed"},
        {"id": "F", "role": "system", "title": say("최종 보고","Final report"), "parents": [], "state": "waiting"}
    ]}));
    let lead = node("L", "lead", &json!(say("업무 배정", "Assign work")), &["S"]);
    let first = specialist.map(|role| node("U", role, &template["specialist"]["title"], &["L"]));
    let predecessor = if !parallel && first.is_some() {
        "U"
    } else {
        "L"
    };
    let second = node("D", author, &template["author"]["title"], &[predecessor]);
    let review = node(
        "Q",
        "qa",
        &template["review"],
        if parallel { &["U", "D"] } else { &["D"] },
    );
    script.record(json!({"kind": "plan.requested", "add": [lead]}));
    script.start(&lead);
    if let Some(ref task) = first {
        if parallel {
            script.finish("L", json!(["criteria-1"]), &[task, &second]);
        } else {
            script.finish("L", json!(["criteria-1"]), &[task]);
        }
        evidence["list-1"] = template["specialist"]["result"].clone();
        script.start(task);
        if !parallel {
            script.finish("U", json!(["list-1"]), &[&second]);
        }
    } else {
        script.finish("L", json!(["criteria-1"]), &[&second]);
    }
    script.start(&second);
    let (from, to, kind) = if parallel {
        ("D", "U", "advice")
    } else {
        (predecessor, "D", "handoff")
    };
    script.record(json!({"kind": "message.sent", "message":
        {"from": from, "to": to, "kind": kind, "text": template["request"]}
    }));
    if parallel {
        script.finish("U", json!(["list-1"]), &[]);
    }
    script.finish(
        "D",
        json!([format!("{draft}-1"), format!("{check}-1")]),
        &[&review],
    );
    script.start(&review);
    if recheck {
        let fix = node(
            "D2",
            author,
            &json!(say("취소 동작 보완", "Revise cancellation handling")),
            &["Q"],
        );
        let retry = node(
            "Q2",
            "qa",
            &json!(say("수정안 재검토", "Review the revision")),
            &["D2"],
        );
        evidence[format!("{draft}-2")] = say(
            "중간에 취소해도 이전 상태를 유지하는 절차를 추가했습니다.",
            "Added a way to preserve the previous state when cancelling.",
        )
        .into();
        evidence[format!("{check}-2")] = say(
            "처리 도중 취소한 뒤 이전 상태와 비교하는 항목을 추가했습니다.",
            "Added a check to compare state before and after cancellation.",
        )
        .into();
        evidence["qa-2"] = say(
            "수정안에 취소 절차와 상태 비교 항목이 모두 포함됐습니다.",
            "The revision covers both cancellation and state comparison.",
        )
        .into();
        script.finish("Q", json!(["qa-1"]), &[&fix]);
        script.start(&fix);
        script.finish(
            "D2",
            json!([format!("{draft}-2"), format!("{check}-2")]),
            &[&retry],
        );
        script.start(&retry);
        script.finish("Q2", json!(["qa-2"]), &[]);
    } else {
        script.finish("Q", json!(["qa-1"]), &[]);
    }
    let qa = format!("qa-{revision}");
    let conclusion = evidence[&qa].as_str().unwrap();
    let mut report = json!({
        "id": format!("c{round}"), "kind": "report", "source": "team_records", "owner": "lead"
    });
    if analysis {
        script.record(json!({"kind": "analysis.recorded"}));
    } else {
        let commit = format!("demo-commit-{round}");
        script.record(
            json!({"kind": "commit.recorded", "commit": commit, "tree": script.verified_tree}),
        );
        report["commit"] = commit.into();
    }
    report["evidence"] = json!([
        if first.is_some() {
            "list-1"
        } else {
            "criteria-1"
        },
        format!("{check}-{revision}"),
        qa
    ]);
    report["summary"] = if english {format!(
        "[Simulation] {subject} · “{instruction}”\n{result} {conclusion}\nNo actual analysis, changes, checks or commits were performed."
    )} else {format!(
        "[합성 보고] {subject} · “{instruction}”\n{result} {conclusion}\n실제 분석·수정·검증·커밋은 수행하지 않았습니다."
    )}.into();
    script.record(json!({"kind": "round.closed", "changes": {"F": "passed"}, "report": report}));
    Ok(json!({"events": script.events, "evidence": evidence}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workflows_assign_distinct_roles_and_report_only_submitted_evidence() -> Result<()> {
        let mut settings = crate::projects::snapshot(
            &crate::db::open(std::path::Path::new(":memory:"), false)?,
            "p-demo",
            None,
            &json!({}),
        )?;
        for (flow, expected) in [
            ("general", vec!["lead", "pm", "qa"]),
            ("development", vec!["lead", "pm", "dev", "qa", "dev", "qa"]),
            ("bug", vec!["lead", "pl", "dev", "qa"]),
            ("analysis", vec!["lead", "security", "dev", "qa"]),
            ("design", vec!["lead", "design", "front", "qa"]),
            ("idea", vec!["lead", "pm", "pl", "qa"]),
        ] {
            settings["workflow"] = flow.into();
            for mode in ["analysis", "development"] {
                let plan = simulate(
                    &json!({"title":"요청", "instruction":"검토", "mode":mode}),
                    2,
                    &settings,
                )?;
                let events = plan["events"].as_array().unwrap();
                let roles: Vec<_> = events
                    .iter()
                    .filter_map(|event| event["attempt"]["role"].as_str())
                    .collect();
                assert_eq!(roles, expected);
                assert_eq!(events.len(), expected.len() * 2 + 5);
                let submitted: HashSet<_> = events
                    .iter()
                    .filter_map(|event| event["evidence"].as_array())
                    .flatten()
                    .filter_map(Value::as_str)
                    .collect();
                let report = &events.last().unwrap()["report"];
                for key in report["evidence"].as_array().unwrap() {
                    let key = key.as_str().unwrap();
                    assert!(submitted.contains(key) && plan["evidence"][key].is_string());
                }
                if mode == "analysis" {
                    assert!(events.iter().all(|e| e["commit"].is_null()
                        && e["tree"].is_null()
                        && e["verifiedTree"].is_null()));
                    assert!(report["commit"].is_null());
                } else {
                    let recorded = &events[events.len() - 2];
                    assert_eq!(recorded["commit"], "demo-commit-2");
                    assert_eq!(recorded["commit"], report["commit"]);
                    assert_eq!(recorded["tree"], events[events.len() - 3]["verifiedTree"]);
                }
            }
        }
        settings["workflow"] = "development".into();
        settings["members"]
            .as_array_mut()
            .unwrap()
            .retain(|m| matches!(m["role"].as_str(), Some("lead" | "qa" | "front")));
        assert!(simulate(&json!({}), 1, &settings).is_err());
        Ok(())
    }
}
