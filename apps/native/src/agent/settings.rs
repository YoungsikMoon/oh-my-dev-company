use super::{credential, install::Paths, *};
use rusqlite::params;
use std::process::{Command, Stdio};

struct Config {
    revision: i64,
    hash: String,
    skill: String,
    mcp: String,
    grants: Value,
    diff: Value,
}
impl Config {
    fn get(db: &Connection) -> Result<Self> {
        let mut cfg = db.query_row(
            "SELECT revision,keyHash,skillManifest,mcpBlock FROM agent_settings WHERE singleton=1",
            [],
            |r| {
                Ok(Self {
                    revision: r.get(0)?,
                    hash: r.get(1)?,
                    skill: r.get(2)?,
                    mcp: r.get(3)?,
                    grants: json!({}),
                    diff: json!([]),
                })
            },
        )?;
        let mut query=db.prepare("SELECT projectId,access,diff FROM agent_grants JOIN projects p ON p.id=projectId WHERE NOT p.archived")?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            cfg.grants[&id] = row.get::<_, String>(1)?.into();
            if row.get::<_, bool>(2)? {
                cfg.diff.as_array_mut().ok_or_else(invalid)?.push(id.into());
            }
        }
        Ok(cfg)
    }
    fn apply(&self, db: &mut Connection, paths: &Paths, data: Value) -> Result<()> {
        let action = data["action"].as_str().ok_or_else(invalid)?;
        if data["version"].as_i64() != Some(self.revision) {
            return Err(stale());
        }
        let mut hash = self.hash.clone();
        let mut skill = self.skill.clone();
        let mut mcp = self.mcp.clone();
        let mut rotated = None;
        let mut revoke = false;
        match action {
            "save" => {
                revoke = !data["enabled"].as_bool().ok_or_else(invalid)?;
                let grants = data["grants"].as_object().ok_or_else(invalid)?;
                let diff = data["diffProjects"].as_array().ok_or_else(invalid)?;
                if grants.len() > 500
                    || diff
                        .iter()
                        .any(|v| v.as_str().is_none_or(|s| data["grants"][s] != "work"))
                {
                    return Err(invalid());
                }
                for (id, level) in grants {
                    if !matches!(level.as_str(), Some("read" | "chat" | "work"))
                        || !db
                            .prepare("SELECT 1 FROM projects WHERE id=? AND NOT archived")?
                            .exists([id])?
                    {
                        return Err(invalid());
                    }
                }
                if revoke {
                    hash.clear()
                } else if hash.is_empty()
                    || credential::agent_credential().is_none_or(|s| digest(&s) != hash)
                {
                    rotated = Some(digest(&uuid()));
                }
            }
            "rotate" if !hash.is_empty() => rotated = Some(digest(&uuid())),
            "install-skill" | "remove-skill" => {
                skill = paths.change(true, action == "install-skill", &skill)?
            }
            "install-mcp" | "remove-mcp" => {
                mcp = paths.change(false, action == "install-mcp", &mcp)?
            }
            _ => return Err(invalid()),
        }
        if let Some(secret) = rotated {
            credential::save(Some(&secret))?;
            hash = digest(&secret);
        }
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if action == "save" {
            tx.execute("DELETE FROM agent_grants", [])?;
            for (id, level) in data["grants"].as_object().ok_or_else(invalid)? {
                let diff = data["diffProjects"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|v| v == id));
                tx.execute(
                    "INSERT INTO agent_grants VALUES(?,?,?)",
                    params![id, level.as_str(), diff],
                )?;
            }
        }
        if tx.execute("UPDATE agent_settings SET revision=revision+1,keyHash=?,skillManifest=?,mcpBlock=? WHERE singleton=1 AND revision=?",params![hash,skill,mcp,self.revision])?!=1{return Err(stale())}
        if action == "save" || action == "rotate" {
            writes::clear_private(&tx, revoke || hash != self.hash)?;
        }
        tx.commit()?;
        if revoke && !self.hash.is_empty() {
            credential::save(None)?;
        }
        Ok(())
    }
    fn output(&self, db: &Connection, p: &Paths) -> Result<Value> {
        let logs=db.prepare("SELECT at,client,op,status,bytes FROM agent_log ORDER BY seq DESC LIMIT 20")?.query_map([],|r|Ok(json!({"at":r.get::<_,String>(0)?,"client":r.get::<_,String>(1)?,"op":r.get::<_,String>(2)?,"status":r.get::<_,String>(3)?,"bytes":r.get::<_,i64>(4)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let usage=db.query_row("SELECT count(*),total(bytes),count(*) FILTER(WHERE status!='ok') FROM agent_log",[],|r| Ok(json!({"calls":r.get::<_,i64>(0)?,"bytes":r.get::<_,f64>(1)?,"errors":r.get::<_,i64>(2)?})))?;
        let exe = p.cli.display().to_string();
        Ok(
            json!({"version":self.revision,"appVersion":env!("CARGO_PKG_VERSION"),"enabled":!self.hash.is_empty(),"credentialReady":!self.hash.is_empty() && credential::agent_credential().is_some_and(|s|digest(&s)==self.hash),"grants":self.grants,"diffProjects":self.diff,"cliPath":exe,"cliReady":p.cli.is_file(),"skillPath":p.skill,"skillState":p.state(true,&self.skill).unwrap_or("unavailable"),"mcpCommand":format!("codex mcp add omdc -- \"{exe}\" mcp serve"),"mcpConfig":p.config,"mcpState":p.state(false,&self.mcp).unwrap_or("unavailable"),"logs":logs,"usage":usage}),
        )
    }
}
pub(crate) async fn settings(office: &Arc<Office>, input: Option<Value>) -> Result<Value> {
    if office.demo || office.desktop_key.is_none() {
        return Err(Error::new(403, "데스크톱 일반 모드에서 연결해 주세요."));
    }
    let _guard = office.agent_config.lock().await;
    let diagnostic = input.as_ref().is_some_and(|b| b["action"] == "diagnose");
    let mut data = office
        .sql(move |db| {
            let paths = Paths::current()?;
            if let Some(body) = input.filter(|_| !diagnostic) {
                Config::get(db)?.apply(db, &paths, body)?;
            }
            Config::get(db)?.output(db, &paths)
        })
        .await?;
    if diagnostic {
        let mut command = Command::new(Paths::current()?.cli);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let mut probe = tokio::process::Command::from(command);
        let result = tokio::time::timeout(
            Duration::from_secs(8),
            probe
                .args(["status", "--json"])
                .env_remove("OMDC_AGENT_PORT")
                .env_remove("OMDC_AGENT_TOKEN")
                .kill_on_drop(true)
                .stdin(Stdio::null())
                .output(),
        )
        .await;
        let ok = result
            .ok()
            .and_then(|r| r.ok())
            .filter(|out| out.status.success())
            .and_then(|out| serde_json::from_slice::<Value>(&out.stdout).ok())
            .is_some_and(|v| v["ok"] == true && v["data"]["version"] == env!("CARGO_PKG_VERSION"));
        data["diagnostic"] = if ok {
            "CLI 연결과 앱 버전을 확인했습니다."
        } else {
            "CLI 연결을 확인하지 못했습니다. 경로, 연결 상태와 접근 키를 확인하세요."
        }
        .into();
    }
    Ok(data)
}
