import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { chargeCall, recordStep, reserveAttempt } from '../apps/server/goalDispatch.ts';
import { Store } from '../apps/server/store.ts';
import type { Ticket } from '../apps/server/team.ts';
import { goalInstruction, goalRemaining } from '../packages/contracts/goal.ts';

const goal = { objective: '검색 조건 유지', criteria: ['태그 유지', '페이지 유지'], budget: 4 };
const agentSchema = readFileSync(
  new URL('../apps/native/src/agent/schema.sql', import.meta.url),
  'utf8',
);

// v0.7.1 used the same v4 tables and manual commands. Materialize two
// rounds and the native agent extension in a disposable DB, then remove only
// v0.8's three additive tables. This fixture also works in a source ZIP.
function legacy(t: TestContext) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'goal-upgrade-'));
  const file = join(dir.path, 'office.sqlite');
  const open = () => {
    const store = new Store(file, false);
    stores.push(store);
    return store;
  };
  const stores: Store[] = [];
  const db = new DatabaseSync(file);
  t.after(() => {
    for (const store of stores) store.close();
    db.close();
    dir.remove();
  });
  const old = open();
  const input = {
    projectId: 'p-demo',
    boardId: old.projects().find((p) => p.id === 'p-demo')!.boards[0].id,
    title: '목록',
    instruction: '현재 상태 확인',
    mode: 'analysis' as const,
  };
  const created = old.create('create', input);
  const other = old.create('keep', { ...input, title: '보존 대상' });
  const finish = () => {
    let count = 0;
    while (old.tick()) assert(++count < 200);
  };
  finish();
  const id = created.postId;
  const state = () => old.detail(id);
  const start = {
    action: 'start',
    expectedVersion: state().version,
    runId: state().runId,
    ...goal,
  };
  old.goal('start', id, start);
  const first = state();
  old.followUp('second', id, {
    expectedVersion: first.version,
    expectedRound: first.round,
    reportId: first.comments.at(-1)!.id,
    instruction: goalInstruction(goal),
    mode: 'analysis',
  });
  finish();
  old.comment('reply', id, '두 번째 검토 의견', state().comments.at(-1)!.id);
  old.goal('pause', id, {
    action: 'pause',
    expectedVersion: state().version,
    runId: state().runId,
    goalId: first.goal!.id,
  });
  const before = state();
  stores.pop()!.close();
  db.exec(agentSchema);
  db.exec("INSERT INTO agent_grants VALUES('p-attendance','read',0)");
  db.exec('DROP TABLE goal_dispatch; DROP TABLE goal_steps; DROP TABLE goal_control;');
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 4);
  const snapshot = () =>
    [
      'projects',
      'members',
      'domains',
      'boards',
      'posts',
      'runs',
      'comments',
      'events',
      'sqlite_sequence',
      'commands',
      'task_goals',
      'agent_settings',
      'agent_grants',
    ].map((table) => db.prepare('SELECT rowid,* FROM ' + table + ' ORDER BY rowid').all());
  return { db, open, snapshot, before, created, input, keep: other.postId };
}

test('v0.7.1 확장 실패 시 전체 롤백 후 다시 열어도 목표·두 회차·댓글·외부 AI 권한을 그대로 보존한다', (t) => {
  const { db, open, snapshot, before, created, input } = legacy(t);
  const original = snapshot();
  // Fail on the last CREATE TABLE, after both earlier tables and indexes.
  db.exec('CREATE INDEX goal_dispatch ON projects(name)');
  assert.throws(open, /goal_dispatch/);
  assert.deepEqual(snapshot(), original);
  assert.deepEqual(
    db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name GLOB 'goal_*'").all(),
    [],
  );
  db.exec('DROP INDEX goal_dispatch');
  for (let i = 0; i < 2; i++) {
    const store = open();
    store.live.recover();
    assert.deepEqual(store.create('create', input), created);
    const task = store.detail(before.id);
    assert.deepEqual(task, before);
    assert.equal(task.round, 2);
    assert.equal(task.goal?.state, 'paused');
    assert.equal(task.goal?.automatic, false);
    assert.equal(goalRemaining(task.goal!, task.round), 3);
    assert.equal(db.prepare('SELECT keyHash FROM agent_settings').get()?.keyHash, '');
    assert.equal(
      db.prepare("SELECT 1 FROM agent_grants WHERE projectId='p-demo'").get(),
      undefined,
    );
    assert.equal(store.tick(), false);
    assert.deepEqual(snapshot(), original);
    for (const table of ['goal_control', 'goal_steps', 'goal_dispatch'])
      assert.equal(db.prepare('SELECT 1 FROM ' + table).get(), undefined);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  }
});

for (const stalePid of [false, true])
  test(
    stalePid
      ? '이전 실행기 PID가 재사용돼도 기한이 만료되면 재전송 없이 대조를 요청한다'
      : '이전 목표에서 보완 중 중단되면 예약과 사용량을 유지하고 재시작마다 재전송하지 않는다',
    (t) => {
      const { db, open, before } = legacy(t);
      const store = open();
      const current = before.goal!;
      const id = before.id;
      store.goal('resume', id, {
        action: 'resume',
        expectedVersion: before.version,
        goalId: current.id,
        runId: before.runId,
      });
      store.goal('allow', id, {
        action: 'update',
        expectedVersion: store.detail(id).version,
        goalId: current.id,
        runId: before.runId,
        ...goal,
        automatic: true,
      });
      const worker = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { windowsHide: true });
      assert.equal(worker.status, 0);
      const settings = JSON.parse(
        String(db.prepare('SELECT settings FROM runs WHERE id=?').get(before.runId)!.settings),
      );
      const ticket: Ticket = {
        id: 'interrupted',
        postId: id,
        projectId: before.projectId,
        title: before.title,
        instruction: goalInstruction(goal),
        round: 3,
        mode: 'analysis',
        settings: {
          ...settings,
          goal: { ...goal, id: current.id, count: 2, automatic: true, remaining: 2 },
          live: { auto: true, version: 1, stamp: 'fixture', turns: 6 },
        },
      };
      db.prepare(
        "INSERT INTO runs(id,postId,round,instruction,mode,status,plan,createdAt,settings) VALUES(?,?,3,?,'analysis','running',?,?,?)",
      ).run(
        ticket.id,
        id,
        ticket.instruction,
        JSON.stringify({ owner: 'worker', pid: stalePid ? process.pid : worker.pid, seats: 1 }),
        new Date().toISOString(),
        JSON.stringify(ticket.settings),
      );
      db.prepare('INSERT INTO goal_dispatch(runId,goalId,startedAt) VALUES(?,?,?)').run(
        ticket.id,
        current.id,
        Date.now(),
      );
      db.exec('BEGIN IMMEDIATE');
      for (let i = 0; i < 3; i++) chargeCall(db, ticket);
      recordStep(db, ticket, {
        node: 'Q',
        attempt: 0,
        outcome: 'missing',
        reason: '페이지 초기화',
        calls: 3,
      });
      reserveAttempt(db, ticket, 1);
      chargeCall(db, ticket);
      db.exec('COMMIT');
      const dispatch = () =>
        db.prepare('SELECT calls,used FROM goal_dispatch WHERE runId=?').get(ticket.id);
      assert.deepEqual({ ...dispatch() }, { calls: 4, used: 1 });
      let calls = 0;
      for (let i = 0; i < 2; i++) {
        const restored = open();
        restored.live.recover();
        if (stalePid && !i) {
          assert.equal(restored.detail(id).status, 'running');
          db.prepare('UPDATE goal_dispatch SET startedAt=? WHERE runId=?').run(
            Date.now() - 31 * 60000,
            ticket.id,
          );
        }
        restored.live.poll(
          async () => {
            calls++;
            return { text: '' };
          },
          () => {},
        );
        const task = restored.detail(id);
        assert.equal(task.status, 'reconciling');
        assert.equal(task.round, 3);
        assert.equal(task.goal!.autoUsed, 1);
        assert.equal(goalRemaining(task.goal!, task.round), 1);
        assert.equal(task.goal!.attempts?.[0].reason, '페이지 초기화');
        assert.deepEqual(task.comments, before.comments);
        assert.deepEqual(
          restored.run(ticket.id).events.map((e) => e.kind),
          ['execution.unknown'],
        );
        assert.throws(() => chargeCall(db, ticket), { statusCode: 409 });
        assert.deepEqual({ ...dispatch() }, { calls: 4, used: 1 });
        assert.equal(calls, 0);
      }
    },
  );

test('업그레이드 후 개별 업무 삭제는 목표 이력과 예약까지 정리하고 다른 업무·권한을 보존한다', (t) => {
  const { db, open, before, keep } = legacy(t);
  const store = open();
  const other = store.detail(keep);
  const id = before.goal!.id;
  db.prepare('INSERT INTO goal_control(goalId,autoUsed) VALUES(?,1)').run(id);
  db.prepare(
    'INSERT INTO goal_dispatch(runId,goalId,startedAt,calls,used,revoked) VALUES(?,?,?,4,1,1)',
  ).run(before.runId, id, Date.now());
  db.prepare('INSERT INTO goal_steps(goalId,runId,step,createdAt) VALUES(?,?,?,?)').run(
    id,
    before.runId,
    JSON.stringify({ attempt: 1, node: 'P2', outcome: 'decision', calls: 4, reason: '검토 대기' }),
    new Date().toISOString(),
  );
  const request = {
    expectedVersion: before.version,
    expectedRound: before.round,
    confirmNumber: before.number,
    expectedLastCommentId: before.comments.at(-1)!.id,
  };
  const remove = () => store.deletePost('remove', before.id, request);
  const tables = ['task_goals', 'goal_control', 'goal_dispatch', 'goal_steps'];
  const counts = () =>
    tables.map((table) => db.prepare('SELECT count(*) n FROM ' + table).get()?.n);
  db.exec(
    "CREATE TRIGGER stop_delete BEFORE DELETE ON posts BEGIN SELECT RAISE(ABORT,'failure'); END;",
  );
  assert.throws(remove, /failure/);
  assert.deepEqual(counts(), [1, 1, 1, 1]);
  db.exec('DROP TRIGGER stop_delete');
  assert.deepEqual(remove(), remove());
  assert.deepEqual(counts(), [0, 0, 0, 0]);
  assert.deepEqual(store.detail(keep), other);
  assert.equal(db.prepare('SELECT access FROM agent_grants').get()?.access, 'read');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
