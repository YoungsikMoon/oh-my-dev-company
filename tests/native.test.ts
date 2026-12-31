import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import test, { type TestContext } from 'node:test';
import { readAccountCommand } from '../apps/server/native-account.ts';
import { productVersion } from '../packages/contracts/product.ts';
import { defaultTeam } from '../packages/contracts/team.ts';
import { scenario } from '../apps/server/scenario.ts';
import { simulate } from '../apps/server/workflow.ts';
import type { AiSettingsData, AiGlobalSettings } from '../packages/contracts/ai.ts';
import type {
  Change,
  FolderInfo,
  ListResult,
  Managed,
  PostDetail,
  Project,
  Result,
  Run,
} from '../packages/contracts/index.ts';

const executable = process.env.OFFICE_NATIVE_EXE;

test('계정 작업은 한 줄만 읽고 입력이 열려 있어도 완료된다', { timeout: 3000 }, async () => {
  const input = new PassThrough();
  const result = readAccountCommand(input, async (request, signal) => {
    assert.deepEqual(request, { op: 'logout', body: { version: 5 } });
    assert.equal(signal.aborted, false);
    return 'ok';
  });
  input.write('{"op":"logout",');
  input.write('"body":{"version":5}}\n');
  assert.equal(await result, 'ok');
  assert.equal(input.destroyed, true);
});

test('로그인 도중 창이나 요청을 닫으면 진행 중인 작업만 취소한다', { timeout: 3000 }, async () => {
  const input = new PassThrough();
  let attempts = 0;
  const result = readAccountCommand(input, async (_, signal) => {
    attempts++;
    assert.equal(signal.aborted, false);
    const interrupted = new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true }),
    );
    input.end();
    await interrupted;
    signal.throwIfAborted();
  });
  input.write('{"op":"login"}\n');
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(attempts, 1);
  assert.equal(input.destroyed, true);
});

test('요청을 받기 전에 파이프가 끊어지면 계정 작업을 시작하지 않는다', async () => {
  const input = new PassThrough();
  let attempted = false;
  const result = readAccountCommand(input, async () => {
    attempted = true;
  });
  input.end();
  await assert.rejects(result);
  assert.equal(attempted, false);
});

async function launch(t: TestContext, exe: string) {
  const server = spawn(exe, ['--demo'], {
    cwd: new URL('../', import.meta.url),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const closed = new Promise<number | null>((resolve) => server.once('close', resolve));
  t.after(async () => {
    server.stdin.end();
    const force = setTimeout(() => server.kill(), 5000);
    try {
      assert.equal(await closed, 0, '표준 입력을 닫으면 서버가 정상 종료되어야 합니다.');
    } finally {
      clearTimeout(force);
    }
  });

  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('네이티브 서버 시작 시간 초과')), 15000);
    server.once('error', reject);
    server.once('close', () => {
      clearTimeout(timer);
      reject(new Error('주소 출력 전에 서버가 종료되었습니다.'));
    });
    createInterface({ input: server.stdout }).on('line', (line) => {
      if (/^http:\/\/127\.0\.0\.1:\d+\/board$/.test(line.trim())) {
        clearTimeout(timer);
        resolve(new URL(line.trim()).origin);
      }
    });
  });
}

async function session(origin: string) {
  const api = origin + '/api/v1';
  const client = { 'X-Office-Client': 'board', origin };
  const send = (path: string, init: RequestInit = {}) =>
    fetch(api + path, { signal: AbortSignal.timeout(10000), ...init });
  assert.equal((await send('/session')).status, 403);
  assert.equal((await send('/posts', { headers: client })).status, 401);
  const response = await send('/session', { headers: client });
  assert.equal(response.status, 200);
  const setCookie = response.headers.get('set-cookie');
  assert(setCookie && setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Strict'));
  const cookie = setCookie.split(';')[0];
  const session = await response.json();
  assert.equal(session.demo, true);
  assert.equal(session.version, productVersion);
  assert.equal(session.liveDevelopment, false);
  assert.equal(session.synthetic, true);
  assert.equal(session.readOnlyCodex, true);
  const headers = { ...client, cookie };
  assert.equal(
    (await send('/posts', { headers: { ...headers, origin: 'https://example.invalid' } })).status,
    403,
  );
  assert.equal((await send('/posts', { headers: { cookie } })).status, 403);
  async function request<T = Managed>(
    path: string,
    body?: object,
    status = 200,
    key: string = randomUUID(),
  ): Promise<T> {
    const reply = await send(path, {
      headers: {
        ...headers,
        ...(body && { 'Content-Type': 'application/json', 'Idempotency-Key': key }),
      },
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    });
    const data = await reply.json();
    assert.equal(reply.status, status, path + ' ' + (data.message ?? ''));
    if (status >= 400) assert(data.message, '오류 안내 누락');
    return data;
  }
  // EventSource authenticates with the session cookie alone.
  const subscribe = (after: number) =>
    send('/events?after=' + session.cursor, {
      headers: { cookie, 'Last-Event-ID': String(after) },
    });
  return { request, subscribe };
}

test(
  '외부 작업 · 실제 네이티브 HTTP에서 한 번만 등록하고 최종 보고를 대표 검토로 보낸다',
  { skip: !executable && 'OFFICE_NATIVE_EXE 미지정', timeout: 30000 },
  async (t) => {
    assert(executable);
    const { request } = await session(await launch(t, executable));
    const sample = await request<Run>('/runs/r1');
    const project = (await request<Project[]>('/projects')).find((p) => p.id === 'p-demo')!;
    const path = '/external-posts';
    const key = randomUUID();
    const input = {
      projectId: project.id,
      boardId: sample.settings!.boardId,
      projectVersion: project.version,
      title: '외부 작업 검증',
      instruction: '조회 성능을 검증해 주세요.',
      report: '가'.repeat(12000),
      details: {
        summary: '목록을 더 빨리 엽니다.',
        checks: [{ name: '동시 접속', status: 'failed' }],
        files: [{ path: 'src/list.ts', added: 1, removed: 0 }],
        commits: [{ id: 'a1b2c3d4' }],
        original: 'unknown',
      },
    };
    await request(path, { ...input, completed: true }, 422);
    await request(path, { ...input, details: { approval: true } }, 422);
    const saved = await request<Result>(path, input, 201, key);
    assert.deepEqual(await request<Result>(path, input, 201, key), saved);
    await request(path, { ...input, report: '다른 결과' }, 409, key);
    const detail = await request<PostDetail>('/posts/' + saved.postId);
    assert.equal(detail.external, 1);
    assert.equal(detail.externalCheck, 'failed');
    assert.deepEqual(detail.assignees, []);
    assert.equal(detail.comments.length, 1);
    assert.equal(detail.comments[0].body, input.report);
    assert.equal(detail.comments[0].external, 1);
    const list = await request<ListResult>('/posts?status=pendingReview');
    assert.equal(list.items.filter((p) => p.id === saved.postId).length, 1);
    const run = await request<Run>('/runs/' + saved.runId);
    assert.equal(run.settings?.external, true);
    assert.deepEqual(run.settings?.externalReport, input.details);
    assert.equal(run.settings?.live, undefined);
    assert.deepEqual(
      run.events.map((e) => e.kind),
      ['round.closed'],
    );
    assert.equal(run.events[0].report?.id, detail.comments[0].id);
  },
);

test(
  '대표 초안 · 네이티브 세션에서 전송 결과 대기와 중복 저장을 구별한다',
  { skip: !executable && 'OFFICE_NATIVE_EXE 미지정', timeout: 30000 },
  async (t) => {
    assert(executable);
    const { request } = await session(await launch(t, executable));
    const path = '/projects/p-tools/drafts';
    const scope = { kind: 'task' };
    const read = { op: 'read', scope };
    const save = { op: 'save', scope, text: '  배송 실험\n', revision: 0 };
    const key = randomUUID();
    assert.deepEqual(await request(path, read), { revision: 0 });
    const first = await request<{ text: string; revision: number }>(path, save, 200, key);
    assert.equal(first.text, save.text);
    assert.equal(first.revision, 1);
    assert.deepEqual(await request(path, save, 200, key), first);
    await request(path, save, 409);
    for (const text of [
      'token=example',
      'Authorization: Basic demo',
      'Cookie: session=example',
      'access_key=synthetic',
      'xoxb-demo',
    ])
      await request(path, { ...save, revision: 1, text }, 422);
    await request(path, { ...read, scope: { kind: 'comment', postId: 'absent' } }, 404);
    const pending = await request<{ uncertain: boolean }>(path, {
      ...save,
      revision: 1,
      op: 'prepare',
      requestKey: randomUUID(),
    });
    assert.equal(pending.uncertain, true);
    assert.deepEqual(await request(path, read), pending);
    assert.deepEqual(await request(path, { op: 'clear', scope, revision: 2 }), { revision: 3 });
  },
);

// Read full SSE frames across arbitrary TCP chunk boundaries.
async function throughClose(stream: Response) {
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type') ?? '', /^text\/event-stream/);
  const reader = stream.body!.getReader();
  const decoder = new TextDecoder();
  const changes: Change[] = [];
  let pending = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      assert(!done, '회차 종료 전 알림이 끊겼습니다.');
      const frames = (pending + decoder.decode(value, { stream: true })).split(/\r?\n\r?\n/);
      pending = frames.pop()!;
      for (const frame of frames) {
        const data = frame.match(/^data:\s?(.+)$/m);
        if (!data) continue;
        const change: Change = JSON.parse(data[1]);
        assert.equal(Number(frame.match(/^id:\s?(\d+)$/m)?.[1]), change.id);
        changes.push(change);
        if (change.kind === 'round.closed') return changes;
      }
    }
  } finally {
    await reader.cancel();
  }
}

function comparePlan(run: Run, expected: ReturnType<typeof scenario>) {
  const events = run.events.map(({ createdAt, ...event }) => {
    assert(Number.isFinite(Date.parse(createdAt)));
    // The published report has a durable comment ID instead of the plan's round-local alias.
    if (event.report) event.report = { ...event.report, id: 'c' + run.round };
    return event;
  });
  assert.deepEqual({ events, evidence: run.evidence }, expected);
}

test(
  '같은 요청을 보낼 때 앞뒤 BOM은 무시하고 본문 안의 문자 차이는 구분한다',
  { skip: !executable && 'OFFICE_NATIVE_EXE 미지정', timeout: 30000 },
  async (t) => {
    assert(executable);
    const { request } = await session(await launch(t, executable));
    const padded = '\uFEFF \n\uFEFF확인 사항\u00A0\uFEFF\t';
    const input = {
      projectId: 'p-tools',
      mode: 'analysis',
      title: '재전송',
      instruction: padded.trim(),
    };
    const post = (instruction: string, status = 201) =>
      request<Result>('/posts', { ...input, instruction }, status, 'bom-post');
    const saved = await post(input.instruction);
    assert.deepEqual(await post(padded), saved);
    await post('확인\uFEFF 사항', 409);
    await post('\u0085확인 사항', 409);
    await post(' \uFEFF\t', 422);
    await request('/posts', { ...input, title: '\uFEFF' + '가'.repeat(90) }, 422);
    const list = (q = '') => request<ListResult>('/posts?projectId=p-tools' + q);
    assert.equal((await list()).total, 1);
    assert.equal((await list('&q=%C2%85')).total, 0);

    const path = '/posts/' + saved.postId;
    const comment = (body: string) =>
      request<Result>(path + '/comments', { body }, 201, 'bom-comment');
    const note = await comment(padded);
    assert.deepEqual(await comment(padded.trim()), note);
    const detail = await request<PostDetail>(path);
    const notes = detail.comments.filter((c) => c.kind === 'note');
    assert.deepEqual(
      notes.map((c) => c.body),
      [padded.trim()],
    );

    const sample = await request<PostDetail>('/posts/b26');
    const image = 'data:image/jpeg;base64,/9j/2Q==';
    const upload = await request<{ id: string }>('/posts/b26/chat-images', { images: [image] });
    await request(path + '/comments', { body: '다른 업무', chatImagesId: upload.id }, 409);
    const withImage = await request<Result>(
      '/posts/b26/comments',
      { body: '참고', chatImagesId: upload.id },
      201,
    );
    const photoPath = '/comments/' + withImage.commentId + '/images';
    await request(path + photoPath, undefined, 404);
    assert.deepEqual(await request('/posts/b26' + photoPath), [image]);
    assert.deepEqual(await request('/posts/b26/comments/' + withImage.commentId + '/files'), {
      files: [],
    });
    const photoPost = await request<PostDetail>('/posts/b26');
    assert.equal(photoPost.comments.at(-1)?.imageCount, 1);
    assert.ok(!JSON.stringify(photoPost).includes('base64'));
    await request('/posts/b26/comments', { body: '재사용', chatImagesId: upload.id }, 409);
    const second = await request<{ id: string }>('/posts/b26/chat-images', {
      images: [image, image],
    });
    const follow = (instruction: string) =>
      request<Result>(
        '/posts/b26/follow-ups',
        {
          reportId: sample.comments[0].id,
          chatImagesId: second.id,
          expectedRound: sample.round,
          expectedVersion: sample.version,
          mode: 'analysis',
          instruction,
        },
        201,
        'bom-follow',
      );
    const next = await follow(padded);
    assert.deepEqual(await request('/posts/b26/comments/' + next.commentId + '/images'), [
      image,
      image,
    ]);
    assert.deepEqual(await follow(padded.trim()), next);
    assert.equal((await request<PostDetail>('/posts/b26')).round, sample.round + 1);
  },
);

test(
  '네이티브 채팅은 파일과 이미지를 묶어 한 번만 저장하고 종류별로 조회한다',
  { skip: !executable && 'OFFICE_NATIVE_EXE 미지정', timeout: 30000 },
  async (t) => {
    assert(executable);
    const { request } = await session(await launch(t, executable));
    const path = '/posts/b26';
    const image = 'data:image/jpeg;base64,/9j/2Q==';
    const files = [
      { name: '요청서.md', text: '자료원문검증' },
      { name: '화면.tsx', text: '<p>보기</p>' },
    ];
    await request(path + '/chat-images', { files, images: Array(5).fill(image) }, 422);
    await request(path + '/chat-images', { files: [{ ...files[0], name: '../a.md' }] }, 422);
    await request(
      path + '/director',
      { purpose: 'chat', text: '검토', files, shareFiles: true },
      403,
    );
    for (const images of [[image], []]) {
      const upload = await request<{ id: string }>(path + '/chat-images', {
        files,
        ...(images.length && { images }),
      });
      const body = { body: '자료 첨부', chatImagesId: upload.id };
      const key = randomUUID();
      const note = await request<Result>(path + '/comments', body, 201, key);
      assert.deepEqual(await request(path + '/comments', body, 201, key), note);
      await request(path + '/comments', body, 409);
      const detail = await request<PostDetail>(path);
      assert.equal(detail.comments.at(-1)?.imageCount, images.length || undefined);
      assert.equal(detail.comments.at(-1)?.fileCount, files.length);
      assert.doesNotMatch(JSON.stringify(detail), /요청서\.md|자료원문검증|base64/);
      const comment = '/comments/' + note.commentId;
      assert.deepEqual(await request(path + comment + '/images'), images);
      assert.deepEqual(await request(path + comment + '/files'), { files });
      await request('/posts/other' + comment + '/files', undefined, 404);
    }
  },
);

test(
  '네이티브 서버에서 도메인과 채널을 생성·이동하고 기존 모의 보고와 업무 범위를 검증한다',
  { skip: !executable && 'OFFICE_NATIVE_EXE 미지정', timeout: 60000 },
  async (t) => {
    assert(executable);
    const { request } = await session(await launch(t, executable));
    const path = '/projects/p-demo/domains';
    const get = async () => (await request<Project[]>('/projects')).find((p) => p.id === 'p-demo')!;
    const initial = await get();
    const sample = await request<Run>('/runs/r1');
    const boardId = sample.settings!.boardId;
    const command = {
      version: initial.version,
      op: 'create',
      items: [{ name: '설문', presets: [] }, { name: '회원' }],
    };
    const created = await request(path, command, 200, 'native-domain');
    assert.deepEqual(await request(path, command, 200, 'native-domain'), created);
    await request(path, command, 409);
    const [base, survey, member] = (await get()).domains!;
    assert.equal(survey.id, created.domainId);
    assert.equal(survey.share, false);
    assert.deepEqual(survey.memories, []);
    const move = { op: 'move', boardId, targetId: member.id, version: created.version };
    await request(path, move, 409);
    const moved = await request(path, { ...move, targetId: survey.id });
    const scope = '?projectId=p-demo&domainId=' + survey.id;
    assert.equal(
      (await request<ListResult>('/posts' + scope + '&q=' + encodeURIComponent('설문'))).total,
      1,
    );
    await request('/posts?domainId=' + survey.id, undefined, 422);
    await request('/posts?projectId=p-tools&domainId=' + survey.id, undefined, 404);
    await request(
      '/posts?projectId=p-demo&domainId=' + member.id + '&boardId=' + boardId,
      undefined,
      404,
    );
    assert.deepEqual(await request('/runs/r1' + scope), sample);
    const add = {
      name: '임시 채널',
      icon: 'folder',
      active: true,
      archived: false,
      workflow: 'general',
      collaboration: '분석',
      domainId: survey.id,
      version: moved.version,
    };
    await request('/projects/p-demo/boards', { ...add, domainId: null }, 422);
    const extra = await request('/projects/p-demo/boards', add);
    await request('/projects/p-demo/boards', { ...add, version: extra.version }, 409);
    await request('/projects/p-tools/boards', { ...add, version: 1 }, 404);
    const knowledge = await request(path, {
      version: extra.version,
      op: 'remember',
      domainId: survey.id,
      text: '검증한 정보',
    });
    const memories = (await get()).domains!.find((d) => d.id === survey.id)!.memories;
    assert.ok(Array.isArray(memories));
    assert.equal(memories[0].text, '검증한 정보');
    assert.equal(memories[0].stale, false);
    const archive = {
      version: knowledge.version,
      op: 'archive',
      domainId: survey.id,
      archived: true,
    };
    const hidden = await request(path, archive);
    assert.equal((await request<ListResult>('/posts')).total, 0);
    await request('/projects/p-demo/boards', { ...add, version: hidden.version }, 409);
    const restored = await request(path, { ...archive, version: hidden.version, archived: false });
    await request(path, {
      op: 'delete',
      domainId: survey.id,
      targetId: base.id,
      confirmName: survey.name,
      version: restored.version,
    });
    assert.equal((await get()).boards.find((b) => b.id === boardId)!.domainId, base.id);
    assert.deepEqual(await request('/runs/r1'), sample);
    await request('/runs/r1' + scope, undefined, 404);
  },
);

test(
  '네이티브 데모 서버에서 세션, 프로젝트, 모의 실행과 보고의 HTTP 계약을 지킨다',
  { skip: !executable && 'OFFICE_NATIVE_EXE 미지정', timeout: 60000 },
  async (t) => {
    assert(executable);
    const origin = await launch(t, executable);
    const board = await fetch(origin + '/board');
    assert.equal(board.status, 200);
    assert.equal(board.headers.get('cache-control'), 'no-store');
    assert.match(board.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    const html = await board.text();
    assert.match(html, /<title>Oh My Dev Company · 대표실<\/title>/);
    const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    assert(script);
    const js = await fetch(origin + script);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type') ?? '', /javascript/);
    await js.body?.cancel();
    assert.equal((await fetch(origin + '/apps/server/main.ts')).status, 404);
    const { request, subscribe } = await session(origin);
    await request('/posts?limit=101', undefined, 422);
    await request('/posts?status=all&status=done', undefined, 422);
    const sample = await request<Run>('/runs/r1');
    comparePlan(sample, scenario({ ...sample, mode: 'development', sample: true }));

    const temp = mkdtempDisposableSync(join(tmpdir(), 'office-native-'));
    t.after(() => temp.remove());
    const path = realpathSync.native(temp.path);
    const source = join(path, 'source.txt');
    writeFileSync(source, '원본', 'utf8');
    await request('/folders/inspect', { path: 'relative' }, 422);
    const folder = await request<FolderInfo>('/folders/inspect', { path });
    assert.equal(folder.path, path);
    const settings = {
      name: '통합 검증',
      description: '임시 프로젝트',
      icon: 'folder',
      color: '#4f46e5',
    };
    const registration = { ...settings, path, presets: ['development'] };
    const created = await request('/projects', registration, 201, 'register-1');
    assert.deepEqual(await request('/projects', registration, 201, 'register-1'), created);
    const { projectId, version } = created;
    const project = '/projects/' + projectId;
    const projects = () => request<Project[]>('/projects');
    const saved = (await projects()).find((p) => p.id === projectId);
    assert(saved);
    assert.deepEqual(saved.folder, folder);
    assert.equal(saved.members.length, 10);
    for (const { role, name, position, manager } of saved.members) {
      const profile = defaultTeam[role];
      assert.equal(name, profile.name);
      assert.equal(position, profile.position);
      assert.equal(manager, profile.manager);
    }
    const ai = await request<AiSettingsData>(project + '/ai');
    assert.equal(ai.version, 1);
    assert.equal(ai.project.enabled, false);
    assert.equal(ai.connection, null);
    const update = {
      version: ai.version,
      members: ai.members,
      project: { ...ai.project, instructions: '임시 환경에서만 검증', autoSkills: true },
    };
    const configured = await request<AiSettingsData>(project + '/ai', update, 200, 'ai-save-0001');
    assert.equal(configured.version, ai.version + 1);
    assert.equal(configured.project.autoSkills, true);
    assert.deepEqual(await request(project + '/ai'), configured);
    assert.deepEqual(await request(project + '/ai', update, 200, 'ai-save-0001'), configured);
    await request(project + '/ai', update, 409);
    await request(
      project + '/source-preview',
      { version: configured.version, title: '합계', instruction: '분석' },
      403,
    );
    for (const action of ['connect', 'login', 'logout']) {
      const path = '/ai/' + action;
      await request(project + path, { version: configured.version }, 404);
      await request(path, { version: configured.version }, 422, 'invalid');
      await request(path, { version: configured.version }, 403);
    }
    assert.deepEqual(await request('/ai/diagnostics'), { state: 'demo' });
    await request('/ai/diagnostics?path=other', undefined, 422);
    await request(project + '/choose-source', {}, 403);
    await request(project + '/check-environment', {}, 403);
    await request(project + '/check-environment', { path: 'other' }, 422);
    await request(project + '/choose-source', { path: 'elsewhere' }, 422);
    await request('/ai/discover', { version: configured.version }, 403);
    const global = await request<AiGlobalSettings>('/ai');
    assert.deepEqual(global, {
      system: ai.system,
      connection: null,
      inventory: null,
      version: configured.version,
    });
    const shared = {
      version: global.version,
      system: { ...global.system, instructions: '모든 프로젝트 공통' },
    };
    await request(project + '/ai', { ...update, ...shared }, 422);
    await request('/ai', { ...shared, project: update.project }, 422);
    const changed = await request<AiGlobalSettings>('/ai', shared, 200, 'global-settings-1');
    assert.deepEqual(await request('/ai'), changed);
    assert.deepEqual(await request('/ai', shared, 200, 'global-settings-1'), changed);
    assert.equal(changed.version, global.version + 1);
    assert.deepEqual(changed.system, shared.system);
    assert.deepEqual(await request(project + '/ai'), {
      ...configured,
      system: shared.system,
      version: changed.version,
    });
    await request(project + '/ai', { ...update, version: global.version }, 409);
    await request('/ai', shared, 409);
    const add = { kind: 'skill', name: '업무 확인', text: '화면에 노출하지 않는 본문' };
    const registrationBody = { version: changed.version, add };
    const added = await request<AiGlobalSettings>('/ai', registrationBody, 200, 'tool-add-1');
    assert.deepEqual(await request('/ai', registrationBody, 200, 'tool-add-1'), added);
    assert.deepEqual(await request('/ai'), added);
    assert.deepEqual((await request<AiSettingsData>(project + '/ai')).inventory, added.inventory);
    assert(!JSON.stringify(added).includes(add.text));
    assert.equal(added.inventory?.items[0].name, add.name);
    const server = await request<AiGlobalSettings>('/ai', {
      version: added.version,
      add: { kind: 'mcp', name: '서버', config: { url: 'https://example.invalid/mcp' } },
    });
    const endpoint = server.inventory!.items[0];
    await request(
      '/ai/mcp',
      { version: server.version, verify: endpoint.id, endpoint: endpoint.endpoint },
      403,
    );
    const after = await request<AiGlobalSettings>('/ai', {
      version: server.version,
      remove: endpoint.id,
    });
    const cleared = await request<AiGlobalSettings>('/ai', {
      version: after.version,
      remove: added.inventory!.items[0].id,
    });
    assert.equal(cleared.inventory, null);
    assert.deepEqual(cleared.system, changed.system);

    const input = {
      projectId,
      boardId: saved.boards[0].id,
      mode: 'development' as const,
      title: '주문 목록  필터',
      instruction: '취소한 뒤\n목록 조건을 유지해 주세요.',
      criteria: '회귀 검사 포함',
      restrictions: '원본 변경 금지',
    };
    await request('/posts', input, 422, 'short');
    await request(
      '/posts',
      { ...input, mode: 'analysis', live: { version: configured.version, turns: 3 } },
      403,
    );
    const live = { version: configured.version, turns: 5 };
    await request('/posts', { ...input, live }, 403);
    await request('/posts', input, 409, 'register-1');
    const list = () => request<ListResult>('/posts?projectId=' + projectId);
    const { cursor } = await list();
    const stream = await subscribe(cursor);
    const posted = await request<Result>('/posts', input, 201, 'post-key-1');
    assert.deepEqual(await request('/posts', input, 201, 'post-key-1'), posted);
    await request('/posts', { ...input, title: '다른 요청' }, 409, 'post-key-1');
    const changes = await throughClose(stream);
    const runPath = '/runs/' + posted.runId;
    const run = await request<Run>(runPath);
    assert.equal(run.status, 'succeeded');
    assert(run.settings && !run.settings.live);
    assert.equal(run.mode, 'development');
    comparePlan(run, simulate({ ...input, round: 1, settings: run.settings }));
    assert.deepEqual(
      changes,
      run.events.map(({ seq, kind }) => ({
        id: cursor + seq,
        projectId,
        postId: posted.postId,
        runId: posted.runId,
        seq,
        kind,
      })),
    );
    const history = await request<Run>(runPath + '?at=6');
    assert.deepEqual(history.events, run.events.slice(0, 6));
    assert.deepEqual(Object.keys(history.evidence), ['criteria-1']);
    assert.deepEqual(await request(runPath + '/events?after=6'), {
      seq: run.seq,
      events: run.events.slice(6),
    });
    await request(runPath + '?projectId=p-tools', undefined, 404);
    assert.equal((await list()).counts.unread, 1);
    const post = '/posts/' + posted.postId;
    const detail = await request<PostDetail>(post);
    assert.equal(detail.comments.length, 1);
    const byLead = await request<ListResult>(
      '/posts?sort=created&status=pendingReview&assignee=' + detail.assignees[0].id,
    );
    assert.equal(byLead.total, 1);
    assert.equal(byLead.statusCounts.pendingReview, 1);
    assert.equal(byLead.statusCounts.succeeded, 0);
    assert.deepEqual(byLead.items[0].assignees, detail.assignees);
    assert.equal(byLead.items[0].previewAt, detail.comments[0].createdAt);
    assert.equal(byLead.items[0].preview, detail.comments[0].body.slice(0, 200));
    assert.equal(byLead.items[0].approvalPending, false);
    await request('/posts?sort=invalid', undefined, 422);
    const [report] = detail.comments;
    assert.equal(report.id, run.events.at(-1)?.report?.id);
    assert.equal(report.body, run.events.at(-1)?.report?.summary);
    const director = {
      purpose: 'chat',
      text: '어떤 점을 검토했나요?',
      version: configured.version,
      expectedVersion: detail.version,
      runId: posted.runId,
      lastCommentId: report.id,
    };
    await request(post + '/director', director, 403);
    await request(post + '/director', { ...director, purpose: 'draft', text: '' }, 403);
    await request(post + '/director', director, 422, '');
    await request(post + '/director', { ...director, purpose: 'execute' }, 422);
    await request(post + '/director', { ...director, history: [] }, 422);
    const chatConsent = { version: configured.version, enabled: true };
    await request(project + '/director-setting', chatConsent, 403);
    await request(project + '/director-setting', chatConsent, 422, '');
    await request(project + '/director-setting', { ...chatConsent, enabled: 'yes' }, 422);
    assert.deepEqual(await request<PostDetail>(post), detail);
    await request(
      post + '/follow-ups',
      {
        reportId: report.id,
        expectedRound: detail.round,
        expectedVersion: detail.version,
        instruction: '후속 개발',
        mode: 'development',
        live,
      },
      403,
    );
    const approval = {
      base: 'a'.repeat(40),
      commit: 'b'.repeat(40),
      tree: 'c'.repeat(40),
      reportId: report.id,
    };
    await request(runPath + '/delivery', undefined, 403);
    await request(runPath + '/source?path=src%2Fmain.ts&line=1', undefined, 403);
    await request(runPath + '/source?path=a.ts&path=b.ts', undefined, 422);
    await request(runPath + '/source?path=a.ts&line=0', undefined, 422);
    await request(runPath + '/apply', approval, 403);
    await request(runPath + '/apply', approval, 422, '');
    await request(runPath + '/apply', { ...approval, reportId: null }, 422);
    await request(runPath + '/apply', { ...approval, commit: '' }, 422);
    await request(runPath + '/apply', { ...approval, path: source }, 422);
    assert.equal((await request<PostDetail>(post)).round, detail.round);
    const completion = {
      runId: posted.runId,
      reportId: report.id,
      expectedVersion: detail.version,
      expectedRevision: 0,
      completed: true,
    };
    const complete = post + '/completion';
    await request(complete, { ...completion, completed: 'true' }, 422);
    await request(complete, { ...completion, expectedVersion: detail.version + 1 }, 409);
    const accepted = await request<Result>(complete, completion, 200, 'complete-1');
    assert.deepEqual(accepted, { postId: posted.postId, runId: posted.runId });
    assert.deepEqual(await request(complete, completion, 200, 'complete-1'), accepted);
    const acceptedPost = await request<PostDetail>(post);
    assert.ok(acceptedPost.completedAt);
    assert.equal(acceptedPost.completionRevision, 1);
    assert.equal(acceptedPost.unread, false);
    assert.equal(acceptedPost.comments.length, detail.comments.length);
    const finished = await request<ListResult>(
      '/posts?projectId=' + projectId + '&status=succeeded',
    );
    assert.equal(finished.total, 1);
    assert.equal(finished.statusCounts.pendingReview, 0);
    await request(complete, { ...completion, expectedRevision: 1, completed: false });
    await request(complete, completion, 409);
    await request(complete, completion, 200, 'complete-1');
    const reopened = await request<PostDetail>(post);
    assert.equal(reopened.completedAt, null);
    assert.equal(reopened.completionRevision, 2);
    assert.equal((await list()).statusCounts.pendingReview, 1);
    await request('/reports/' + report.id + '/read', {});
    const reply = { body: '확인했습니다.', parentId: report.id };
    await request(post + '/comments', reply, 201);
    const updated = await request<PostDetail>(post);
    assert.equal(updated.unread, false);
    assert.equal(updated.comments[1].kind, 'reply');
    assert.equal(updated.comments[1].parentId, report.id);
    assert(!Object.hasOwn(updated.comments[1], 'director'));
    assert.equal(updated.version, detail.version);

    await request(project + '/delete', { version, confirmName: settings.name }, 409);
    const archived = await request(project + '/settings', { ...settings, version, archived: true });
    const confirmation = { version: archived.version, confirmName: settings.name };
    const deleted = await request(project + '/delete', confirmation, 200, 'delete-key-1');
    assert.deepEqual(
      await request(project + '/delete', confirmation, 200, 'delete-key-1'),
      deleted,
    );
    assert(!(await projects()).some((p) => p.id === projectId));
    await request(runPath, undefined, 404);
    assert.equal(readFileSync(source, 'utf8'), '원본');
  },
);
