import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { unavailableReason } from '../apps/web/src/execution.ts';
import type { AiSettingsData, AiGlobalSettings } from '../packages/contracts/ai.ts';
import { createOffice } from '../apps/server/server.ts';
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

async function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'office-http-'));
  t.after(() => temp.remove());
  const { app, store } = createOffice({
    demo: true,
    database: ':memory:',
    seed: false,
    interval: 0,
  });
  t.after(() => app.close());
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const base = origin + '/api/v1';
  const headers = { 'X-Office-Client': 'board', origin };
  const session = await fetch(base + '/session', { headers });
  assert.equal(session.status, 200);
  const cookie = session.headers.get('set-cookie')!.split(';')[0];
  const { cursor } = await session.json();
  async function request<T = Managed>(
    path: string,
    body?: object,
    status = 200,
    key: string = randomUUID(),
  ): Promise<T> {
    const response = await fetch(base + path, {
      headers: {
        ...headers,
        cookie,
        ...(body && { 'Content-Type': 'application/json', 'Idempotency-Key': key }),
      },
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, path);
    if (status >= 400) assert(result.message, '오류 안내 누락');
    return result;
  }
  const path = realpathSync.native(temp.path);
  const input = {
    path,
    name: '제품 관리',
    description: '신제품 검토',
    color: '#4f46e5',
    icon: 'folder',
    presets: ['general'],
  };
  const subscribe = (after = cursor) =>
    fetch(base + '/events?after=' + after, {
      headers: { cookie },
      signal: AbortSignal.timeout(5000),
    });
  const projects = () => request<Project[]>('/projects');
  return { request, input, subscribe, projects, store };
}

test('프로젝트 없이 전역 규칙을 저장하고 다른 창에 변경 버전만 알리며 프로젝트 요청과 분리한다', async (t) => {
  const { request, projects, subscribe, input, store } = await fixture(t);
  // A fresh in-memory office always has three sample projects, even without sample posts.
  for (const { id, name, color, icon, description, version } of await projects()) {
    const path = '/projects/' + id;
    const closed = await request(path + '/settings', {
      name,
      color,
      icon,
      description,
      version,
      archived: true,
    });
    await request(path + '/delete', { version: closed.version, confirmName: name });
  }
  assert.deepEqual(await projects(), []);
  const before = await request<AiGlobalSettings>('/ai');
  assert.deepEqual(Object.keys(before).sort(), ['connection', 'inventory', 'system', 'version']);
  const reader = (await subscribe(store.cursor())).body!.getReader();
  const payload = {
    version: before.version,
    system: { ...before.system, instructions: '대표에게 간결하게 보고' },
  };
  const saved = await request<AiGlobalSettings>('/ai', payload, 200, 'global-save');
  try {
    let text = '';
    const decoder = new TextDecoder();
    while (!text.includes('event: ai.changed\ndata: ' + saved.version + '\n\n')) {
      const { value, done } = await reader.read();
      assert(!done);
      text += decoder.decode(value, { stream: true });
    }
    assert(!text.includes(payload.system.instructions));
  } finally {
    await reader.cancel();
  }
  assert.deepEqual(saved.system, payload.system);
  assert.deepEqual(await request('/ai'), saved);
  assert.deepEqual(await request('/ai', payload, 200, 'global-save'), saved);
  await request('/ai', payload, 409);
  await request('/ai', { ...payload, version: saved.version, project: {} }, 422);
  assert.deepEqual(await projects(), []);
  const { projectId } = await request('/projects', input, 201);
  const url = '/projects/' + projectId + '/ai';
  const project = await request<AiSettingsData>(url);
  assert.deepEqual(project.system, saved.system);
  const edit = {
    version: project.version,
    project: { ...project.project, instructions: '이 프로젝트만 적용' },
    members: {},
  };
  await request(url, { ...edit, system: before.system }, 422);
  await request(url + '/connect', { version: project.version }, 404);
  const local = await request<AiSettingsData>(url, edit);
  assert.equal(local.project.instructions, edit.project.instructions);
  assert.deepEqual(await request('/ai'), { ...saved, version: local.version });
  await request('/ai', { ...payload, version: local.version }, 200);
  assert.deepEqual((await request<AiSettingsData>(url)).project, local.project);
});

test('등록 후 Git을 초기화하거나 브랜치로 복귀하면 같은 프로젝트에서 개발을 지시할 수 있다', async (t) => {
  const { request, input, projects } = await fixture(t);
  const { projectId } = await request('/projects', input, 201);
  const project = (await projects()).find((p) => p.id === projectId)!;
  assert.equal(project.folder?.gitRoot, null);
  const ai = await request<AiSettingsData>('/projects/' + projectId + '/ai');
  ai.project.enabled = true;
  ai.project.sources = ['file.ts'];
  ai.connection = {
    ready: true,
    login: 'chatgpt',
    version: 'test',
    models: [],
    message: '',
    checkedAt: '1',
  };
  const inspect = () => request<FolderInfo>('/folders/inspect', { path: input.path });
  const blocked = (current?: FolderInfo) =>
    unavailableReason('codex', project, 'development', ai, current);
  assert.ok(blocked(await inspect()));
  assert.equal(unavailableReason('codex', project, 'analysis', ai), '');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@localhost', ...args], {
      cwd: input.path,
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      },
    });
  git('init', '--quiet', '--template=', '--initial-branch=main');
  writeFileSync(join(input.path, 'file.ts'), 'export const number = 1;\n');
  git('add', 'file.ts');
  git('commit', '-qm', 'initial');
  const current = await inspect();
  assert.equal(blocked(current), '');
  assert.ok(blocked({ ...current, path: join(input.path, 'other') }));
  assert.ok(blocked({ ...current, gitRoot: null }));
  git('switch', '--quiet', '--detach');
  const detached = await inspect();
  assert.ok(
    unavailableReason('codex', { ...project, folder: current }, 'development', ai, detached),
  );
  assert.ok(unavailableReason('codex', { ...project, folder: current }, 'development', ai));
  git('switch', '--quiet', '-c', 'feature');
  const latest = await inspect();
  assert.equal(latest.branch, 'feature');
  assert.equal(
    unavailableReason('codex', { ...project, folder: detached }, 'development', ai, latest),
    '',
  );
  assert.equal((await projects()).find((p) => p.id === projectId)?.folder?.gitRoot, null);
});

async function firstChange(stream: Response): Promise<Change> {
  assert.equal(stream.status, 200);
  const reader = stream.body!.getReader();
  const decoder = new TextDecoder();
  try {
    let data = '';
    while (true) {
      const { value, done } = await reader.read();
      assert(!done, '설정 변경 알림 누락');
      data += decoder.decode(value, { stream: true });
      const match = data.match(/^data: (.+)\r?\n/m);
      if (match) return JSON.parse(match[1]);
    }
  } finally {
    await reader.cancel();
  }
}

test('보관함에서만 현재 이름과 버전으로 삭제하고 원본 폴더와 새 등록을 보호한다', async (t) => {
  const { request, input, projects, subscribe, store } = await fixture(t);
  const file = join(input.path, 'source.txt');
  writeFileSync(file, '원본 파일', 'utf8');
  const { projectId, version } = await request('/projects', input, 201, 'register-me');
  const route = '/projects/' + projectId;
  const { name, color, icon, description } = input;
  const settings = { name, color, icon, description };
  const body = { version, confirmName: name };
  await request(route + '/delete', body, 409);
  const archived = await request(route + '/settings', { ...settings, version, archived: true });
  await request(route + '/delete', body, 409);
  await request(route + '/delete', { version: archived.version }, 422);
  await request(route + '/delete', { version: archived.version, confirmName: name + ' ' }, 422);
  await request(
    route + '/delete',
    { version: archived.version, confirmName: name, path: input.path },
    422,
  );
  const restored = await request(route + '/settings', {
    ...settings,
    version: archived.version,
    archived: false,
  });
  await request(route + '/delete', { ...body, version: archived.version }, 409);
  const latest = await request(route + '/settings', {
    ...settings,
    version: restored.version,
    archived: true,
  });
  assert.equal((await projects()).find((p) => p.id === projectId)?.archived, true);

  const stream = await subscribe(store.cursor());
  const reader = stream.body!.getReader();
  const confirmed = { ...body, version: latest.version };
  const deleted = await request(route + '/delete', confirmed, 200, 'delete-project');
  try {
    let data = '';
    const decoder = new TextDecoder();
    const expected = 'event: project.deleted\ndata: ' + JSON.stringify(projectId) + '\n\n';
    while (!data.includes(expected)) {
      const { value, done } = await reader.read();
      assert(!done, '다른 창의 삭제 알림 누락');
      data += decoder.decode(value, { stream: true });
    }
    assert.ok(!data.includes(name) && !data.includes(input.path));
  } finally {
    await reader.cancel();
  }
  assert.equal(deleted.projectId, projectId);
  assert.ok(!(await projects()).some((p) => p.id === projectId));
  await request(route + '/delete', confirmed, 404);
  await request('/projects', input, 409, 'register-me');
  await request(route + '/delete', body, 409, 'delete-project');
  assert.equal(readFileSync(file, 'utf8'), '원본 파일');
  const replacement = await request('/projects', input, 201);
  assert.notEqual(replacement.projectId, projectId);
  assert.deepEqual(await request(route + '/delete', confirmed, 200, 'delete-project'), deleted);
  assert.ok((await projects()).some((p) => p.id === replacement.projectId));
});

test('프로젝트 등록·수정과 채널 순서, 직원 변경을 HTTP로 저장하고 SSE로 알린다', async (t) => {
  const { request, input, subscribe, projects } = await fixture(t);
  const folder = await request<FolderInfo>('/folders/inspect', { path: input.path });
  assert.equal(folder.path, input.path);
  await request('/folders/inspect', { path: 'relative' }, 422);
  await request('/projects', { ...input, presets: [] }, 422);
  await request('/projects', { ...input, writeAllowed: true }, 422);

  const stream = await subscribe();
  const first = await request('/projects', input, 201, 'project-key-1');
  const notice = await firstChange(stream);
  assert.equal(notice.kind, 'project.changed');
  assert.equal(notice.projectId, first.projectId);
  assert(!notice.postId && !notice.runId && !JSON.stringify(notice).includes(input.name));
  assert.deepEqual(await request('/projects', input, 201, 'project-key-1'), first);
  await request('/projects', { ...input, name: '다른 프로젝트' }, 409, 'project-key-1');
  const root = '/projects/' + first.projectId;
  const current = async () => (await projects()).find((p) => p.id === first.projectId)!;
  const created = await current();
  assert.deepEqual(created.folder, folder);
  assert.equal(created.members.length, 10);
  assert.equal(created.boards.length, 1);

  const settings = {
    version: first.version,
    name: '개발 제품',
    description: '제품 출시',
    icon: 'star',
    color: '#105f58',
    archived: false,
  };
  const updated = await request(root + '/settings', settings);
  await request(root + '/settings', settings, 409);
  const board = {
    name: '기술 검토',
    workflow: 'analysis',
    icon: 'search',
    collaboration: '검토 후 보고',
    active: true,
    archived: false,
  };
  const domainId = created.boards[0].domainId;
  assert.ok(domainId && created.domains?.some((d) => d.id === domainId));
  await request(root + '/boards', { ...board, version: updated.version }, 422);
  const added = await request(root + '/boards', { ...board, domainId, version: updated.version });
  assert(added.boardId);
  const ids = [added.boardId, created.boards[0].id];
  await request(root + '/order', { version: added.version, ids: ids.slice(1) }, 422);
  const sorted = await request(root + '/order', { version: added.version, ids });
  const lead = created.members.find((m) => m.role === 'lead')!;
  await request(
    root + '/members',
    { version: sorted.version, member: { ...lead, active: false } },
    422,
  );
  await request(root + '/members', {
    version: sorted.version,
    member: { ...lead, name: '이기술' },
  });
  const saved = await current();
  assert.equal(saved.name, settings.name);
  assert.equal(saved.boards.find((b) => b.id === added.boardId)?.domainId, domainId);
  assert.deepEqual(
    saved.boards.map((b) => b.id),
    ids,
  );
  assert.equal(saved.members.find((m) => m.id === lead.id)?.name, '이기술');
});

test('회차별 업무 기준과 보고자를 고정하고 다른 프로젝트의 채널·회차 접근을 거부한다', async (t) => {
  const { request, input, projects, store } = await fixture(t);
  const { projectId, version } = await request('/projects', input, 201);
  const all = await projects();
  const project = all.find((p) => p.id === projectId)!;
  const other = all.find((p) => p.id !== projectId)!;
  const board = project.boards[0];
  const task = {
    projectId,
    boardId: board.id,
    title: '제품 출시 전 검토',
    instruction: '입력 폼을 확인해 주세요.',
    mode: 'analysis',
    criteria: '필수 항목 표시',
    restrictions: '원본 유지',
  };
  const scope = '?projectId=' + projectId + '&boardId=' + board.id;
  const mixed = '?projectId=' + other.id + '&boardId=' + board.id;
  await request('/posts' + mixed, undefined, 404);
  await request('/posts', { ...task, projectId: other.id }, 404);
  await request('/posts', { ...task, workflow: 'unknown' }, 422);
  await request('/posts', { ...task, criteria: '가'.repeat(1001) }, 422);
  const { postId, runId } = await request<Result>('/posts', task, 201);
  const path = '/posts/' + postId;
  const run = '/runs/' + runId;
  assert.equal((await request<ListResult>('/posts' + scope)).total, 1);
  await request(path + mixed, undefined, 404);
  await request(run + '?projectId=' + projectId + '&boardId=' + other.boards[0].id, undefined, 404);
  await request(run + '/events' + scope + '&postId=other', undefined, 404);
  const before = await request<Run>(run + scope);
  assert.equal(before.settings?.boardId, board.id);
  assert.equal(before.settings?.workflow, board.workflow);
  assert.equal(before.settings?.collaboration, board.collaboration);
  assert.equal(before.settings?.criteria, task.criteria);
  assert.equal(before.settings?.restrictions, task.restrictions);

  const members = '/projects/' + projectId + '/members';
  const lead = project.members.find((m) => m.role === 'lead')!;
  await request(members, { version, member: other.members[0] }, 404);
  const changed = await request(members, { version, member: { ...lead, name: '신임 이사' } });
  for (let step = 0; step < 20 && store.tick(); step++) {
    /* advance the isolated clock */
  }
  const completed = await request<Run>(run + scope);
  assert.equal(completed.status, 'succeeded');
  assert.deepEqual(completed.settings, before.settings);
  const post = await request<PostDetail>(path + scope);
  assert.equal(post.comments.length, 1);
  assert.equal(post.comments[0].leadName, lead.name);
  assert.equal(post.comments[0].body, completed.events.at(-1)?.report?.summary);

  const follow = {
    reportId: post.comments[0].id,
    expectedVersion: post.version,
    expectedRound: 1,
    mode: 'analysis',
    workflow: 'idea',
    instruction: '개선 아이디어도 정리해 주세요.',
  };
  const qa = project.members.find((m) => m.role === 'qa')!;
  const disabled = await request(members, {
    version: changed.version,
    member: { ...qa, active: false },
  });
  await request(path + '/follow-ups', follow, 409);
  assert.equal((await request<PostDetail>(path)).round, 1);
  await request(members, { version: disabled.version, member: qa });
  const next = await request<Result>(path + '/follow-ups', follow, 201);
  const nextRun = '/runs/' + next.runId;
  await request(nextRun + '/cancel', {});
  const cancelled = await request<Run>(nextRun + scope);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.settings?.workflow, 'idea');
  const final = await request<PostDetail>(path);
  assert.equal(final.comments.at(-1)?.leadName, '신임 이사');
  assert.equal(final.comments.at(-1)?.body, cancelled.events.at(-1)?.report?.summary);
  assert.equal((await request<ListResult>('/posts' + scope + '&status=stopped')).total, 1);
});
