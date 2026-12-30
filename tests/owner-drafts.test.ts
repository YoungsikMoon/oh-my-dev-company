import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../apps/server/store.ts';

function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'draft-'));
  const file = join(temp.path, 'draft.sqlite');
  let store = new Store(file, false);
  const db = new DatabaseSync(file);
  t.after(() => {
    store.close();
    db.close();
    temp.remove();
  });
  const projectId = 'p-demo',
    project = store.projects().find((p) => p.id === projectId)!;
  const { domainId, id: boardId } = project.boards[0];
  const scope = { kind: 'task', domainId, boardId };
  const call = (body: object, key: string = randomUUID(), project = projectId) =>
    store.drafts(project, key, body);
  const read = (target: object = scope) => call({ op: 'read', scope: target });
  const reopen = () => {
    store.close();
    store = new Store(file, false);
  };
  return {
    scope,
    call,
    read,
    reopen,
    db,
    projectId,
    get office() {
      return store;
    },
  };
}

test('초안 · 다시 열어도 위치와 공백을 유지하고 늦은 저장 또는 다른 창의 삭제를 차단한다', (t) => {
  const f = fixture(t),
    key = randomUUID(),
    text = '  계획\n둘째 줄 ';
  const body = { op: 'save', scope: f.scope, revision: 0, text };
  const count = () => f.db.prepare('SELECT count(*) AS total FROM events').get()?.total;
  const before = count();
  const value = f.call(body, key);
  assert.equal(value.revision, 1);
  assert.deepEqual(f.call(body, key), value);
  assert.throws(() => f.call({ ...body, text: '다름' }, key), { statusCode: 409 });
  f.reopen();
  assert.equal(f.read().text, text);
  assert.equal(f.read({ kind: 'task' }).text, undefined);
  assert.throws(() => f.call(body, randomUUID(), 'p-tools'), { statusCode: 404 });
  assert.throws(() => f.call({ ...body, op: 'clear', text: undefined }), { statusCode: 422 });
  const empty = f.call({ op: 'clear', scope: f.scope, revision: 1 });
  assert.equal(empty.revision, 2);
  assert(!empty.text);
  assert.throws(() => f.call(body), { statusCode: 409 });
  assert.equal(before, count());
  assert.equal(f.db.prepare("SELECT count(*) n FROM owner_drafts WHERE text<>''").get()?.n, 0);
});

test('초안 · 답글의 전송 유실은 확인 전 다시 보내지 않으며 접수된 키와 삭제는 자동 정리한다', async (t) => {
  const f = fixture(t);
  const post = f.office.create(randomUUID(), {
    projectId: f.projectId,
    boardId: f.scope.boardId,
    mode: 'analysis',
    title: '초안 검증',
    instruction: '테스트합니다.',
  });
  let n = 0;
  while (f.office.tick()) assert(++n < 150);
  const parentId = f.office.detail(post.postId).comments.at(-1)!.id;
  const scope = { kind: 'comment', postId: post.postId };
  const reply = { ...scope, parentId };
  const text = '작성 중인 답글';
  const sendKey = randomUUID();
  f.call({ op: 'prepare', scope: reply, text, revision: 0, requestKey: sendKey });
  const before = f.office.detail(post.postId);
  f.reopen();
  assert.equal(f.read(reply).uncertain, true);
  assert.deepEqual(f.read(scope).replyIds, [parentId]);
  assert.deepEqual(f.office.detail(post.postId), before);
  assert(!JSON.stringify(before).includes(text));
  assert.throws(() => f.call({ op: 'read', scope: { ...reply, parentId: 'absent' } }), {
    statusCode: 404,
  });
  f.office.comment(sendKey, post.postId, text, parentId);
  assert.equal(f.read(reply).text, undefined);
  assert(!f.read(scope).replyIds?.length);
  f.call({ op: 'save', scope, text: '일반 댓글', revision: 0 });
  const current = f.office.detail(post.postId);
  await f.office.deletePost(randomUUID(), post.postId, {
    expectedVersion: current.version,
    expectedRound: current.round,
    confirmNumber: current.number,
    expectedLastCommentId: current.comments.at(-1)!.id,
  });
  assert.equal(f.db.prepare('SELECT count(*) n FROM owner_drafts').get()?.n, 0);
});

test('같은 요청 키라도 다른 채널 접수와 보고 보완 영수증은 업무 지시를 지우지 않는다', (t) => {
  const f = fixture(t);
  const board = f.office
    .projects()
    .find((p) => p.id === f.projectId)!
    .boards.find((b) => b.id !== f.scope.boardId && b.active && !b.archived)!;
  const task = {
    projectId: f.projectId,
    mode: 'analysis' as const,
    title: '검토',
    instruction: '분석',
  };
  const requestKey = randomUUID();
  f.call({ op: 'prepare', scope: f.scope, requestKey, revision: 0, text: task.instruction });
  f.office.create(requestKey, { ...task, boardId: board.id });
  assert.equal(f.read().text, task.instruction);
  const posted = f.office.create(randomUUID(), { ...task, boardId: f.scope.boardId });
  for (let n = 0; f.office.tick(); n++) assert(n < 200);
  const other = randomUUID();
  f.call({ op: 'prepare', scope: f.scope, revision: 1, requestKey: other, text: '보완과 별도' });
  f.db
    .prepare('INSERT INTO commands(key,hash,postId,runId) VALUES(?,?,?,?)')
    .run(other, 'receipt', posted.postId, posted.runId!);
  assert.equal(f.read().text, '보완과 별도');
});

test('초안 · 민감값·잘못된 범위를 거절하고 DB 잠금 해제 후 한 번만 기록한다', (t) => {
  const f = fixture(t);
  const body = { op: 'save', scope: f.scope, text: '정상', revision: 0 };
  for (const patch of [
    { text: 'password=synthetic123' },
    { text: 'Authorization: Basic demo' },
    { text: 'Cookie: session=example' },
    { text: 'access_key=synthetic' },
    { text: 'xoxb-demo' },
    { text: 'api_key: "example"' },
    { text: '\u0000' },
    { text: '가'.repeat(3001) },
    { text: ' ' },
    { images: ['임시'] },
    { scope: { kind: 'task', boardId: f.scope.boardId } },
    { op: 'prepare' },
  ])
    assert.throws(() => f.call({ ...body, ...patch }), { statusCode: 422 });
  f.db.exec('BEGIN IMMEDIATE');
  try {
    assert.throws(() => f.call(body), { statusCode: 503 });
  } finally {
    f.db.exec('ROLLBACK');
  }
  assert.equal(f.call(body).revision, 1);
});
