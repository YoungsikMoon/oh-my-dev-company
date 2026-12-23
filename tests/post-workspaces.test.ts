import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs, {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { prepareWorkspace } from '../apps/server/developmentGit.ts';
import { planWorkspaces, removeWorkspace } from '../apps/server/postWorkspaces.ts';

function setup(t: TestContext) {
  const space = mkdtempDisposableSync(join(tmpdir(), 'office-delete-'));
  t.after(() => space.remove());
  const dir = realpathSync.native(space.path);
  const root = join(dir, '원본');
  const data = join(dir, 'data');
  const database = join(data, 'office.sqlite');
  const runId = randomUUID();
  const path = join(data, 'development-' + runId);
  mkdirSync(root);
  mkdirSync(data);
  writeFileSync(database, '');
  writeFileSync(join(root, 'input.ts'), 'export const n = 1;\n');
  const mark = () => {
    mkdirSync(join(path, '.git'), { recursive: true });
    writeFileSync(join(path, '.git', 'office-source'), 'a'.repeat(64));
    writeFileSync(join(path, '.git', 'shallow'), 'b'.repeat(40) + '\n');
    writeFileSync(join(path, 'input.ts'), '사본');
  };
  const plan = () => planWorkspaces(database, root, [runId], []);
  return { root, database, data, runId, path, plan, mark };
}

test('검토를 마친 업무와 실패한 회차의 격리 작업본만 정리하고 원본과 다른 업무는 유지한다', (t) => {
  const { root, database, data, runId, path } = setup(t);
  function git(...args: string[]) {
    return execFileSync(
      'git',
      ['-c', 'user.name=test', '-c', 'user.email=test@localhost', ...args],
      {
        cwd: root,
        windowsHide: true,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        },
      },
    ).trim();
  }
  git('init', '--quiet', '--template=', '--initial-branch=main');
  git('add', 'input.ts');
  git('commit', '-qm', '원본');
  const paths = ['input.ts'];
  const snapshot = { ...prepareWorkspace(root, path, paths), root, paths };
  const other = join(data, 'development-' + randomUUID());
  mkdirSync(other);
  const failed = randomUUID();
  const earlier = join(data, 'development-' + failed);
  prepareWorkspace(root, earlier, paths);
  const plan = planWorkspaces(database, root, [failed, runId], [root], { [runId]: snapshot });
  assert.equal(plan.length, 2);
  plan.forEach(removeWorkspace);
  assert.ok(!existsSync(path) && !existsSync(earlier));
  assert.ok(existsSync(other));
  assert.equal(git('rev-parse', 'HEAD'), snapshot.base);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(readFileSync(join(root, 'input.ts'), 'utf8'), 'export const n = 1;\n');
});

test('작업본이 없으면 건너뛰고 잘못된 회차나 작업본의 표식은 거절한다', (t) => {
  const { database, root, path, runId, mark, plan } = setup(t);
  assert.deepEqual(planWorkspaces(null, null, [runId], []), []);
  assert.deepEqual(planWorkspaces(database, null, [runId], []), []);
  assert.throws(() => planWorkspaces(database, root, ['../../원본'], []), { statusCode: 409 });
  mkdirSync(path);
  assert.throws(plan, { statusCode: 409 });
  mark();
  const changed = { root, paths: ['input.ts'], base: 'b'.repeat(40), branch: 'main' };
  assert.throws(() => planWorkspaces(database, root, [runId], [], { [runId]: changed }), {
    statusCode: 409,
  });
  const [before] = plan();
  writeFileSync(join(path, '.git', 'shallow'), 'd'.repeat(40) + '\n');
  assert.throws(() => removeWorkspace(before), { statusCode: 409 });
  writeFileSync(join(path, '.git', 'office-source'), 'invalid');
  assert.throws(plan, { statusCode: 409 });
  assert.ok(existsSync(path));
});

test('원본이나 다른 등록 폴더가 작업본과 겹치면 전체 계획을 거절한다', (t) => {
  const { root, data, database, runId, path, mark } = setup(t);
  mark();
  assert.throws(() => planWorkspaces(database, path, [runId], []), { statusCode: 409 });
  for (const protectedRoot of [path, data, join(path, 'nested')]) {
    assert.throws(() => planWorkspaces(database, root, [runId], [protectedRoot]), {
      statusCode: 409,
    });
  }
  assert.ok(existsSync(path));
});

test('검증 후 같은 표식을 복사한 다른 디렉터리로 대체되면 중단한다', (t) => {
  const { path, data, mark, plan } = setup(t);
  mark();
  const [before] = plan();
  renameSync(path, join(data, '이동한 작업본'));
  mark();
  assert.throws(() => removeWorkspace(before), { statusCode: 409 });
  assert.equal(readFileSync(join(path, 'input.ts'), 'utf8'), '사본');
});

test('작업본과 그 안의 디렉터리 링크를 모두 거부하고 원본 파일을 보존한다', (t) => {
  const { root, path, data, mark, plan } = setup(t);
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(root, path, type);
  assert.throws(plan, { statusCode: 409 });
  renameSync(path, join(data, '링크'));
  mark();
  const [before] = plan();
  symlinkSync(root, join(path, 'nested'), type);
  assert.throws(plan, { statusCode: 409 });
  assert.throws(() => removeWorkspace(before), { statusCode: 409 });
  assert.equal(readFileSync(join(root, 'input.ts'), 'utf8'), 'export const n = 1;\n');
});

test('작업본 파일이 원본과 하드 링크로 연결된 경우 삭제하지 않는다', (t) => {
  const { root, path, mark, plan } = setup(t);
  mark();
  const [before] = plan();
  linkSync(join(root, 'input.ts'), join(path, 'linked.ts'));
  assert.throws(() => removeWorkspace(before), { statusCode: 409 });
  assert.ok(existsSync(join(root, 'input.ts')));
});

test('파일을 지운 뒤 폴더 잠금이 발생하면 표식을 복원하여 재시도할 수 있다', (t) => {
  const { path, root, mark, plan } = setup(t);
  mark();
  const [before] = plan();
  const remove = fs.rmdirSync;
  const busy = t.mock.method(fs, 'rmdirSync', (dir: string) => {
    if (dir === path) throw Object.assign(new Error('Busy'), { code: 'EBUSY' });
    remove(dir);
  });
  try {
    syncBuiltinESMExports();
    assert.throws(() => removeWorkspace(before), { statusCode: 409 });
  } finally {
    busy.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(existsSync(join(path, 'input.ts')), false);
  const [retry] = plan();
  assert.equal(retry.source, before.source);
  assert.equal(retry.shallow, before.shallow);
  removeWorkspace(retry);
  assert.ok(!existsSync(path));
  assert.equal(readFileSync(join(root, 'input.ts'), 'utf8'), 'export const n = 1;\n');
});
