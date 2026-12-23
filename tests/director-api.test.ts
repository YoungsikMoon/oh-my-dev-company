import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import test, { type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { directorSchema } from '../apps/server/directorModel.ts';
import { productVersion } from '../packages/contracts/product.ts';
import { createOffice } from '../apps/server/server.ts';
import type { Runner } from '../apps/server/team.ts';
import type { DirectorRequest, DirectorResponse } from '../packages/contracts/director.ts';

const projectId = 'p-tools';
const work = {
  projectId,
  mode: 'analysis' as const,
  title: '주문 합계',
  instruction: '취소 주문이 합계에 포함되는지 확인해 주세요.',
};

async function fixture(t: TestContext, ready = true) {
  const calls: Parameters<Runner>[0][] = [];
  const responses: Runner[] = [];
  function plan(
    kind: DirectorResponse['kind'],
    text: string,
    before?: (input: Parameters<Runner>[0]) => unknown,
  ) {
    responses.push(async (input) => {
      await before?.(input);
      const fix = kind === 'revise';
      return {
        text: JSON.stringify({
          kind,
          text,
          mode: fix ? 'development' : 'analysis',
          workflow: fix ? 'bug' : 'analysis',
        }),
      };
    });
  }
  const { app, store } = createOffice({
    database: ':memory:',
    seed: false,
    interval: 0,
    providers: {
      scan: () => assert.fail('대화 중 PC 검색'),
      connect: async () => ({
        version: 'test',
        ready: true,
        checkedAt: '1',
        login: 'chatgpt',
        message: '점검 완료',
        models: ['default-model', 'test-mini'].map((id, i) => ({
          id,
          name: id,
          efforts: ['low', 'medium'],
          defaultEffort: 'medium',
          isDefault: i === 0,
        })),
      }),
    },
    runner: async (input) => {
      calls.push(input);
      input.onEvent({ kind: 'thread', id: 'test' });
      const run = responses.shift();
      assert.ok(run, '예상하지 않은 모델 호출');
      return run(input);
    },
  });
  t.after(async () => {
    // After a streamed response is aborted, fetch can pre-open an unused
    // replacement socket. Only this fixture owns the in-memory server.
    app.server.closeAllConnections();
    await app.close();
  });
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const base = origin + '/api/v1';
  const headers = { 'X-Office-Client': 'board', origin };
  const session = await fetch(base + '/session', { headers });
  assert.equal((await session.json()).version, productVersion);
  const cookie = session.headers.get('set-cookie')!.split(';')[0];
  async function post<T>(
    url: string,
    body: object,
    status = 200,
    key: string = randomUUID(),
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetch(base + url, {
      method: 'POST',
      headers: { ...headers, cookie, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
      signal,
    });
    const result = await response.json();
    assert.equal(response.status, status, url + ' ' + (result.message ?? ''));
    return result;
  }
  const { postId, runId } = store.create(randomUUID(), work);
  assert.ok(runId);
  while (store.tick()) {
    /* Complete a local report without invoking Codex. */
  }
  const detail = () => store.detail(postId);
  const version = () => store.ai(projectId).version;
  const toggle = (enabled: boolean, v = version(), status = 200, key?: string) =>
    post<{ enabled: boolean; version: number }>(
      '/projects/' + projectId + '/director-setting',
      { version: v, enabled },
      status,
      key,
    );
  const connect = () => post('/ai/connect', { version: version() });
  if (ready) {
    await connect();
    await toggle(true);
  }
  function request(patch: Partial<DirectorRequest> = {}): DirectorRequest {
    const data = detail();
    return {
      purpose: 'chat',
      text: '어떤 경우에 잘못 계산되나요?',
      version: version(),
      expectedVersion: data.version,
      lastCommentId: data.comments.at(-1)?.id ?? null,
      runId: data.runId,
      ...patch,
    };
  }
  const send = (body: DirectorRequest, status = 200, key?: string, signal?: AbortSignal) =>
    post<DirectorResponse>('/posts/' + postId + '/director', body, status, key, signal);
  const discuss = (requestKey: string, signal: AbortSignal, suffix = '') =>
    fetch(base + '/projects/' + projectId + '/task-plan' + suffix, {
      method: 'POST',
      headers: {
        ...headers,
        cookie,
        'Content-Type': 'application/json',
        'Idempotency-Key': requestKey,
      },
      body: JSON.stringify({
        purpose: 'discuss',
        version: version(),
        projectVersion: store.projects().find((p) => p.id === projectId)!.version,
        boardId: detail().boardId,
        messages: [{ role: 'user', text: '주문 목록에 합계를 추가하려는데 어떤 방식이 좋을까요?' }],
      }),
      signal,
    });
  return {
    calls,
    plan,
    store,
    postId,
    runId,
    detail,
    version,
    toggle,
    connect,
    request,
    send,
    discuss,
    responses,
  };
}

test(
  '새 업무 의논은 응답이 끝나기 전부터 공개 문장만 보내며 등록과 중복 호출을 막는다',
  { timeout: 12000 },
  async (t) => {
    const { store, calls, responses, discuss, detail } = await fixture(t);
    const before = detail(),
      cursor = store.cursor();
    const key = randomUUID();
    assert.equal((await discuss('short', t.signal)).status, 422);
    assert.equal((await discuss(key, t.signal, '?extra=1')).status, 422);
    assert.equal(calls.length, 0);
    const text = '목록 하단에 합계를 표시하는 방법을 권장합니다.';
    const output = JSON.stringify({
      kind: 'answer',
      text,
      title: '',
      instruction: '',
      criteria: '',
      restrictions: '',
      mode: 'analysis',
      workflow: 'general',
      channel: 'C1',
      options: [],
    });
    const events = new EventEmitter();
    responses.push(async ({ onDelta, signal }) => {
      const done = once(events, 'finish', { signal });
      onDelta!(output);
      await done;
      return { text: output };
    });
    const result = await discuss(key, t.signal);
    assert.equal(result.status, 200);
    assert.match(result.headers.get('content-type')!, /^application\/x-ndjson/);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    const reader = result.body!.pipeThrough(new TextDecoderStream()).getReader();
    let all = '';
    try {
      while (!all.includes('"type":"delta"')) {
        const part = await reader.read();
        assert.equal(part.done, false, all);
        all += part.value;
      }
      assert.ok(!all.includes('"type":"result"'));
      assert.equal((await discuss(randomUUID(), t.signal)).status, 409);
    } finally {
      events.emit('finish');
    }
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      all += part.value;
    }
    const lines = all
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(lines[0].type, 'status');
    assert.equal(
      lines
        .filter((line) => line.type === 'delta')
        .map((line) => line.text)
        .join(''),
      text,
    );
    assert.deepEqual(lines.at(-1), {
      type: 'result',
      value: { kind: 'answer', text, options: [] },
    });
    assert.doesNotMatch(all, /C1|default-model|test-mini/);
    const duplicate = await (await discuss(key, t.signal)).text();
    assert.match(duplicate, /"type":"error"/);
    assert.equal(calls.length, 1);
    assert.deepEqual(detail(), before);
    assert.equal(store.cursor(), cursor);
  },
);

test(
  '새 업무 의논 스트림을 닫으면 모델을 중단하고 대화 요청 잠금을 해제한다',
  { timeout: 12000 },
  async (t) => {
    const { responses, discuss, toggle } = await fixture(t);
    const controller = new AbortController(),
      events = new EventEmitter();
    const started = once(events, 'started', { signal: t.signal });
    const stopped = once(events, 'stopped', { signal: t.signal });
    responses.push(async ({ signal }) => {
      const aborted = once(signal, 'abort', { signal: t.signal });
      events.emit('started');
      await aborted;
      events.emit('stopped');
      throw new Error('cancelled');
    });
    const response = await discuss(randomUUID(), controller.signal);
    await started;
    controller.abort();
    await assert.rejects(response.text(), { name: 'AbortError' });
    await stopped;
    await setImmediate();
    assert.equal((await toggle(false)).enabled, false);
  },
);

test('공유한 도메인의 대화·보완·초안에는 관련 지식만 포함하고 로컬 댓글과 모의 근거, 파일 설정을 제외한다', async (t) => {
  const { calls, plan, store, postId, runId, detail, request, send } = await fixture(t);
  const project = () => store.projects().find((item) => item.id === projectId)!;
  const configure = (patch: object) =>
    store.configure(randomUUID(), 'domains', projectId, { ...patch, version: project().version });
  const fields = {
    name: '거래 정산',
    share: true,
    instructions: '원 단위 반올림 유지',
    paths: ['private/payroll.ts'],
    tables: ['hidden_amounts'],
  };
  const { domainId } = configure({ op: 'create', items: [{ ...fields, presets: [] }] });
  configure({ op: 'move', boardId: detail().boardId, targetId: domainId });
  configure({ op: 'remember', domainId, text: '취소 주문은 부분 취소를 구분한다.' });
  configure({ op: 'remember', domainId, text: '주문 모의결과', postId, runId });
  configure({ op: 'remember', domainId, text: '홍보용 이미지 담당자' });
  configure({ op: 'remember', domainId, text: '주문 password=mask-this-value' });
  store.comment(randomUUID(), postId, '주문 개인 메모');
  await send(request({ projectVersion: project().version - 1 }), 409);
  assert.equal(calls.length, 0);
  plan('revise', '부분 취소까지 검토해 주세요.');
  assert.equal((await send(request({ projectVersion: project().version }))).kind, 'revise');
  plan('draft', '주문 반올림 검토');
  await send(request({ purpose: 'draft', text: '' }));
  for (const { prompt } of calls) {
    assert.match(prompt, /거래 정산/);
    assert.match(prompt, /원 단위 반올림 유지/);
    assert.match(prompt, /부분 취소를 구분/);
    assert.doesNotMatch(
      prompt,
      /모의결과|개인 메모|홍보용|hidden_amounts|payroll\.ts|mask-this-value/,
    );
  }
  plan('answer', '권한 변경 후 저장하면 안 되는 답변', () => {
    configure({ op: 'update', domainId, fields: { ...fields, share: false } });
  });
  await send(request(), 409);
  assert.doesNotMatch(JSON.stringify(detail()), /권한 변경 후/);
  plan('answer', '확인했습니다.');
  await send(request());
  assert.doesNotMatch(calls.at(-1)!.prompt, /거래 정산|반올림 유지|부분 취소를 구분|개인 메모/);
});

test('AI 기술이사는 해당 업무의 이전 대화와 답글 대상을 읽고 새 작업 없이 답변을 저장한다', async (t) => {
  const { calls, plan, store, postId, runId, detail, request, send } = await fixture(t);
  store.create(randomUUID(), { ...work, instruction: '다른 업무의 비공개 내용' });
  store.comment(randomUUID(), postId, 'password=sensitive-example');
  const local = store.comment(randomUUID(), postId, '서버에만 보관하는 메모');
  store.comment(randomUUID(), postId, '개인 메모에 남긴 답글', local.commentId);
  await send(request({ parentId: local.commentId }), 409);
  assert.equal(calls.length, 0);
  const before = detail();
  const run = store.run(runId);
  const cursor = store.cursor();
  const question = request();
  const text = '취소 주문의 금액을 제외하는 처리가 누락될 수 있습니다.';
  plan('answer', text);
  const result = await send(question);
  assert.equal(result.kind, 'answer');
  assert.equal(result.postId, postId);
  const [note, answer] = detail().comments.slice(before.comments.length);
  assert.equal(note.id, result.commentId);
  assert.equal(note.kind, 'note');
  assert.equal(note.body, question.text);
  assert.equal(note.director, undefined);
  assert.equal(answer.id, result.answerId);
  assert.equal(answer.director, true);
  assert.equal(answer.kind, 'reply');
  assert.equal(answer.parentId, note.id);
  assert.equal(answer.body, text);
  assert.deepEqual(
    store.changes(cursor).map((e) => e.kind),
    ['comment.created'],
  );
  plan('clarify', '전체 취소와 부분 취소 중 어느 경우인가요?');
  const follow = request({ text: '그것도 확인해 주세요.', parentId: answer.id });
  const second = await send(follow);
  const latest = detail();
  assert.equal(latest.comments.at(-2)?.parentId, answer.id);
  assert.equal(latest.comments.at(-1)?.director, true);
  assert.equal(latest.comments.at(-1)?.parentId, second.commentId);
  assert.equal(latest.comments.at(-1)?.body, second.text);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.model, 'test-mini');
    assert.equal(call.effort, 'low');
    assert.deepEqual(call.schema, directorSchema);
    assert.equal(call.webSearch, undefined);
    assert.equal(call.images, undefined);
    assert.doesNotMatch(
      call.prompt,
      /다른 업무의 비공개 내용|sensitive-example|서버에만 보관하는 메모|개인 메모에 남긴 답글/,
    );
  }
  const context = JSON.parse(calls[1].prompt.split('\n').at(-1)!);
  assert.equal(context.task.originalRequest, work.instruction);
  assert.equal(context.current.report.speaker, 'team');
  assert.equal(context.replyTo.text, text);
  assert.equal(context.message, follow.text);
  assert.deepEqual(
    context.recent
      .slice(-2)
      .map((turn: { speaker: string; text: string }) => [turn.speaker, turn.text]),
    [
      ['owner', question.text],
      ['director', text],
    ],
  );
  plan('comment', '');
  const saved = await send(request({ text: '기억해 두겠습니다.' }));
  assert.equal(saved.answerId, undefined);
  assert.equal(detail().comments.length, latest.comments.length + 1);
  assert.equal(detail().comments.at(-1)?.id, saved.commentId);
  assert.equal(detail().runId, runId);
  assert.equal(detail().version, before.version);
  assert.deepEqual(store.run(runId), run);
});

test('이번에 동의한 이미지만 모델에 전달하고 기록에서는 해당 글을 열 때만 조회한다', async (t) => {
  const { calls, plan, store, detail, request, send, postId } = await fixture(t);
  const image = 'data:image/jpeg;base64,/9j/2Q==';
  const images = [image, image];
  await send(request({ images }), 422);
  await send(request({ shareImages: true, images: ['https://example.org/a.png'] }), 422);
  await send(request({ shareImages: true, images: Array(7).fill(image) }), 422);
  assert.equal(calls.length, 0);
  plan('answer', '두 곳에 버튼이 있습니다.');
  const saved = await send(request({ shareImages: true, images }));
  assert.deepEqual(calls[0].images, images);
  assert.equal(detail().comments.at(-2)?.imageCount, 2);
  assert.ok(!JSON.stringify(detail()).includes(image));
  assert.deepEqual(store.commentImages(postId, saved.commentId!), images);
  assert.throws(() => store.commentImages(postId, saved.answerId!));
  assert.throws(() => store.commentImages('other', saved.commentId!));
  plan('draft', '두 버튼을 검토해 주세요.');
  await send(request({ purpose: 'draft', text: '' }));
  assert.equal(calls[1].images, undefined);
  const before = detail();
  plan('draft', '첨부한 화면의 간격을 검토하세요.');
  await send(request({ purpose: 'draft', text: '', shareImages: true, images }));
  assert.deepEqual(calls[2].images, images);
  assert.deepEqual(detail(), before);
  for (const call of calls) assert.ok(!call.prompt.includes(image));
});

test('이미지 임시 보관은 업무마다 분리하고 저장과 재전송은 한 글에 한 번만 연결한다', async (t) => {
  const { store, postId, detail, request, send, plan, calls } = await fixture(t);
  const image = 'data:image/jpeg;base64,/9j/2Q==';
  const other = store.create(randomUUID(), work).postId;
  const upload = store.stageChatImages(postId, { images: [image] });
  assert.throws(() => store.stageChatImages(postId, { images: [] }));
  assert.throws(() => store.stageChatImages(postId, { images: ['file:///private.jpg'] }));
  assert.throws(() => store.comment(randomUUID(), other, '다른 업무', undefined, upload.id));
  const key = randomUUID();
  const note = () => store.comment(key, postId, '개인 이미지', undefined, upload.id);
  const saved = note();
  assert.deepEqual(note(), saved);
  assert.throws(() => store.comment(key, postId, '개인 이미지'));
  assert.throws(() => store.comment(randomUUID(), postId, '재사용', undefined, upload.id));
  assert.equal(detail().comments.filter((c) => c.imageCount).length, 1);
  assert.deepEqual(store.commentImages(postId, saved.commentId!), [image]);
  plan('answer', '설명을 드립니다.');
  await send(request());
  assert.equal(calls[0].images, undefined);
  assert.doesNotMatch(calls[0].prompt, /개인 이미지|base64/);
  const p = detail();
  const { id } = store.stageChatImages(postId, { images: [image] });
  const follow = {
    reportId: p.comments.find((c) => c.kind === 'report')!.id,
    expectedRound: p.round,
    expectedVersion: p.version,
    mode: 'analysis' as const,
    instruction: '추가 검토',
    chatImagesId: id,
  };
  assert.throws(() => store.followUp(randomUUID(), postId, { ...follow, chatImagesId: upload.id }));
  assert.equal(detail().round, p.round);
  const next = store.followUp(randomUUID(), postId, follow);
  assert.deepEqual(store.commentImages(postId, next.commentId!), [image]);
  assert.ok(!JSON.stringify(store.run(next.runId!)).includes(image));
});

test('추가·보완 제안과 후속 프롬프트는 검토용으로만 반환하고 같은 키로 재호출하지 않는다', async (t) => {
  const { calls, plan, store, detail, request, send } = await fixture(t);
  const before = detail();
  const cursor = store.cursor();
  for (const kind of ['follow', 'revise', 'draft'] as const) {
    const text = '취소 주문의 합산 규칙을 확인하고 회귀 테스트를 추가해 주세요.';
    plan(kind, text);
    const body =
      kind === 'draft'
        ? request({ purpose: 'draft', text: '테스트도 포함' })
        : request({ text: '그렇게 해 주세요.' });
    const key = randomUUID();
    const proposal = await send(body, 200, key);
    assert.deepEqual(proposal, {
      kind,
      text,
      mode: kind === 'revise' ? 'development' : 'analysis',
      workflow: kind === 'revise' ? 'bug' : 'analysis',
      postId: before.id,
    });
    await send(body, 409, key);
  }
  assert.equal(calls.length, 3);
  assert.equal(calls[2].model, 'default-model');
  assert.equal(calls[2].effort, 'medium');
  assert.match(calls[2].prompt, /테스트도 포함/);
  assert.deepEqual(detail(), before);
  assert.equal(store.cursor(), cursor);
});

test('후속 지시를 검토하는 동안 새 댓글이 생기면 대화를 다시 확인해야 한다', async (t) => {
  const { store, postId, detail } = await fixture(t);
  const p = detail();
  const payload = {
    reportId: p.comments.find((c) => c.kind === 'report')!.id,
    expectedVersion: p.version,
    expectedRound: p.round,
    expectedLastCommentId: p.comments.at(-1)!.id,
    mode: 'analysis' as const,
    instruction: '처리 조건을 검토해 주세요.',
  };
  const note = store.comment(randomUUID(), postId, '다른 조건도 필요합니다.');
  assert.throws(() => store.followUp(randomUUID(), postId, payload), /대화가 변경/);
  assert.equal(detail().runId, p.runId);
  const updated = { ...payload, expectedLastCommentId: note.commentId };
  const key = randomUUID();
  const saved = store.followUp(key, postId, updated);
  assert.deepEqual(store.followUp(key, postId, updated), saved);
  assert.throws(() => store.followUp(key, postId, payload));
  assert.equal(detail().round, p.round + 1);
});

test('프로젝트 대화 동의, 로그인, 유효한 대화와 최신 설정을 모두 확인한 뒤에만 호출한다', async (t) => {
  const { calls, store, detail, version, toggle, connect, request, send } = await fixture(t, false);
  const before = detail();
  const v = version();
  const key = randomUUID();
  const on = await toggle(true, v, 200, key);
  assert.deepEqual(on, { version: v + 1, enabled: true });
  assert.deepEqual(await toggle(true, v, 200, key), on);
  assert.equal(store.ai(projectId).project.enabled, false);
  await send(request(), 409);
  await toggle(false);
  await connect();
  await send(request(), 409);
  const stale = request();
  await toggle(true);
  await send(stale, 409);
  await send(request({ runId: randomUUID() }), 409);
  await send(request({ parentId: randomUUID() }), 409);
  await send(request({ lastCommentId: null }), 409);
  await send(request({ text: 'password=do-not-send' }), 422);
  await send(request({ text: ' ' }), 422);
  await send({ ...request(), director: true } as DirectorRequest, 422);
  assert.equal(calls.length, 0);
  assert.deepEqual(detail(), before);
});

test('응답 도중 대화나 동의가 바뀌거나 초안 요청에 다른 결과가 오면 일부 댓글도 남기지 않는다', async (t) => {
  const { calls, plan, store, postId, detail, version, request, send } = await fixture(t);
  const before = detail();
  plan('answer', '초안 대신 답글');
  await send(request({ purpose: 'draft', text: '' }), 409);
  assert.deepEqual(detail(), before);
  plan('answer', '뒤늦은 답변', () => store.comment(randomUUID(), postId, '먼저 도착한 댓글'));
  await send(request(), 409);
  const updated = detail();
  assert.equal(updated.comments.length, before.comments.length + 1);
  assert.equal(updated.comments.at(-1)?.body, '먼저 도착한 댓글');
  plan('answer', '동의 철회 후 도착한 답변', () =>
    store.directorSetting(projectId, randomUUID(), { version: version(), enabled: false }),
  );
  await send(request(), 409);
  assert.equal(calls.length, 3);
  assert.deepEqual(detail(), updated);
});

test(
  '브라우저가 요청을 취소하면 모델을 중단하고 늦게 돌아온 응답을 버린다',
  { timeout: 10000 },
  async (t) => {
    const { calls, plan, detail, request, send } = await fixture(t);
    const before = detail();
    const controller = new AbortController();
    const events = new EventEmitter();
    const stopped = once(events, 'stopped', { signal: t.signal });
    plan('answer', '취소된 답변', async ({ signal }) => {
      controller.abort();
      await once(signal, 'abort', { signal: t.signal });
      events.emit('stopped');
    });
    const pending = send(request(), 200, randomUUID(), controller.signal);
    await assert.rejects(pending, { name: 'AbortError' });
    await stopped;
    await setImmediate();
    assert.equal(calls.length, 1);
    assert.deepEqual(detail(), before);
  },
);
