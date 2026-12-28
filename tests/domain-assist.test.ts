import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test, { type TestContext } from 'node:test';
import { createOffice } from '../apps/server/server.ts';
import { parseDomain } from '../apps/server/domainInput.ts';
import type { DomainPreview, DomainSuggestion } from '../packages/contracts/domains.ts';

const id = 'p-tools';
const suggestion = {
  name: '설문',
  description: '응답 검토',
  reason: '설문 모듈',
  paths: ['README.md', 'outside.ts'],
  relatedNames: [],
  presets: ['general', 'analysis'],
  roles: ['qa'],
  skills: ['테스트'],
  existingChannels: ['공유 영역 / 일반 업무', '기본 / 일반 업무', 'Other'],
};
async function fixture(t: TestContext) {
  const root = mkdtempDisposableSync(join(tmpdir(), 'advice-'));
  const database = join(root.path, 'test.sqlite');
  let response: unknown = { items: [suggestion, suggestion] };
  const calls: string[] = [];
  const { store, app } = createOffice({
    database,
    seed: false,
    interval: 0,
    runner: async (input) => {
      calls.push(input.prompt);
      input.onEvent({ kind: 'thread', id: 'mock' });
      return { text: JSON.stringify(response) };
    },
  });
  const db = new DatabaseSync(database);
  t.after(async () => {
    await app.close();
    db.close();
    root.remove();
  });
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const headers = { origin, 'X-Office-Client': 'board' };
  const session = await fetch(origin + '/api/v1/session', { headers });
  const cookie = session.headers.get('set-cookie')!.split(';')[0];
  await session.text();
  const project = () => store.projects().find((p) => p.id === id)!;
  const version = () => project().version;
  const change = (body: object) =>
    store.configure(randomUUID(), 'domains', id, { version: version(), ...body });
  function connect() {
    db.prepare('INSERT INTO ai_global(id,data) VALUES(1,?)').run(
      JSON.stringify({
        version: 1,
        connection: {
          ready: true,
          login: 'chatgpt',
          models: [{ id: 'test', efforts: ['low'], isDefault: true }],
        },
      }),
    );
  }
  function configure(extra: object) {
    const data = store.ai(id);
    db.prepare('INSERT OR REPLACE INTO ai_profiles(projectId,data) VALUES(?,?)').run(
      id,
      JSON.stringify({ project: { ...data.project, ...extra }, members: {}, inventory: null }),
    );
  }
  async function ask<T = DomainPreview>(
    body: object = {},
    status = 200,
    key: string = randomUUID(),
  ): Promise<T> {
    const response = await fetch(origin + '/api/v1/projects/' + id + '/domain-assist', {
      method: 'POST',
      headers: { ...headers, cookie, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ purpose: 'structure', version: version(), ...body }),
    });
    const out = await response.json();
    assert.equal(response.status, status, out.message ?? 'status');
    return out;
  }
  return {
    store,
    db,
    root: root.path,
    project,
    change,
    connect,
    configure,
    calls,
    ask,
    answer: (data: unknown) => {
      response = data;
    },
  };
}
test('도메인 구성 추천은 전송 전 미리보기, 명시적 선택과 별도의 저장을 거친다', async (t) => {
  const { ask, change, connect, configure, project, calls, db, root } = await fixture(t);
  await ask({}, 409);
  connect();
  await ask({}, 409);
  change({ op: 'create', items: [{ name: '공유 안 함', instructions: 'local-only' }] });
  writeFileSync(join(root, 'README.md'), 'Survey controller');
  db.prepare('UPDATE projects SET folder=? WHERE id=?').run(JSON.stringify({ path: root }), id);
  configure({ enabled: true, sources: ['README.md'] });
  const preview = await ask();
  assert.equal(calls.length, 0);
  assert.deepEqual(preview.context.files, ['README.md']);
  assert.doesNotMatch(JSON.stringify(preview.context), /공유 안 함|local-only|test.sqlite/);
  const key = randomUUID();
  const { items } = await ask<{ items: DomainSuggestion[] }>({ stamp: preview.stamp }, 200, key);
  assert.equal(items.length, 1);
  assert.equal(items[0].share, false);
  assert.deepEqual(items[0].paths, ['README.md']);
  assert.deepEqual(items[0].existingChannels, []);
  assert.equal(project().domains?.length, 2);
  assert.match(calls[0], /Survey controller/);
  assert.match(calls[0], /결론 한 문장/);
  await ask({ stamp: preview.stamp }, 409, key);
  assert.equal(calls.length, 1);
  const { reason: _, existingChannels: __, existingTasks: ___, ...draft } = items[0];
  change({ op: 'create', items: [draft] });
  const next = await ask();
  assert.deepEqual(await ask({ stamp: next.stamp }), { items: [] });
  assert.equal(project().domains?.length, 3);
});
test('공유 설정 또는 자료가 바뀌면 이전 확인 값과 임의 경로를 거절한다', async (t) => {
  const { ask, connect, configure, db, calls, root, answer } = await fixture(t);
  connect();
  configure({ directorEnabled: true });
  const first = await ask();
  configure({ directorEnabled: false });
  await ask({ stamp: first.stamp }, 409);
  db.prepare('UPDATE projects SET folder=? WHERE id=?').run(JSON.stringify({ path: root }), id);
  writeFileSync(join(root, 'README.md'), 'One');
  configure({ enabled: true, sources: ['README.md'] });
  const { stamp } = await ask();
  writeFileSync(join(root, 'README.md'), 'Two');
  await ask({ stamp }, 409);
  await ask({ source: { path: 'x' } }, 422);
  assert.equal(calls.length, 0);
  answer({ items: [{ ...suggestion, paths: ['../folder'], share: true }] });
  await ask({ stamp: (await ask()).stamp }, 409);
  assert.equal(calls.length, 1);
});
test('업무 지식 초안은 허용된 최신 반영 보고만 사용하고 로컬 댓글은 저장하거나 보내지 않는다', async (t) => {
  const { ask, project, change, db, connect, configure, answer, calls } = await fixture(t);
  connect();
  configure({ directorEnabled: true });
  const domainId = change({
    op: 'create',
    items: [{ name: '결제', share: true }, { name: '별도' }],
  }).domainId!;
  const board = project().boards.find((b) => b.domainId === domainId)!;
  db.prepare(
    "INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt) VALUES ('p',?,?,'결제','raw instruction','development','1','2')",
  ).run(id, board.id);
  db.exec(
    "INSERT INTO runs(id,postId,round,instruction,mode,status,plan,createdAt,closedAt,settings) VALUES('r','p',1,'개발','development','succeeded','{}','1','2','{\"live\":{},\"members\":[]}'); INSERT INTO comments(id,postId,runId,kind,body,createdAt) VALUES ('c','p','r','report','결제 검증 완료','2'),('n','p','r','note','local only','3');",
  );
  const input = { purpose: 'memory', source: { domainId, postId: 'p', runId: 'r' } };
  await ask(input, 409);
  db.exec('UPDATE runs SET plan=\'{"delivery":{"appliedAt":"2026-01-01"}}\' WHERE id=\'r\'');
  await ask({ ...input, source: { ...input.source, runId: 'missing' } }, 409);
  const { stamp } = await ask(input);
  answer({ text: '결제 유효성 확인' });
  assert.deepEqual(await ask({ ...input, stamp }), { text: '결제 유효성 확인' });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /결제 검증 완료/);
  assert.doesNotMatch(calls[0], /local only|raw instruction/);
  assert.equal(project().domains!.find((d) => d.id === domainId)!.memories.length, 0);
  change({ op: 'update', domainId, fields: { name: '결제', share: false } });
  await ask(input, 409);
});
test('업무 분류는 허용된 제목만 제안하며 추천을 적용해도 기존 업무는 이동하지 않는다', async (t) => {
  const { project, change, ask, configure, connect, store, answer, calls } = await fixture(t);
  connect();
  configure({ directorEnabled: true });
  const domainId = change({
    op: 'create',
    items: [{ name: '공유 영역', share: true }, { name: '비공개 영역' }],
  }).domainId;
  function create(boardId: string, title: string) {
    return store.create(randomUUID(), {
      projectId: id,
      boardId,
      title,
      instruction: '확인해 주세요.',
      mode: 'analysis',
    }).postId;
  }
  const allowed = project().boards.find((b) => b.domainId === domainId)!;
  const postId = create(allowed.id, '설문 복사 검토');
  create(project().boards[0].id, '비공개 제목');
  answer({
    items: [{ ...suggestion, existingTasks: ['설문 복사 검토', '비공개 제목', '가공된 업무'] }],
  });
  const preview = await ask();
  assert.deepEqual(preview.context.tasks, ['설문 복사 검토']);
  assert.deepEqual(preview.context.channels, ['공유 영역 / 일반 업무']);
  const result = await ask<{ items: DomainSuggestion[] }>({ stamp: preview.stamp });
  const { reason: _, existingChannels: __, existingTasks, ...draft } = result.items[0];
  assert.doesNotMatch(calls[0], /비공개 영역|비공개 제목/);
  assert.deepEqual(existingTasks, ['설문 복사 검토']);
  assert.deepEqual(result.items[0].existingChannels, ['공유 영역 / 일반 업무']);
  change({ op: 'create', items: [draft] });
  assert.equal(store.detail(postId).boardId, allowed.id);
});
test('도메인 입력은 외부 경로, 중복, 알 수 없는 역할, 잘못된 확인 값을 차단한다', () => {
  const parse = (data: object) =>
    parseDomain({ version: 1, op: 'create', items: [{ name: '기본', ...data }] });
  for (const path of [
    '../bad',
    'C:\\root',
    '/etc',
    'src\\.secret',
    'src/../private',
    'a/b:stream',
    'src/token.json',
    'node_modules/pkg',
    '//share/a',
    'a//b',
    'a/NUL',
  ])
    assert.throws(() => parse({ paths: [path] }), { statusCode: 422 });
  for (const invalid of [
    { roles: ['unknown'] },
    { share: 1 },
    { instructions: 'x'.repeat(2001) },
    { name: '\ud800' },
    { presets: ['bug', 'bug'] },
    { color: 'red' },
    { parentId: 'x' },
  ])
    assert.throws(() => parse(invalid), { statusCode: 422 });
  assert.throws(() => parseDomain({ op: 'delete', version: 1, domainId: 'x', confirmName: 'A' }), {
    statusCode: 422,
  });
});
