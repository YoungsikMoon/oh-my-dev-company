import assert from 'node:assert/strict';
import { get as httpGet } from 'node:http';
import test, { type TestContext } from 'node:test';
import { createOffice } from '../apps/server/server.ts';
import type { Change, ListResult, PostDetail, Result, Run } from '../packages/contracts/index.ts';

const input = {
  projectId: 'p-tools',
  title: '담당자 필터',
  instruction: '목록으로 돌아올 때 담당자 필터를 유지해 주세요.',
  mode: 'development',
};
const client = { 'X-Office-Client': 'board' };

async function office(t: TestContext, interval = 0) {
  const { app, store } = createOffice({ demo: true, database: ':memory:', seed: false, interval });
  t.after(() => app.close());
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const api = origin + '/api/v1';
  const session = await fetch(api + '/session', { headers: client });
  assert.equal(session.status, 200);
  const setCookie = session.headers.get('set-cookie');
  assert(setCookie && setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Strict'));
  const cookie = setCookie.split(';')[0];
  const { cursor, synthetic } = await session.json();
  assert.equal(synthetic, true);
  const headers = { ...client, cookie, origin };
  async function get<T>(path: string): Promise<T> {
    const response = await fetch(api + path, { headers });
    assert.equal(response.status, 200, path);
    return response.json();
  }
  async function post(path: string, key: string, body: object, status = 201): Promise<Result> {
    const response = await fetch(api + path, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status, path);
    return response.json();
  }
  return { api, cookie, cursor, get, post, store };
}

test('도메인 설정 API를 재전송하고 새 업무·회차·이벤트를 같은 범위로 조회한다', async (t) => {
  const { get, post, store } = await office(t);
  const path = '/projects/p-tools/domains';
  const payload = { version: 1, op: 'create', items: [{ name: '회원' }] };
  const saved = await post(path, 'create-group', payload, 200);
  assert.deepEqual(await post(path, 'create-group', payload, 200), saved);
  const project = store.projects().find((p) => p.id === 'p-tools')!;
  const domainId = project.domains!.find((domain) => domain.name === '회원')!.id;
  const boardId = project.boards.find((b) => b.domainId === domainId)!.id;
  const created = await post('/posts', 'scoped-task', { ...input, boardId });
  const scope = '?projectId=p-tools&domainId=' + domainId;
  assert.equal((await get<ListResult>('/posts' + scope)).total, 1);
  assert.equal((await get<PostDetail>('/posts/' + created.postId + scope)).boardId, boardId);
  const run = '/runs/' + created.runId;
  assert.equal((await get<Run>(run + scope)).id, created.runId);
  assert.ok((await get<{ events: unknown[] }>(run + '/events' + scope)).events.length);
});

test('세션 쿠키·클라이언트 헤더와 로컬 Host·Origin을 확인한다', async (t) => {
  const { api, cookie, post, get } = await office(t);
  // Use the raw HTTP client so the Host override is actually sent on the wire.
  const status = (path: string, headers: Record<string, string>) =>
    new Promise((resolve, reject) => {
      httpGet(api + path, { headers }, (res) => {
        res.destroy();
        resolve(res.statusCode);
      }).on('error', reject);
    });
  assert.equal(await status('/session', {}), 403);
  assert.equal(await status('/ai/diagnostics', client), 401);
  assert.equal(await status('/ai/diagnostics?path=other', { ...client, cookie }), 422);
  assert.deepEqual(await get('/ai/diagnostics'), { state: 'demo' });
  await post('/ai/login', 'demo-signin-001', { version: 1 }, 422);
  await post('/ai/logout', 'demo-signout-001', { version: 1 }, 422);
  await post('/projects/p-demo/choose-source', 'demo-source-001', {}, 422);
  assert.equal(await status('/posts', client), 401);
  assert.equal(await status('/events', {}), 401);
  assert.equal(await status('/posts', { cookie }), 403);
  assert.equal(await status('/session', { ...client, host: 'example.invalid' }), 403);
  assert.equal(
    await status('/posts', { ...client, cookie, origin: 'https://example.invalid' }),
    403,
  );
  assert.equal(await status('/events', { cookie, 'Sec-Fetch-Site': 'cross-site' }), 403);
  await post('/posts', 'short', input, 422);
  assert.equal((await get<ListResult>('/posts')).total, 0);
});

// TCP reads need not align with the boundary between two SSE records.
async function readChanges(response: Response, count: number) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const events: Change[] = [];
  let buffer = '';
  try {
    while (events.length < count) {
      const { done, value } = await reader.read();
      assert(!done, '이벤트 스트림이 예상보다 일찍 닫혔습니다.');
      const frames = (buffer + decoder.decode(value, { stream: true })).split(/\r?\n\r?\n/);
      buffer = frames.pop()!;
      for (const frame of frames) {
        const data = frame.match(/^data: (.+)$/m);
        if (!data) continue;
        const change: Change = JSON.parse(data[1]);
        assert.equal(Number(frame.match(/^id: (\d+)$/m)?.[1]), change.id);
        events.push(change);
        if (events.length === count) break;
      }
    }
    return events;
  } finally {
    await reader.cancel();
  }
}

test('SSE 재연결은 Last-Event-ID 다음부터 이어지고 종료 기록과 보고는 한 번만 남는다', async (t) => {
  const { api, cookie, cursor, post, get } = await office(t, 15);
  // Browser EventSource sends the cookie but cannot set X-Office-Client.
  const subscribe = (last?: number) =>
    fetch(api + '/events?after=' + cursor, {
      headers: { cookie, ...(last === undefined ? {} : { 'Last-Event-ID': String(last) }) },
      signal: AbortSignal.timeout(5000),
    });
  const live = await subscribe();
  const created = await post('/posts', 'post-key-1', input);
  assert.deepEqual(await post('/posts', 'post-key-1', input), created);
  await post('/posts', 'post-key-1', { ...input, title: '다른 내용' }, 409);
  const first = await readChanges(live, 6);
  const rest = await readChanges(await subscribe(first.at(-1)!.id), 11);
  const runPath = '/runs/' + created.runId;
  const run = await get<Run>(runPath);
  assert.equal(run.status, 'succeeded');
  assert.equal(run.seq, 17);
  assert.deepEqual(
    [...first, ...rest],
    run.events.map((event) => ({
      id: cursor + event.seq,
      projectId: input.projectId,
      postId: created.postId,
      runId: created.runId,
      seq: event.seq,
      kind: event.kind,
    })),
  );
  assert.deepEqual(
    run.events.flatMap((e) => e.add?.map((n) => n.id) ?? []),
    ['S', 'F', 'L', 'U', 'D', 'Q', 'D2', 'Q2'],
  );
  assert.equal(run.events[10].changes?.Q, 'changes_requested');
  assert.equal(run.events[14].verifiedTree, run.events[15].tree);
  const historical = await get<Run>(runPath + '?at=6');
  assert.equal(historical.status, 'running');
  assert.deepEqual(historical.events, run.events.slice(0, 6));
  assert.deepEqual(Object.keys(historical.evidence), ['criteria-1']);
  assert.deepEqual(await get(runPath + '/events?after=6'), {
    seq: 17,
    events: run.events.slice(6),
  });
  const list = await get<ListResult>('/posts');
  assert.equal(list.total, 1);
  assert.equal(list.counts.unread, 1);
  const detail = await get<PostDetail>('/posts/' + created.postId);
  assert.equal(detail.comments.length, 1);
  const byLead = await get<ListResult>(
    '/posts?sort=created&status=pendingReview&assignee=' + detail.assignees[0].id,
  );
  assert.equal(byLead.total, 1);
  assert.equal(byLead.statusCounts.pendingReview, 1);
  assert.equal(byLead.statusCounts.succeeded, 0);
  assert.equal(byLead.items[0].previewAt, detail.comments[0].createdAt);
  const report = detail.comments[0];
  assert.equal(report.kind, 'report');
  assert.equal(report.id, run.events[16].report?.id);
  assert.equal(report.body, run.events[16].report?.summary);
  assert.match(report.body, /합성 보고/);
});

test('답글과 읽음은 실행을 만들지 않고, 추가 지시와 중단은 재전송해도 한 번만 처리한다', async (t) => {
  const { post, get, store } = await office(t);
  const created = await post('/posts', 'post-key-2', input);
  const path = '/posts/' + created.postId;
  const detail = () => get<PostDetail>(path);
  // Step the synthetic clock without a race between cancellation and completion.
  for (let i = 1; i < 17; i++) assert(store.tick());
  const initial = await detail();
  const reportId = initial.comments[0].id;
  await post('/reports/' + reportId + '/read', 'read-key-1', {}, 200);
  await post(path + '/comments', 'reply-key-1', { body: '확인했습니다.', parentId: reportId });
  const replied = await detail();
  assert.equal(replied.unread, false);
  assert.equal(replied.runId, created.runId);
  assert.equal(replied.version, initial.version);
  assert.equal(replied.comments[1].kind, 'reply');
  assert.equal(replied.comments[1].parentId, reportId);
  assert.equal(store.tick(), false);
  const next = {
    reportId,
    expectedVersion: initial.version,
    expectedRound: 1,
    mode: 'analysis',
    instruction: '모바일 화면도 검토해 주세요.',
  };
  const follow = (key: string, status = 201) => post(path + '/follow-ups', key, next, status);
  const second = await follow('follow-key-1');
  assert.notEqual(second.runId, created.runId);
  assert.deepEqual(await follow('follow-key-1'), second);
  await follow('follow-key-2', 409);
  for (let i = 1; i < 6; i++) assert(store.tick());
  const secondPath = '/runs/' + second.runId;
  const cancel = (key: string, status = 200) => post(secondPath + '/cancel', key, {}, status);
  const stopped = await cancel('stop-key-1');
  assert.deepEqual(await cancel('stop-key-1'), stopped);
  await cancel('stop-key-2', 409);
  assert.equal(store.tick(), false);
  const run = await get<Run>(secondPath);
  assert.equal(run.status, 'cancelled');
  assert.equal(run.instruction, next.instruction);
  assert.equal(run.seq, 7);
  assert.deepEqual(run.events.at(-1)?.changes, { F: 'cancelled', U: 'cancelled', D: 'cancelled' });
  const final = await detail();
  assert.equal(final.round, 2);
  assert.deepEqual(
    final.comments.map((c) => c.kind),
    ['report', 'reply', 'instruction', 'report'],
  );
  assert.equal(final.comments[2].parentId, reportId);
  assert.deepEqual(
    final.comments.map((c) => c.mode),
    ['development', 'development', 'analysis', 'analysis'],
  );
  assert.equal(final.comments[3].id, stopped.commentId);
  assert.equal(final.comments[3].runId, second.runId);
});
