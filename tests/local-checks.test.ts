import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Development } from '../apps/server/development.ts';
import { readSources } from '../apps/server/inventory-files.ts';
import { vitestCounts } from '../apps/server/localChecks.ts';
import { vitestGrant } from '../apps/server/verifiedVitest.ts';
import { runtime } from '../apps/server/runtimePaths.ts';
import { withSandbox } from '../apps/server/localSandbox.ts';

const code = 'frontend/src/합계.ts';
const spec = 'frontend/src/합계.test.ts';
const excludedSpec = 'frontend/src/합계-test.ts';
const original = 'export const total = (a: number, b: number): number => a - b;';
const fixed = original.replace('a - b', 'a + b');
const suite =
  "import {it, expect} from 'vitest'; import { total } from './합계'; it('합계',()=>expect(total(3,2)).toBe(5));";
const cases = [{ name: '합계 5', expression: 'load("' + code + '").total(3,2)===5' }];

test('선택 테스트의 미실행과 일부 결과만 있는 JSON은 성공으로 집계하지 않는다', () => {
  const raw = JSON.stringify({
    success: true,
    numFailedTests: 0,
    numPassedTests: 1,
    testResults: [{ name: spec, status: 'passed', assertionResults: [{ status: 'passed' }] }],
  });
  assert.equal(vitestCounts(raw, process.cwd(), [spec]), 1);
  assert.throws(() => vitestCounts(raw, process.cwd(), [spec, 'other.test.ts']));
  assert.throws(() => vitestCounts(raw.replace('"passed"', '"pending"'), process.cwd(), [spec]));
  assert.throws(() => vitestCounts('{}', process.cwd(), []));
  const contradictory = JSON.parse(raw);
  contradictory.testResults.push({ name: 'other.test.ts', status: 'failed', assertionResults: [] });
  assert.throws(() => vitestCounts(JSON.stringify(contradictory), process.cwd(), []));
});

const permission = () => ({ check: () => {}, signal: new AbortController().signal });
const modules = process.env.OMDC_TEST_MODULES;
const windows = process.platform === 'win32';
const requiresModules =
  windows && modules ? false : 'Windows 격리 실행기 및 OMDC_TEST_MODULES 검증용 패키지 필요';

function fixture(t: TestContext, large = false) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'omdc-tests-'));
  t.after(() => temp.remove());
  const parent = realpathSync.native(temp.path);
  const root = join(parent, '프로젝트 원본');
  const dir = join(parent, '검토 사본');
  mkdirSync(join(root, 'frontend', 'src'), { recursive: true });
  const write = (path: string, text: string | Buffer) => writeFileSync(join(root, path), text);
  write(code, original);
  write(spec, suite);
  write(excludedSpec, suite);
  write('frontend/package.json', '{"type":"module","private":true}');
  write(
    'frontend/tsconfig.app.json',
    JSON.stringify({
      compilerOptions: {
        strict: true,
        skipLibCheck: true,
        target: 'ES2022',
        module: 'esnext',
        moduleResolution: 'bundler',
      },
      include: ['src'],
    }),
  );
  write('frontend/tsconfig.json', '{"files":[]}');
  write('frontend/vitest.config.ts', "export default {test:{include:['src/**/*.test.ts']}}");
  write('frontend/src/별도.ts', 'export const existing = 1;');
  write('notes.txt', '기존 커밋');
  write('.gitignore', 'node_modules/\n.env\n');
  if (large) write('data.bin', Buffer.alloc(98 * 1024 * 1024, 45));
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: windows ? 'NUL' : '/dev/null',
      },
    });
  git('init', '--quiet', '--template=', '--initial-branch=main');
  git('add', '--', 'frontend', 'notes.txt', '.gitignore', ...(large ? ['data.bin'] : []));
  git('-c', 'user.name=fixture', '-c', 'user.email=test@localhost', 'commit', '-qm', '기준');
  write('notes.txt', '사용자 작업');
  write('frontend/.env', 'EXAMPLE=untracked');
  const dev = (paths: string[], real = true) =>
    new Development(
      root,
      dir,
      paths,
      readSources(root, paths),
      false,
      [],
      real ? permission() : undefined,
    );
  const install = (pkg = 'frontend') =>
    cpSync(modules!, join(root, pkg, 'node_modules'), {
      recursive: true,
      filter: (s) => !/[\\/]\.(bin|vite|cache)([\\/]|$)/.test(s),
    });
  return { root, dir, dev, install, git };
}

test('기본 설정은 로컬 패키지 없이 기존 검사만 실행한다', async (t) => {
  const f = fixture(t);
  const d = f.dev([code], false);
  await d.edit([{ path: code, before: original, after: fixed }], cases);
  assert.ok(d.passed, d.checks.join('\n'));
  assert.ok(!d.checks.some((s) => s.includes('실제 Vitest')));
});

test('설치 또는 격리 실행이 불가능하면 성공이나 커밋으로 넘어가지 않는다', async (t) => {
  const d = fixture(t).dev([code]);
  await d.edit([{ path: code, before: original, after: fixed }], cases);
  assert.equal(d.passed, false);
  assert.match(d.checks.join('\n'), /실패 · 검사 환경/);
  assert.throws(() => d.commitCandidate('커밋 금지'));
});

test(
  '두 패키지에서 같은 이름의 테스트를 각각 실행하고 한 곳만 실패해도 커밋을 차단한다',
  { skip: requiresModules },
  async (t) => {
    const f = fixture(t);
    const other = code.replace('frontend/', 'widget/');
    const check = spec.replace('frontend/', 'widget/');
    cpSync(join(f.root, 'frontend'), join(f.root, 'widget'), {
      recursive: true,
      filter: (p) => !p.endsWith('.env'),
    });
    f.git('add', '--', 'widget');
    f.git(
      '-c',
      'user.name=fixture',
      '-c',
      'user.email=test@localhost',
      'commit',
      '-qm',
      '다중 패키지',
    );
    f.install('.');
    const d = f.dev([code, spec, other, check]);
    const wrong = fixed.replace('a + b', 'a===3 ? 0 : a+b');
    const acceptance = [
      ...cases,
      { name: '위젯', expression: 'load("' + other + '").total(2,1)===3' },
    ];
    await d.edit(
      [
        { path: code, before: original, after: fixed },
        { path: other, before: original, after: wrong },
      ],
      acceptance,
    );
    assert.equal(d.passed, false);
    assert.match(d.checks.join('\n'), /실패 · 실제 Vitest · .*패키지 widget/);
    assert.match(d.checks.join('\n'), /변경 전에도 실패 · 실제 Vitest .*패키지 widget/);
    assert.throws(() => d.commitCandidate('미완성'));
    await d.edit([{ path: other, before: wrong, after: fixed }], acceptance);
    assert.ok(d.passed, d.checks.join('\n'));
    for (const pkg of ['frontend', 'widget']) {
      const checks = d.checks.filter((c) => c.endsWith('패키지 ' + pkg));
      assert.ok(checks.some((c) => c.startsWith('통과 · 실제 TypeScript ')));
      assert.ok(checks.some((c) => c.startsWith('통과 · 실제 Vitest ') && c.includes('통과 1건')));
    }
    d.commitCandidate('두 패키지 합계 수정');
    assert.equal(readFileSync(join(f.root, other), 'utf8'), original);
  },
);

test(
  '언어 검사 권한과 설치 조건을 확인하고 한 Git 트리에서 pytest와 Cargo를 모두 실행한다',
  { skip: !windows },
  async (t) => {
    const f = fixture(t);
    const py = 'server/total.py',
      rust = 'libs/calc/src/lib.rs',
      specRust = 'libs/calc/tests/smoke.rs',
      specPy = 'server/test_total.py';
    mkdirSync(join(f.root, 'server'));
    mkdirSync(join(f.root, 'libs/calc/src'), { recursive: true });
    mkdirSync(join(f.root, 'libs/calc/tests'));
    const contents = {
      [py]: 'def total(): return 2\n',
      [specPy]: 'import total\ndef test_total(): assert total.total() == 3\n',
      'server/pytest.ini': '[pytest]\n',
      'libs/calc/Cargo.toml': '[package]\nname="sample"\nversion="0.1.0"\nedition="2021"\n',
      'libs/calc/Cargo.lock': 'version = 3\n\n[[package]]\nname = "sample"\nversion = "0.1.0"\n',
      [rust]: 'pub fn total() -> i32 {2}\n#[test] fn passes(){assert_eq!(total(),3)}\n',
      [specRust]: '#[test] fn smoke(){assert_eq!(sample::total(),3)}\n',
    };
    for (const [path, body] of Object.entries(contents)) writeFileSync(join(f.root, path), body);
    f.git('add', '--', 'libs', 'server');
    f.git(
      '-c',
      'user.name=fixture',
      '-c',
      'user.email=test@localhost',
      'commit',
      '-qm',
      '언어별 패키지',
    );
    const paths = [py, specPy, rust, specRust];
    const { root, dir } = f;
    const edits = [
      { path: py, before: 'return 2', after: 'return 3' },
      { path: rust, before: '{2}', after: '{3}' },
      {
        path: specPy,
        before: contents[specPy],
        after: contents[specPy] + 'def test_more(): assert total.total() != 2\n',
      },
    ];
    const acceptance = [
      {
        name: '두 언어의 변경',
        expression:
          'text("' + py + '").includes("return 3") && text("' + rust + '").includes("{3}")',
      },
    ];
    const denied = f.dev(paths);
    await denied.edit(edits, acceptance);
    assert.equal(denied.passed, false);
    assert.match(denied.checks.join('\n'), /미검증.*Python/);
    assert.throws(() => denied.commitCandidate('언어별 권한 없음'));
    const { inspectRuntimes } = await import('../apps/server/languageRuntimes.ts');
    const tools = inspectRuntimes();
    if (!existsSync(runtime.helper) || !tools.python || !tools.rust)
      return t.skip('격리된 pytest와 Rust 도구 필요');
    const result = new Development(
      root,
      dir + '-언어검사',
      paths,
      readSources(root, paths),
      false,
      [],
      { ...permission(), languageChecks: true, localChecks: false },
    );
    await result.edit(edits, acceptance);
    assert.ok(result.passed, result.checks.join('\n'));
    assert.ok(
      result.checks.includes('통과 · 실제 pytest (기존 테스트) · 통과 1건 · 패키지 server'),
    );
    assert.ok(result.checks.includes('통과 · 실제 pytest · 통과 2건 · 패키지 server'));
    assert.ok(result.checks.includes('통과 · 실제 Cargo test · 통과 2건 · 패키지 libs/calc'));
    result.commitCandidate('두 언어 합계 수정');
    assert.equal(result.finish().tree, result.tree);
    assert.equal(readFileSync(join(root, py), 'utf8'), contents[py]);
  },
);

test(
  '98 MiB의 전체 기준본에서 실제 tsc·기존 및 새 Vitest를 확인한 트리만 커밋한다',
  { skip: requiresModules },
  async (t) => {
    const f = fixture(t, true);
    f.install();
    const d = f.dev([code, spec]);
    const more = suite + " it('다른 입력',()=>expect(total(7,1)).toBe(8));";
    await d.edit(
      [
        { path: code, before: original, after: fixed },
        { path: spec, before: suite, after: more },
      ],
      cases,
    );
    assert.ok(d.passed, d.checks.join('\n'));
    assert.match(d.checks.join('\n'), /통과 · 실제 TypeScript · tsconfig.app.json/);
    assert.ok(d.checks.some((x) => x.includes('기존 테스트') && x.includes('통과 1건')));
    assert.ok(d.checks.some((x) => x.startsWith('통과 · 실제 Vitest ·') && x.includes('통과 2건')));
    d.commitCandidate('두 수 합계');
    d.review([code + ':1']);
    assert.equal(d.finish().tree, d.tree);
    assert.ok(!existsSync(join(f.dir, 'frontend', 'node_modules')));
    assert.ok(!existsSync(join(f.dir, 'frontend', '.env')));
    assert.equal(readFileSync(join(f.dir, 'notes.txt'), 'utf8'), '기존 커밋');
    assert.equal(readFileSync(join(f.root, 'notes.txt'), 'utf8'), '사용자 작업');
    assert.equal(readFileSync(join(f.root, code), 'utf8'), original);
  },
);

test(
  '명시 허용한 vitest run은 선택 파일 외 기존 테스트도 격리 실행한다',
  { skip: requiresModules },
  async (t) => {
    const f = fixture(t);
    writeFileSync(
      join(f.root, 'frontend/package.json'),
      JSON.stringify({ type: 'module', scripts: { test: 'vitest run' } }),
    );
    writeFileSync(
      join(f.root, 'frontend/src/other.test.ts'),
      "import { it, expect } from 'vitest'; it('other',()=>expect(3).toBe(3));",
    );
    f.git('add', '--', 'frontend');
    f.git(
      '-c',
      'user.name=fixture',
      '-c',
      'user.email=test@localhost',
      'commit',
      '-qm',
      '패키지 테스트',
    );
    f.install();
    const fullVitest = vitestGrant(f.root, 'frontend', f.git('rev-parse', 'HEAD').trim());
    assert.ok(fullVitest);
    const paths = [code, spec];
    const d = new Development(f.root, f.dir, paths, readSources(f.root, paths), false, [], {
      ...permission(),
      localChecks: true,
      fullVitest,
    });
    await d.edit([{ path: code, before: original, after: fixed }], cases);
    assert.ok(d.passed, d.checks.join(' / '));
    assert.match(d.checks.join(' / '), /승인한 test · vitest run · 패키지 전체 · 통과 2건/);
    assert.equal(readFileSync(join(f.root, code), 'utf8'), original);
  },
);

test(
  'Vitest 설정에서 제외된 선택 테스트를 다른 파일의 성공으로 대체할 수 없다',
  { skip: requiresModules },
  async (t) => {
    const f = fixture(t);
    f.install();
    const d = f.dev([code, spec, excludedSpec]);
    await d.edit([{ path: code, before: original, after: fixed }], cases);
    assert.equal(d.passed, false);
    assert.match(
      d.checks.join('\n'),
      /실패 · 실제 Vitest · 선택한 테스트 파일이 실행되지 않았습니다/,
    );
    assert.throws(() => d.commitCandidate('미실행 테스트'));
  },
);

test(
  '선택하지 않은 실제 관련 테스트 실패와 프로젝트 타입 오류를 막고 보완 후 통과한다',
  { skip: requiresModules },
  async (t) => {
    const f = fixture(t);
    f.install();
    const d = f.dev([code]);
    const invalid = fixed + ' export const broken: string = 1;';
    const other = [{ name: '다른 입력', expression: 'load("' + code + '").total(1,2)===3' }];
    await d.edit([{ path: code, before: original, after: invalid }], other);
    assert.match(d.checks.join('\n'), /실패 · 실제 TypeScript · .*TS2322/);
    assert.match(d.checks.join('\n'), /변경 전 통과 → 변경 후 실패 · 실제 TypeScript/);
    assert.throws(() => d.commitCandidate('타입 오류'));
    const buggy = fixed.replace('a + b', 'a === 3 ? 9 : a + b');
    await d.edit([{ path: code, before: invalid, after: buggy }], other);
    assert.match(d.checks.join('\n'), /실패 · 실제 Vitest/);
    assert.match(d.checks.join('\n'), /변경 전에도 실패 · 실제 Vitest/);
    assert.throws(() => d.commitCandidate('실패 테스트'));
    await d.edit([{ path: code, before: buggy, after: fixed }], other);
    assert.ok(d.passed, d.checks.join('\n'));
    assert.ok(d.checks.some((c) => c.includes('변경 관련') && c.includes('통과 1건')));
  },
);

test('원본 아래가 임시 경로이면 프로세스를 시작할 수 없다', { skip: !windows }, async () => {
  let started = false;
  await assert.rejects(
    withSandbox({ ...permission(), exclude: [realpathSync.native(tmpdir())] }, async () => {
      started = true;
    }),
    /임시 폴더/,
  );
  assert.equal(started, false);
});

test(
  '실제 경로 조회가 거부되면 격리본의 읽기 전용 일반 파일만 확인한다',
  { skip: requiresModules },
  async () => {
    const result = await withSandbox(permission(), async (box) => {
      const src = join(box.project, 'src');
      mkdirSync(src);
      mkdirSync(join(box.project, '.vite'));
      writeFileSync(join(src, '합계.ts'), 'export const total = 5;');
      symlinkSync(src, join(box.project, 'alias'), 'junction');
      const script = `
      const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
      const denied = () => {throw Object.assign(new Error('denied'), {code:'EPERM'})};
      fs.realpathSync.native = denied;
      fs.promises.realpath = async () => denied();
      require('../checkedVitest.cjs');
      const file = path.resolve('src/합계.ts');
      assert.equal(fs.realpathSync('src/합계.ts'), file);
      assert.equal(fs.realpathSync.native(file), file);
      const invalid = ['../package.json','../scratch','src/unknown.ts','alias/합계.ts','.vite','src/합계.ts:ads'];
      for (const name of invalid) assert.throws(() => fs.realpathSync(name));
      (async () => {
        assert.equal(await fs.promises.realpath(file), file);
        for (const name of invalid) await assert.rejects(fs.promises.realpath(name));
        console.log('passed');
      })().catch(e => { console.log(e.message); process.exitCode = 1; });
    `;
      return box.run(box.project, ['-e', script]);
    });
    assert.equal(result.code, 0, result.stdout);
    assert.equal(result.stdout.trim(), 'passed');
  },
);

test('실행 취소 시 검사 프로세스와 임시 폴더를 종료한다', { skip: requiresModules }, async () => {
  const controller = new AbortController();
  let folder = '';
  await assert.rejects(
    withSandbox({ signal: controller.signal, check: () => {} }, async (box) => {
      folder = box.project;
      const timer = setTimeout(() => controller.abort(), 750);
      try {
        await box.run(box.project, ['-e', 'setInterval(()=>{},1000)']);
      } finally {
        clearTimeout(timer);
      }
    }),
    /취소|aborted/i,
  );
  assert.ok(folder && !existsSync(folder));
});

test(
  '임시복사본만 읽고 원본 쓰기와 상위 환경 상속은 차단한다',
  { skip: requiresModules },
  async (t) => {
    const f = fixture(t);
    const source = join(f.root, code);
    const result = await withSandbox(permission(), async (box) => {
      const probe = join(box.project, 'canary.txt');
      writeFileSync(probe, 'initial');
      const script =
        "if(process.env.OMDC_TEST_MODULES)process.exit(2);const fs=require('fs'); console.log(fs.readFileSync('canary.txt','utf8')); for(const path of process.argv.slice(1)){try{fs.writeFileSync(path,'changed'); process.exitCode=1}catch{}}";
      return box.run(box.project, ['-e', script, source, probe]);
    });
    assert.equal(result.code, 0);
    assert.equal(result.stdout.trim(), 'initial');
    assert.equal(readFileSync(source, 'utf8'), original);
  },
);
