import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import {
  aiSettings,
  configureAi,
  setDirectorSetting,
  type Providers,
} from '../apps/server/aiSettings.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { schema } from '../apps/server/schema.ts';

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','예시'),('y','별도 프로젝트')");
  migrateWorkspace(db);
  const providers: Providers = {
    scan: () => assert.fail('대화 설정에서 PC를 검색했습니다.'),
    connect: async () => assert.fail('대화 설정에서 Codex를 호출했습니다.'),
  };
  function transaction<T>(work: () => T) {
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
  const toggle = (key: string, body: unknown, id = 'x') =>
    transaction(() => setDirectorSetting(db, id, key, body));
  const save = (body: unknown) =>
    configureAi(
      db,
      transaction,
      providers,
      'x',
      'save-' + aiSettings(db, 'x').version,
      'save',
      body,
    );
  return { db, save, toggle };
}

test('폴더가 없어도 대화만 허용할 수 있고 재전송은 이전 동의를 되살리지 않는다', (t) => {
  const { db, toggle } = fixture(t);
  const before = aiSettings(db, 'x');
  const other = aiSettings(db, 'y');
  assert.equal(before.project.directorEnabled, undefined);
  const body = { version: before.version, enabled: true };
  const on = toggle('enable-chat', body);
  assert.deepEqual(on, { enabled: true, version: before.version + 1 });
  assert.deepEqual(toggle('enable-chat', body), on);
  assert.deepEqual(aiSettings(db, 'x'), {
    ...before,
    version: on.version,
    project: { ...before.project, directorEnabled: true },
  });
  assert.deepEqual(aiSettings(db, 'y'), { ...other, version: on.version });
  assert.throws(() => toggle('enable-chat', body, 'y'), { statusCode: 409 });
  assert.throws(() => toggle('enable-chat', { ...body, enabled: false }), { statusCode: 409 });
  assert.throws(() => toggle('stale-chat', body), { statusCode: 409 });
  const off = toggle('disable-chat', { version: on.version, enabled: false });
  assert.deepEqual(toggle('enable-chat', body), off);
  assert.equal(aiSettings(db, 'x').project.directorEnabled, false);
  assert.equal(
    db.prepare("SELECT count(*) n FROM events WHERE projectId='x' AND kind='project.changed'").get()
      ?.n,
    2,
  );
});

test('대화 단축 설정은 다른 권한·업무 규칙·호출 한도·직원 설정을 바꾸지 않는다', async (t) => {
  const { db, save, toggle } = fixture(t);
  const { version, project } = aiSettings(db, 'x');
  const members = { lead: { allow: [], required: [], model: 'example', effort: 'low' } };
  const policy = {
    ...project,
    enabled: true,
    turnBudget: 5,
    autoSkills: true,
    skillAutomation: { web: false, documents: false, media: false, review: false, extraCalls: 0 },
    instructions: '한국어로 답변',
  };
  await save({ version, project: policy, members });
  const before = aiSettings(db, 'x');
  const on = toggle('enable-chat', { version: before.version, enabled: true });
  assert.deepEqual(aiSettings(db, 'x'), {
    ...before,
    version: on.version,
    project: { ...before.project, directorEnabled: true },
  });
  await save({ version: on.version, project: policy, members });
  const legacy = aiSettings(db, 'x');
  assert.equal(legacy.project.directorEnabled, true);
  await save({ version: legacy.version, project: { ...policy, directorEnabled: false }, members });
  const updated = aiSettings(db, 'x');
  assert.equal(updated.project.directorEnabled, false);
  assert.equal(updated.project.enabled, true);
});

test('대화 동의는 명확한 선택이 필요하며 없는 프로젝트와 보관된 프로젝트를 거부한다', async (t) => {
  const { db, save, toggle } = fixture(t);
  const before = aiSettings(db, 'x');
  const { version, project } = before;
  for (const enabled of [null, 0, 'false', 'true']) {
    assert.throws(() => toggle('chat-bad', { version, enabled }), { statusCode: 422 });
    await assert.rejects(
      save({ version, project: { ...project, directorEnabled: enabled }, members: {} }),
      { statusCode: 422 },
    );
  }
  const body = { version, enabled: true };
  assert.throws(() => toggle('chat-bad', { ...body, sources: ['main.ts'] }), { statusCode: 422 });
  assert.throws(() => toggle('chat-bad', body, 'unknown'), { statusCode: 404 });
  db.exec("UPDATE projects SET archived=1 WHERE id='x'");
  assert.throws(() => toggle('chat-bad', body), { statusCode: 409 });
  assert.deepEqual(aiSettings(db, 'x'), before);
});
