import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { buildDirectorPrompt } from '../apps/server/directorModel.ts';
import { createOffice } from '../apps/server/server.ts';
import { Store } from '../apps/server/store.ts';
import type { ExternalPostInput } from '../packages/contracts/index.ts';
import { isExternalReport } from '../packages/contracts/externalReport.ts';

function inputFor(store: Store): ExternalPostInput {
  const project = store.projects().find((p) => p.id === 'p-demo')!;
  return {
    projectId: project.id,
    boardId: project.boards[0].id,
    projectVersion: project.version,
    title: ' 외부 완료 작업 ',
    instruction: ' 검토 대상 기록 ',
    report: ' 격리 작업본 테스트 통과. 원본 미반영. ',
  };
}

test('실제 모드에서도 외부 업무는 한 번만 등록하고 AI 실행 없이 대표 검토를 기다린다', async (t) => {
  let calls = 0;
  const { app, store, poll } = createOffice({
    database: ':memory:',
    interval: 0,
    runner: async () => {
      calls++;
      throw Error('외부 작업에 실행 요청이 발생했습니다.');
    },
  });
  t.after(() => app.close());
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const api = origin + '/api/v1';
  const headers = { 'X-Office-Client': 'board', 'X-OMDC-Language': 'en' };
  const session = await fetch(api + '/session', { headers });
  const cookie = session.headers.get('set-cookie')!.split(';')[0];
  const submit = (body: unknown, auth = cookie, key = 'external-01') =>
    fetch(api + '/external-posts', {
      method: 'POST',
      headers: {
        ...headers,
        origin,
        cookie: auth,
        'content-type': 'application/json',
        'idempotency-key': key,
      },
      body: JSON.stringify(body),
    });
  const input = { ...inputFor(store), report: '한'.repeat(12000) };
  const cursor = store.cursor();
  assert.equal((await submit(input, '')).status, 401);
  assert.equal((await submit(input, cookie, '')).status, 422);
  assert.equal((await submit({ ...input, live: {} })).status, 422);
  assert.equal((await submit({ ...input, details: { verified: true } })).status, 422);
  assert.equal(store.cursor(), cursor);
  const [first, replay] = await Promise.all([submit(input), submit(input)]);
  assert.deepEqual([first.status, replay.status], [201, 201]);
  const receipt = (await first.json()) as { postId: string; runId: string };
  assert.deepEqual(await replay.json(), receipt);
  assert.equal((await submit({ ...input, report: '다른 결과' })).status, 409);
  assert.equal(store.tick(), false);
  await poll();
  assert.equal(calls, 0);
  assert.deepEqual(
    store.changes(cursor).map((event) => event.kind),
    ['round.closed'],
  );
  const post = store.detail(receipt.postId);
  assert.equal(post.runId, receipt.runId);
  assert.equal(post.title, input.title.trim());
  assert.equal(post.instruction, input.instruction.trim());
  assert.equal(post.status, 'succeeded');
  assert.equal(post.external, 1);
  assert.equal(post.actual, 0);
  assert.equal(post.completedAt, null);
  assert.equal(post.approvalPending, false);
  assert.deepEqual(post.assignees, []);
  assert.equal(post.comments.length, 1);
  assert.equal(post.comments[0].kind, 'report');
  assert.equal(post.comments[0].external, 1);
  assert.equal(post.comments[0].body, input.report);
  assert.equal(
    store.list({ status: 'pendingReview', boardId: input.boardId, projectId: input.projectId })
      .total,
    1,
  );
  assert.equal(store.list({ status: 'succeeded' }).total, 0);
  const run = store.run(receipt.runId);
  assert.equal(run.settings?.external, true);
  assert.equal(run.settings?.live, undefined);
  assert.deepEqual(run.settings?.members, []);
  assert.equal(run.events.length, 1);
  assert.deepEqual(
    run.events[0].add?.map((node) => node.title),
    ['External work recorded', 'External report'],
  );
  assert.equal(run.events[0].report?.source, 'external');
  assert.equal(run.events[0].report?.owner, 'external');
  const prompt = buildDirectorPrompt(
    post,
    run,
    { purpose: 'chat', text: '어디서 검증했나요?' },
    [],
  );
  const { current } = JSON.parse(prompt.split('\n').at(-1)!);
  assert.equal(current.external, true);
  assert.equal(current.report.external, true);
  assert.equal(current.report.speaker, 'external');
  assert.equal(current.report.live, false);
});

test('v1.2.0 외부 업무의 중복 방지 키와 보고 원문은 다시 열어도 유지된다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'old-external-'));
  const file = join(dir.path, 'office.sqlite');
  let store = new Store(file, false);
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    store.close();
    dir.remove();
  });
  const input = { ...inputFor(store), report: 'a1b2c3d4 · b2c3d4e5 · c3d4e5f6' };
  const receipt = store.recordExternal('legacy-key', input);
  const tuple = [
    'external-post',
    input.projectId,
    input.boardId,
    input.projectVersion,
    input.title.trim(),
    input.instruction.trim(),
    input.report,
  ];
  assert.equal(
    db.prepare('SELECT hash FROM commands WHERE key=?').get('legacy-key')?.hash,
    createHash('sha256').update(JSON.stringify(tuple)).digest('hex'),
  );
  store.close();
  store = new Store(file, false);
  assert.deepEqual(store.recordExternal('legacy-key', input), receipt);
  const post = store.detail(receipt.postId);
  assert.equal(post.comments[0].body, input.report);
  assert.equal(store.run(post.runId).settings?.externalReport, undefined);
  assert.throws(
    () => store.recordExternal('legacy-key', { ...input, details: { summary: '다른 자료' } }),
    { statusCode: 409 },
  );
  assert.equal(store.list().total, 1);
});

test('외부 업무는 필수 입력, UTF-16 길이, 프로젝트와 채널 소속을 검사한다', (t) => {
  const store = new Store(':memory:', false);
  t.after(() => store.close());
  const input = inputFor(store);
  for (const patch of [
    { title: '  ' },
    { title: '🚀'.repeat(60) + ' ' },
    { instruction: '가'.repeat(3001) },
    { report: undefined },
    { report: 1 },
    { report: '가'.repeat(12001) },
    { report: 'a\0b' },
    { boardId: ' ' + input.boardId },
    { projectVersion: '1' },
    { projectVersion: 0 },
    { completed: true },
    { approval: true },
    { mode: 'development' },
  ]) {
    assert.throws(() => store.recordExternal('invalid-input', { ...input, ...patch }), {
      statusCode: 422,
    });
  }
  const otherBoard = store.projects().find((p) => p.id !== input.projectId)!.boards[0].id;
  assert.throws(() => store.recordExternal('wrong-board', { ...input, boardId: otherBoard }), {
    statusCode: 404,
  });
  assert.equal(store.list().total, 0);
  const { postId } = store.recordExternal('valid-title', { ...input, title: '🚀'.repeat(60) });
  assert.equal(store.detail(postId).comments[0].body, input.report.trim());
});

test('외부 제출 자료의 한도와 상대 경로를 확인하고 실행·승인 관련 속성을 거부한다', (t) => {
  const store = new Store(':memory:', false);
  t.after(() => store.close());
  const input = inputFor(store);
  for (const details of [
    null,
    [],
    {},
    { summary: ' ' },
    { summary: '😀'.repeat(301) },
    { changes: [''] },
    { original: 'approved' },
    { approval: true },
    { live: true },
    { checks: [{ name: 'UI', status: 'ok' }] },
    { commits: [{ id: 'unknown' }] },
    { commits: [{ id: 'a1b2c3d4', verified: true }] },
    { metrics: [{ name: '조회', before: '1초' }] },
    { risks: Array(21).fill('미확인') },
    { files: [{ path: 'a', added: -1 }] },
    { files: [{ path: 'a', removed: 1.2 }] },
    { files: [{ path: 'a', kind: 'applied' }] },
    { files: Array(101).fill({ path: 'a' }) },
    { files: Array(20).fill({ path: '가'.repeat(600) }) },
    ...['/absolute', 'C:/file', './file', 'a/../b', 'a//b', 'a\\b', 'a\0b', 'a\nb'].map((path) => ({
      files: [{ path }],
    })),
  ]) {
    assert.equal(isExternalReport(details), false);
    assert.throws(() => store.recordExternal('invalid-data', { ...input, details }), {
      statusCode: 422,
    });
  }
  assert.equal(store.list().total, 0);
  assert.ok(
    isExternalReport({
      files: [{ path: '가'.repeat(1024), added: 0 }],
      commits: [{ id: 'f'.repeat(64) }],
    }),
  );
});

test('외부 업무 등록은 원자적으로 저장되며 재시작 후에도 검토, 완료, 재개 및 후속 회차를 분리한다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'external-posts-'));
  const file = join(dir.path, 'office.sqlite');
  let store = new Store(file, false);
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    store.close();
    dir.remove();
  });
  const input = inputFor(store);
  input.details = {
    summary: '목록을 더 빨리 열 수 있습니다.',
    changes: ['검색 결과 재사용'],
    commits: [{ id: 'a1b2c3d4', title: '검색 결과 재사용' }, { id: 'b2c3d4e5' }],
    files: [{ path: 'src/list.ts', kind: 'modified', added: 3, removed: 0 }],
    checks: [{ name: '브라우저', status: 'failed', detail: '첫 화면 대기 시간 초과' }],
    metrics: [{ name: '응답 시간', before: '300 ms', after: '200 ms' }],
    risks: ['실제 환경 미확인'],
    original: 'applied',
    next: '테스트 결과 확인 후 배포를 결정해 주세요.',
  };
  const cursor = store.cursor();
  db.exec(
    "CREATE TRIGGER break_report BEFORE INSERT ON comments BEGIN SELECT RAISE(ABORT, 'prevent report'); END",
  );
  assert.throws(() => store.recordExternal('record-once', input), /prevent report/);
  db.exec('DROP TRIGGER break_report');
  assert.equal(store.cursor(), cursor);
  assert.equal(store.list().total, 0);
  db.prepare('UPDATE domains SET archived=1 WHERE id=(SELECT domainId FROM boards WHERE id=?)').run(
    input.boardId,
  );
  assert.throws(() => store.recordExternal('record-once', input), { statusCode: 409 });
  db.prepare('UPDATE domains SET archived=0 WHERE id=(SELECT domainId FROM boards WHERE id=?)').run(
    input.boardId,
  );
  const receipt = store.recordExternal('record-once', input);
  const { postId, runId } = receipt;
  assert.ok(runId);
  store.close();
  store = new Store(file, false);
  db.prepare('UPDATE projects SET version=version+1 WHERE id=?').run(input.projectId);
  assert.deepEqual(store.recordExternal('record-once', input), receipt);
  const details = Object.fromEntries(Object.entries(input.details).reverse());
  assert.deepEqual(store.recordExternal('record-once', { ...input, details }), receipt);
  assert.throws(
    () => store.recordExternal('record-once', { ...input, details: { summary: '다른 자료' } }),
    { statusCode: 409 },
  );
  assert.deepEqual(store.run(runId).settings?.externalReport, input.details);
  assert.equal(store.run(runId).events[0].changedFiles, undefined);
  assert.equal(store.detail(postId).approvalPending, false);
  assert.throws(() => store.recordExternal('stale-project', input), { statusCode: 409 });
  const post = store.detail(postId);
  const reportId = post.comments[0].id;
  store.read('read-only', reportId);
  assert.equal(store.list().statusCounts.pendingReview, 1);
  const decision = {
    runId,
    reportId,
    expectedVersion: post.version,
    expectedRevision: 0,
    completed: true,
  };
  store.completion('owner-complete', postId, decision);
  assert.equal(store.list().statusCounts.succeeded, 1);
  store.completion('owner-reopen', postId, { ...decision, expectedRevision: 1, completed: false });
  assert.equal(store.list().statusCounts.pendingReview, 1);
  store.followUp('follow-up', postId, {
    reportId,
    expectedRound: post.round,
    expectedVersion: post.version,
    instruction: '추가 검토',
    mode: 'analysis',
  });
  const next = store.detail(postId);
  assert.equal(next.round, 2);
  assert.equal(next.external, null);
  assert.equal(store.run(next.runId).settings?.externalReport, undefined);
  assert.equal(next.comments.find((c) => c.id === reportId)?.external, 1);
  const prompt = buildDirectorPrompt(
    next,
    store.run(next.runId),
    { purpose: 'chat', text: '이전 보고 출처는?', parentId: reportId },
    [],
  );
  const { current, replyTo } = JSON.parse(prompt.split('\n').at(-1)!);
  assert.equal(current.external, undefined);
  assert.equal(replyTo.external, true);
});
