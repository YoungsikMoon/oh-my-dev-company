import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../apps/server/store.ts';
import { goalInstruction, goalRemaining } from '../packages/contracts/goal.ts';

const target = { objective: '주문 표시', criteria: ['취소 제외', '빈 목록'], budget: 2 };
const task = {
  projectId: 'p-demo',
  title: '검색',
  mode: 'analysis' as const,
  instruction: '취소 제외',
};
test('첫 지시와 목표를 한 번에 등록하고 목표 변경은 확인을 받되 예산을 초기화하지 않는다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'goal-control-'));
  const file = join(dir.path, 'office.sqlite');
  const store = new Store(file);
  t.after(() => {
    store.close();
    dir.remove();
  });
  const boardId = store.projects().find((p) => p.id === task.projectId)!.boards[0].id;
  const input = { ...task, boardId, goal: target };
  const original = store.list({}).total;
  assert.throws(() => store.create('bad1', { ...input, goal: { ...target, automatic: true } }), {
    statusCode: 422,
  });
  assert.throws(() => store.create('bad2', { ...input, goal: { ...target, criteria: [] } }), {
    statusCode: 422,
  });
  assert.equal(store.list({}).total, original);
  const result = store.create('new', input);
  assert.deepEqual(store.create('new', input), result);
  assert.throws(() => store.create('new', { ...input, goal: { ...target, budget: 1 } }), {
    statusCode: 409,
  });
  const read = () => store.detail(result.postId!);
  const end = () => {
    let n = 0;
    while (store.tick()) assert(++n < 200);
  };
  end();
  const goal = read().goal!;
  assert.deepEqual(goal.criteria, target.criteria);
  assert.equal(goalRemaining(goal, read().round), 2);
  const post = read();
  store.followUp('next', post.id, {
    reportId: post.comments.at(-1)!.id,
    expectedRound: post.round,
    expectedVersion: post.version,
    instruction: goalInstruction(goal),
    mode: 'analysis',
  });
  end();
  const now = read(),
    cmd = {
      action: 'update',
      runId: now.runId,
      goalId: goal.id,
      expectedVersion: now.version,
      ...target,
    };
  assert.throws(() => store.goal('no', now.id, { ...cmd, criteria: ['다른 목표'] }), {
    statusCode: 409,
  });
  assert.throws(() => store.goal('bad', now.id, { ...cmd, budget: 6 }), { statusCode: 422 });
  store.goal('adjust', now.id, { ...cmd, budget: 3 });
  assert.equal(goalRemaining(read().goal!, read().round), 2);
  assert.equal(read().goal!.id, goal.id);
  store.goal('change', now.id, {
    ...cmd,
    criteria: ['새 조건'],
    confirmChange: true,
    expectedVersion: read().version,
  });
  assert.notEqual(read().goal!.id, goal.id);
  assert.equal(goalRemaining(read().goal!, read().round), 1);
  assert.equal(read().round, 2);
  assert.equal(read().comments.length, now.comments.length);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(
      db.prepare("SELECT count(*) n FROM task_goals WHERE postId=? AND state='ended'").get(post.id)
        ?.n,
      1,
    );
    assert.equal(db.prepare('SELECT count(*) n FROM goal_dispatch').get()?.n, 0);
  } finally {
    db.close();
  }
});
