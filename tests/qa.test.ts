import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempDisposableSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = realpathSync.native(fileURLToPath(new URL('../', import.meta.url)));
const launcher = join(root, 'scripts', 'qa.mjs');

test('각 QA 실행이 독립된 폴더를 쓰고 성공과 실패 모두에서 자기 작업본만 정리한다', (t) => {
  const outer = mkdtempDisposableSync(join(tmpdir(), 'qa-parent-'));
  t.after(() => outer.remove());
  const script = join(outer.path, '수동 검사.mjs');
  const report = join(outer.path, 'path.txt');
  writeFileSync(
    script,
    `import assert from 'node:assert/strict';
     import { mkdirSync, writeFileSync } from 'node:fs';
     import { tmpdir } from 'node:os';
     import { join } from 'node:path';
     const dir = process.env.OMDC_QA_DIR;
     assert.equal(process.cwd(), join(dir, 'project'));
     assert.equal(tmpdir(), dir);
     for (const key of ['TMPDIR', 'TMP', 'TEMP']) assert.equal(process.env[key], dir);
     writeFileSync('sample.ts', 'export const test = true;');
     writeFileSync(join(dir, 'office.sqlite'), 'test');
     mkdirSync(join(dir, 'development-test'));
     writeFileSync(process.argv[2], dir);
     process.exit(Number(process.argv[3]));`,
  );
  const runs = new Set<string>();
  for (const code of [0, 23]) {
    const child = spawnSync(process.execPath, [launcher, script, report, String(code)], {
      cwd: outer.path,
      env: { ...process.env, OMDC_QA_DIR: outer.path },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    });
    assert.equal(child.status, code, child.error?.message ?? child.stderr);
    const dir = readFileSync(report, 'utf8');
    assert.equal(dirname(dir), join(root, '.runtime'));
    assert.equal(existsSync(dir), false);
    assert.ok(existsSync(script));
    runs.add(dir);
  }
  assert.equal(runs.size, 2);
});

test('강제 종료 복구는 소유권과 두 프로세스의 종료를 모두 확인한다', (t) => {
  // Exercise recovery in a separate checkout, never against other developers' runs.
  const temp = mkdtempDisposableSync(join(tmpdir(), 'qa-recovery-'));
  t.after(() => temp.remove());
  const base = realpathSync.native(temp.path);
  const runtime = join(base, '.runtime');
  mkdirSync(runtime);
  mkdirSync(join(base, 'scripts'));
  const copy = join(base, 'scripts', 'qa.mjs');
  copyFileSync(launcher, copy);

  const missing = 2147483647;
  function fixture(parent: number, child: number, replaced = false) {
    const dir = mkdtempSync(join(runtime, 'qa-'));
    const stat = lstatSync(dir, { bigint: true });
    const id = [dir, stat.dev, stat.ino, stat.birthtimeNs].join('|');
    writeFileSync(
      join(dir, '.omdc-qa.json'),
      JSON.stringify({ parent, child, id: replaced ? id + '-old' : id }),
    );
    return dir;
  }
  const interrupted = fixture(missing, missing);
  const keep = [
    fixture(process.pid, missing),
    fixture(missing, process.pid),
    fixture(missing, missing, true),
    mkdtempSync(join(runtime, 'qa-')),
  ];
  const child = spawnSync(process.execPath, [copy, '-'], {
    input: 'console.log(process.cwd())',
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  });
  assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  assert.equal(existsSync(interrupted), false);
  for (const dir of keep) assert.ok(existsSync(dir));
});
