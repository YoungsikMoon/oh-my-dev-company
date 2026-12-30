//! Request-local display preferences. No mutable process-wide locale, so two
//! windows can work in different languages without cross-request interference.
use axum::http::HeaderMap;
use serde_json::Value;
mod errors;

tokio::task_local! { pub(crate) static REQUEST: Policy; }

#[derive(Debug, Clone, Copy)]
pub(crate) struct Policy {
    pub language: &'static str,
    pub ai_language: &'static str,
}

pub(crate) fn current() -> Policy {
    REQUEST.try_with(|p| *p).unwrap_or(Policy {
        language: "ko",
        ai_language: "display",
    })
}

impl Policy {
    pub fn from_headers(headers: &HeaderMap) -> Self {
        let read = |name: &str| headers.get(name).and_then(|h| h.to_str().ok());
        Self {
            language: if read("x-omdc-language") == Some("en") {
                "en"
            } else {
                "ko"
            },
            ai_language: match read("x-omdc-ai-language") {
                Some("auto") => "auto",
                Some("en") => "en",
                Some("ko") => "ko",
                _ => "display",
            },
        }
    }

    // Only used in the synthetic runner. The actual AI policy is resolved by
    // the shared Node worker from owner-authored turns in the live request.
    pub fn simulation_language(self, instruction: &str) -> &'static str {
        let mut in_block = false;
        let mut prose = String::new();
        for line in instruction.lines() {
            let line = line.trim();
            if line.starts_with("\x60\x60\x60") {
                in_block = !in_block;
                continue;
            }
            if in_block || line.starts_with('>') {
                continue;
            }
            for word in line.split_whitespace() {
                if !word.contains(['/', '\\', '\x60']) {
                    prose.push_str(word);
                    prose.push(' ');
                }
            }
        }
        let lowered = prose.to_ascii_lowercase();
        let mut explicit = None;
        for (group, lang) in [
            (["in english", "into english", "영어로", "영문으로"], "en"),
            (["in korean", "into korean", "한국어로", "한글로"], "ko"),
        ] {
            for directive in group {
                if let Some(i) = lowered.rfind(directive)
                    && explicit.is_none_or(|(last, _)| i > last)
                    && !lowered[..i].ends_with("not ")
                {
                    explicit = Some((i, lang));
                }
            }
        }
        if let Some((_, lang)) = explicit {
            return lang;
        }
        match self.ai_language {
            "en" => "en",
            "ko" => "ko",
            "auto" => {
                let korean = prose.chars().filter(|c| ('가'..='힣').contains(c)).count();
                let words = prose
                    .split(|c: char| !c.is_ascii_alphabetic())
                    .filter(|word| word.len() >= 2 && word.chars().any(|c| c.is_ascii_lowercase()))
                    .count();
                if korean >= 2 && korean >= words {
                    "ko"
                } else if words >= 2 && words > korean {
                    "en"
                } else {
                    self.language
                }
            }
            _ => self.language,
        }
    }

    pub fn seed(self, text: &'static str) -> &'static str {
        if self.language == "en" {
            english(text)
        } else {
            text
        }
    }
}

pub fn english(text: &'static str) -> &'static str {
    crate::CONTRACT["english"][text].as_str().unwrap_or(text)
}

// Use only on embedded, trusted copies of built-in template data. This is not
// a general response filter and must never be called on project/user content.
pub fn localize_defaults(value: &mut Value) {
    match value {
        Value::Object(map) => map.values_mut().for_each(localize_defaults),
        Value::Array(list) => list.iter_mut().for_each(localize_defaults),
        Value::String(s) => {
            if let Some(v) = crate::CONTRACT["english"]
                .get(s.as_str())
                .and_then(Value::as_str)
            {
                *s = v.to_owned();
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Result, commands, db, queries, runtime};
    use serde_json::json;
    use std::path::{Path, PathBuf};
    use tokio::sync::watch;

    #[test]
    fn english_defaults_cover_all_built_in_workflows_and_sample_events() -> Result<()> {
        let mut defaults = json!({
            "team":crate::CONTRACT["defaultTeam"], "presets":crate::presets(),
            "workflows":crate::workflows(), "templates":crate::templates()
        });
        localize_defaults(&mut defaults);
        let fixture: Value =
            serde_json::from_str(include_str!("../../../examples/order-flow.json"))?;
        let mut sample = json!([fixture["events"], fixture["evidence"]]);
        localize_defaults(&mut sample);
        for item in [defaults, sample] {
            let text = item.to_string();
            assert!(
                !text.chars().any(|c| ('가'..='힣').contains(&c)),
                "Missing English default: {text}"
            );
        }
        Ok(())
    }

    #[tokio::test]
    async fn languages_are_per_request_and_propagate_to_the_database() -> Result<()> {
        let (_, done) = watch::channel(false);
        let office = runtime::test_office(
            PathBuf::new(),
            PathBuf::new(),
            db::open_personal(Path::new(":memory:"))?,
            true,
            done,
        );
        let mut headers = HeaderMap::new();
        headers.insert("x-omdc-language", "en".parse().unwrap());
        headers.insert("x-omdc-ai-language", "auto".parse().unwrap());
        let policy = Policy::from_headers(&headers);
        let (en, ko) = tokio::join!(
            REQUEST.scope(policy, office.sql(|_| Ok(current().language))),
            REQUEST.scope(current(), office.sql(|_| Ok(current().language)))
        );
        assert_eq!((en?, ko?), ("en", "ko"));
        assert_eq!(policy.simulation_language("OK"), "en");
        assert_eq!(policy.simulation_language("시작해 주세요"), "ko");
        assert_eq!(
            policy.simulation_language("검토 후 영어로 보고해주세요"),
            "en"
        );
        assert_eq!(policy.simulation_language("Please answer in Korean"), "ko");
        headers.insert("x-omdc-ai-language", "untrusted".parse().unwrap());
        assert_eq!(Policy::from_headers(&headers).ai_language, "display");
        REQUEST.scope(policy, office.sql(db::seed_demo)).await?;
        let create = office.sql(|db| {
            let projects = crate::projects::list(db)?;
            assert_eq!(projects[0]["name"], "Orders");
            assert_eq!(projects[0]["members"][0]["position"], "AI Director");
            assert_eq!(projects[0]["members"][0]["name"], "Jensen Huang");
            assert_eq!(projects[0]["boards"][0]["name"], "General tasks");
            assert_eq!(projects[0]["domains"][0]["name"], "General");
            let sample = queries::detail(db, "b26", &json!({}))?;
            assert!(sample["title"].as_str().is_some_and(|v| v.contains("filters")));
            let board = projects[0]["boards"][1]["id"].as_str().unwrap();
            let overrides = crate::projects::snapshot(
                db, "p-demo", Some(board), &json!({"workflow":"idea"})
            )?;
            assert_eq!(
                overrides["collaboration"],
                "Planning → Feasibility review → Proposal"
            );
            commands::create(db, "test-locale", &json!({
                "projectId":"p-demo","boardId":board,
                "title":"사용자 제목","mode":"development","instruction":"Keep this task simple."
            }))
        });
        let round = REQUEST.scope(policy, create).await?;
        // Publish from an independent context. The existing user text stays intact.
        office
            .sql(move |db| {
                while commands::tick(db)? {}
                let (title, language, report): (String, String, String) = db.query_row(
                    "SELECT title,json_extract(settings,'$.responseLanguage'),body
               FROM runs JOIN posts ON runs.postId=posts.id JOIN comments ON comments.runId=runs.id
               WHERE runs.id=? AND comments.kind='report'",
                    [round["runId"].as_str().unwrap()],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )?;
                assert_eq!(title, "사용자 제목");
                assert_eq!(language, "en");
                assert!(report.contains("Simulation"));
                assert!(report.contains("Keep this task simple."));
                Ok(())
            })
            .await
    }
}
