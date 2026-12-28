import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createOffice } from '../apps/server/server.ts';
import { Store } from '../apps/server/store.ts';
import type { DirectorResponse } from '../packages/contracts/director.ts';

test('대표가 확인한 기술이사 보완 제안만 한 번씩 추가하고 원본 보고와 완료 상태를 보존한다', async (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'report-addenda-'));
  const file = join(dir.path, 'office.sqlite');
  const replies = [
    { kind: 'supplement', text: '대표 제공 · 전체 검사 통과. 미확인 · 실제 청구액.' },
    { kind: 'answer', text: '검사 기록에서 실행 결과를 확인할 수 있습니다.' },
    {
      kind: 'supplement',
      text: '대표 제공 · 실행 시간이 5분 단축됐습니다. 비용 절감액은 추정치입니다.',
    },
    { kind: 'supplement', text: '대표 제공 · 두 번째 측정 결과입니다.' },
  ];
  const { app, store } = createOffice({
    database: file,
    seed: true,
    interval: 0,
    providers: {
      scan: () => assert.fail('대화에서 파일 검색 금지'),
      connect: async () => ({
        version: 'test',
        ready: true,
        checkedAt: '1',
        login: 'chatgpt',
        message: '점검 완료',
        models: [
          {
            id: 'test-model',
            name: 'test-model',
            efforts: ['medium'],
            defaultEffort: 'medium',
            isDefault: true,
          },
        ],
      }),
    },
    runner: async (input) => {
      input.onEvent({ kind: 'thread', id: 'test' });
      const reply = replies.shift();
      assert.ok(reply, '보고서 확인은 추가 모델 호출 없이 처리합니다.');
      return { text: JSON.stringify({ ...reply, mode: 'analysis', workflow: 'analysis' }) };
    },
  });
  t.after(async () => {
    app.server.closeAllConnections();
    await app.close();
    dir.remove();
  });
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const base = origin + '/api/v1';
  const client = { 'X-Office-Client': 'board', origin };
  const session = await fetch(base + '/session', { headers: client });
  const cookie = session.headers.get('set-cookie')!.split(';')[0];
  async function submit(path: string, body: object, key: string = randomUUID()) {
    return fetch(base + path, {
      method: 'POST',
      headers: { ...client, cookie, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
  }
  const detail = () => store.detail('b26');
  const initial = detail();
  const { runId, projectId, version } = initial;
  const report = initial.comments.find((c) => c.kind === 'report')!;
  const reportId = report.id;
  const aiVersion = () => store.ai(projectId).version;
  assert.equal((await submit('/ai/connect', { version: aiVersion() })).status, 200);
  assert.equal(
    (
      await submit('/projects/' + projectId + '/director-setting', {
        version: aiVersion(),
        enabled: true,
      })
    ).status,
    200,
  );
  async function propose(text: string, shareCommentId?: string) {
    const current = detail();
    const result = await submit('/posts/b26/director', {
      purpose: 'chat',
      durable: true,
      runId,
      text,
      shareCommentId,
      version: aiVersion(),
      expectedVersion: version,
      lastCommentId: current.comments.at(-1)!.id,
    });
    const answer = (await result.json()) as DirectorResponse;
    assert.equal(result.status, 200, JSON.stringify(answer));
    assert.ok(answer.answerId);
    return {
      runId,
      reportId,
      answerId: answer.answerId,
      expectedVersion: version,
      expectedReportVersion: (current.addenda?.length ?? 0) + 1,
      expectedLastCommentId: answer.answerId,
    };
  }
  const save = (body: object, key?: string) => submit('/posts/b26/report-addenda', body, key);
  const local = store.comment('old-note', 'b26', '직접 확인한 전체 검사가 통과했습니다.');
  const first = await propose('', local.commentId);
  assert.equal(detail().addenda?.length, 0);
  assert.equal(detail().comments.length, initial.comments.length + 2);
  const cursor = store.cursor();
  for (const patch of [
    { body: '서명 없는 내용' },
    { expectedVersion: '1' },
    { expectedReportVersion: 0 },
    { answerId: ' ' },
  ]) {
    assert.equal((await save({ ...first, ...patch })).status, 422);
  }
  for (const patch of [
    { runId: 'wrong' },
    { reportId: 'wrong' },
    { expectedVersion: version + 1 },
    { expectedReportVersion: 2 },
    { expectedLastCommentId: 'other' },
  ]) {
    assert.equal((await save({ ...first, ...patch })).status, 409);
  }
  assert.equal(store.cursor(), cursor);
  const keys = [randomUUID(), randomUUID()];
  const attempts = await Promise.all(keys.map((key) => save(first, key)));
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const acceptedKey = keys[attempts.findIndex((r) => r.ok)];
  assert.deepEqual(
    store.changes(cursor).map((e) => e.kind),
    ['report.supplemented'],
  );
  const v2 = detail().addenda![0];
  assert.equal(v2.version, 2);
  assert.equal(v2.commentId, local.commentId);
  assert.equal(v2.body, detail().comments.at(-1)?.body);
  assert.equal(detail().completedAt, null);
  assert.equal(store.list().statusCounts.pendingReview, 1);
  store.completion('complete-report', 'b26', {
    runId,
    reportId,
    expectedVersion: version,
    expectedRevision: 0,
    completed: true,
  });
  const completedAt = detail().completedAt;
  assert.ok(completedAt);
  const ordinary = await propose('이유가 무엇인가요?');
  assert.equal((await save(ordinary)).status, 409);
  const next = await propose('실행 시간이 5분 단축됐습니다.');
  assert.equal((await save(next, acceptedKey)).status, 409);
  store.comment('extra-note', 'b26', '새로운 댓글이 있습니다.');
  assert.equal((await save(next)).status, 409);
  assert.equal(
    (await save({ ...next, expectedLastCommentId: detail().comments.at(-1)!.id })).status,
    200,
  );
  assert.equal((await save(first, acceptedKey)).status, 200);
  const after = detail();
  assert.equal(after.completedAt, completedAt);
  assert.equal(after.completionRevision, 1);
  assert.equal(after.comments.find((c) => c.id === report.id)?.body, report.body);
  assert.deepEqual(
    after.addenda?.map((x) => x.version),
    [2, 3],
  );
  assert.deepEqual(after.addenda?.[0], v2);
  const last = await propose('두 번째 측정 결과가 있습니다.');
  store.followUp('next-round', 'b26', {
    reportId,
    expectedRound: initial.round,
    expectedVersion: version,
    instruction: '추가로 검증해주세요.',
    mode: 'analysis',
  });
  assert.equal((await save(last)).status, 409);
  assert.equal(replies.length, 0);
  app.server.closeAllConnections();
  await app.close();
  const reopened = new Store(file, false);
  try {
    const latest = reopened.detail('b26');
    assert.notEqual(latest.runId, runId);
    assert.deepEqual(latest.addenda, after.addenda);
  } finally {
    reopened.close();
  }
});
