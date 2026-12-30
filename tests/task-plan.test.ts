import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { taskPlan } from '../apps/server/taskPlan.ts';
import { destinations } from '../apps/server/teamRouting.ts';
import { domainContext, sharedDomain } from '../apps/server/domainContext.ts';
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
    assert.match(input.prompt, /결론 한 문장/);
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

test('실시간 후보 64개가 넘으면 뒤쪽 도메인도 검토하고 공통 정보는 처음 한 번만 보낸다', async (t) => {
  const { db, project, domain, ask } = fixture(t);
  const first = domain('신청', true);
  const board = project().boards.find((b) => b.domainId === first)!;
  db.prepare(
    "UPDATE domains SET settings=json_set(settings,'$.description',?,'$.roles',json(?)) WHERE id=?",
  ).run('한 번만 포함할 설명', '["dev"]', first);
  const add = db.prepare(
    "INSERT INTO boards(id,projectId,domainId,name,description,position,icon,active,archived,workflow,collaboration) VALUES(?, 'a',?,?,?,?,'folder',1,0,'general','')",
  );
  const offset = project().boards.length;
  for (let i = 0; i < 220; i++) add.run('slot-' + i, first, '기타 ' + i, '', offset + i);
  const target = domain('환불', true);
  const privateId = domain('미공개', false);
  const focus = '환불을 승인할 때의 중복 차감 오류를 검토해주세요.';
  const route = destinations(db, 'a', { task: focus }, { boardId: board.id, postId: 'current' });
  assert.equal(route.truncated, true);
  assert.equal(route.options.length, 64);
  assert.equal(route.resolve('C1').route.boardId, board.id);
  assert.ok(route.options.some((o) => o.route.domainId === target));
  assert.ok(!route.options.some((o) => o.route.domainId === privateId));
  const choices = route.choices(project().members);
  const serialized = JSON.stringify(choices);
  assert.equal(serialized.split('한 번만 포함할 설명').length, 2);
  assert.doesNotMatch(serialized, /미공개|환불 지침|신청 지침/);
  assert.ok(serialized.includes('"domainFrom":"C1"'));
  assert.throws(() => route.resolve('C65'), { statusCode: 409 });
  const second = destinations(db, 'a', { task: focus }, { boardId: board.id, postId: 'current' });
  assert.deepEqual(second.choices(project().members), choices);
  const suggestion = destinations(db, 'a', { task: focus });
  assert.equal(suggestion.options.length, 200);
  assert.ok(suggestion.options.some((o) => o.route.domainId === target));
  assert.throws(() => suggestion.resolve('C201'), { statusCode: 409 });
  const result = await ask(
    { purpose: 'draft', messages: [{ role: 'user', text: focus }] },
    async (req) => {
      const context = JSON.parse(req.prompt.split('\n').at(-1)!);
      assert.equal(context.partialChannels, true);
      assert.equal(context.channels.length, 200);
      assert.doesNotMatch(req.prompt, /미공개|환불 지침|신청 지침/);
      const channel = context.channels.find((item: { domain: string }) => item.domain === '환불');
      assert.ok(channel);
      return { text: JSON.stringify({ ...draft, channel: channel.ref }) };
    },
  );
  assert.equal(project().boards.find((b) => b.id === result.draft?.boardId)?.domainId, target);
});

test('활성 지식만 중복 없이 골라 기록일과 근거 유형을 표시하고 제외 자료는 조사와 함께 가린다', (t) => {
  const { db, project, domain } = fixture(t);
  const id = domain('거래 원칙', true);
  const board = project().boards.find((b) => b.domainId === id)!;
  const scope = sharedDomain(db, 'a', board.id)!;
  scope.domain.description = 'private_amounts를 조회해 other.ts에 반영합니다.';
  scope.domain.instructions =
    'PRIVATE_AMOUNTS. OTHER.ts의 값도 확인합니다. 검토 문서(+).ts는 guide 지침입니다.';
  scope.domain.paths = ['other.ts', 'sum.ts', '검토 문서(+).ts'];
  scope.domain.tables = ['private_amounts', 'total', 'id'];
  const entry = (text: string, day: number) => ({
    id: 'memo-' + day,
    text,
    updatedAt: '2026-12-' + day + 'T12:00:00.000Z',
  });
  scope.domain.memories = [
    { ...entry('취소 합계 모의 결과', 28), synthetic: true },
    { ...entry('취소 합계 폐기 결과', 27), stale: true },
    entry('취소 합계는 승인 기준으로 계산합니다.', 26),
    entry('취소 합계는   승인 기준으로 계산합니다.', 25),
    entry('취소 합계는 승인 기준으로 계산합니다.', 24),
    {
      ...entry('취소 금액은 원장 기준입니다.', 23),
      runId: 'internal-run-key',
      postId: 'internal-post-key',
    },
    entry('합계의 PRIVATE_AMOUNTS와 other.ts를 대조합니다.', 22),
  ];
  const context = domainContext(
    scope,
    '취소 합계 점검',
    [],
    [{ path: 'sum.ts', text: 'function total() {}' }],
  );
  assert.equal(context.memories.length, 3);
  assert.equal(context.memories[0].date, '2026-12-26');
  assert.equal(context.memories[0].source, '직접 등록');
  assert.equal(context.memories[1].source, '업무 보고');
  assert.ok(context.memories[2].text.includes('[생략]'));
  assert.deepEqual(context.relevantFiles, ['sum.ts']);
  assert.deepEqual(context.tables, ['total']);
  assert.match(context.instructions, /guide/);
  assert.doesNotMatch(
    JSON.stringify(context),
    /private_amounts|other\.ts|검토 문서|internal-|모의 결과|폐기 결과/i,
  );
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
  const serialized = JSON.stringify(routing.choices(project().members));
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

test('새 업무 의논은 이번에 동의한 파일의 본문만 사용하고 보관하지 않는다', async (t) => {
  const { ask, calls, db } = fixture(t);
  const files = [{ name: '기획.docx', text: '한시쿠폰 지급 절차' }];
  for (const body of [
    { files },
    { shareFiles: true },
    { files: [], shareFiles: true },
    { files: [{ name: '파일.log', text: 'password=notshared' }], shareFiles: true },
  ])
    await assert.rejects(ask(body), { statusCode: 422 });
  assert.equal(calls.length, 0);
  await ask({ files, shareFiles: true });
  assert.deepEqual(JSON.parse(calls[0].prompt.split('\n').at(-1)!).files, files);
  assert.equal(db.prepare('SELECT count(*) n FROM chat_images').get()!.n, 0);
  await ask();
  assert.doesNotMatch(calls[1].prompt, /한시쿠폰|기획\.docx/);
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
