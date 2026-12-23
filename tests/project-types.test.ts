import assert from 'node:assert/strict';
import test from 'node:test';
import { runProjectTypes } from '../apps/server/projectTypes.ts';

const source = (path: string, text: string) => ({ path, text });
const total = source('lib/total.ts', 'export const total = (a: number) => a + 1;');
const consumer = source(
  'main.ts',
  "import { total } from './lib/total.js';\nexport const result: number = total(1);",
);

test('선택한 소비자의 TS 인수와 JS 모듈의 추론 반환형을 수정 전후 대조한다', async () => {
  const pair = source('lib/pair.js', 'export const pair = () => [1,2];');
  const caller = source(
    'ui.ts',
    "import { pair } from './lib/pair.js';\nexport const count: number = pair()[0];",
  );
  const result = await runProjectTypes(
    [total, consumer, pair, caller],
    [
      source(total.path, 'export const total = (a: string) => a.length;'),
      consumer,
      source(pair.path, "export const pair = () => ['비공개 원문'];"),
      caller,
    ],
  );
  assert.equal(result.ok, false);
  assert.match(result.checks[0], /신규 오류 2건/);
  assert.match(result.checks[0], /main\.ts:2 TS2345/);
  assert.match(result.checks[0], /ui\.ts:2 TS2322/);
  assert.doesNotMatch(result.checks.join(' '), /비공개/);
});

test('줄 이동은 기존 진단으로 유지하고 같은 코드의 새 오류와 빠진 상대 모듈을 놓치지 않는다', async () => {
  const previous = source('x.ts', "const old: number = '비공개';");
  const changed = source('x.ts', '\n' + previous.text + '\n' + "const now: number = '비공개';");
  const wrong = source(consumer.path, consumer.text.replace('/total.js', '/totals.js'));
  const result = await runProjectTypes([previous, total, consumer], [changed, total, wrong]);
  assert.equal(result.ok, false);
  assert.match(result.checks[0], /x\.ts:3 TS2322/);
  assert.match(result.checks[0], /main\.ts:1 TS2307/);
  assert.match(result.checks[1], /기존 오류 1건.*x\.ts:2 TS2322/);
});

test('설치된 패키지·절대 경로는 읽지 않고 외부 타입과 기존 오류를 통과로 표시하지 않는다', async () => {
  const absolute = new URL('../apps/web/src/projectOrder.ts', import.meta.url).pathname;
  const files = [
    source(
      'app.ts',
      [
        "import 'typescript';",
        "import 'node:test';",
        "import './unselected.ts';",
        "import '" + absolute + "';",
        'export const sum = rows => rows.length;',
      ].join('\n'),
    ),
  ];
  const result = await runProjectTypes(files, files);
  assert.equal(result.ok, true);
  assert.match(result.checks.join(' '), /기존 오류 1건.*TS7006/);
  assert.match(result.checks.join(' '), /미검증.*4건.*TS2307/);
  assert.doesNotMatch(result.checks.join(' '), /통과|projectOrder/);
});

test('선택한 TS 구문을 고친 뒤 표준 라이브러리를 확인하고 JS 단독 입력은 생략한다', async () => {
  const legacy = source('lib/total.ts', 'export const total = (');
  const generic = source('set.ts', 'export const names = Array.from(new Set<string>());');
  const result = await runProjectTypes([legacy, consumer], [total, consumer, generic]);
  assert.equal(result.ok, true);
  assert.match(result.checks[0], /^통과/);
  const js = [source('unsafe.js', 'throw Error();')];
  assert.deepEqual(await runProjectTypes(js, js), { ok: true, checks: [] });
});
