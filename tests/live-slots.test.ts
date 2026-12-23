import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Store } from '../apps/server/store.ts';
import { CodexQuota } from '../apps/server/codexCapacity.ts';
import type { Runner } from '../apps/server/team.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { LiveSlots, localCapacity, pressure } from '../apps/server/liveSlots.ts';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, wait };
}

function fixture(t: TestContext, max = 1) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'office-slots-'));
  const dbPath = join(temp.path, 'runs.sqlite');
  const db = new DatabaseSync(dbPath);
  const observer = new DatabaseSync(dbPath);
  t.after(() => {
    observer.close();
    db.close();
    temp.remove();
  });
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE runs(id TEXT PRIMARY KEY, plan TEXT, settings TEXT, status TEXT, closedAt TEXT);`);
  let limit = max;
  function queue(connection: DatabaseSync) {
    return new LiveSlots(
      connection,
      (work) => {
        connection.exec('BEGIN IMMEDIATE');
        try {
          const value = work();
          connection.exec('COMMIT');
          return value;
        } finally {
          if (connection.isTransaction) connection.exec('ROLLBACK');
        }
      },
      () => limit,
    );
  }
  const local = queue(db),
    other = queue(observer);
  function reserve(id: string, turns = 12, auto = true) {
    db.prepare("INSERT INTO runs VALUES(?,?,?,'running',NULL)").run(
      id,
      JSON.stringify({ owner: id, ...(auto && { seats: 1 }) }),
      JSON.stringify({ live: { turns, ...(auto && { auto }) } }),
    );
  }
  async function team(id: string, pool = local, abort = new AbortController()) {
    reserve(id);
    const slot = pool.forRound(id, id, abort.signal);
    await slot(async () =>
      assert.equal(pressure(observer).rows.find((r) => r.id === id)?.seats, 1),
    );
    return slot;
  }
  return {
    db,
    observer,
    reserve,
    team,
    local,
    other,
    cap: (n: number) => {
      limit = n;
    },
  };
}

test('CPU·여유 메모리와 확인된 Codex 한도 중 더 작은 값을 사용한다', () => {
  const gib = 1024 ** 3;
  assert.equal(localCapacity(undefined, 8, 8 * gib, 32 * gib), 7);
  assert.equal(localCapacity(undefined, 16, 4 * gib, 32 * gib), 4);
  assert.equal(localCapacity(undefined, 1, 64, 32 * gib), 1);
  assert.equal(localCapacity(1, 8, 8 * gib, 32 * gib), 1);
  assert.equal(localCapacity(0, 8, 8 * gib, 32 * gib), 0);
});

test('계획 자리 반납 뒤 1자리에서도 여러 직원이 순서대로 완료하고 상한 증가 시 3명이 동시에 실행된다', async (t) => {
  const { db, team, cap } = fixture(t);
  const run = await team('A');
  assert.equal(pressure(db).used, 0);
  let active = 0,
    peak = 0;
  const sequence: number[] = [];
  const stage = async (i: number) => {
    active++;
    peak = Math.max(active, peak);
    sequence.push(i);
    await Promise.resolve();
    active--;
  };
  await Promise.all(Array.from({ length: 7 }, (_, i) => run(() => stage(i))));
  assert.deepEqual(sequence, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(peak, 1);
  cap(3);
  const releases = [gate(), gate(), gate()];
  const jobs = releases.map((g) => run(() => g.wait));
  assert.equal(pressure(db).used, 3);
  cap(1);
  let started = false;
  const next = run(async () => {
    started = true;
  });
  releases[0].release();
  releases[1].release();
  await Promise.all(jobs.slice(0, 2));
  assert.equal(started, false);
  releases[2].release();
  await Promise.all([...jobs, next]);
  assert.equal(started, true);
  assert.equal(pressure(db).used, 0);
});

test('별도 DB 연결이 동시에 기다리면 대기 순서보다 점유 자리가 적은 업무를 우선한다', async (t) => {
  const { db, observer, team, local, other } = fixture(t, 2);
  const a = await team('a');
  const b = await team('b', other);
  const gateA = gate(),
    gateB = gate();
  const holdA = a(() => gateA.wait);
  const holdB = a(() => gateB.wait);
  const order: string[] = [];
  const pendingA = a(async () => {
    order.push('A');
  });
  const pendingB = b(async () => {
    order.push('B');
  });
  assert.equal(pressure(observer).used, 2);
  gateA.release();
  await holdA;
  other.wake();
  await pendingB;
  assert.deepEqual(order, ['B']);
  local.wake();
  await pendingA;
  assert.deepEqual(order, ['B', 'A']);
  gateB.release();
  await holdB;
  assert.equal(pressure(db).used, 0);
});

test('취소하면 대기 호출이 실행되지 않고 실제 호출이 멈춘 뒤에만 점유를 해제한다', async (t) => {
  const { db, team, local } = fixture(t);
  const abort = new AbortController();
  const run = await team('cancel', local, abort);
  const current = gate();
  const held = run(() => current.wait);
  const waiting = run(async () => assert.fail('대기 중 실행'));
  db.exec("UPDATE runs SET status='cancelling'");
  abort.abort();
  await assert.rejects(waiting, /중단/);
  assert.equal(pressure(db).used, 1);
  current.release();
  await held;
  assert.equal(pressure(db).used, 0);
});

test('실행 중 한도 소진 시 대기 중인 직원이 다음 호출을 전송하지 않는다', async (t) => {
  const { team, local, cap } = fixture(t);
  const run = await team('budget');
  const current = gate();
  const held = run(() => current.wait);
  const waiting = run(async () => assert.fail('한도 초과'));
  cap(0);
  local.wake();
  await assert.rejects(waiting, /한도/);
  current.release();
  await held;
});

test('결과 미상은 같은 업무의 대기 직원을 깨워 중단하고 재접속해도 실행 자리와 기존 업무 점유를 보존한다', async (t) => {
  const { db, observer, team, reserve } = fixture(t);
  const run = await team('unknown');
  let called = false;
  const outcomes = await Promise.allSettled([
    run(async () => {
      throw Object.assign(Error('연결 해제'), { unknown: true });
    }),
    run(async () => {
      called = true;
    }),
  ]);
  assert.deepEqual(
    outcomes.map((r) => r.status),
    ['rejected', 'rejected'],
  );
  assert.equal(called, false);
  assert.equal(pressure(observer).rows[0].unknown, 1);
  db.exec("UPDATE runs SET status='reconciling'");
  reserve('single', 5, false);
  reserve('pair', 6, false);
  reserve('auto', 6, true);
  assert.equal(pressure(observer).used, 5);
  db.exec("UPDATE runs SET closedAt='closed' WHERE status='running'");
  assert.equal(pressure(observer).used, 1);
});

function office(t: TestContext, budget?: number) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'office-seats-'));
  const path = realpathSync.native(temp.path);
  const file = join(path, 'queue.sqlite');
  const store = new Store(file, false);
  const db = new DatabaseSync(file);
  const quota = new CodexQuota();
  t.after(async () => {
    quota.invalidate();
    await store.live.stop();
    db.close();
    store.close();
    temp.remove();
  });
  const line = 'export const sum = (a,b) => a+b;';
  const projectPath = join(path, 'project');
  mkdirSync(projectPath);
  writeFileSync(join(projectPath, 'sum.ts'), line);
  const { projectId } = store.configure(randomUUID(), 'create', undefined, {
    name: '합성 프로젝트',
    path: projectPath,
    color: '#334455',
    icon: 'box',
    description: '',
    presets: ['general'],
  });
  const boardId = store.projects().find((p) => p.id === projectId)!.boards[0].id;
  db.prepare('INSERT INTO ai_global(id,data) VALUES(1,?)').run(
    JSON.stringify({
      connection: {
        login: 'chatgpt',
        ready: true,
        version: 'synthetic',
        models: [
          {
            id: 'm',
            name: '테스트',
            efforts: ['medium'],
            isDefault: true,
            defaultEffort: 'medium',
          },
        ],
      },
    }),
  );
  db.prepare('INSERT INTO ai_profiles(projectId,data) VALUES(?,?)').run(
    projectId,
    JSON.stringify({
      members: {},
      project: {
        enabled: true,
        instructions: '',
        allow: [],
        sources: ['sum.ts'],
        models: [],
        turnBudget: budget,
      },
    }),
  );
  function create(turns: number, auto = true) {
    return store.create(randomUUID(), {
      projectId,
      boardId,
      mode: 'analysis',
      title: '합계 분석',
      instruction: '합계를 검토하세요.',
      live: { turns, version: 1, ...(auto && { auto: true as const }) },
    });
  }
  const cap = (usedPercent: number) => quota.read({}, { rateLimits: { primary: { usedPercent } } });
  const calls: string[] = [];
  const run: Runner = async (req) => {
    const lead = 'assignments' in (req.schema.properties as object);
    calls.push(req.prompt);
    req.onEvent({ kind: 'thread', id: 't' + calls.length });
    req.onEvent({ kind: 'turn', id: 'c' + calls.length });
    await Promise.resolve();
    return {
      model: req.model,
      effort: req.effort,
      tokens: 1,
      text: JSON.stringify({
        status: 'done',
        role: lead ? 'dev' : '',
        summary: lead ? '각자 합계 검토' : '덧셈 확인',
        citations: lead ? [] : [{ path: 'sum.ts', line: 1, quote: line }],
        ...(lead && {
          assignments: ['dev', 'front', 'security'].map((role) => ({
            role,
            task: role + '의 개별 점검',
            files: [],
            after: [],
          })),
        }),
      }),
    };
  };
  return { store, db, create, cap, run, calls, file };
}

test('실제 업무 접수 시 자동은 프로젝트 예산과 일치해야 하며 기존 방식으로도 상한을 넘지 못한다', (t) => {
  const { store, create } = office(t, 4);
  assert.throws(() => create(5), /실행 한도/);
  assert.throws(() => create(5, false), /실행 한도/);
  assert.throws(() => create(4.5), /실행 한도/);
  for (const job of [create(4), create(3, false)]) {
    assert.equal(store.run(job.runId!).status, 'queued');
    store.cancel(randomUUID(), job.runId!);
  }
});

test('실제 대기열은 한도 고갈 때 보류한 업무를 여유 한 자리에서 순차 분담하고 검토와 보고까지 한 번만 수행한다', async (t) => {
  const { store, create, cap, run, calls, db } = office(t);
  assert.throws(() => create(11), /실행 한도/);
  const { runId, postId } = create(12);
  const done = gate();
  const notify = () => {
    if (['succeeded', 'failed', 'reconciling'].includes(store.run(runId!).status)) done.release();
  };
  cap(100);
  store.live.poll(run, notify);
  assert.equal(store.run(runId!).status, 'queued');
  assert.equal(calls.length, 0);
  cap(95);
  const runOne: Runner = async (req) => {
    assert.equal(pressure(db).used, 1);
    return run(req);
  };
  store.live.poll(runOne, notify);
  await done.wait;
  const report = store.detail(postId).comments;
  assert.equal(store.run(runId!).status, 'succeeded', report[0]?.body);
  assert.equal(report.length, 1);
  assert.equal(calls.length, 5);
  assert.equal(pressure(db).used, 0);
});

test('동시 업무에서 결과가 불명인 직원의 자리만 남기고 다른 접속의 복구·대기열 검사로 중복 실행하지 않는다', async (t) => {
  const { store, create, cap, run, calls, db, file } = office(t);
  cap(95);
  const job = create(12);
  const waiting = create(12);
  const stopped = gate();
  const interrupted: Runner = async (req) => {
    const result = await run(req);
    if (calls.length === 2) throw Object.assign(Error('응답 단절'), { unknown: true });
    return result;
  };
  store.live.poll(interrupted, () => {
    if (store.run(job.runId!).status === 'reconciling') stopped.release();
  });
  await stopped.wait;
  assert.equal(calls.length, 2);
  assert.equal(pressure(db).used, 1);
  const second = new Store(file, false);
  try {
    second.live.recover();
    second.live.poll(interrupted, () => {});
    assert.equal(second.run(waiting.runId!).status, 'queued');
    assert.equal(second.run(job.runId!).status, 'reconciling');
    assert.equal(calls.length, 2);
    assert.equal(second.detail(job.postId).comments.length, 0);
  } finally {
    await second.live.stop();
    second.close();
  }
});
