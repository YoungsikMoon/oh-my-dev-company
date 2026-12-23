import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { taskPlan } from '../apps/server/taskPlan.ts';
import { destinations } from '../apps/server/teamRouting.ts';
import { visibleStream } from '../apps/server/taskPlanModel.ts';
import { schema } from '../apps/server/schema.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { aiSettings, setDirectorSetting } from '../apps/server/aiSettings.ts';
import { configure, projects } from '../apps/server/projects.ts';
import type { Runner } from '../apps/server/team.ts';
import type { TaskPlanEvent, TaskPlanRequest } from '../packages/contracts/taskPlan.ts';

const request = { role: 'user' as const, text: '응답 목록에서 엑셀을 받고 싶어요.' };
const question = {
  kind: 'question',
  text: '어느 범위를 받을까요? 현재 검색 조건에 맞는 결과를 권합니다.',
  title: '',
  instruction: '',
  criteria: '',
  restrictions: '',
  mode: 'analysis',
  workflow: 'general',
  channel: 'C1',
  options: ['검색 결과 전체', '현재 페이지만'],
};
const draft = {
  kind: 'draft',
  text: '검색 결과 전체를 반영했습니다.',
  title: '설문 응답 엑셀 다운로드',
  instruction:
    '설문 응답 목록에 "엑셀 받기"를 추가해 주세요.\n페이지를 넘겨도 검색 결과 전체를 내보내세요.',
  criteria: '결과가 0건일 때와 여러 페이지일 때를 검증하세요.',
  restrictions: '원본에 반영하지 마세요.',
  mode: 'development',
  workflow: 'development',
  channel: 'C1',
  options: [],
};

function fixture(t: TestContext, shared = false) {
  const temp = shared ? mkdtempDisposableSync(join(tmpdir(), 'task-plan-')) : undefined;
  const db = new DatabaseSync(temp ? join(temp.path, 'office.sqlite') : ':memory:');
  t.after(() => {
    db.close();
    temp?.remove();
  });
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES ('a','가상 서비스'),('b','다른 프로젝트')");
  migrateWorkspace(db);
  db.prepare('INSERT INTO ai_global(id,data) VALUES(1,?)').run(
    JSON.stringify({
      version: 1,
      connection: {
        ready: true,
        login: 'chatgpt',
        models: [{ id: 'sample', efforts: ['medium'], isDefault: true }],
      },
    }),
  );
  function tx<T>(work: () => T) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  const project = (id = 'a') => projects(db).find((p) => p.id === id)!;
  const toggle = (enabled: boolean) =>
    tx(() =>
      setDirectorSetting(db, 'a', randomUUID(), { enabled, version: aiSettings(db, 'a').version }),
    );
  toggle(true);
  const events: TaskPlanEvent[] = [];
  const calls: Parameters<Runner>[0][] = [];
  const controller = new AbortController();
  const domain = (name: string, share: boolean) =>
    configure(db, tx, randomUUID(), 'domains', 'a', {
      op: 'create',
      version: project().version,
      items: [{ name, share, presets: ['general', 'development'], instructions: name + ' 지침' }],
    }).domainId!;
  const ask = (
    patch: object = {},
    runner: Runner = async () => ({ text: JSON.stringify(question) }),
    key = randomUUID(),
  ) => {
    const body: TaskPlanRequest = {
      purpose: 'discuss',
      version: aiSettings(db, 'a').version,
      projectVersion: project().version,
      messages: [request],
      ...patch,
    };
    return taskPlan(
      db,
      tx,
      'a',
      key,
      body,
      async (input) => {
        assert.equal(db.isTransaction, false);
        calls.push(input);
        input.onEvent({ kind: 'thread', id: 'secret-thread' });
        input.onEvent({ kind: 'turn', id: 'secret-turn' });
        return runner(input);
      },
      controller.signal,
      (e) => events.push(e),
    );
  };
  return { db, project, toggle, events, calls, controller, ask, domain };
}

test('의논과 프롬프트 요청은 실행 없이 합의된 대화와 공유된 채널만 사용한다', async (t) => {
  const { db, project, calls, events, ask, domain } = fixture(t);
  domain('비공개', false);
  const domainId = domain('설문', true);
  const board = project().boards.find(
    (b) => b.domainId === domainId && b.workflow === 'development',
  )!;
  const first = await ask();
  assert.deepEqual(first, { kind: 'question', text: question.text, options: question.options });
  const turns = [
    request,
    { role: 'director', text: first.text },
    { role: 'user', text: first.options[0] + '로 해주세요. 프롬프트 주세요.' },
  ];
  const result = await ask({ messages: turns }, async (input) => {
    const context = JSON.parse(input.prompt.split('\n').at(-1)!);
    assert.deepEqual(context.messages, turns);
    assert.match(input.prompt, /가장 중요한 질문 한 가지/);
    assert.doesNotMatch(input.prompt, /비공개|다른 프로젝트/);
    assert.ok(!input.prompt.includes(board.id) && !input.prompt.includes(domainId));
    assert.equal(input.webSearch, undefined);
    assert.equal(input.inbox, undefined);
    const choice = context.channels.find(
      (c: { domain: string; workflow: string }) =>
        c.domain === '설문' && c.workflow === 'development',
    );
    const text = JSON.stringify({ ...draft, channel: choice.ref });
    for (const char of text) input.onDelta?.(char);
    return { text };
  });
  assert.equal(result.kind, 'draft');
  assert.equal(result.draft?.boardId, board.id);
  assert.equal(result.draft?.title, draft.title);
  assert.equal(result.draft?.mode, 'development');
  assert.equal(calls.length, 2);
  const deltas = events.filter((e) => e.type === 'delta');
  assert.ok(deltas.length > 3);
  assert.equal(
    deltas.map((e) => e.text).join(''),
    draft.text + '\n\n' + draft.title + '\n' + draft.instruction,
  );
  assert.doesNotMatch(JSON.stringify(events), /secret-thread|secret-turn|C1|workflow/);
  for (const table of ['posts', 'runs', 'comments', 'chat_images'])
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + table).get()?.n, 0);
  assert.doesNotMatch(
    JSON.stringify(db.prepare('SELECT * FROM project_commands').all()),
    /엑셀|검색 결과/,
  );
});

test('기본 도메인은 이름을 전송하지 않고 업무 유형으로 선택하며 비공개 목적지가 여러 개면 묻는다', async (t) => {
  const { project, calls, ask, domain } = fixture(t);
  const development = project().boards.find((b) => b.workflow === 'development')!;
  const result = await ask({ purpose: 'draft' }, async () => ({ text: JSON.stringify(draft) }));
  assert.equal(result.draft?.boardId, development.id);
  assert.deepEqual(JSON.parse(calls[0].prompt.split('\n').at(-1)!).channels, [{ ref: 'C1' }]);
  domain('다른 비공개 업무', false);
  await assert.rejects(ask(), /도메인이나 채널을 선택/);
  assert.equal(calls.length, 1);
});

test('협업 후보는 현재 프로젝트의 활성 공유 채널만 별칭으로 공개한다', (t) => {
  const { project, db, domain } = fixture(t);
  const privateId = domain('비밀 업무', false);
  const first = domain('신청', true);
  const second = domain('심사', true);
  const old = domain('작년', true);
  const board = (domainId: string, workflow = 'general') =>
    project().boards.find((b) => b.domainId === domainId && b.workflow === workflow)!;
  const origin = board(second);
  const disabled = board(first, 'development');
  const other = project('b').boards[0];
  db.prepare('UPDATE boards SET active=0 WHERE id=?').run(disabled.id);
  db.prepare('UPDATE domains SET archived=1 WHERE id=?').run(old);
  db.prepare(
    "UPDATE domains SET settings=json_set(settings,'$.share',json('true')) WHERE id=?",
  ).run(other.domainId!);
  db.prepare("UPDATE boards SET description='상신 업무 접수' WHERE id=?").run(board(first).id);
  const routing = destinations(db, 'a', {}, { boardId: origin.id, postId: 'new' });
  const serialized = JSON.stringify(routing.choices('신청', project().members));
  assert.match(serialized, /상신 업무 접수/);
  assert.doesNotMatch(serialized, /비밀 업무|작년|심사 지침/);
  assert.equal(routing.options.length, 3);
  assert.equal(routing.resolve('C1').route.boardId, origin.id);
  for (const key of [origin.id, privateId, other.id, 'C4', 'constructor', undefined]) {
    if (key) assert.ok(!serialized.includes(key));
    assert.throws(() => routing.resolve(key), { statusCode: 409 });
  }
  assert.throws(() => destinations(db, 'a', {}, { boardId: other.id, postId: 'new' }), {
    statusCode: 409,
  });
});

test('선택한 도메인과 채널을 유지하고 비공개 채널은 전송 없이 업무 유형으로 찾는다', async (t) => {
  const { project, calls, ask, domain } = fixture(t);
  const id = domain('내부', false);
  const other = domain('배송', true);
  const channels = project().boards.filter((b) => b.domainId === id);
  const fixed = channels.find((c) => c.workflow === 'general')!;
  const respond = async () => ({ text: JSON.stringify(draft) });
  const result = await ask({ purpose: 'draft', domainId: id }, respond);
  assert.equal(result.draft?.boardId, channels.find((c) => c.workflow === 'development')!.id);
  assert.doesNotMatch(calls[0].prompt, /내부 지침|배송|일반 업무/);
  assert.deepEqual(JSON.parse(calls[0].prompt.split('\n').at(-1)!).channels, [{ ref: 'C1' }]);
  assert.equal((await ask({ boardId: fixed.id }, respond)).draft?.boardId, fixed.id);
  await ask({ domainId: other }, respond);
  assert.match(calls.at(-1)!.prompt, /배송 지침/);
  await assert.rejects(ask({ domainId: other, boardId: fixed.id }), { statusCode: 409 });
  await assert.rejects(ask({ boardId: project('b').boards[0].id }), { statusCode: 409 });
  await assert.rejects(
    ask({ boardId: fixed.id }, async () => ({ text: JSON.stringify({ ...draft, channel: 'C2' }) })),
    { statusCode: 409 },
  );
  assert.equal(calls.length, 4);
});

test('대화 권한과 이미지 동의, 요청 중복과 전송 내용 검사는 AI 호출 전에 적용된다', async (t) => {
  const { ask, toggle, calls } = fixture(t);
  const bytes = Buffer.alloc(16);
  bytes.set([255, 216, 255]);
  bytes.set([255, 217], 14);
  const images = ['data:image/jpeg;base64,' + bytes.toString('base64')];
  for (const invalid of [
    { images },
    { shareImages: true },
    { images: ['bad'], shareImages: true },
    { projectId: 'b' },
    { messages: [] },
    { messages: [{ role: 'director', text: '네' }] },
    { messages: [{ ...request, text: 'password=unsafe' }] },
    { messages: [{ ...request, text: 'x'.repeat(3001) }] },
    { messages: Array(49).fill(request) },
    { messages: Array(12).fill({ ...request, text: 'x'.repeat(3000) }) },
  ]) {
    await assert.rejects(ask(invalid), { statusCode: 422 });
  }
  await assert.rejects(ask({ version: 0 }), { statusCode: 409 });
  await assert.rejects(ask({ projectVersion: 0 }), { statusCode: 409 });
  toggle(false);
  await assert.rejects(ask(), { statusCode: 409 });
  assert.equal(calls.length, 0);
  toggle(true);
  const key = randomUUID();
  await ask({ images, shareImages: true }, undefined, key);
  await assert.rejects(ask({}, undefined, key), { statusCode: 409 });
  assert.deepEqual(calls[0].images, images);
  assert.ok(!calls[0].prompt.includes('base64'));
  assert.equal(calls.length, 1);
});

test('의논 도중 취소하거나 설정이 변경되면 이후 답변과 초안을 내보내지 않는다', async (t) => {
  const { ask, toggle, events, controller } = fixture(t);
  const text = JSON.stringify(draft);
  await assert.rejects(
    ask({}, async (input) => {
      toggle(false);
      input.onDelta?.(text);
      return { text };
    }),
    { statusCode: 409 },
  );
  toggle(true);
  await assert.rejects(
    ask({}, async (input) => {
      controller.abort();
      assert.ok(input.signal.aborted);
      input.onDelta?.(text);
      return { text };
    }),
    /중지/,
  );
  assert.ok(!events.some((e) => e.type === 'delta'));
});

test('별도 창이 도메인을 변경하면 진행 중인 프롬프트를 중단하고 이전 채널을 반환하지 않는다', async (t) => {
  const { db, ask, events } = fixture(t, true);
  await assert.rejects(
    ask({}, async (input) => {
      const text = JSON.stringify(draft);
      const split = text.indexOf('"title"');
      input.onDelta?.(text.slice(0, split));
      const other = new DatabaseSync(db.location()!);
      try {
        other.exec("UPDATE projects SET version=version+1 WHERE id='a'");
      } finally {
        other.close();
      }
      input.onDelta?.(text.slice(split));
      return { text };
    }),
    /프로젝트나 AI 설정/,
  );
  assert.deepEqual(
    events.filter((e) => e.type === 'delta').map((e) => e.text),
    [draft.text],
  );
});

test('질문이 남은 프롬프트 요청은 되묻고, 잘못된 결과나 민감한 응답은 거절한다', async (t) => {
  const { ask, events } = fixture(t);
  assert.equal(
    (
      await ask({
        purpose: 'draft',
        messages: [request, { role: 'director', text: '다음 단계입니다.' }],
      })
    ).kind,
    'question',
  );
  for (const invalid of [
    { title: '' },
    { instruction: 'x'.repeat(3001) },
    { criteria: '' },
    { mode: 'execute' },
    { workflow: 'bogus' },
    { channel: '__proto__' },
    { secret: 'unauthorized' },
  ]) {
    await assert.rejects(
      ask({}, async () => ({ text: JSON.stringify({ ...draft, ...invalid }) })),
      { statusCode: 409 },
    );
  }
  await assert.rejects(
    ask({}, async (input) => {
      const text = JSON.stringify({
        ...question,
        text: '확인할 값은 password=' + 'sensitive-input 입니다.',
      });
      for (const char of text) input.onDelta?.(char);
      return { text };
    }),
    { statusCode: 409 },
  );
  assert.doesNotMatch(JSON.stringify(events), /sensitive-input|password/);
});

test('스트리밍은 불완전한 유니코드 이스케이프를 보류하고 일반 출력과 다른 필드는 노출하지 않는다', () => {
  const stream: string[] = [];
  const delta = visibleStream((s) => stream.push(s));
  delta('{"kind":"answer","text":"\\uC124\\u');
  delta('BB38\\n\\"안내\\"","options":["비밀 필드"]}');
  assert.equal(stream.join(''), '설문\n"안내"');
  for (const s of [
    'raw debug text',
    '{"reasoning":"비밀","text":"답변"}',
    '{"kind":"draft","title":"초안"}',
  ])
    visibleStream(() => assert.fail('표시 필드 밖 유출'))(s);
});
