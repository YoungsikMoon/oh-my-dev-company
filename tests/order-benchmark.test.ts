import assert from 'node:assert/strict';
import type { GoalReview } from '../packages/contracts/goal.ts';
import type { Development } from '../apps/server/development.ts';
import { verifiedScope } from '../apps/server/goalLoop.ts';
import test from 'node:test';
import { orderBenchmark, validOrderProbe } from '../apps/server/orderBenchmark.ts';
import { runChecks, measureGoalTimings } from '../apps/server/developmentChecks.ts';
import { original, candidate, path, criterion, probe } from '../scripts/order-scenario.ts';

test('목표 근거에는 측정 요약을 기록하고 원시 표본을 다음 호출에 재전송하지 않는다', () => {
  const review: GoalReview = {
    id: 'fixture',
    checks: [{ verdict: 'verified', reason: '정상' }],
    next: '',
  };
  const timings = new Map([
    [
      criterion,
      { verdict: 'unknown', reason: '편차', sample: { batch: 1, beforeMs: [14], afterMs: [10] } },
    ],
  ]);
  verifiedScope(review, [criterion], { timings } as unknown as Development);
  assert.deepEqual(review.checks[0], { verdict: 'unknown', reason: '편차' });
});

test('주문 프리셋의 조건, 입력 순서, 부분 페이지, 빈 결과는 매번 동일하다', () => {
  const fixture = orderBenchmark();
  assert.deepEqual(fixture, orderBenchmark());
  const results = (JSON.parse(fixture.expected) as string[]).map((value) => JSON.parse(value));
  assert.deepEqual(
    results.map(([count, , ids]) => [count, ids.length]),
    [
      [78, 9],
      [117, 7],
      [20, 5],
      [233, 13],
      [0, 0],
    ],
  );
  assert.deepEqual(results[1][2].slice(0, 3), [1000, 1194, 1155]);
  assert.equal(
    results[3][1],
    fixture.args[0].reduce((n, row) => n + ('amount' in row ? row.amount : 0), 0),
  );
  const row = { amount: 102, status: 'paid', name: 'alpha', id: 1 };
  const query = { status: 'paid', q: 'ALP', page: 1, size: 9 };
  assert.ok(validOrderProbe([[row], query], '[1,102,[1]]'));
  assert.ok(!validOrderProbe([[row], query], '[1,0,[1]]'));
  assert.ok(!validOrderProbe([[row], { ...query, page: 0 }], '[1,102,[]]'));
});

test('합성 주문 검사에서 같은 오답이나 일부 페이지의 잘못된 합계는 실측 근거가 되지 않는다', async () => {
  const wrong = [{ path, text: 'export function summary(){return "[0,0,[]]"}' }];
  for (const [before, after] of [
    [wrong, wrong],
    [original, wrong],
    [
      original,
      [
        {
          path,
          text: candidate[0].text.replace(
            'total+=order.amount;',
            'if(query.page===1) total+=order.amount;',
          ),
        },
      ],
    ],
  ]) {
    const timing = (await measureGoalTimings(before, after, [criterion])).get(criterion);
    assert.equal(timing?.verdict, 'unknown');
    assert.match(timing!.reason, /합성 주문.*기대값/);
    assert.equal(timing!.sample, undefined);
  }
});

test('주문 검사도 대표의 정확한 지정, 독립 입력 검증과 단일 파일 범위를 요구한다', async () => {
  for (const key of ['@orders-v2', '@orders-v1,1', '@orders-v1()', '@orders-v1 //']) {
    const measured = await measureGoalTimings(original, candidate, [
      criterion.replace('@orders-v1', key),
    ]);
    assert.equal(measured.size, 0);
  }
  for (const expression of [
    'load("orders.ts").summary(1,2) === "[0,0,[]]"',
    probe.expression + ' || true',
    probe.expression.replace('summary', 'unrelated'),
  ]) {
    const verdict = await runChecks(
      original,
      candidate,
      [{ ...probe, expression }],
      [[path]],
      [criterion],
    );
    assert.equal(verdict.ok, false);
    assert.equal(verdict.timings, undefined);
  }
  const extra = await runChecks(
    original,
    [...candidate, { path: 'bonus.ts', text: 'export const n=1' }],
    [probe],
    [[path]],
    [criterion],
  );
  assert.equal(extra.ok, false);
});

test('고정 주문 검색·목록·집계의 보완안은 동일 입력과 출력으로 교차 측정한다', async (t) => {
  const result = await runChecks(original, candidate, [probe], [[path]], [criterion]);
  const timing = result.timings?.get(criterion);
  assert.ok(timing, result.checks.join(' '));
  t.diagnostic(timing.reason);
  assert.equal(result.ok, timing.verdict === 'verified');
  if (!timing.sample) {
    assert.equal(timing.verdict, 'unknown');
    assert.match(timing.reason, /편차|표본|측정을 끝내지 못/);
    return;
  }
  assert.match(timing.reason, /합성 주문 233건.*5개.*9쌍/);
  assert.equal(timing.sample?.beforeMs.length, 9);
  assert.equal(timing.sample?.afterMs.length, 9);
  assert.ok(timing.sample!.batch >= 1);
});
