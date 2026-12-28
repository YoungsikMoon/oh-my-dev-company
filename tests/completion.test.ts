import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createOffice } from '../apps/server/server.ts';
import { Store } from '../apps/server/store.ts';
import type { PostDetail } from '../packages/contracts/index.ts';

function decision(post: PostDetail, completed = true) {
  return {
    runId: post.runId,
    reportId: post.comments.find((c) => c.runId === post.runId && c.kind === 'report')!.id,
    expectedVersion: post.version,
    expectedRevision: post.completionRevision!,
    completed,
  };
}

test('보고는 검토 대기에 두고 대표의 명시적 완료·취소 요청만 한 번씩 저장한다', async (t) => {
  const { app, store } = createOffice({ database: ':memory:', demo: true, interval: 0 });
  t.after(() => app.close());
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const api = origin + '/api/v1';
  const client = { 'X-Office-Client': 'board' };
  const session = await fetch(api + '/session', { headers: client });
  const cookie = session.headers.get('set-cookie')!.split(';')[0];
  const before = store.detail('b26');
  const request = decision(before);
  assert.equal(request.expectedRevision, 0);
  assert.equal(before.completedAt, null);
  assert.equal(store.list({ status: 'pendingReview' }).total, 1);
  assert.equal(store.list({ status: 'succeeded' }).total, 0);
  const submit = (key: string, body: unknown, auth = cookie) =>
    fetch(api + '/posts/b26/completion', {
      method: 'POST',
      headers: {
        ...client,
        origin,
        cookie: auth,
        'content-type': 'application/json',
        'idempotency-key': key,
      },
      body: JSON.stringify(body),
    });
  const cursor = store.cursor();
  assert.equal((await submit('no-login', request, '')).status, 401);
  for (const patch of [
    { completed: 'true' },
    { completed: undefined },
    { runId: ' ' + request.runId },
    { expectedVersion: '1' },
    { expectedRevision: -1 },
    { expectedRevision: Number.MAX_SAFE_INTEGER },
    { extra: true },
  ])
    assert.equal((await submit('bad-input', { ...request, ...patch })).status, 422);
  for (const patch of [
    { reportId: 'other' },
    { runId: 'other' },
    { expectedVersion: before.version + 1 },
    { completed: false },
  ])
    assert.equal((await submit('wrong-target', { ...request, ...patch })).status, 409);
  assert.equal(store.cursor(), cursor);
  const requests = await Promise.all(
    ['complete-a', 'complete-b'].map((key) => submit(key, request)),
  );
  assert.deepEqual(requests.map((r) => r.status).sort(), [200, 409]);
  const key = requests[0].ok ? 'complete-a' : 'complete-b';
  const receipt = { postId: 'b26', runId: before.runId };
  assert.deepEqual(await requests.find((r) => r.ok)!.json(), receipt);
  const accepted = store.detail('b26');
  assert.ok(accepted.completedAt);
  assert.equal(accepted.version, before.version);
  assert.equal(accepted.completionRevision, 1);
  assert.equal(accepted.unread, false);
  assert.equal(store.list({ status: 'pendingReview' }).total, 0);
  assert.equal(store.list({ status: 'succeeded' }).total, 1);
  const undo = decision(accepted, false);
  assert.equal((await submit(key, undo)).status, 409);
  assert.equal((await submit('reopen-once', undo)).status, 200);
  assert.deepEqual(await (await submit(key, request)).json(), receipt);
  assert.equal((await submit('stale-click', request)).status, 409);
  const reopened = store.detail('b26');
  assert.equal(reopened.completedAt, null);
  assert.equal(reopened.completionRevision, 2);
  assert.equal(reopened.unread, false);
  assert.equal(store.list({ status: 'pendingReview' }).total, 1);
  assert.deepEqual(
    store.changes(cursor).map((event) => event.kind),
    ['post.completed', 'post.reopened'],
  );
});

test('중단 보고가 있어도 검토 대기나 완료로 분류하거나 완료 처리할 수 없다', (t) => {
  const store = new Store(':memory:', false);
  t.after(() => store.close());
  const { postId, runId } = store.create('create-work', {
    projectId: 'p-demo',
    title: '사용자 중단',
    instruction: '중단 후 보고만 남깁니다.',
    mode: 'analysis',
  });
  store.cancel('cancel-work', runId!);
  const request = decision(store.detail(postId));
  assert.throws(() => store.completion('accept-cancelled', postId, request), { statusCode: 409 });
  const { cancelled, succeeded, pendingReview } = store.list().statusCounts;
  assert.deepEqual([cancelled, succeeded, pendingReview], [1, 0, 0]);
});

test('재시작·댓글 이후에도 완료를 유지하고 후속 회차와 새 GitHub 반영에는 이전 완료를 적용하지 않는다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'completion-'));
  const file = join(dir.path, 'office.sqlite');
  let store = new Store(file);
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    store.close();
    dir.remove();
  });
  const initial = store.detail('b26');
  const request = decision(initial);
  store.read('read-only', request.reportId);
  assert.equal(store.list().statusCounts.pendingReview, 1);
  store.completion('confirm', initial.id, request);
  const saved = store.detail(initial.id);
  store.close();
  store = new Store(file, false);
  store.comment('note', initial.id, '수고했습니다.');
  assert.equal(store.detail(initial.id).completedAt, saved.completedAt);
  assert.equal(store.list().statusCounts.succeeded, 1);
  store.followUp('follow', initial.id, {
    reportId: request.reportId,
    expectedVersion: initial.version,
    expectedRound: initial.round,
    instruction: '영향 범위를 추가로 검토해 주세요.',
    mode: 'analysis',
  });
  assert.equal(store.list().statusCounts.succeeded, 0);
  assert.equal(store.list().statusCounts.pendingReview, 0);
  let ticks = 0;
  while (store.tick()) assert.ok(++ticks < 200);
  const fresh = store.detail(initial.id);
  assert.equal(fresh.completedAt, null);
  assert.equal(fresh.completionRevision, 0);
  assert.equal(store.list().statusCounts.pendingReview, 1);
  assert.throws(() => store.completion('previous-report', initial.id, decision(saved, false)), {
    statusCode: 409,
  });
  store.completion('again', initial.id, decision(fresh));
  db.prepare(
    "INSERT INTO github_runs(runId,projectId,state,revision,data) VALUES(?,?,'checking',1,'{}')",
  ).run(fresh.runId, fresh.projectId);
  for (const state of ['checking', 'waiting', 'unknown', 'failed', 'cancelled']) {
    db.prepare('UPDATE github_runs SET state=?').run(state);
    const counts = store.list().statusCounts;
    assert.equal(counts.succeeded, 0);
    assert.equal(counts.pendingReview, 0);
    assert.throws(
      () => store.completion('blocked', initial.id, decision(store.detail(initial.id))),
      { statusCode: 409 },
    );
  }
  db.exec("UPDATE github_runs SET state='succeeded'");
  assert.equal(store.list().statusCounts.pendingReview, 1);
  assert.throws(() => store.completion('stale-revision', initial.id, decision(fresh)), {
    statusCode: 409,
  });
  store.completion('after-ci', initial.id, decision(store.detail(initial.id)));
  assert.equal(store.list().statusCounts.succeeded, 1);
});
