import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  readdirSync,
  statSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  linkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { Development } from '../apps/server/development.ts';
import { promptFor } from '../apps/server/analysisPolicy.ts';
import { writingGuidance } from '../apps/server/writingGuidance.ts';
import { readSources } from '../apps/server/inventory-files.ts';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  applyWorkspace,
  verifiedChange,
  checkoutCheckBase,
  checkoutCheckTree,
  commitWorkspace,
  inspectWorkspace,
  prepareWorkspace,
  trackedSources,
  verifyWorkspace,
} from '../apps/server/developmentGit.ts';

function git(cwd: string, ...args: string[]) {
  return execFileSync(
    'git',
    ['-c', 'user.name=fixture', '-c', 'user.email=fixture@localhost', ...args],
    {
      cwd,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      },
      encoding: 'utf8',
      windowsHide: true,
    },
  ).trim();
}
const paths = ['소스/계산 함수.ts'];
const original = 'export const result = 1;\n';
const updated = 'export const result = 2;\n';
const helper = '소스/합계.ts';
const check = '소스/합계.test.ts';
const helperEdit = {
  path: helper,
  before: '',
  after: 'export const sum = (a:number,b:number)=>a+b;',
};
const helperTest = {
  path: check,
  before: '',
  after: [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import {sum} from './합계.ts';",
    "test('합계 계산',()=>assert.equal(sum(1,2),3));",
  ].join('\n'),
};
const cases = [{ name: '합계', expression: 'load("소스/합계.ts").sum(2,3)===5' }];
test('분석과 개발은 역할별로 같은 글쓰기 지침을 한 번만 적용하고 원본 자료를 보존한다', (t) => {
  const { root, dir } = fixture(t);
  const sources = readSources(root, paths);
  const dev = new Development(root, dir, paths, sources);
  const context = { instruction: '수치와 검증 범위를 표로 정리해 주세요.' };
  const roles = { lead: /분담 근거/, analyst: /서문 없이 본문/, qa: /판정과 핵심 근거/ };
  for (const stage of ['lead', 'analyst', 'qa'] as const) {
    const analysis = promptFor(stage, context, stage === 'lead' ? [] : sources, ['dev']);
    const development = dev.prompt(stage, context, ['dev']);
    for (const prompt of [analysis, development]) {
      assert.equal(prompt.split(writingGuidance).length, 2);
      assert.match(prompt, roles[stage]);
      assert.ok(prompt.includes(context.instruction));
      assert.equal(prompt.includes(original.trim()), stage !== 'lead');
      if (stage !== 'lead') assert.match(prompt, /citations.*quote/);
    }
  }
});
test('별도 허용한 파일만 격리 생성하고 테스트와 QA 이후 검토한 추가분만 한 번 반영한다', async (t) => {
  const { root, dir } = fixture(t);
  const dev = new Development(root, dir, paths, readSources(root, paths), true, ['소스']);
  await dev.edit([helperEdit, helperTest], cases);
  assert.ok(dev.passed, dev.checks.join('\n'));
  assert.ok(dev.checks.some((c) => c.includes('합계.test.ts') && c.includes('통과 1건')));
  assert.deepEqual(dev.added, [helper, check]);
  assert.ok(!existsSync(join(root, helper)));
  dev.commitCandidate('합계 함수');
  assert.throws(() => dev.review([paths[0] + ':1']));
  dev.review([helper + ':1']);
  const snap = dev.finish();
  assert.throws(() => verifyWorkspace(dir, snap.base, snap.commit, snap.tree, paths), {
    statusCode: 409,
  });
  const apply = () =>
    applyWorkspace(root, dir, snap.base, snap.branch, snap.commit, snap.tree, paths, snap.added);
  apply();
  apply();
  assert.equal(readFileSync(join(root, helper), 'utf8'), helperEdit.after);
  assert.equal(git(root, 'rev-parse', 'HEAD'), snap.commit);
});
test('허용되지 않은 새 소스·덮어쓰기·경로 이탈·무시 파일 충돌을 원본 변경 없이 거부한다', async (t) => {
  const { root, dir, base } = fixture(t);
  const dev = new Development(root, dir, paths, readSources(root, paths), true);
  await assert.rejects(dev.edit([helperEdit], cases));
  dev.folders = ['.'];
  for (const path of [
    '소스/../file.ts',
    '소스/secret.ts',
    '소스/.git/test.ts',
    '소스/package.json',
    paths[0],
    'no.ts',
  ]) {
    await assert.rejects(dev.edit([{ ...helperEdit, path }], cases));
  }
  assert.equal(git(dir, 'status', '--porcelain'), '');
  await dev.edit([helperEdit], cases);
  dev.commitCandidate('새 파일');
  const snap = dev.finish();
  mkdirSync(join(root, '.git', 'info'), { recursive: true });
  writeFileSync(join(root, '.git', 'info', 'exclude'), '*.ts\n');
  writeFileSync(join(root, helper), '직접 작성한 내용');
  assert.throws(
    () => applyWorkspace(root, dir, base, snap.branch, snap.commit, snap.tree, paths, snap.added),
    { statusCode: 409 },
  );
  assert.equal(git(root, 'rev-parse', 'HEAD'), base);
  assert.equal(readFileSync(join(root, helper), 'utf8'), '직접 작성한 내용');
});
function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'office-git-'));
  t.after(() => temp.remove());
  const parent = realpathSync.native(temp.path);
  const root = join(parent, '원본'),
    dir = join(parent, '작업 공간');
  mkdirSync(join(root, '소스'), { recursive: true });
  git(root, 'init', '--quiet', '--template=', '--initial-branch=main');
  writeFileSync(join(root, 'readme.md'), '이전 기록');
  git(root, 'add', 'readme.md');
  git(root, 'commit', '-qm', '첫 커밋');
  const first = git(root, 'rev-parse', 'HEAD');
  writeFileSync(join(root, 'readme.md'), '본문');
  const input = join(root, paths[0]),
    output = join(dir, paths[0]);
  writeFileSync(input, original);
  writeFileSync(join(root, '.gitignore'), 'ignored.txt\n');
  writeFileSync(join(root, 'ignored.txt'), '무시하는 원본 파일');
  git(root, 'add', '--', 'readme.md', '.gitignore', ...paths);
  git(root, 'commit', '-qm', '작업 시작');
  const base = git(root, 'rev-parse', 'HEAD');
  function prepare() {
    return prepareWorkspace(root, dir, paths);
  }
  function review() {
    const { branch } = prepare();
    writeFileSync(output, updated);
    const { tree, diff } = inspectWorkspace(dir, base, paths);
    const commit = commitWorkspace(dir, base, tree, paths);
    const apply = (target = root) => applyWorkspace(target, dir, base, branch, commit, tree, paths);
    return { tree, diff, commit, apply };
  }
  return { root, dir, input, output, base, first, prepare, review };
}
test('원본은 승인까지 그대로이고 검토한 커밋만 한 번 반영된다', (t) => {
  const { root, dir, first, input, base, review } = fixture(t);
  const index = readFileSync(join(root, '.git', 'index'));
  assert.throws(() => inspectWorkspace(root, base, paths), { statusCode: 409 });
  const { tree, diff, commit, apply } = review();
  assert.deepEqual(readFileSync(join(root, '.git', 'index')), index);
  assert.equal(readFileSync(input, 'utf8'), original);
  assert.equal(git(root, 'rev-parse', 'HEAD'), base);
  assert.equal(git(dir, 'remote'), '');
  assert.equal(existsSync(join(dir, 'ignored.txt')), false);
  assert.equal(git(dir, 'rev-list', 'HEAD'), commit + '\n' + base);
  assert.equal(git(dir, 'rev-list', 'HEAD').includes(first), false);
  assert.equal(verifyWorkspace(dir, base, commit, tree, paths), diff);
  assert.deepEqual(verifiedChange(dir, base, commit, tree, paths), {
    diff,
    commitMessage: git(dir, 'log', '-1', '--format=%B', commit),
  });
  assert.match(diff, /소스\/계산 함수\.ts/);
  assert.match(diff, /\+export const result = 2;/);
  assert.throws(() => verifyWorkspace(dir, base, commit, base, paths), { statusCode: 409 });
  apply();
  apply();
  assert.equal(git(root, 'rev-parse', 'HEAD'), commit);
  assert.equal(git(root, 'rev-parse', 'HEAD^'), base);
  assert.equal(git(root, 'rev-parse', 'HEAD^^'), first);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal(readFileSync(input, 'utf8'), updated);
});
test('검토 후 원본 브랜치 변경, 미커밋 변경, 새 커밋, 다른 저장소에 반영하지 않는다', (t) => {
  const { root, input, base, review } = fixture(t);
  const { apply } = review();
  const other = join(root, '..', '다른 원본');
  git(root, 'clone', '--quiet', '--no-local', '--template=', '--', root, other);
  assert.throws(() => apply(other), { statusCode: 409 });
  git(root, 'switch', '--quiet', '-c', 'elsewhere');
  assert.throws(() => apply(), { statusCode: 409 });
  git(root, 'switch', '--quiet', 'main');
  writeFileSync(input, '보존할 작업');
  assert.throws(() => apply(), { statusCode: 409 });
  assert.equal(readFileSync(input, 'utf8'), '보존할 작업');
  assert.equal(git(root, 'rev-parse', 'HEAD'), base);
  git(root, 'commit', '-qam', '추가 작업');
  assert.throws(() => apply(), { statusCode: 409 });
  assert.equal(readFileSync(input, 'utf8'), '보존할 작업');
});
test('선택 범위 밖의 수정과 빈 변경, 검토 후 덮어쓰기 차단', (t) => {
  const { dir, base, prepare, output } = fixture(t);
  assert.deepEqual(prepare(), { base, branch: 'main' });
  const inspect = () => inspectWorkspace(dir, base, paths);
  assert.throws(inspect, { statusCode: 409 });
  writeFileSync(output, updated);
  const { tree } = inspect();
  writeFileSync(output, '다른 내용');
  assert.throws(() => commitWorkspace(dir, base, tree, paths), { statusCode: 409 });
  writeFileSync(join(dir, 'readme.md'), '선택 범위 밖');
  assert.throws(inspect, { statusCode: 409 });
  git(dir, 'add', 'readme.md');
  assert.throws(inspect, { statusCode: 409 });
});
test('커밋 후 격리 공간을 수정한 경우 반영하지 않는다', (t) => {
  const { root, dir, base, review } = fixture(t);
  const { apply } = review();
  writeFileSync(join(dir, 'ignored.txt'), '추가');
  assert.throws(() => apply(), { statusCode: 409 });
  assert.equal(git(root, 'rev-parse', 'HEAD'), base);
});
test('별도 설정 파일이 없는 worktreeConfig 저장소에서 탐색과 격리 개발을 지원한다', (t) => {
  const { root, base, review } = fixture(t);
  git(root, 'config', 'extensions.worktreeConfig', 'true');
  assert.ok(trackedSources(root).includes(paths[0]));
  const { apply } = review();
  // A new per-worktree override must block both discovery and pending approval.
  writeFileSync(join(root, '.git', 'config.worktree'), '[core]\n\tsparseCheckout = false\n');
  assert.throws(() => trackedSources(root), { statusCode: 422 });
  assert.throws(() => apply(), { statusCode: 422 });
  assert.equal(git(root, 'rev-parse', 'HEAD'), base);
});
test('worktreeConfig 플래그를 허용해도 다른 Git 확장과 필터는 차단한다', (t) => {
  const { root, prepare } = fixture(t);
  git(root, 'config', 'extensions.worktreeConfig', 'true');
  git(root, 'config', 'extensions.worktreeConfigOther', 'true');
  assert.throws(prepare, { statusCode: 422 });
  git(root, 'config', '--unset', 'extensions.worktreeConfigOther');
  git(root, 'config', 'filter.example.clean', 'should-not-run');
  assert.throws(prepare, { statusCode: 422 });
});
test('로컬 필터 설정, 연결된 파일, 원본 아래의 작업 폴더는 복제하지 않는다', (t) => {
  const { root, input, dir, prepare } = fixture(t);
  assert.throws(() => prepareWorkspace(root, join(root, 'temp'), paths), { statusCode: 422 });
  git(root, 'config', 'filter.example.clean', 'should-not-run');
  assert.throws(prepare, { statusCode: 422 });
  git(root, 'config', '--unset', 'filter.example.clean');
  linkSync(input, join(root, '..', '연결'));
  assert.throws(prepare, { statusCode: 422 });
  assert.equal(existsSync(dir), false);
});

test('64 MiB보다 큰 팩도 추적 파일 전체를 독립 복사하고 검토 커밋을 반영한다', (t) => {
  const { root, dir, output, prepare } = fixture(t);
  // A zero-filled file would not exercise the former compressed-pack buffer limit.
  const chunk = randomBytes(1024 * 1024);
  const name = '크기가 큰 파일.bin';
  for (let i = 0; i < 66; i++) appendFileSync(join(root, name), chunk);
  git(root, 'add', '--', name);
  git(root, 'commit', '-qm', '대형 파일 추가');
  const { base, branch } = prepare();
  assert.equal(statSync(join(dir, name)).size, 66 * chunk.length);
  assert.equal(git(dir, 'hash-object', name), git(root, 'rev-parse', 'HEAD:' + name));
  assert.ok(!readdirSync(join(dir, '.git')).some((f) => f.startsWith('transfer-')));
  writeFileSync(output, updated);
  const { tree } = inspectWorkspace(dir, base, paths);
  const commit = commitWorkspace(dir, base, tree, paths);
  applyWorkspace(root, dir, base, branch, commit, tree, paths);
  assert.equal(git(root, 'rev-parse', 'HEAD'), commit);
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('선택 외 변경이 있어도 HEAD만 가져오고 정리 전에는 원본 반영을 거부한다', (t) => {
  const { root, dir, base, review } = fixture(t);
  writeFileSync(join(root, 'readme.md'), '스테이징 작업');
  git(root, 'add', 'readme.md');
  writeFileSync(join(root, 'readme.md'), '로컬 수정');
  writeFileSync(join(root, 'local.txt'), '미추적');
  const index = readFileSync(join(root, '.git', 'index'));
  const { apply } = review();
  assert.equal(readFileSync(join(dir, 'readme.md'), 'utf8'), '본문');
  assert.ok(!existsSync(join(dir, 'local.txt')));
  assert.throws(() => apply(), { statusCode: 409 });
  assert.deepEqual(readFileSync(join(root, '.git', 'index')), index);
  assert.equal(git(root, 'rev-parse', 'HEAD'), base);
  assert.equal(readFileSync(join(root, 'readme.md'), 'utf8'), '로컬 수정');
});

test('선택 파일에 저장하거나 스테이징한 변경이 있으면 준비를 거부한다', (t) => {
  const { root, dir, prepare, input } = fixture(t);
  writeFileSync(input, updated);
  assert.throws(prepare, { statusCode: 409 });
  git(root, 'add', '--', ...paths);
  writeFileSync(input, original);
  assert.throws(prepare, { statusCode: 409 });
  assert.ok(!existsSync(dir));
});

test('검사용 사본에는 인덱스의 정확한 후보 트리만 내보낸다', (t) => {
  const { root, dir, output, base, prepare } = fixture(t);
  prepare();
  writeFileSync(output, updated);
  writeFileSync(join(dir, helper), helperEdit.after);
  const { tree } = inspectWorkspace(dir, base, paths, base, [helper]);
  const index = readFileSync(join(dir, '.git', 'index'));
  writeFileSync(output, '검사 후 직접 변경');
  const target = join(root, '..', '검사 사본');
  mkdirSync(target);
  const checkout = () => checkoutCheckTree(dir, base, tree, target);
  assert.throws(() => checkoutCheckTree(dir, base, base, target), { statusCode: 409 });
  assert.deepEqual(readdirSync(target), []);
  checkout();
  assert.equal(readFileSync(join(target, paths[0]), 'utf8'), updated);
  assert.equal(readFileSync(join(target, helper), 'utf8'), helperEdit.after);
  assert.equal(readFileSync(join(target, 'readme.md'), 'utf8'), '본문');
  assert.deepEqual(readdirSync(target).sort(), ['.gitignore', 'readme.md', '소스']);
  assert.deepEqual(readFileSync(join(dir, '.git', 'index')), index);
  assert.equal(readFileSync(output, 'utf8'), '검사 후 직접 변경');
  assert.throws(checkout, { statusCode: 422 });
  const baseline = join(root, '..', '기준 사본');
  mkdirSync(baseline);
  assert.throws(() => checkoutCheckBase(dir, tree, baseline), { statusCode: 409 });
  assert.throws(() => checkoutCheckBase(root, base, baseline));
  checkoutCheckBase(dir, base, baseline);
  assert.equal(readFileSync(join(baseline, paths[0]), 'utf8'), original);
  assert.equal(existsSync(join(baseline, helper)), false);
  assert.equal(existsSync(join(baseline, '.git')), false);
  assert.deepEqual(readFileSync(join(dir, '.git', 'index')), index);
  assert.throws(() => checkoutCheckBase(dir, base, baseline), { statusCode: 422 });
  const nested = join(dir, 'nested');
  mkdirSync(nested);
  assert.throws(() => checkoutCheckTree(dir, base, tree, nested), { statusCode: 422 });
});

test('검사용 내보내기는 인덱스 변경과 링크 모드를 거부한다', (t) => {
  const { root, dir, output, base, prepare } = fixture(t);
  prepare();
  writeFileSync(output, updated);
  const { tree } = inspectWorkspace(dir, base, paths);
  const target = join(root, '..', '검사 사본');
  mkdirSync(target);
  const oid = git(dir, 'rev-parse', 'HEAD:readme.md');
  git(dir, 'update-index', '--add', '--cacheinfo', '120000,' + oid + ',link');
  assert.throws(() => checkoutCheckTree(dir, base, tree, target), { statusCode: 409 });
  const unsafe = git(dir, 'write-tree');
  assert.throws(() => checkoutCheckTree(dir, base, unsafe, target), { statusCode: 422 });
  assert.deepEqual(readdirSync(target), []);
});

const operation = (path: string, op: string, to = '', after = '') => ({
  path,
  operation: op,
  to,
  before: '',
  after,
});
const nested = '소스/회계/정산/금액.ts';
const movedEdit = operation(paths[0], 'move', nested);
const whereMoved = [
  {
    name: '이동 후 값 보존',
    expression: '!exists("소스/계산 함수.ts") && load("소스/회계/정산/금액.ts").result===1',
  },
];

test('별도 파일 작업 허용으로 하위 폴더 이동·설정·마이그레이션을 한 커밋으로 검토한 후 한 번만 적용한다', async (t) => {
  const { root, dir, base } = fixture(t);
  const dev = new Development(
    root,
    dir,
    paths,
    readSources(root, paths),
    true,
    ['소스'],
    undefined,
    false,
    [],
    true,
  );
  const sql = '소스/migrations/001_init.sql';
  const config = '소스/회계/billing.defaults.json';
  await dev.edit(
    [
      movedEdit,
      operation(sql, 'create', '', 'CREATE TABLE demo (id INTEGER PRIMARY KEY);'),
      operation(config, 'create', '', '{"currency":"KRW"}'),
    ],
    whereMoved,
  );
  assert.ok(dev.passed, dev.checks.join('\n'));
  assert.ok(dev.checks.some((c) => c.includes('DB에 실행하지 않았습니다')));
  assert.deepEqual(dev.changedFiles, [nested, sql, config, paths[0]]);
  assert.ok(existsSync(join(root, paths[0])));
  assert.equal(existsSync(join(root, nested)), false);
  assert.equal(git(root, 'rev-parse', 'HEAD'), base);
  assert.throws(() => inspectWorkspace(dir, base, paths, base, dev.added));
  dev.commitCandidate('소스 이동');
  dev.review([nested + ':1']);
  const snap = dev.finish();
  assert.deepEqual(snap.removed, paths);
  assert.deepEqual(snap.moved, [{ from: paths[0], to: nested }]);
  assert.throws(() => verifyWorkspace(dir, base, snap.commit, snap.tree, paths, snap.added));
  assert.throws(() =>
    verifyWorkspace(dir, base, snap.commit, snap.tree, paths, snap.added, ['readme.md']),
  );
  const apply = () =>
    applyWorkspace(
      root,
      dir,
      base,
      snap.branch,
      snap.commit,
      snap.tree,
      paths,
      snap.added,
      snap.removed,
    );
  appendFileSync(join(root, paths[0]), '// 사용자 변경\n');
  assert.throws(apply);
  assert.equal(git(root, 'rev-parse', 'HEAD'), base);
  writeFileSync(join(root, paths[0]), original);
  apply();
  apply();
  assert.ok(!existsSync(join(root, paths[0])));
  assert.equal(readFileSync(join(root, nested), 'utf8').replaceAll('\r\n', '\n'), original);
  assert.ok(existsSync(join(root, sql)));
  assert.equal(git(root, 'rev-parse', 'HEAD'), snap.commit);
});

test('삭제만 있는 검토도 삭제 전 파일을 인용하고 승인해야 반영한다', async (t) => {
  const { root, dir, base } = fixture(t);
  const dev = new Development(
    root,
    dir,
    paths,
    readSources(root, paths),
    true,
    ['소스'],
    undefined,
    false,
    [],
    true,
  );
  await dev.edit(
    [operation(paths[0], 'delete')],
    [{ name: '이전 파일 제거', expression: '!exists("소스/계산 함수.ts")' }],
  );
  assert.ok(dev.passed, dev.checks.join('\n'));
  assert.deepEqual(dev.reviewSources, dev.original);
  dev.commitCandidate('정리');
  dev.review([paths[0] + ':1']);
  const snap = dev.finish();
  writeFileSync(join(dir, paths[0]), original);
  assert.throws(() => dev.finish());
  assert.throws(() =>
    applyWorkspace(
      root,
      dir,
      base,
      snap.branch,
      snap.commit,
      snap.tree,
      paths,
      snap.added,
      snap.removed,
    ),
  );
  assert.equal(git(root, 'rev-parse', 'HEAD'), base);
});

test('파일 권한과 범위 이탈·검사 제거·민감 정보·확장자 변경·도구 설정은 기록 전에 차단한다', async (t) => {
  const { root, dir } = fixture(t);
  writeFileSync(join(root, check), 'export const testValue=1;');
  git(root, 'add', check);
  git(root, 'commit', '-qm', '검사 기준');
  const selected = [...paths, check],
    sources = readSources(root, selected);
  const old = new Development(root, dir, selected, sources, true, ['소스']);
  assert.throws(() => old.propose([movedEdit]));
  assert.throws(() => old.propose([operation(paths[0], 'delete')]));
  assert.throws(() => old.propose([{ path: nested, before: '', after: original }]));
  const dev = new Development(
    root,
    dir + '2',
    selected,
    sources,
    true,
    ['소스'],
    undefined,
    false,
    [],
    true,
  );
  for (const edit of [
    operation(check, 'delete'),
    operation(check, 'move', '소스/test2.ts'),
    operation('readme.md', 'delete'),
    operation(paths[0], 'move', '소스/변경.rs'),
    operation(paths[0], 'move', check),
    operation(paths[0], 'move', '소스/새 폴더/../결과.ts'),
    operation(paths[0], 'bogus'),
    operation('소스/하위/credentials.ts', 'create', '', original),
    operation('소스/하위/보안.py', 'create', '', 'password="example"'),
    ...[
      '소스/aux.py',
      '소스/.git/file.js',
      '소스/setup.py',
      '소스/build.rs',
      '소스/manifest.json',
      '소스/secret.sql',
      '소스/변경.sql',
      '다른폴더/결과.ts',
    ].map((path) => operation(path, 'create', '', original)),
    { ...movedEdit, before: original },
  ])
    assert.throws(() => dev.propose([edit]), JSON.stringify(edit));
  assert.equal(git(dev.dir, 'status', '--porcelain'), '');
  assert.equal(git(root, 'status', '--porcelain'), '');
  const scripts = [
    operation('소스/계산/price.py', 'create', '', 'value = 1'),
    operation('소스/계산/price.rs', 'create', '', 'pub const VALUE:usize=1;'),
  ];
  await dev.edit(scripts, [
    { name: '소스 추가', expression: 'text("소스/계산/price.py").includes("value = 1")' },
  ]);
  assert.equal(dev.passed, false);
  assert.match(dev.checks.join('\n'), /언어별 테스트/);
  assert.throws(() => dev.commitCandidate('미검증'));
});

test('이동 전 소스를 가리키는 기존 import가 남으면 커밋을 차단하고 경로 보완 후 다시 검사한다', async (t) => {
  const { root, dir } = fixture(t);
  const use = "export {result} from './계산 함수.js';";
  writeFileSync(join(root, helper), use);
  git(root, 'add', helper);
  git(root, 'commit', '-qm', '참조 추가');
  const selected = [...paths, helper];
  const dev = new Development(
    root,
    dir,
    selected,
    readSources(root, selected),
    true,
    ['소스'],
    undefined,
    false,
    [],
    true,
  );
  await dev.edit([movedEdit], whereMoved);
  assert.equal(dev.passed, false);
  assert.match(dev.checks.join('\n'), /이동·삭제 후 상대 경로 확인/);
  assert.throws(() => dev.commitCandidate('이전 경로 잔존'));
  await dev.edit(
    [{ ...operation(helper, 'replace', '', './회계/정산/금액.js'), before: './계산 함수.js' }],
    whereMoved,
  );
  assert.ok(dev.passed, dev.checks.join('\n'));
  dev.commitCandidate('참조 경로 수정');
  assert.equal(dev.finish().commit, dev.commit);
});

test('상대 경로 검사에서 JS·TS 정적 import·동적 import·require를 찾고 주석과 외부 모듈은 건너뛴다', async () => {
  const { brokenImports } = await import('../apps/server/developmentImports.ts');
  const lib = { path: 'lib/index.ts', text: original };
  for (const text of [
    "import './lib';",
    "export * from './lib/index.js';",
    "const x=require('./lib');",
    "const y=import('./lib/index.ts');",
  ]) {
    const file = { path: 'main.js', text };
    assert.equal(brokenImports([file, lib], [file], []).length, 1);
    assert.deepEqual(brokenImports([file, lib], [file, lib], []), []);
  }
  const file = { path: 'main.js', text: "import 'lib'; // require('./lib')" };
  assert.deepEqual(brokenImports([file, lib], [file], []), []);
  const old = { path: 'main.js', text: "import './lib';" };
  const moved = { ...old, path: 'nested/main.js' };
  assert.equal(
    brokenImports([old, lib], [moved, lib], [{ from: old.path, to: moved.path }]).length,
    1,
  );
});
