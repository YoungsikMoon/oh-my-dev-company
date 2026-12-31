use crate::{Error, Result, presets};
use axum::extract::Query;
use axum::http::Uri;
use serde_json::{Value, json};

fn invalid() -> Error {
    Error::new(422, "요청 항목을 확인해 주세요.")
}
pub fn fields(v: &Value, allowed: &[&str]) -> Result<()> {
    if !v
        .as_object()
        .is_some_and(|o| o.keys().all(|s| allowed.contains(&s.as_str())))
    {
        return Err(invalid());
    }
    Ok(())
}

// Match JavaScript trim() and \s so retries keep the same text across runtimes.
pub(crate) fn is_js_whitespace(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

pub fn text(value: &Value, max: usize) -> Result<&str> {
    value
        .as_str()
        .filter(|s| !s.contains('\0') && s.encode_utf16().count() <= max)
        .map(|s| s.trim_matches(is_js_whitespace))
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            Error::new(422, "필수 항목 또는 글자 수를 확인해 주세요.")
                .with_params(json!({"max":max}))
        })
}
pub fn number(value: &Value, min: i64, max: i64) -> Result<i64> {
    value
        .as_i64()
        .or_else(|| {
            value
                .as_str()
                .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
                .and_then(|s| s.parse().ok())
        })
        .filter(|v| (min..=max).contains(v))
        .ok_or_else(|| {
            Error::new(422, "숫자 범위를 확인해 주세요.").with_params(json!({"min":min,"max":max}))
        })
}
pub const MAX: i64 = 9_007_199_254_740_991;

pub fn completion(body: &Value) -> Result<()> {
    fields(
        body,
        &[
            "runId",
            "reportId",
            "expectedVersion",
            "expectedRevision",
            "completed",
        ],
    )?;
    for id in ["runId", "reportId"] {
        if text(&body[id], 200)? != body[id] {
            return Err(invalid());
        }
    }
    if !body["completed"].is_boolean()
        || !body["expectedVersion"]
            .as_i64()
            .is_some_and(|n| (1..=MAX).contains(&n))
        || !body["expectedRevision"]
            .as_i64()
            .is_some_and(|n| (0..MAX).contains(&n))
    {
        return Err(invalid());
    }
    Ok(())
}

pub fn delete_post(body: &Value) -> Result<()> {
    fields(
        body,
        &[
            "expectedVersion",
            "expectedRound",
            "confirmNumber",
            "expectedLastCommentId",
        ],
    )?;
    for field in ["expectedVersion", "expectedRound", "confirmNumber"] {
        if !body[field].as_i64().is_some_and(|n| (1..=MAX).contains(&n)) {
            return Err(invalid());
        }
    }
    match body.get("expectedLastCommentId") {
        Some(Value::Null) => Ok(()),
        Some(value) => text(value, 200).map(|_| ()),
        None => Err(invalid()),
    }
}

pub fn query(uri: &Uri, allowed: &[&str]) -> Result<Value> {
    let Query(pairs) = Query::<Vec<(String, String)>>::try_from_uri(uri).map_err(|_| invalid())?;
    let mut result = json!({});
    for (name, s) in pairs {
        if !allowed.contains(&name.as_str()) || result.get(&name).is_some() {
            return Err(invalid());
        }
        let v = Value::String(s);
        result[&name] = match name.as_str() {
            "offset" | "after" => number(&v, 0, MAX)?.into(),
            "at" | "line" => number(&v, 1, MAX)?.into(),
            "limit" => number(&v, 1, 100)?.into(),
            "path" => {
                text(&v, 512)?;
                v
            }
            _ => text(&v, 200)?.into(),
        };
    }
    Ok(result)
}
pub fn normalize(body: &mut Value, follow: bool, demo: bool) -> Result<()> {
    let mut allowed = vec![
        "workflow",
        "criteria",
        "restrictions",
        "live",
        "instruction",
        "mode",
    ];
    if follow {
        allowed.extend([
            "reportId",
            "expectedVersion",
            "expectedRound",
            "expectedLastCommentId",
            "chatImagesId",
        ])
    } else {
        allowed.extend(["projectId", "boardId", "title", "goal"])
    }
    if follow && !demo {
        allowed.push("goalConsent");
    }
    fields(body, &allowed)?;
    if follow {
        body["expectedVersion"] = number(&body["expectedVersion"], 0, MAX)?.into();
        body["expectedRound"] = number(&body["expectedRound"], 1, MAX)?.into();
        body["reportId"] = text(&body["reportId"], 200)?.into();
        if let Some(v) = body.get_mut("expectedLastCommentId") {
            *v = text(v, 200)?.into();
        }
        if let Some(v) = body.get_mut("chatImagesId") {
            *v = text(v, 200)?.into();
        }
    } else {
        body["projectId"] = text(&body["projectId"], 200)?.into();
        body["title"] = text(&body["title"], 90)?.into();
        if let Some(v) = body.get_mut("boardId") {
            *v = text(v, 200)?.into()
        }
    }
    body["instruction"] = text(&body["instruction"], 3000)?.into();
    if !matches!(body["mode"].as_str(), Some("development" | "analysis")) {
        return Err(Error::new(422, "업무 유형을 선택해 주세요."));
    }
    if let Some(v) = body.get("workflow")
        && !v.as_str().is_some_and(|s| presets().get(s).is_some())
    {
        return Err(Error::new(422, "업무 유형을 확인해 주세요."));
    }
    for name in ["criteria", "restrictions"] {
        if let Some(v) = body.get_mut(name)
            && v != ""
        {
            *v = text(v, 1000)?.into()
        }
    }
    if demo {
        if body.get("live").is_some() {
            return Err(Error::new(
                403,
                "테스트 모드에서는 실제 업무를 실행할 수 없습니다.",
            ));
        }
    } else {
        let live = body.get_mut("live").ok_or_else(|| {
            Error::new(
                422,
                "프로젝트 설정에서 Codex 연결을 확인하고 업무를 다시 지시해 주세요.",
            )
        })?;
        fields(
            live,
            &[
                "turns",
                "version",
                "projectVersion",
                "sourceStamp",
                "excluded",
                "auto",
                "applyLocal",
                "framesId",
            ],
        )?;
        if let Some(apply) = live.get("applyLocal")
            && (apply != true || live.get("auto") != Some(&Value::Bool(true)))
        {
            return Err(invalid());
        }
        let max_turns = match live.get("auto") {
            None => 6,
            Some(Value::Bool(true)) => 14,
            _ => return Err(invalid()),
        };
        if let Some(list) = live.get("excluded")
            && !list.is_array()
        {
            return Err(invalid());
        }
        if let Some(frames) = live.get("framesId")
            && !frames.as_str().is_some_and(|s| {
                s.len() == 36
                    && s.bytes().enumerate().all(|(i, b)| {
                        if matches!(i, 8 | 13 | 18 | 23) {
                            b == b'-'
                        } else {
                            b.is_ascii_digit() || matches!(b, b'a'..=b'f')
                        }
                    })
            })
        {
            return Err(invalid());
        }
        if let Some(stamp) = live.get("sourceStamp")
            && !stamp.as_str().is_some_and(|s| {
                s.len() == 64
                    && s.bytes()
                        .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
            })
        {
            return Err(invalid());
        }
        if !live["turns"]
            .as_i64()
            .is_some_and(|n| (3..=max_turns).contains(&n))
        {
            return Err(Error::new(422, "업무 실행 한도를 확인해 주세요."));
        }
        live["version"] = number(&live["version"], 1, MAX)?.into();
        if let Some(version) = live.get("projectVersion") {
            live["projectVersion"] = number(version, 1, MAX)?.into();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn completion_requires_exact_identifiers_revision_and_boolean() -> Result<()> {
        let body = json!({
            "runId":"r1","reportId":"c1","expectedVersion":2,
            "expectedRevision":0,"completed":true
        });
        completion(&body)?;
        for field in body.as_object().unwrap().keys() {
            let mut missing = body.clone();
            missing.as_object_mut().unwrap().remove(field);
            assert_eq!(completion(&missing).unwrap_err().status, 422);
        }
        for (key, bad) in [
            ("runId", json!(" r1")),
            ("reportId", json!("")),
            ("expectedVersion", json!("2")),
            ("expectedVersion", json!(0)),
            ("expectedRevision", json!(-1)),
            ("expectedRevision", json!(0.5)),
            ("expectedRevision", json!(MAX)),
            ("completed", json!("true")),
            ("actor", json!("assistant")),
        ] {
            let mut invalid = body.clone();
            invalid[key] = bad;
            assert_eq!(completion(&invalid).unwrap_err().status, 422);
        }
        Ok(())
    }

    #[test]
    fn delete_post_requires_confirmation_and_snapshot_without_paths() -> Result<()> {
        let mut request = json!({
            "confirmNumber":4, "expectedRound":2, "expectedVersion":6, "expectedLastCommentId":null
        });
        delete_post(&request)?;
        request["expectedLastCommentId"] = json!("report-2");
        delete_post(&request)?;
        for name in [
            "expectedVersion",
            "expectedRound",
            "confirmNumber",
            "expectedLastCommentId",
        ] {
            let mut missing = request.clone();
            missing.as_object_mut().unwrap().remove(name);
            assert_eq!(delete_post(&missing).unwrap_err().status, 422);
            for value in [json!(" "), json!(0), json!(-1), json!(1.5), json!(MAX + 1)] {
                let mut bad = request.clone();
                bad[name] = value;
                assert_eq!(delete_post(&bad).unwrap_err().status, 422);
            }
        }
        for name in ["path", "runId", "projectId", "apply"] {
            let mut extra = request.clone();
            extra[name] = json!("unexpected");
            assert_eq!(delete_post(&extra).unwrap_err().status, 422);
        }
        Ok(())
    }

    #[test]
    fn normal_posts_and_follow_ups_require_explicit_codex_settings() -> Result<()> {
        for mode in ["analysis", "development"] {
            for follow in [false, true] {
                let mut request = if follow {
                    json!({"reportId":"r1","expectedRound":1,"expectedVersion":2})
                } else {
                    json!({"projectId":"p","title":"업무"})
                };
                request["instruction"] = "작업".into();
                request["mode"] = mode.into();
                assert_eq!(
                    normalize(&mut request, follow, false).unwrap_err().status,
                    422
                );
                normalize(&mut request, follow, true)?;
                for invalid in [
                    Value::Null,
                    json!({"turns":3}),
                    json!({"version":1}),
                    json!({"version":1,"turns":7}),
                    json!({"version":1,"turns":2,"auto":true}),
                    json!({"version":1,"turns":15,"auto":true}),
                    json!({"version":1,"turns":6,"auto":false}),
                    json!({"version":1,"turns":6,"auto":"true"}),
                    json!({"version":1,"turns":4,"sourceStamp":"a".repeat(63)}),
                    json!({"version":1,"turns":4,"sourceStamp":"A".repeat(64)}),
                    json!({"version":1,"turns":4,"sourceStamp":null}),
                    json!({"version":1,"turns":4,"excluded":null}),
                    json!({"version":1,"turns":4,"framesId":"file:///a"}),
                    json!({"version":1,"turns":4,"framesId":null}),
                    json!({"version":1,"turns":3,"path":"local"}),
                ] {
                    request["live"] = invalid;
                    assert_eq!(
                        normalize(&mut request, follow, false).unwrap_err().status,
                        422
                    );
                }
                for turns in 3..=14 {
                    let live = json!({"version":2,"turns":turns,"auto":true,"framesId":"821d8ba1-1aae-49ff-957a-42ffeb74ff81"});
                    request["live"] = live.clone();
                    normalize(&mut request, follow, false)?;
                    assert_eq!(request["live"], live);
                }
                for turns in 3..=6 {
                    let live = json!({"version":2,"turns":turns,"sourceStamp":"e".repeat(64)});
                    request["live"] = live.clone();
                    normalize(&mut request, follow, false)?;
                    assert_eq!(request["live"], live);
                }
                request["live"] = json!({"version":"2","turns":5});
                normalize(&mut request, follow, false)?;
                assert_eq!(request["live"], json!({"version":2,"turns":5}));
                assert_eq!(
                    normalize(&mut request, follow, true).unwrap_err().status,
                    403
                );
            }
        }
        Ok(())
    }
}
