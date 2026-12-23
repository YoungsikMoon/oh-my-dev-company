import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runProjectChecks } from '../apps/server/projectChecks.ts';

const sum = { path: 'lib/sum.ts', text: 'export const sum = (a:number,b:number) => a + b' };
const entry = { path: 'lib/index.ts', text: "export { sum } from './sum.js';" };
const spec = (body: string) => ({
  path: 'tests/sum.test.ts',
  text: "import {test} from 'node:test'; import assert from 'node:assert/strict';\n" + body,
});
const sumTests = spec(
  "import { sum } from '../lib';\n" +
    "test('합계', async () => assert.equal(await Promise.resolve(sum(2,3)), 5));\n" +
    "test('음수', () => assert.deepEqual({n:[sum(-2,3)]}, {n:[1]}));",
);
const files = [sum, entry, sumTests];

test('선택 파일끼리 상대 경로로 연결해 원래 테스트를 실행하고 회귀를 차단한다', async () => {
  assert.deepEqual(await runProjectChecks([sum], [sum]), { ok: true, checks: [] });
  const normal = await runProjectChecks(files, files);
  assert.equal(normal.ok, true);
  assert.match(normal.checks[0], /^통과.*통과 2건/);
  const broken = { ...sum, text: sum.text.replace('a + b', 'a - b') };
  const failed = await runProjectChecks(files, [broken, entry, sumTests]);
  assert.equal(failed.ok, false);
  assert.match(failed.checks[0], /^실패.*실패 2건/);
  const weakened = spec("test('검사 대체', () => assert.ok(true));");
  const bypass = await runProjectChecks(files, [broken, entry, weakened]);
  assert.equal(bypass.ok, false);
  assert.match(bypass.checks[0], /원래 검사.*실패 2건/);
  assert.equal((await runProjectChecks(files, [sum, entry])).ok, false);
});

test('하이픈·밑줄로 끝나는 테스트 이름도 실행하고 기존 검사 약화를 막는다', async () => {
  const entries = ['lib/sum-test.js', 'lib/sum_test.ts', 'sum-spec.mjs', 'sum_spec.cts'].map(
    (path) => ({
      ...spec("test('실패', () => assert.fail());"),
      path,
    }),
  );
  const failed = await runProjectChecks([], entries);
  assert.equal(failed.ok, false);
  assert.equal(failed.checks.length, entries.length);
  for (const check of failed.checks) assert.match(check, /^실패.*실패 1건/);
  const weakened = { ...spec("test('대체', () => assert.ok(true));"), path: entries[0].path };
  const bypass = await runProjectChecks([entries[0]], [weakened]);
  assert.equal(bypass.ok, false);
  assert.match(bypass.checks[0], /원래 검사.*실패 1건/);
});

test('테스트 폴더의 도우미와 파일명 일부가 비슷한 소스는 필수 검사로 취급하지 않는다', async () => {
  const helpers = ['tests/helper.ts', '__tests__/setup.ts', 'sum-test.util.ts', 'contest.js'].map(
    (path) => ({ path, text: 'export const n = 1;' }),
  );
  assert.deepEqual(await runProjectChecks([], helpers), { ok: true, checks: [] });
});

test('기존 구문 오류를 고쳐도 검사하고 미지원 파일과 명시적인 건너뛰기는 구분한다', async () => {
  const broken = { ...sum, text: 'export const sum = (' };
  assert.equal((await runProjectChecks([broken, entry, sumTests], files)).ok, true);
  const other = { path: 'tests/other.spec.ts', text: "describe('외부 프레임워크', () => {});" };
  const mixed = spec("test.skip('건너뜀', () => assert.fail()); test('실행', () => assert.ok(1));");
  const selected = [other, mixed];
  const result = await runProjectChecks(selected, selected);
  assert.match(result.checks[0], /^미검증.*미실행 1건/);
  assert.match(result.checks[1], /^일부 미검증.*통과 1건.*미실행 1건/);
});

test('새 테스트를 추가했지만 한 건도 실행하지 못하면 검토를 통과하지 않는다', async () => {
  const result = await runProjectChecks(
    [],
    [{ path: 'new.test.ts', text: "describe('미지원', () => {});" }],
  );
  assert.equal(result.ok, false);
  assert.match(result.checks[0], /새 검사 미실행/);
});

test('실제 프로젝트 순서 모듈과 기존 테스트 파일을 VM에서 그대로 대조한다', async () => {
  const selected = ['apps/web/src/projectOrder.ts', 'tests/project-order.test.ts'].map((path) => ({
    path,
    text: readFileSync(new URL('../' + path, import.meta.url), 'utf8'),
  }));
  const normal = await runProjectChecks(selected, selected);
  assert.equal(normal.ok, true);
  assert.match(normal.checks[0], /^통과.*통과 [1-9]\d*건/);
  const changed = selected.map((item, i) =>
    i ? item : { ...item, text: item.text + '\nparseOrder = () => [];' },
  );
  assert.equal((await runProjectChecks(selected, changed)).ok, false);
});

test('모듈·호스트·외부 통신 경계를 유지하고 실행할 수 없는 검사를 통과로 보고하지 않는다', async () => {
  const host = spec(
    "test('호스트 없음', () => { for (const key of ['process', 'fetch', 'WebSocket']) assert.equal(key in globalThis, false); });",
  );
  assert.match((await runProjectChecks([host], [host])).checks[0], /^통과/);
  for (const id of [
    'node:fs',
    'node:child_process',
    'node:net',
    '../../lib/sum',
    '/lib/sum',
    'unknown-dep',
  ]) {
    const unavailable = spec("require('" + id + "'); test('실행 안 됨', () => assert.fail());");
    const src = [sum, unavailable];
    assert.match((await runProjectChecks(src, src)).checks[0], /미실행/);
  }
  const skipped = { ...sum, text: "require('node:fs');" + sum.text };
  const reduced = await runProjectChecks(files, [skipped, entry, sumTests]);
  assert.equal(reduced.ok, false);
  assert.match(reduced.checks[0], /기존 검사 누락/);
  const hidden = spec("test('비공개 이름', () => { throw new Error('비공개 본문'); });");
  const result = await runProjectChecks([hidden], [hidden]);
  assert.equal(result.ok, false);
  assert.doesNotMatch(result.checks[0], /비공개/);
});

test(
  '끝나지 않은 비동기 작업과 CPU 제한을 넘은 검사는 실패로 닫는다',
  { timeout: 10000 },
  async () => {
    for (const body of ['return new Promise(() => {});', 'while (true) {}']) {
      const stuck = spec("test('한도', () => {" + body + '});');
      assert.equal((await runProjectChecks([stuck], [stuck])).ok, false);
    }
  },
);
