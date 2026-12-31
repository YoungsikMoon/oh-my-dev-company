import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  linkSync,
  mkdirSync,
  mkdtempDisposableSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  imports,
  normalize,
  discoverSources,
  validateDiscoveryFolders,
} from '../apps/server/sourceDiscovery.ts';

test('Python과 Rust의 모듈 참조는 허용한 실제 파일 안에서만 연결한다', () => {
  const allowed = new Map(
    [
      'api/util.py',
      'api/nested/test.py',
      'api/models/item.py',
      'core/src/store/mod.rs',
      'core/src/store/query.rs',
      'core/src/domain.rs',
    ].map((p) => [normalize(p), p]),
  );
  const linked = (path: string, text: string) => [...imports({ path, text }, allowed)];
  assert.deepEqual(
    linked(
      'api/nested/test.py',
      'from .. import util\nfrom ..models.item import Survey\nimport secret',
    ),
    ['api/util.py', 'api/models/item.py'],
  );
  assert.deepEqual(
    linked('core/src/lib.rs', 'pub mod store;\nmod missing;\nuse crate::domain::Item;'),
    ['core/src/store/mod.rs', 'core/src/domain.rs'],
  );
  assert.deepEqual(linked('core/src/store/mod.rs', 'mod query;'), ['core/src/store/query.rs']);
  assert.deepEqual(linked('api/nested/test.py', 'from ....api import util'), []);
});
function project(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'office-discovery-'));
  t.after(() => temp.remove());
  const root = join(realpathSync.native(temp.path), '탐색 프로젝트');
  mkdirSync(root);
  function git(...args: string[]) {
    execFileSync(
      'git',
      ['-c', 'user.name=fixture', '-c', 'user.email=fixture@localhost', ...args],
      {
        cwd: root,
        windowsHide: true,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        },
      },
    );
  }
  git('init', '--quiet', '--template=', '--initial-branch=main');
  function put(path: string, text: string | Buffer) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
  }
  function commit() {
    git('add', '--', '.');
    git('commit', '-qm', '합성 소스');
  }
  return { root, put, commit, git };
}

test('루트 탐색은 지시와 관련된 Git 소스만 골라 민감 내용과 미추적 파일을 제외한다', (t) => {
  const { root, put, commit } = project(t);
  put('sum.ts', "import './src/math'; export const sum = 0;");
  put('label.ts', "export const label = '합계';");
  put('src/math.ts', 'export const add = (a: number, b: number) => a+b;');
  put('src/token.ts', 'export const sum = 1;');
  put('src/sk-' + 'x'.repeat(24) + '.ts', 'export const sum = 2;');
  put('src/unsafe.ts', "const token = 'synthetic'; export const sum = 2;");
  put('.hidden/label.ts', 'export const label = 3;');
  commit();
  put('src/label.ts', 'export const label = 4;');
  const found = discoverSources(root, ['.'], 'sum.ts 합계와 label.ts 표시를 수정해 줘');
  assert.deepEqual(found.paths.sort(), ['label.ts', 'src/math.ts', 'sum.ts']);
});

test('최근 커밋 검토는 허용 폴더에서 바뀐 파일을 먼저 찾고 직접 참조를 함께 가져온다', (t) => {
  const { root, put, commit } = project(t);
  put('app/main.ts', 'export const count = 1;');
  put('app/rules.ts', 'export const tax = 1;');
  put('app/spare.ts', 'export const spare = 2;');
  commit();
  put('app/main.ts', "import {tax} from './rules'; export const count = tax+1;");
  put('web/private.ts', 'export const hidden = true;');
  put('web/table.ts', 'export const count = 1;');
  commit();
  const result = discoverSources(root, ['app'], '최근 커밋 검토해줘');
  assert.deepEqual(result.paths, ['app/main.ts', 'app/rules.ts']);
  assert.equal(result.files[0].reason, '최근 커밋에서 변경');
});
test('지시의 한글 조사와 식별자, 직접 참조와 호출부, 연결된 테스트를 찾아 경로와 근거만 돌려준다', (t) => {
  const { root, put, commit } = project(t);
  put('src/정산액.ts', "import { round } from './rules.js';\nexport const netDue = round(10);");
  put('src/rules.ts', 'export const round = Math.ceil;');
  put('src/submit.ts', "import { netDue } from './정산액';\nexport const cached = netDue;");
  put('src/본문.ts', "// 정산액 입력 내역\nexport const label = '현재 값';");
  put('src/irrelevant.ts', 'export const x = 1;');
  put('tests/정산액.test.ts', "import { netDue } from '../src/정산액.ts';");
  put('tests/check.spec.ts', "import { round } from '../src/rules.ts';");
  put('src-old/정산액.ts', 'export const x = 2;');
  commit();
  put('src/정산액.미추적.ts', 'export const x = 3;');
  const folders = ['src', 'tests'];
  const found = discoverSources(root, folders, '정산액을 수정해줘');
  assert.equal(found.paths[0], 'src/정산액.ts');
  assert.deepEqual(
    found.paths.slice().sort(),
    [
      'src/정산액.ts',
      'src/rules.ts',
      'src/submit.ts',
      'src/본문.ts',
      'tests/정산액.test.ts',
      'tests/check.spec.ts',
    ].sort(),
  );
  assert.equal(found.files.find((f) => f.path === 'src/rules.ts')?.reason, '참조 파일');
  assert.ok(found.files.every((f) => f.bytes > 0 && f.reason && !('text' in f)));
  assert.doesNotMatch(JSON.stringify(found), /현재 값|Math.ceil|탐색 프로젝트/);
  assert.deepEqual(discoverSources(root, folders, '정산액을 수정해줘'), found);
  assert.ok(discoverSources(root, ['src'], 'netDue 계산').paths.includes('src/정산액.ts'));
  assert.deepEqual(discoverSources(root, folders, '기능 수정 및 검증').paths, []);
  assert.deepEqual(discoverSources(root, folders, '고유검색어').paths, []);
});

test('직접 지정은 별개로 유지하고 선택 폴더 밖 참조나 무관한 소스를 자동으로 추가하지 않는다', (t) => {
  const { root, put, commit } = project(t);
  put('entry.ts', "import './src/lib';\nimport './src2/excluded';");
  put('src/lib.ts', "import '../../outside';\nimport '../src2/excluded';");
  put('src2/excluded.ts', 'export const ignored = 42;');
  assert.deepEqual(discoverSources(root, [], '', ['entry.ts']).paths, ['entry.ts']);
  commit();
  assert.deepEqual(discoverSources(root, ['src'], '', ['entry.ts']).paths, [
    'entry.ts',
    'src/lib.ts',
  ]);
  assert.deepEqual(discoverSources(root, ['.'], '', ['entry.ts']).paths, [
    'entry.ts',
    'src/lib.ts',
    'src2/excluded.ts',
  ]);
  assert.deepEqual(discoverSources(root, ['src'], 'lib', ['src/lib.ts']).paths, ['src/lib.ts']);
  assert.throws(() => discoverSources(root, ['src'], 'lib', ['bad.ts']), { statusCode: 422 });
  assert.throws(() => discoverSources(root, ['src'], 'lib', Array(9).fill('entry.ts')), {
    statusCode: 422,
  });
});

test('숨김·민감 경로와 본문, 링크, 생성물, 범위 이탈, 깨진 본문은 원문과 이름을 모두 제외한다', (t) => {
  const { root, put, commit } = project(t);
  for (const path of [
    '.hidden/filter.ts',
    'secret/filter.ts',
    'dist/filter.js',
    'uploads/filter.ts',
    'src/filter.config.ts',
    'src/AGENTS.md',
    'src/node_modules/filter.ts',
    'src/filter.json',
    'src/filter.ts',
    'src/copy/filter.ts',
    'src/private-key.ts',
  ])
    put(path, 'const filter = 12;');
  put('src/service.ts', "const filter = 2, password = 'sensitive-string';");
  put('src/binary.ts', Buffer.from([102, 0, 255]));
  put('src/target.ts', 'export const filter = true;');
  put('src/huge.ts', 'filter' + 'x'.repeat(96 * 1024));
  commit();
  linkSync(join(root, 'src/filter.ts'), join(root, 'second.ts'));
  const moved = join(dirname(root), 'untrusted');
  renameSync(join(root, 'src/copy'), moved);
  symlinkSync(moved, join(root, 'src/copy'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.deepEqual(discoverSources(root, ['.'], 'filter').paths, ['src/target.ts']);
  for (const bad of [
    'src/copy',
    '../src',
    'src\\..',
    './src',
    'src/',
    '.hidden',
    'secret',
    'src/node_modules',
    'src/target.ts',
    'missing',
    root,
    'C:src',
    '/src',
    '**',
  ]) {
    assert.throws(() => validateDiscoveryFolders(root, [bad]), { statusCode: 422 }, bad);
  }
});

test('대형 저장소에서도 경로 일치와 직접 의존 파일을 우선하고 읽기·선택 한도를 구분한다', (t) => {
  const { root, put, commit } = project(t);
  for (let n = 0; n < 266; n++) put('src/f' + n + '.ts', 'export const n = 10;');
  put('src/zz-target.ts', "import './zz-utils'");
  put('src/zz-utils.ts', 'export const utility = 42;');
  for (let n = 0; n < 30; n++) put('src/group/billing' + n + '.ts', 'export const n = 1;');
  for (let n = 0; n < 4; n++) put('src/size/amount' + n + '.ts', '// ' + '금'.repeat(10000));
  commit();
  const large = discoverSources(root, ['src'], 'target');
  assert.deepEqual(large.paths, ['src/zz-target.ts', 'src/zz-utils.ts']);
  assert.equal(large.truncated, true);
  assert.ok(large.scanned < 266);
  const precise = discoverSources(root, ['src'], 'src/zz-target.ts');
  assert.deepEqual(precise.paths, large.paths);
  assert.equal(precise.truncated, true);
  assert.ok(precise.scanned < large.scanned);
  const noisy = discoverSources(root, ['src'], 'src/zz-target.ts billing');
  assert.deepEqual(noisy.paths.slice(0, 2), large.paths);
  assert.equal(noisy.paths.length, 24);
  assert.equal(noisy.truncated, true);
  const excluded = discoverSources(root, ['src/group'], 'src/zz-target.ts');
  assert.deepEqual(excluded.paths, []);
  const group = discoverSources(root, ['src/group'], 'billing');
  assert.equal(group.paths.length, 24);
  assert.equal(group.truncated, true);
  const size = discoverSources(root, ['src/size'], 'amount');
  assert.equal(size.paths.length, 3);
  assert.equal(
    size.files.reduce((n, f) => n + f.bytes, 0),
    90009,
  );
  assert.equal(size.truncated, true);
});

test('로컬 Git 설정이 안전하지 않은 저장소는 자동 탐색을 시작하지 않는다', (t) => {
  const { root, put, commit, git } = project(t);
  put('src/calc.ts', 'export const result = 1;');
  commit();
  git('config', 'filter.custom.clean', 'noop');
  assert.throws(() => discoverSources(root, ['src'], 'calc'), { statusCode: 422 });
});

test('한국어 업무 용어는 영문 경로와 식별자의 단어 경계를 기준으로 탐색한다', (t) => {
  const { root, put, commit } = project(t);
  put('app/Search/submitPayment.ts', 'export const cancelPayment = () => false;');
  put('app/Search/access.ts', 'export const hasPermission = () => true;');
  put('app/Search/calc.ts', 'export const sum_items = 99;');
  put('app/Search/orderTotal.ts', 'export const result = 42;');
  put('app/Search/consumer.ts', 'export const summary = 78;');
  put('app/others/orderTotal.ts', 'export const result = 11;');
  commit();
  const scope = process.platform === 'win32' ? 'APP\\sEaRcH' : 'app/Search';
  assert.deepEqual(validateDiscoveryFolders(root, [scope]), ['app/Search']);
  const find = (task: string) => discoverSources(root, [scope], task).paths;
  assert.deepEqual(find('합계를 수정해줘'), ['app/Search/orderTotal.ts', 'app/Search/calc.ts']);
  assert.deepEqual(find('결제 취소를 검토해줘'), ['app/Search/submitPayment.ts']);
  assert.deepEqual(find('권한 확인'), ['app/Search/access.ts']);
  assert.deepEqual(discoverSources(root, ['app'], '검색 권한').paths[0], 'app/Search/access.ts');
});
