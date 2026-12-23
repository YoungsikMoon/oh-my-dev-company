import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runtimePaths } from '../apps/server/runtimePaths.ts';
import { CodexError, sessionParent } from '../apps/server/codex-process.ts';

function setup(t: TestContext) {
  const folder = mkdtempDisposableSync(join(tmpdir(), 'portable-'));
  t.after(() => folder.remove());
  const parent = realpathSync.native(folder.path);
  const local = join(parent, 'local');
  const root = join(parent, '한글 설치 폴더');
  mkdirSync(local);
  mkdirSync(root);
  return { root, local, parent, exe: join(root, 'runtime', 'node.exe') };
}

test('압축 배포본은 전용 런타임과 검사기를 함께 사용하고 버전이 바뀌어도 사용자 데이터를 유지한다', (t) => {
  const { root, local, parent, exe } = setup(t);
  const marker = 'omdc-portable.json';
  assert.throws(() => runtimePaths(root, exe, local));
  writeFileSync(join(root, marker), '{}');
  assert.throws(() => runtimePaths(root, exe, undefined));
  assert.throws(() => runtimePaths(root, exe, 'relative'));
  const installed = runtimePaths(root, exe, local);
  assert.deepEqual(installed, {
    portable: true,
    helper: join(root, 'omdc-check.exe'),
    data: join(local, 'Oh My Dev Company', 'ai-office-os-data'),
  });
  const newRoot = join(parent, '새 버전');
  mkdirSync(newRoot);
  writeFileSync(join(newRoot, marker), '{}');
  assert.equal(
    runtimePaths(newRoot, join(newRoot, 'runtime', 'node.exe'), local).data,
    installed.data,
  );
  const source = runtimePaths(root, process.execPath, local);
  assert.deepEqual(source, {
    portable: false,
    helper: join(root, '.runtime/rust-local/target/release/omdc-check.exe'),
    data: join(parent, 'ai-office-os-data'),
  });
});

test('개인 Codex 설정과 겹치는 배포본만 별도 작업 경로를 사용하며 대체 경로의 검사도 생략하지 않는다', (t) => {
  const { local } = setup(t);
  const dir = join(local, 'Oh My Dev Company', 'ai-office-os-data');
  mkdirSync(dir, { recursive: true });
  const paths: string[] = [];
  const blocked = (path: string) => {
    paths.push(path);
    if (path === dir) throw new CodexError('blocked');
  };
  assert.equal(
    sessionParent(dir, true, () => {}),
    dir,
  );
  assert.throws(() => sessionParent(dir, false, blocked));
  assert.equal(sessionParent(dir, true, blocked), 'C:\\ProgramData');
  assert.deepEqual(paths, [dir, dir, 'C:\\ProgramData']);
  assert.throws(() =>
    sessionParent(dir, true, () => {
      throw new CodexError('blocked');
    }),
  );
  assert.throws(() =>
    sessionParent(dir, true, () => {
      throw new Error('unreadable');
    }),
  );
  writeFileSync(join(dir, 'AGENTS.md'), 'private');
  assert.throws(() => sessionParent(dir, true, blocked));
});
