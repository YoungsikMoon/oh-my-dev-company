//! A real v2 office created by the original Node store must remain usable in
//! either direction, including in-flight simulation and duplicate request IDs.
use crate::{Result, commands, db, queries};
use serde_json::json;
use std::process::Command;

#[test]
fn node_v2_to_native_and_back() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let file = temp.path().join("호환성.sqlite");
    let node = |test: &str| {
        let setup = r#"
            import {Store} from '../server/store.ts';
            import assert from 'node:assert/strict';
            const store=new Store(process.argv[1],false);
            const input={projectId:'p-tools',title:'이관',instruction:'작업을 이어갑니다',mode:'analysis'};
        "#;
        let output = Command::new("node")
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .args([
                "--experimental-strip-types",
                "--input-type=module",
                "--eval",
            ])
            .arg(format!("{setup}\ntry{{ {test} }}finally{{store.close()}}"))
            .arg(&file)
            .output()
            .expect("node executable");
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice::<serde_json::Value>(&output.stdout).expect("fixture output")
    };
    let created = node(
        r#"
        const result=store.create('legacy-key',input);
        store.tick();
        process.stdout.write(JSON.stringify(result));
    "#,
    );
    {
        let mut conn = db::open(&file, true)?;
        let mut input = json!({
            "projectId":"p-tools", "title":" \u{feff}이관",
            "instruction":"\u{feff}\t작업을 이어갑니다 \u{feff}", "mode":"analysis"
        });
        crate::input::normalize(&mut input, false, true)?;
        assert_eq!(commands::create(&mut conn, "legacy-key", &input)?, created);
        assert_eq!(queries::list(&conn, &json!({}))?["total"], 1);
        while commands::tick(&mut conn)? {}
        let post = created["postId"].as_str().unwrap();
        let detail = queries::detail(&conn, post, &json!({}))?;
        assert_eq!(detail["comments"].as_array().unwrap().len(), 1);
        commands::comment(
            &mut conn,
            "native-key",
            post,
            &json!({"body":"확인했습니다."}),
        )?;
        commands::create(
            &mut conn,
            "native-plan",
            &json!({
                "projectId":"p-tools","title":"추가 지시","instruction":"검토","mode":"development"
            }),
        )?;
    }
    let replay = node(
        r#"
        const result=store.create('legacy-key',input);
        store.comment('native-key',result.postId,'확인했습니다.');
        const detail=store.detail(result.postId);
        assert.equal(detail.comments.length,2);
        assert.equal(detail.comments[0].kind,'report');
        assert.equal(detail.comments[1].body,'확인했습니다.');
        while(store.tick()) {}
        const next=store.create('native-plan',{projectId:'p-tools',title:'추가 지시',instruction:'검토',mode:'development'});
        assert.equal(store.detail(next.postId).comments.length,1);
        process.stdout.write(JSON.stringify(result));
    "#,
    );
    assert_eq!(created, replay);
    assert!(!temp.path().join("backups").exists());
    Ok(())
}
