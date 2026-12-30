// npm.cmd run qa -- scripts/upgrade-verify.mjs --native
// Test compiled from this checkout's committed Git tree in a disposable
// directory. No production API for opening arbitrary databases is needed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { root, cargo, env } from './native-tools.mjs';

export function verifyNativeUpgrades(project, versions) {
  const qa = process.env.OMDC_QA_DIR;
  assert(qa && /^qa-[A-Za-z0-9]{6}$/.test(basename(qa)));
  assert.equal(dirname(qa), join(root, '.runtime'));
  assert.equal(realpathSync.native(process.cwd()), join(qa, 'project'));
  assert.equal(project, process.cwd());
  assert(
    versions.length && versions.every((v) => /^\d+\.\d+\.\d+(?:-(?:alpha|rc)\.\d+)?$/.test(v)),
  );
  const source = join(qa, 'native-upgrade');
  mkdirSync(source);
  const archive = execFileSync(
    'git',
    [
      'archive',
      '--format=tar',
      'HEAD',
      'apps/native',
      'apps/server',
      'examples',
      'packages/contracts',
      'skills/omdc',
      'package.json',
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        GIT_ALLOW_PROTOCOL: '',
        GIT_NO_LAZY_FETCH: '1',
        GIT_NO_REPLACE_OBJECTS: '1',
      },
      windowsHide: true,
      maxBuffer: 24 * 1024 * 1024,
    },
  );
  execFileSync('tar', ['-xf', '-'], { cwd: source, input: archive, windowsHide: true });
  // The QA data root is fixed relative to the manifest. Neither the office
  // listener nor account services are started.
  appendFileSync(
    join(source, 'apps/native/src/db.rs'),
    `
#[test]
fn archived_workspace_roundtrip() -> Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../project").canonicalize()?;
    for version_name in ${JSON.stringify(versions)} {
        let file = root.join(version_name).join("native.sqlite");
        assert!(file.is_file());
        for _ in 0..2 {
            let db = open(&file, false)?;
            assert_eq!(version(&db)?,4);
            integrity(&db)?;
            assert_eq!(crate::queries::list(&db,&serde_json::json!({}))?["total"],2);
            let usage=crate::queries::team_usage(&db,"p-demo")?;
            let calls:i64=db.query_row(
                "SELECT coalesce(sum(calls),0) FROM project_team_usage WHERE projectId='p-demo' AND day=?1",
                [usage["day"].as_str().unwrap()], |row| row.get(0))?;
            assert_eq!(usage["calls"],calls);
        }
        println!("native migration and reopen OK {version_name}");
    }
    Ok(())
}
`,
  );
  execFileSync(
    cargo,
    [
      'test',
      '--offline',
      '--locked',
      '--manifest-path',
      'apps/native/Cargo.toml',
      '--lib',
      'db::archived_workspace_roundtrip',
      '--',
      '--nocapture',
      '--exact',
    ],
    {
      cwd: source,
      windowsHide: true,
      stdio: 'inherit',
      env: { ...env, CARGO_TARGET_DIR: join(qa, 'migration-target'), CARGO_BUILD_JOBS: '2' },
    },
  );
}
