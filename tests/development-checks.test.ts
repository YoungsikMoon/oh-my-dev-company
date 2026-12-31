import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCases, runChecks } from '../apps/server/developmentChecks.ts';

const original = [{ path: 'sum.ts', text: 'export const sum = (a:number,b:number) => a - b;' }];
const fixed = [{ path: 'sum.ts', text: 'export const sum = (a:number,b:number) => a + b;' }];
const addition = { name: '덧셈', expression: "load('sum.ts').sum(2, 3) === 5" };

test('격리된 JS에서 상대 경로의 TS를 불러와 수정 전 실패와 기존 동작 유지를 구분한다', async () => {
  const entry = {
    path: 'lib/main.js',
    text: "import {sum} from '../sum.js'; export const add = sum;",
  };
  const result = await runChecks(
    [...original, entry],
    [...fixed, entry],
    parseCases([
      { name: '양수 합계', expression: "load('lib/main.js').add(2, 3) === 5" },
      { name: '0 더하기', expression: "load('lib/main.js').add(2, 0) === 2" },
    ]),
  );
  assert.equal(result.ok, true);
  assert.match(result.checks[0], /양수 합계.*변경 전 실패/);
  assert.match(result.checks[1], /유지.*0 더하기/);
});

test('text로 받은 JSON의 실제 설정값이 기대대로 바뀌어야 통과한다', async () => {
  const from = [{ path: 'x.json', text: '{"label":"기존"}' }];
  const to = [{ path: 'x.json', text: '{"label":"정산"}' }];
  const checks = parseCases([
    { name: '표시명', expression: "JSON.parse(text('x.json')).label === '정산'" },
  ]);
  assert.equal((await runChecks(from, to, checks)).ok, true);
  assert.equal((await runChecks(to, from, checks)).ok, false);
});

test('변경 전후에 모두 참인 검사나 참으로 변환되는 값만 반환하는 검사는 승인할 수 없다', async () => {
  const unchanged = parseCases([{ name: '모듈 존재', expression: "Boolean(load('sum.ts'))" }]);
  assert.equal((await runChecks(original, fixed, unchanged)).ok, false);
  assert.equal((await runChecks(fixed, fixed, parseCases([addition]))).ok, false);
  const strict = await runChecks(
    original,
    fixed,
    parseCases([
      addition,
      { name: '숫자', expression: "load('sum.ts').sum(2, 3)" },
      { name: '문자열', expression: "text('sum.ts')" },
      { name: '비동기', expression: "Promise.resolve(load('sum.ts').sum(2, 3) === 5)" },
    ]),
  );
  assert.equal(strict.ok, false);
  assert.match(strict.checks[0], /변경 전 실패/);
  for (const line of strict.checks.slice(1)) assert.match(line, /^실패/);
});

test('검사식이 직접 불러오지 않는 JS·TS·JSON도 구문 오류가 있으면 차단한다', async () => {
  const checks = parseCases([addition]);
  for (const broken of [
    { path: 'extra.js', text: 'function (' },
    { path: 'types.ts', text: 'const x: = 1' },
    { path: 'x.json', text: '{"enabled":}' },
  ]) {
    const result = await runChecks(original, [...fixed, broken], checks);
    assert.equal(result.ok, false, broken.path);
    assert.match(result.checks[0], /구문/);
  }
  assert.equal((await runChecks([{ path: 'sum.ts', text: 'function (' }], fixed, checks)).ok, true);
  assert.equal(
    (
      await runChecks(
        original,
        fixed,
        parseCases([{ name: '잘못된 검사식', expression: "load('sum.ts')." }]),
      )
    ).ok,
    false,
  );
});

test('검사식과 대상 모듈에 파일 시스템·프로세스·네트워크 기능을 노출하지 않는다', async () => {
  const probes = ['node:fs', 'node:child_process', 'node:net'].map((id, i) => ({
    path: 'probe' + i + '.js',
    text: "module.exports = require('" + id + "');",
  }));
  const result = await runChecks(
    original,
    [...fixed, ...probes],
    parseCases([
      addition,
      ...probes.map(({ path }) => ({ name: path, expression: "Boolean(load('" + path + "'))" })),
      { name: '외부 파일', expression: "typeof text('../outside.json') === 'string'" },
      {
        name: '호스트 전역',
        expression:
          "Boolean(load('sum.ts')) && ['process', 'fetch', 'WebSocket', 'require'].every(k => !(k in globalThis))",
      },
    ]),
  );
  assert.equal(result.ok, false);
  for (const line of result.checks.slice(1, 5)) assert.match(line, /^실패/);
  assert.match(result.checks[5], /^유지/);
});

test(
  '시간 초과한 검사만 중단하고 다음 검사는 독립적으로 실행한다',
  { timeout: 10000 },
  async () => {
    const slow = {
      path: 'slow.js',
      text: 'const start = Date.now(); while(Date.now() - start < 1500) {} module.exports = true;',
    };
    const result = await runChecks(
      original,
      [...fixed, slow],
      parseCases([{ name: '오래 걸리는 검사', expression: "load('slow.js') === true" }, addition]),
    );
    assert.equal(result.ok, false);
    assert.match(result.checks[0], /^실패/);
    assert.match(result.checks[1], /덧셈.*변경 전 실패/);
  },
);

test('AI 검사 표기만 복구하고 동일한 식으로 원본·수정본을 검증한다', async () => {
  const wrapped = {
    name: '독립 QA · 덧셈',
    expression: '```js\r\n' + addition.expression + ';\r\n```',
  };
  assert.throws(() => parseCases([wrapped]), /접두어/);
  assert.throws(() => parseCases([wrapped], 'developer'), /접두어/);
  const qa = parseCases([wrapped], 'qa');
  assert.deepEqual(qa, [addition]);
  const result = await runChecks(original, fixed, qa, [], [], true);
  assert.deepEqual(result.checks, ['통과 · 독립 QA · 덧셈 (변경 전 실패)']);
  const wrong = parseCases(
    [
      { name: '', expression: "load('sum.ts').sum(2,3)===4;" },
      { name: '검사\n결과', expression: "true || exists('sum.ts')" },
    ],
    'qa',
  );
  const rejected = await runChecks(original, fixed, wrong, [], [], true);
  assert.equal(rejected.ok, false);
  assert.deepEqual(rejected.checks, [
    '실패 · 독립 QA · 검사 항목 1',
    '실패 · 독립 QA · 검사 항목 2',
  ]);
});

test('형식 복구는 시스템 기록 사칭·민감값·초과·파일 확인 누락을 허용하지 않는다', () => {
  for (const name of [
    '실제 pytest · 통과',
    '독립 QA · 실제 pytest · 통과',
    '독립 QA · 독립 QA · 확인',
  ]) {
    assert.throws(() => parseCases([{ ...addition, name }], 'qa'), /접두어/);
  }
  for (const name of ['긴'.repeat(81), '  ', '중간\n줄']) {
    assert.deepEqual(parseCases([{ ...addition, name }], 'developer'), [
      { ...addition, name: '검사 항목 1' },
    ]);
  }
  assert.throws(() => parseCases(Array(5).fill(addition), 'qa'), /1~4/);
  assert.throws(() => parseCases(Array(7).fill(addition), 'developer'), /1~6/);
  assert.throws(
    () => parseCases([addition, { ...addition, expression: 'true' }], 'qa'),
    /검사 2.*대상 파일/,
  );
  assert.throws(() => parseCases([{ ...addition, expression: ' '.repeat(1801) }], 'qa'), /1,800/);
  const marker = 'not-a-real-value';
  for (const c of [
    { ...addition, name: '긴'.repeat(81) + '\npassword="' + marker + '"' },
    { ...addition, expression: addition.expression + ' /* password="' + marker + '" */' },
  ])
    assert.throws(
      () => parseCases([c], 'qa'),
      (err: Error) => err.message.includes('민감 정보') && !err.message.includes(marker),
    );
});

test('검증 없이 통과하거나 검사 개수와 입력 형식을 벗어나는 요청은 거부한다', () => {
  for (const invalid of [
    [],
    Array(7).fill(addition),
    [{ ...addition, name: ' ' }],
    [{ ...addition, expression: 'true' }],
    [{ ...addition, expression: "text('sum.ts')" + ' '.repeat(1800) }],
  ]) {
    assert.throws(() => parseCases(invalid), { statusCode: 422 });
  }
});
