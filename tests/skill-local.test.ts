import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { skillLocal } from '../apps/server/skillLocal.ts';

test('자료 변환은 새 QuickJS에서만 실행하고 자료를 코드로 해석하지 않는다', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const run = (code: string, material = '') => skillLocal(db, { kind: 'js', code, material });
  const material = '   ""; throw Error("private");\n가\n가';
  assert.equal(
    (await run('return [...new Set(material.trim().split("\\n"))].join("\\n");', material)).text,
    '""; throw Error("private");\n가',
  );
  assert.equal(
    (
      await run(
        'return [typeof process,typeof require,typeof fetch,typeof Worker,typeof globalThis.localStorage].join(",");',
      )
    ).text,
    Array(5).fill('undefined').join(','),
  );
  for (const code of [
    'while(true){}',
    'throw Error("private");',
    'return "x".repeat(30001);',
    'return {};',
  ]) {
    await assert.rejects(
      run(code),
      (err) =>
        err instanceof Error && /return/.test(err.message) && !err.message.includes('private'),
    );
  }
  await assert.rejects(run('return material;', 'a'.repeat(30001)));
  await assert.rejects(run('return 1;'.repeat(501)));
  await assert.rejects(
    skillLocal(db, { kind: 'js', code: 'return "a";', material: '', path: 'other' }),
  );
});

test('Git 미리보기는 저장된 파일 범위에서만 HEAD 대비 변경 수를 읽고 인덱스와 원본을 유지한다', async (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'skill-git-'));
  t.after(() => temp.remove());
  const root = realpathSync.native(temp.path);
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=fixture', '-c', 'user.email=fixture@localhost', ...args],
      {
        cwd: root,
        encoding: 'utf8',
        windowsHide: true,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        },
      },
    ).trim();
  git('init', '--quiet', '--template=', '--initial-branch=main');
  const files = ['지정 파일.ts', 'old.ts', 'hidden.ts'];
  for (const path of files) writeFileSync(join(root, path), 'private content\n');
  git('add', '--', ...files);
  git('commit', '-qm', 'private subject');
  const head = git('rev-parse', 'HEAD');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(
    'CREATE TABLE ai_global(id INTEGER, data TEXT); INSERT INTO ai_global VALUES(1,\'{"version":4}\'); CREATE TABLE ai_profiles(projectId TEXT, data TEXT); CREATE TABLE projects(id TEXT,folder TEXT,archived INTEGER,version INTEGER);',
  );
  db.prepare("INSERT INTO projects VALUES('p',?,0,1)").run(JSON.stringify({ path: root }));
  const set = (sources: string[], enabled = true) => {
    db.exec('DELETE FROM ai_profiles');
    db.prepare("INSERT INTO ai_profiles VALUES('p',?)").run(
      JSON.stringify({ project: { enabled, sources } }),
    );
  };
  const request = { kind: 'git', projectId: 'p', version: 4 };
  const run = () => skillLocal(db, request);
  set([files[0], files[1], 'untracked.ts']);
  assert.match((await run()).text, /변경 없음/);
  writeFileSync(join(root, files[0]), 'private change\nsecond\n');
  unlinkSync(join(root, files[1]));
  writeFileSync(join(root, files[2]), 'outside\n');
  writeFileSync(join(root, 'untracked.ts'), 'extra\n');
  const index = readFileSync(join(root, '.git', 'index'));
  const { text } = await run();
  assert.ok(text.includes(head.slice(0, 12)));
  assert.match(text, /수정 · 지정 파일.ts \(\+2 −1\)/);
  assert.match(text, /삭제 · old.ts/);
  assert.doesNotMatch(text, /private|hidden|outside|untracked|extra/);
  assert.deepEqual(readFileSync(join(root, '.git', 'index')), index);
  assert.equal(git('rev-parse', 'HEAD'), head);
  git('add', '--', 'untracked.ts');
  assert.match((await run()).text, /추가 · untracked.ts/);
  for (const extra of [
    { version: 3 },
    { paths: files },
    { command: 'status' },
    { projectId: 'absent' },
  ])
    await assert.rejects(skillLocal(db, { ...request, ...extra }));
  for (const paths of [[], ['.git/HEAD'], ['../file.ts'], ['file.ts/*'], ['secret.txt']]) {
    set(paths);
    await assert.rejects(run());
  }
  set(files, false);
  await assert.rejects(run());
  set(files);
  db.exec('UPDATE projects SET archived=1');
  await assert.rejects(run());
  db.exec('UPDATE projects SET archived=0');
  git('config', 'filter.fixture.required', 'true');
  await assert.rejects(run(), /일반 로컬 Git/);
});
