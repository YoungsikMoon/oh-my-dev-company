import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createOffice } from '../apps/server/server.ts';
import type { OwnerPage } from '../packages/contracts/owner.ts';

test('대표실은 보안 세션에서만 열리고 조회해도 실제 검토·읽음·승인 상태가 바뀌지 않는다', async (t) => {
  const { app, store } = createOffice({ database: ':memory:', demo: true, interval: 0 });
  t.after(() => app.close());
  const base = (await app.listen({ host: '127.0.0.1', port: 0 })) + '/api/v1';
  const headers = { 'X-Office-Client': 'board' };
  assert.equal((await fetch(base + '/owner', { headers })).status, 401);
  const cookie = (await fetch(base + '/session', { headers })).headers
    .get('set-cookie')!
    .split(';')[0];
  const read = (query = '') => fetch(base + '/owner' + query, { headers: { ...headers, cookie } });
  assert.equal((await fetch(base + '/owner/quality', { headers })).status, 401);
  const before = store.detail('b26');
  assert.equal((await read('/quality')).status, 200);
  assert.equal((await read('/quality?projectId=unknown')).status, 404);
  const result = await read('?section=decisions&limit=10');
  assert.equal(result.status, 200);
  const page = (await result.json()) as OwnerPage;
  assert(page.items.some((row) => row.id === 'b26' && row.reason === 'review'));
  assert.deepEqual(store.detail('b26'), before);
  for (const bad of [
    '?section=unknown',
    '?limit=101',
    '?offset=-1',
    '?path=x',
    '?section=progress&section=decisions',
  ])
    assert.equal((await read(bad)).status, 422);
  assert.equal((await read('?projectId=absent')).status, 404);
});

test('대표실은 미해결인 최신 회차를 한 번만 분류하고 오래 멈춘 작업과 실제 사용량을 구분한다', async (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'owner-report-'));
  const database = join(temp.path, 'db.sqlite');
  const { app, store } = createOffice({ database, demo: true, seed: false, interval: 0 });
  const db = new DatabaseSync(database);
  t.after(async () => {
    db.close();
    await app.close();
    temp.remove();
  });
  const a = 'p-demo',
    b = 'p-attendance',
    archived = 'p-tools';
  const now = new Date().toISOString(),
    old = new Date(Date.now() - 65 * 60000).toISOString();
  function add(id: string, projectId = a, status = 'succeeded', mode = 'analysis', date = now) {
    const board = store.projects().find((p) => p.id === projectId)!.boards[0];
    db.prepare(
      "INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt) VALUES(?,?,?,?,'private instruction',?,?,?)",
    ).run(id, projectId, board.id, id, mode, date, now);
    const settings = JSON.stringify({
      live: {},
      members: [
        { name: '다른 직원', role: 'dev', projectId: 'other' },
        { name: '개발 담당', role: 'dev', projectId },
        { name: '검토 담당', role: 'qa', projectId },
      ],
    });
    db.prepare(
      "INSERT INTO runs(id,postId,round,instruction,mode,status,plan,createdAt,closedAt,settings) VALUES(?,?,1,'private terms',?,?,?,?,?,?)",
    ).run(
      id,
      id,
      mode,
      status,
      mode === 'development' ? JSON.stringify({ delivery: { hidden: 'private plan' } }) : null,
      date,
      ['running', 'reconciling'].includes(status) ? null : now,
      settings,
    );
    if (status === 'succeeded')
      db.prepare(
        "INSERT INTO comments(id,postId,runId,kind,body,createdAt) VALUES(?,?,?,'report','private report',?)",
      ).run(id, id, id, now);
  }
  const event = (runId: string, seq: number, kind: string, value: object, at = now) =>
    db
      .prepare(
        "INSERT INTO events(postId,runId,seq,kind,createdAt,payload,evidence) VALUES(?,?,?,?,?,?,'private evidence')",
      )
      .run(runId, runId, seq, kind, at, JSON.stringify(value));
  const github = (id: string, projectId: string, state: string, at = now) =>
    db
      .prepare('INSERT INTO github_runs VALUES(?,?,?,1,?)')
      .run(id, projectId, state, JSON.stringify({ updatedAt: at, report: 'private raw log' }));
  add('idle', a, 'running', 'analysis', old);
  add('review');
  event('review', 1, 'attempt.started', { attempt: { node: 'Q', id: 'qa', role: 'qa' } });
  event('review', 2, 'attempt.finished', { finish: 'qa', changes: { Q: 'passed' } });
  event('review', 3, 'tool.observed', { execution: { node: 'Q', tokens: 99 } });
  add('approval', a, 'succeeded', 'development');
  add('worker', a, 'running');
  event('worker', 1, 'attempt.started', { attempt: { node: 'D', id: 'd1', role: 'dev' } });
  event('worker', 2, 'context.sent', { execution: { node: 'D', confirmed: true, tokens: 15 } });
  event('worker', 3, 'tool.observed', {
    execution: { node: 'D', tokens: 30, toolCalls: [{ tokens: 5 }, {}] },
  });
  const quality = store.ownerQuality(a);
  assert.doesNotMatch(JSON.stringify(quality), /private|다른 직원/);
  const metric = quality.find((row: { post: string }) => row.post === 'worker');
  assert.equal(metric.staff[0].name, '개발 담당');
  assert.equal(metric.staff[0].tokens, 30);
  assert.deepEqual(metric.staff[0].tools, [5, null]);
  assert.equal(
    quality.find((row: { post: string }) => row.post === 'review').staff[0].tokens,
    null,
  );
  assert.deepEqual(store.ownerQuality(b), []);
  add('confirm', a, 'reconciling');
  add('ci', a);
  github('ci', a, 'failed');
  add('slow', b);
  github('slow', b, 'checking', old);
  add('done', b);
  db.prepare('INSERT INTO task_completion VALUES(?,?,1)').run('done', now);
  add('repair', a, 'failed');
  db.prepare(
    "INSERT INTO task_goals VALUES('g','repair','private objective','[\"criterion\"]',1,3,'active',?)",
  ).run(now);
  db.exec("INSERT INTO goal_control VALUES('g',1,1)");
  db.prepare("INSERT INTO goal_steps(goalId,runId,step,createdAt) VALUES('g','repair',?,?)").run(
    JSON.stringify({ attempt: 1, node: 'Q', outcome: 'limit', reason: 'private reason' }),
    now,
  );
  add('archived', archived);
  db.prepare('UPDATE projects SET archived=1 WHERE id=?').run(archived);
  const summary = store.owner({});
  assert.equal(summary.total, 8);
  assert.deepEqual(summary.counts, {
    overview: 8,
    decisions: 7,
    progress: 1,
    completed: 1,
    projects: 2,
  });
  assert.doesNotMatch(JSON.stringify(summary), /private|다른 직원|archived/);
  const states = Object.fromEntries(summary.items.map((row) => [row.id, row.reason]));
  assert.deepEqual(states, {
    idle: 'stalled',
    slow: 'slowCi',
    review: 'review',
    approval: 'approve',
    worker: 'active',
    confirm: 'reconcile',
    ci: 'ciFailure',
    repair: 'repairStopped',
  });
  assert.equal(summary.items.find((r) => r.id === 'review')?.qaPassed, 1);
  assert.equal(summary.items.find((r) => r.id === 'approval')?.qaPassed, 0);
  const worker = summary.items.find((r) => r.id === 'worker')!;
  assert.deepEqual(worker.staff, ['개발 담당']);
  assert.equal(worker.tokens, 35);
  assert.equal(worker.calls, 3);
  assert.equal(worker.known, 2);
  assert.equal(summary.items.find((r) => r.id === 'review')?.tokens, null);
  assert.equal(store.owner({ section: 'decisions', projectId: b }).total, 1);
  assert.equal(store.owner({ section: 'completed' }).items[0].id, 'done');
  const page = store.owner({ section: 'projects', limit: 1, offset: 1 });
  assert.equal(page.total, 2);
  assert.equal(page.projects.length, 1);
  assert.equal(page.items.length, 0);
  assert.equal(store.owner({ section: 'decisions', offset: 4, limit: 2 }).items.length, 2);
  db.exec(
    "UPDATE github_runs SET state='succeeded' WHERE runId='ci';UPDATE task_goals SET state='ended' WHERE id='g';",
  );
  db.prepare(
    "INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt) VALUES('r2','review',2,'private','analysis','running',?)",
  ).run(now);
  db.prepare("UPDATE github_runs SET data=? WHERE runId='slow'").run(
    JSON.stringify({ startedAt: old, updatedAt: now }),
  );
  assert.equal(store.owner({ projectId: b }).items[0].reason, 'slowCi');
  db.exec("UPDATE github_runs SET state='pushing' WHERE runId='slow'");
  assert.equal(store.owner({ projectId: b }).items[0].reason, 'slowPush');
  db.exec("UPDATE github_runs SET state='cancelled' WHERE runId='slow'");
  assert.equal(store.owner({ projectId: b }).items[0].reason, 'ciCancelled');
  const next = store.owner({ section: 'decisions' });
  assert(!next.items.some((row) => row.id === 'repair' || row.id === 'review'));
  assert.equal(next.items.find((r) => r.id === 'ci')?.reason, 'review');
});

test('대표실은 각 결정의 검토 탭을 구분하고 부분 사용량과 미확인을 0으로 표시하지 않는다', async () => {
  const { ownerActions, usageLabel } = await import('../apps/web/src/ownerModel.ts');
  for (const key of [
    'ciFailure',
    'ciCancelled',
    'remoteUnknown',
    'push',
    'approve',
    'slowCi',
    'slowPush',
  ] as const)
    assert.equal(ownerActions[key].tab, 'changes');
  for (const key of ['stalled', 'repairStopped', 'reconcile', 'active'] as const)
    assert.equal(ownerActions[key].tab, 'flow');
  assert.equal(ownerActions.review.tab, 'report');
  assert.match(usageLabel({ actual: 1, calls: 2, known: 1, tokens: 0 }), /0 토큰.*일부/);
  assert.match(usageLabel({ actual: 1, calls: 1, known: 0, tokens: null }), /미확인/);
  assert.match(usageLabel({ actual: 0, calls: 0, known: 0, tokens: null }), /모의/);
});
