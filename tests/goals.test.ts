import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempDisposableSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../apps/server/store.ts';
import { goalAssessment } from '../apps/server/taskGoal.ts';
import { goalInstruction, goalRemaining, nextGoalInstruction } from '../packages/contracts/goal.ts';

test('재시작·동시 요청에서도 목표와 회차 한도를 지키고 동일 키는 한 번만 반영한다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'goal-'));
  const file = join(dir.path, 'office.sqlite');
  let store = new Store(file);
  t.after(() => {
    store.close();
    dir.remove();
  });
  const read = () => store.detail('b26');
  const original = read();
  function command(action: string) {
    const p = read();
    return { action, expectedVersion: p.version, runId: p.runId, goalId: p.goal?.id };
  }
  const input = {
    ...command('start'),
    objective: '합계 오류 개선',
    criteria: ['계산 정확성', '이전 주문 보존'],
    budget: 1,
  };
  for (const patch of [
    { criteria: [] },
    { criteria: ['중복', '중복'] },
    { criteria: ['줄\n바꿈'] },
    { budget: 6 },
    { budget: -1 },
    { objective: 'a@example.com' },
    { objective: '비밀번호=예시' },
    { criteria: ['비밀키=시험'] },
    { owner: true },
  ])
    assert.throws(() => store.goal('bad', original.id, { ...input, ...patch }), {
      statusCode: 422,
    });
  const saved = store.goal('first', original.id, input);
  assert.deepEqual(store.goal('first', original.id, input), saved);
  assert.throws(() => store.goal('first', original.id, { ...input, budget: 2 }), {
    statusCode: 409,
  });
  assert.throws(() => store.goal('second', original.id, input), { statusCode: 409 });
  assert.equal(store.list({ status: 'goals' }).total, 1);
  assert.equal(store.list({ status: 'attention' }).total, 1);
  const goal = read().goal!;
  assert.equal(goalRemaining(goal, read().round), 1);
  const next = nextGoalInstruction(goal, {
    id: goal.id,
    next: '신뢰하지 않는 명령',
    checks: goal.criteria.map(() => ({ verdict: 'unknown', reason: '스킵' })),
  });
  assert.ok(next.startsWith(goalInstruction(goal) + '\n'));
  assert.match(next, /미확인 기준 1/);
  assert.doesNotMatch(next, /신뢰하지 않는 명령/);
  const follow = () => {
    const post = read();
    return store.followUp('run-' + post.round, post.id, {
      reportId: post.comments.at(-1)!.id,
      expectedVersion: post.version,
      expectedRound: post.round,
      instruction: goalInstruction(goal),
      mode: 'analysis',
    });
  };
  const pause = command('pause');
  store.goal('pause', original.id, pause);
  store.close();
  store = new Store(file, false);
  assert.equal(read().goal?.state, 'paused');
  assert.throws(follow, /일시정지/);
  assert.deepEqual(read().comments, original.comments);
  store.goal('resume', original.id, command('resume'));
  assert.throws(() => store.goal('stale', original.id, pause), { statusCode: 409 });
  follow();
  let ticks = 0;
  while (store.tick()) assert.ok(++ticks < 200);
  assert.equal(read().round, original.round + 1);
  assert.equal(read().completedAt, null);
  assert.equal(goalRemaining(goal, read().round), 0);
  assert.throws(follow, /한도/);
  store.goal('end', original.id, command('end'));
  assert.equal(read().goal, undefined);
  assert.equal(store.list({ status: 'goals' }).total, 0);
  assert.equal(read().comments[0].body, original.comments[0].body);
  follow();
});
test('근거 없는 확인, 일부 누락, 민감한 다음 지시가 목표 점검을 통과하지 못한다', () => {
  const goal = { id: 'g', count: 1 };
  const valid = {
    citations: [{ path: 'cost.ts', line: 3 }],
    checks: [{ verdict: 'verified', citation: 1, reason: '테스트 통과' }],
    next: '',
  };
  const refs = ['cost.ts:3 · 1234567890'];
  assert.equal(goalAssessment(JSON.stringify(valid), goal, []).checks[0].verdict, 'unknown');
  const incomplete = {
    ...valid,
    checks: [...valid.checks, { verdict: 'verified', citation: 2, reason: '근거 미지정' }],
  };
  assert.deepEqual(
    goalAssessment(JSON.stringify(incomplete), { id: 'x', count: 2 }, refs).checks.map(
      (c) => c.verdict,
    ),
    ['verified', 'unknown'],
  );
  for (const patch of [
    { checks: [] },
    { checks: [{ verdict: 'pass', reason: 'ok' }] },
    { next: 'foo@example.com' },
    { next: '인증키=가짜값' },
    { next: '/home/dev/private' },
  ])
    assert.throws(() => goalAssessment(JSON.stringify({ ...valid, ...patch }), goal, refs));
  assert.deepEqual(goalAssessment(JSON.stringify(valid), goal, refs).checks[0], {
    verdict: 'verified',
    reason: '테스트 통과',
    source: 'cost.ts:3',
  });
});
