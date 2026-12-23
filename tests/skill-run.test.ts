import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { schema } from '../apps/server/schema.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import {
  aiSettings,
  configureAi,
  globalAiSettings,
  type Providers,
} from '../apps/server/aiSettings.ts';
import { parseToolImport } from '../apps/server/toolImport.ts';
import { runSkill } from '../apps/server/skillRun.ts';
import { preferredSkills, type SkillNeed } from '../packages/contracts/skillAvailability.ts';
import { canRunSkill, skillPlan } from '../packages/contracts/skillRun.ts';
import { filterSkills, inspectSkills } from '../apps/web/src/skillCatalog.ts';
import type { Runner } from '../apps/server/team.ts';

function setup(t: TestContext, need: SkillNeed = 'web') {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','검증')");
  migrateWorkspace(db);
  const { item, content } = parseToolImport({
    kind: 'skill',
    name: '공통 스킬',
    text: '선택한 지침만 전달합니다.',
  })[0];
  item.skillNeed = need;
  db.prepare('INSERT INTO ai_tool_contents(id,content) VALUES(?,?)').run(item.id, content!);
  db.prepare('INSERT INTO ai_global(id,data) VALUES(1,?)').run(
    JSON.stringify({
      version: 1,
      system: { ...aiSettings(db, 'x').system, allow: [item.id], instructions: '공통 지침 제외' },
      connection: {
        ready: true,
        login: 'chatgpt',
        models: [{ id: 'model', isDefault: true, efforts: ['medium'], defaultEffort: 'medium' }],
      },
      inventory: { items: [item], warnings: [], guides: [], checkedAt: 'now' },
    }),
  );
  const body = {
    id: item.id,
    version: 1,
    instruction: '자료를 확인합니다.',
    material: '제공한 자료',
    images: [],
    web: need === 'web',
    team: false,
  };
  const controller = new AbortController();
  const call = (runner: Runner, patch: object = {}, key = 'skill-key') =>
    runSkill(db, key, { ...body, ...patch }, runner, controller.signal);
  return { db, body, call, item, controller };
}
const reply = (result: string) => ({ text: JSON.stringify({ result }) });
const never = async () => assert.fail('Codex에 요청이 전송되면 안 됩니다.');

test('직접 실행은 요청마다 동의한 도구만 사용하고 같은 요청을 재실행하거나 본문을 기록하지 않는다', async (t) => {
  const { db, call } = setup(t);
  const before = globalAiSettings(db);
  await assert.rejects(call(never, { web: false }), /웹 검색/);
  await assert.rejects(call(never, { lookup: 'foreign#read' }), /조회/);
  await assert.rejects(call(never, { projectId: 'x' }), /범위/);
  await assert.rejects(call(never, { version: 0 }), /버전/);
  await assert.rejects(call(never, { images: ['file:///a.jpg'] }), /형식/);
  const result = await call(async (input) => {
    assert.equal(input.model, 'model');
    assert.equal(input.webSearch, true);
    assert.match(input.prompt, /선택한 지침만 전달합니다/);
    assert.doesNotMatch(input.prompt, /공통 지침 제외/);
    input.onEvent({ kind: 'thread', id: 't' });
    input.onEvent({ kind: 'tool', id: 'w', name: 'web_search', state: 'completed' });
    return reply('결과 본문');
  });
  assert.deepEqual(result, { text: '결과 본문', calls: 1, tools: ['웹 검색'] });
  await assert.rejects(call(never), /중복/);
  assert.deepEqual(globalAiSettings(db), before);
  assert.equal(
    db.prepare("SELECT result FROM project_commands WHERE key='skill-key'").get()?.result,
    '{}',
  );
});

test('검색 완료 증거와 영상 입력을 확인하고, 취소되거나 지침이 바뀐 실행을 중단한다', async (t) => {
  const { call } = setup(t);
  await assert.rejects(
    call(async () => reply('검색했다는 주장')),
    /검색 실행/,
  );
  const media = setup(t, 'video');
  await assert.rejects(media.call(never, { material: ' ' }), /자막/);
  await assert.rejects(
    media.call(
      async (input) => {
        assert.equal(input.webSearch, undefined);
        assert.deepEqual(input.images, ['data:image/jpeg;base64,/9j/2Q==']);
        media.db.exec("UPDATE ai_tool_contents SET content='다른 지침'");
        input.onEvent({ kind: 'thread', id: 't' });
        return reply('결과');
      },
      { images: ['data:image/jpeg;base64,/9j/2Q=='] },
    ),
    /변경/,
  );
  const cancelled = setup(t, 'agents');
  let calls = 0;
  await assert.rejects(
    cancelled.call(
      async () => {
        calls++;
        cancelled.controller.abort();
        return reply('첫 번째 의견');
      },
      { team: true },
    ),
    /중단/,
  );
  assert.equal(calls, 1);
});

test('두 세션을 독립 실행하고 마지막 세션에서만 두 제안을 종합한다', async (t) => {
  const { call } = setup(t, 'agents');
  const seen: string[] = [];
  const result = await call(
    async (input) => {
      seen.push(input.prompt);
      return reply('의견-' + seen.length);
    },
    { team: true },
  );
  assert.equal(result.calls, 3);
  assert.equal(result.text, '의견-3');
  assert.doesNotMatch(seen[1], /의견-1/);
  assert.match(seen[2], /의견-1.*의견-2/);
});

test('직접 실행 허용은 직원 지정·자동 사용과 분리되고 허용을 해제하면 실행을 거부한다', async (t) => {
  const { db, call, item } = setup(t, 'git');
  const providers: Providers = { scan: () => assert.fail(), connect: () => assert.fail() };
  const policy = aiSettings(db, 'x');
  const save = (id: string, body: object) =>
    configureAi(db, (fn) => fn(), providers, id, crypto.randomUUID(), 'save', {
      version: globalAiSettings(db).version,
      ...body,
    });
  const select = [item.id];
  await save('', { system: { ...policy.system, allow: [] } });
  await assert.rejects(call(never, { version: globalAiSettings(db).version }), /범위/);
  await assert.rejects(save('', { system: policy.system }), /사용 가능/);
  await save('', { system: policy.system, manual: select });
  const project = { ...policy.project, allow: select, autoSkills: true };
  await save('x', { project, members: {}, manual: select });
  const allowed = aiSettings(db, 'x');
  assert.equal(preferredSkills(allowed, 'dev', 'x').size, 0);
  await assert.rejects(
    save('x', {
      project,
      manual: select,
      members: { dev: { allow: select, required: select, model: '', effort: '' } },
    }),
    /사용 가능/,
  );
  await assert.rejects(call(never, { projectId: 'x', version: allowed.version }), /자료 전송/);
  db.prepare("UPDATE projects SET folder=? WHERE id='x'").run(
    JSON.stringify({ path: process.cwd() }),
  );
  await save('x', { project: { ...project, enabled: true, sources: ['qa.txt'] }, members: {} });
  const done = await call(async () => reply('초안'), {
    projectId: 'x',
    version: globalAiSettings(db).version,
  });
  assert.equal(done.text, '초안');
  const items = [
    item,
    { ...item, id: 'disabled', enabled: false },
    { ...item, id: 'other', skillNeed: 'video' as const },
  ];
  assert.equal(canRunSkill({ ...item, dependencies: ['missing'] }), false);
  const list = filterSkills(items, inspectSkills(items), select, {
    mode: 'assist',
    status: 'blocked',
  });
  assert.deepEqual(list.results, [item]);
  assert.equal(list.counts.total, 1);
  assert.equal(list.modes.assist, 1);
  assert.equal(list.modes.media, 1);
});

test('문서 스킬 설명에 지정된 프레젠테이션과 표를 권장 저장 형식으로 선택한다', (t) => {
  const { item } = setup(t, 'documents');
  assert.equal(
    skillPlan({ ...item, description: 'Create a presentation using the template.' }).format,
    'pptx',
  );
  assert.equal(
    skillPlan({ ...item, description: 'Create a spreadsheet using the template.' }).format,
    'xlsx',
  );
  assert.equal(skillPlan(item).format, 'docx');
});
