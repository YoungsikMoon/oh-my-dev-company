import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  checkChanges,
  checkPackages,
  testFilters,
  rustTestNames,
} from '../apps/server/checkPackages.ts';

const allow = {
  signal: new AbortController().signal,
  check() {},
  localChecks: true,
  languageChecks: true,
};
function tree(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'omdc-suites-'));
  t.after(() => temp.remove());
  function file(path: string, text = 'candidate') {
    const absolute = join(temp.path, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, text);
    return { path, text };
  }
  return { project: temp.path, file };
}

test('변경·이동과 별도 패키지의 선택 테스트는 각각 가장 가까운 패키지에서 검사한다', (t) => {
  const { project, file } = tree(t);
  for (const name of [
    'package.json',
    'from/package.json',
    'to/package.json',
    'qa/package.json',
    'server/pyproject.toml',
    'server/native/Cargo.toml',
  ])
    file(name, name.endsWith('Cargo.toml') ? '[package]\nname = "native"' : '{}');
  const original = [
    { path: 'from/sum.ts', text: 'candidate' },
    file('qa/sum.test.ts'),
    file('server/test_total.py'),
  ];
  const current = [
    file('to/sum.ts'),
    file('server/src/total.py'),
    file('server/native/src/lib.rs'),
    ...original.slice(1),
  ];
  const plan = checkPackages(project, current, checkChanges(original, current, allow));
  assert.deepEqual(
    plan.map((p) => [p.kind, p.pkg, p.code.length, p.tests.length, p.deleted]),
    [
      ['js', 'to', 1, 0, false],
      ['python', 'server', 1, 1, false],
      ['rust', 'server/native', 1, 0, false],
      ['js', 'from', 0, 0, true],
      ['js', 'qa', 0, 1, false],
    ],
  );
  assert.deepEqual(testFilters(plan[1].pkg, plan[1].tests), ['test_total.py']);
  assert.throws(() => testFilters('to', plan[4].tests));
  assert.throws(() => testFilters('qa', [{ path: 'qa/-option.test.ts', text: '' }]));
});

test('권한이 없는 변경과 테스트 삭제, 후보 파일 불일치, 미확정 Rust 패키지는 검사를 중단한다', (t) => {
  const { project, file } = tree(t);
  const script = file('sum.ts');
  const python = file('total.py');
  const rust = file('lib.rs');
  assert.throws(
    () => checkChanges([], [script, python], { ...allow, languageChecks: false }),
    /미검증/,
  );
  assert.throws(() => checkChanges([rust], [], { ...allow, languageChecks: false }), /미검증/);
  assert.equal(checkChanges([], [script], { ...allow, localChecks: false }).kinds.size, 0);
  assert.throws(
    () => checkPackages(project, [rust], checkChanges([], [rust], allow)),
    /Cargo.toml/,
  );
  assert.throws(
    () =>
      checkPackages(project, [], checkChanges([{ path: 'test_total.py', text: 'old' }], [], allow)),
    /삭제/,
  );
  const stale = [{ ...python, text: 'mismatch' }];
  assert.throws(() => checkPackages(project, stale, checkChanges([], stale, allow)), /검토본/);
  assert.deepEqual(
    checkPackages(project, [python], checkChanges([], [python], allow)).map((p) => p.pkg),
    ['.'],
  );
});

test('패키지 한도를 넘기면 일부만 통과시키지 않는다', (t) => {
  const { project, file } = tree(t);
  const current = Array.from({ length: 9 }, (_, i) => {
    file('client' + i + '/package.json');
    return file('client' + i + '/index.ts');
  });
  assert.throws(() => checkPackages(project, current, checkChanges([], current, allow)), /1~8개/);
});

test('Rust 인라인 검사 삭제·약화와 가상 작업공간의 다른 패키지 결과 대체를 차단한다', (t) => {
  const { project, file } = tree(t);
  const rust = file('src/lib.rs', 'fn foo()->i32 {1}\n#[test] fn check(){assert_eq!(foo(),1)}');
  for (const text of [rust.text.split('\n')[0], rust.text.replace('foo(),1', '1,1')]) {
    assert.throws(() => checkChanges([rust], [{ ...rust, text }], allow), /인라인/);
  }
  assert.throws(() => checkChanges([rust], [], allow), /인라인/);
  const current = [file('src/lib.rs', rust.text.replace('{1}', '{1+0}'))];
  const changes = checkChanges([rust], current, allow);
  file('Cargo.toml', '[workspace]\nmembers=["unrelated"]\n');
  assert.throws(() => checkPackages(project, current, changes), /패키지/);
  file('Cargo.toml', '[package]\nname="native"\n');
  assert.equal(checkPackages(project, current, changes)[0].pkg, '.');
});

test('주석이나 ignore 속성으로 감춘 Rust 테스트도 실행 증거를 요구한다', () => {
  const original = '#[test] fn reg(){}';
  const files = [
    original,
    '#[ignore]\n' + original,
    '/* ' + original + ' */',
    '#[tokio::test] async fn nested() {}',
  ];
  assert.deepEqual(
    rustTestNames(files.map((text, index) => ({ path: 'm' + index + '.rs', text }))),
    ['reg', 'reg', 'reg', 'nested'],
  );
  assert.throws(
    () => rustTestNames([{ path: 'test.rs', text: '#[test] make_suite!()' }]),
    /미검증/,
  );
});
