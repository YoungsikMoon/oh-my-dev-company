import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { Store } from '../apps/server/store.ts';

const input = {
  projectId: 'p-demo',
  title: '주문 검색',
  instruction: '검색 조건을 유지해 주세요.',
  mode: 'development',
} as const;

function fixture(t: TestContext) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'ai-office-store-'));
  const path = join(dir.path, 'test.sqlite');
  const connections: (Store | DatabaseSync)[] = [];
  function track<T extends Store | DatabaseSync>(connection: T): T {
    connections.push(connection);
    return connection;
  }
  function disconnect() {
    for (const connection of connections.splice(0)) connection.close();
  }
  t.after(() => {
    disconnect();
    dir.remove();
  });
  return {
    open: () => track(new Store(path, false)),
    inspect: () => track(new DatabaseSync(path)),
    disconnect,
  };
}

test('보관한 프로젝트의 모든 회차와 하위 기록을 원자적으로 삭제하고 재시도와 다른 프로젝트를 보호한다', (t) => {
  const db = fixture(t);
  const store = db.open();
  const sql = db.inspect();
  const { postId, runId } = store.create('create', input);
  const other = store.create('other', { ...input, projectId: 'p-tools' });
  const note = store.comment('note', postId, '별도 확인');
  store.comment('reply', postId, '답글', note.commentId);
  const project = store.projects().find((p) => p.id === input.projectId)!;
  const { id, name, color, icon, description, version } = project;
  const confirmation = { version, confirmName: name };
  // Simulate an inconsistent old archive that still has an open run.
  sql.prepare('UPDATE projects SET archived=1 WHERE id=?').run(id);
  assert.throws(() => store.configure('delete', 'delete', id, confirmation), { statusCode: 409 });
  sql.prepare('UPDATE projects SET archived=0 WHERE id=?').run(id);
  store.cancel('stop', runId!);
  const report = store.detail(postId).comments.find((c) => c.kind === 'report')!;
  const next = store.followUp('again', postId, {
    reportId: report.id,
    expectedVersion: store.detail(postId).version,
    expectedRound: 1,
    mode: 'analysis',
    instruction: '후속 확인',
  });
  store.cancel('stop-again', next.runId!);
  const archive = store.configure('archive', 'settings', id, {
    version,
    name,
    color,
    icon,
    description,
    archived: true,
  });
  const remove = () =>
    store.configure('delete', 'delete', id, { ...confirmation, version: archive.version });
  const original = store.detail(postId);
  const untouched = store.detail(other.postId);
  const cursor = store.cursor();
  sql.exec(`INSERT INTO ai_global VALUES(1,'{"version":3}');
    INSERT INTO ai_profiles VALUES('p-demo','{}'),('p-tools','{}');
    CREATE TRIGGER prevent_delete BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT,'delete fault'); END`);
  assert.throws(remove, /delete fault/);
  assert.deepEqual(store.detail(postId), original);
  assert.deepEqual(store.create('create', input), { postId, runId });
  assert.equal(store.run(next.runId!).status, 'cancelled');
  sql.exec('DROP TRIGGER prevent_delete');
  const receipt = remove();
  assert.deepEqual(remove(), receipt);
  assert.throws(() => store.create('create', input), { statusCode: 409 });
  assert.throws(() => store.detail(postId), { statusCode: 404 });
  assert.throws(() => store.run(runId!), { statusCode: 404 });
  assert.throws(() => store.run(next.runId!), { statusCode: 404 });
  assert.throws(() => store.ai(id), { statusCode: 404 });
  assert.deepEqual(store.detail(other.postId), untouched);
  assert.equal(store.cursor(), cursor);
  assert.ok(store.changes(0).every((change) => change.projectId !== id));
  for (const table of ['commands', 'comments', 'runs', 'events']) {
    assert.equal(sql.prepare(`SELECT 1 FROM ${table} WHERE postId=?`).get(postId), undefined);
  }
  for (const table of ['boards', 'members', 'events', 'posts', 'ai_profiles']) {
    assert.equal(sql.prepare(`SELECT 1 FROM ${table} WHERE projectId=?`).get(id), undefined);
  }
  assert.equal(sql.prepare('SELECT projectId FROM ai_profiles').get()?.projectId, 'p-tools');
  const otherProfile = store.ai('p-tools');
  assert.equal(otherProfile.version, 3);
  assert.equal(otherProfile.project.enabled, false);
  assert.equal(otherProfile.project.autonomy, undefined);
  assert.deepEqual(otherProfile.project.sources, []);
  assert.equal(sql.prepare('PRAGMA foreign_key_check').get(), undefined);
  store.comment('other-note', other.postId, '삭제 후에도 연결 유지');
  assert.equal(store.changes(cursor)[0]?.postId, other.postId);
});

test('마지막 프로젝트 삭제 후 다시 열어도 예시와 채널이 되살아나지 않는다', (t) => {
  const db = fixture(t);
  const store = db.open();
  for (const { id, name, icon, color, description, version } of store.projects()) {
    const archived = store.configure('archive-' + id, 'settings', id, {
      name,
      icon,
      color,
      description,
      version,
      archived: true,
    });
    store.configure('delete-' + id, 'delete', id, { version: archived.version, confirmName: name });
  }
  db.disconnect();
  const reopened = db.open();
  assert.deepEqual(reopened.projects(), []);
  assert.equal(reopened.list().total, 0);
});

test('종료 저장이 실패하면 보고와 이벤트를 함께 취소하고 재접속 후 한 번만 종료한다', (t) => {
  const db = fixture(t);
  const first = db.open();
  const { postId, runId } = first.create('create', input);
  assert.ok(runId);
  for (let i = 0; i < 15; i++) assert.equal(first.tick(), true);
  const pending = first.run(runId);
  assert.equal(pending.status, 'finalizing');
  const cursor = first.cursor();
  const sql = db.inspect();
  sql.exec(`CREATE TRIGGER fail_finish BEFORE UPDATE OF status ON runs
    WHEN NEW.status='succeeded' BEGIN SELECT RAISE(ABORT,'finish fault'); END`);
  assert.throws(() => first.tick(), /finish fault/);
  sql.exec('DROP TRIGGER fail_finish');
  db.disconnect();

  const resumed = db.open();
  assert.deepEqual(resumed.run(runId), pending);
  assert.equal(resumed.detail(postId).commentCount, 0);
  assert.equal(resumed.cursor(), cursor);
  assert.equal(resumed.tick(), true);
  db.disconnect();

  const reopened = db.open();
  assert.equal(reopened.tick(), false);
  const run = reopened.run(runId);
  assert.equal(run.status, 'succeeded');
  const { comments } = reopened.detail(postId);
  assert.equal(comments.length, 1);
  assert.equal(comments[0].kind, 'report');
  assert.equal(comments[0].id, run.events.at(-1)?.report?.id);
  assert.deepEqual(
    reopened.changes(cursor).map((change) => change.kind),
    ['round.closed'],
  );
  assert.throws(
    () =>
      db.inspect().exec(`INSERT INTO comments(id,postId,runId,kind,body,createdAt)
      SELECT 'duplicate',postId,runId,kind,body,createdAt FROM comments WHERE kind='report'`),
    /UNIQUE constraint failed: comments.runId/,
  );
});

test('두 연결에서 같은 보고를 선택하면 명령을 재생하고 다른 키의 중복 회차를 막는다', (t) => {
  const db = fixture(t);
  const left = db.open();
  const right = db.open();
  const created = left.create('create', input);
  assert.deepEqual(right.create('create', input), created);
  assert.equal(right.list().total, 1);
  assert.throws(() => right.create('create', { ...input, title: '다른 제목' }), {
    statusCode: 409,
  });
  for (let i = 0; i < 16; i++) assert.equal(left.tick(), true);
  const { postId } = created;
  const post = right.detail(postId);
  assert.deepEqual(left.detail(postId), post);
  const follow = {
    reportId: post.comments[0].id,
    expectedRound: post.round,
    expectedVersion: post.version,
    instruction: '모바일도 분석해 주세요.',
    mode: 'analysis',
  } as const;
  const sql = db.inspect();
  sql.exec(`CREATE TRIGGER fail_command BEFORE INSERT ON commands
    BEGIN SELECT RAISE(ABORT,'command fault'); END`);
  const cursor = right.cursor();
  assert.throws(() => left.followUp('next', postId, follow), /command fault/);
  sql.exec('DROP TRIGGER fail_command');
  assert.deepEqual(right.detail(postId), post);
  assert.equal(right.cursor(), cursor);

  const next = left.followUp('next', postId, follow);
  assert.throws(() => right.followUp('other', postId, follow), { statusCode: 409 });
  assert.deepEqual(right.followUp('next', postId, follow), next);
  const current = right.detail(postId);
  assert.equal(current.round, 2);
  assert.equal(current.runId, next.runId);
  assert.deepEqual(
    current.comments.map((comment) => comment.kind),
    ['report', 'instruction'],
  );
  assert.equal(right.cursor(), cursor + 1);
  assert.throws(
    () =>
      sql.exec(`INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt)
      SELECT 'duplicate',postId,round+1,instruction,mode,status,createdAt FROM runs WHERE closedAt IS NULL`),
    /UNIQUE constraint failed: runs.postId/,
  );
  assert.deepEqual(sql.prepare('PRAGMA foreign_key_check').all(), []);
  db.disconnect();
  assert.deepEqual(db.open().followUp('next', postId, follow), next);
});
