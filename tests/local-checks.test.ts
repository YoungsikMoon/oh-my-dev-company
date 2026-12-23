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
  const install = () =>
    cpSync(modules!, join(root, 'frontend', 'node_modules'), {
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
    assert.throws(() => d.commitCandidate('타입 오류'));
    const buggy = fixed.replace('a + b', 'a === 3 ? 9 : a + b');
    await d.edit([{ path: code, before: invalid, after: buggy }], other);
    assert.match(d.checks.join('\n'), /실패 · 실제 Vitest/);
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
