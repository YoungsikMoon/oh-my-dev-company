import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import {
  aiSettings,
  configureAi,
  globalAiSettings,
  projectInfo,
  type Providers,
} from '../apps/server/aiSettings.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { configure } from '../apps/server/projects.ts';
import { schema } from '../apps/server/schema.ts';
import {
  effectiveAutonomy,
  inheritedAutonomy,
  type AiSettingsData,
  type AutonomyPolicy,
} from '../packages/contracts/ai.ts';

const policy: AutonomyPolicy = {
  enabled: true,
  inherit: true,
  discover: true,
  share: true,
  parallel: true,
  repair: true,
  review: true,
  commit: true,
  apply: false,
};
const providers: Providers = {
  scan: () => assert.fail('설정 저장 중 도구 탐색 금지'),
  connect: async () => assert.fail('설정 저장 중 Codex 연결 금지'),
};

function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  const dir = mkdtempDisposableSync(join(tmpdir(), 'autonomy-'));
  const root = realpathSync.native(dir.path);
  t.after(() => {
    db.close();
    dir.remove();
  });
  db.exec(schema);
  migrateWorkspace(db);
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
  function register(name: string) {
    const path = join(root, name);
    mkdirSync(path);
    const body = { name, path, icon: 'box', color: '#335577', presets: ['development'] };
    return configure(db, tx, 'add-' + name, 'create', undefined, body).projectId;
  }
  const read = (id: string) => aiSettings(db, id);
  function global(autonomy: unknown) {
    const { system, version } = globalAiSettings(db);
    return configureAi(db, tx, providers, '', 'global-' + version, 'save', {
      version,
      system: { ...system, autonomy },
    });
  }
  function patch(id: string, changes: Partial<AiSettingsData['project']>) {
    const { project, version, members } = read(id);
    return configureAi(db, tx, providers, id, 'project-' + version, 'save', {
      version,
      project: { ...project, ...changes },
      members,
    });
  }
  return { db, root, register, global, patch, read };
}

test('전역과 프로젝트의 명시적 동의를 확인하고 새 등록에만 정해진 범위를 상속한다', async (t) => {
  const { db, register, global, read, patch } = fixture(t);
  assert.equal(globalAiSettings(db).system.autonomy, undefined);
  for (const invalid of [null, {}, { ...policy, apply: 'true' }, { ...policy, push: true }])
    await assert.rejects(global(invalid), { statusCode: 422 });
  const old = register('기존');
  await patch(old, { enabled: false });
  for (const key of ['enabled', 'inherit', 'discover', 'share'] as const) {
    const limited = { ...policy, [key]: false };
    assert.equal(inheritedAutonomy(limited), undefined);
    await global(limited);
    const project = read(register(key)).project;
    assert.equal(project.enabled, false);
    assert.equal(project.autonomy, undefined);
  }
  await global(policy);
  assert.equal(read(old).project.enabled, false);
  assert.equal(effectiveAutonomy(read(old)), undefined);
  const fresh = register('신규');
  const data = read(fresh);
  assert.deepEqual(effectiveAutonomy(data), policy);
  assert.equal('autonomyRoot' in data, false);
  assert.deepEqual(data.project.discoveryFolders, ['.']);
  assert.deepEqual(data.project.sources, []);
  assert.deepEqual(data.project.allow, []);
  assert.deepEqual(data.members, {});
  assert.equal(data.project.useGuides, false);
  assert.equal(data.project.localChecks, undefined);
  assert.equal(data.project.createFiles, undefined);
  await assert.rejects(patch(fresh, { autonomy: { ...policy, apply: true } }), { statusCode: 422 });
  await assert.rejects(patch(fresh, { autonomy: { ...policy, inherit: false } }), {
    statusCode: 422,
  });
  await patch(fresh, { autonomy: { ...policy, parallel: false } });
  await global({ ...policy, apply: true });
  assert.equal(effectiveAutonomy(read(fresh))?.apply, false);
  assert.equal(effectiveAutonomy(read(fresh))?.parallel, false);
  const before = projectInfo(db, fresh).executionVersion;
  await global({ ...policy, repair: false });
  await global(policy);
  assert.equal(effectiveAutonomy(read(fresh))?.repair, false);
  assert.ok(projectInfo(db, fresh).executionVersion > before);
});

test('상속 취소는 저장된 루트와 지식 인덱스를 없애고 전역 재동의로도 복원되지 않는다', async (t) => {
  const { db, register, global, patch, read } = fixture(t);
  await global(policy);
  const local = register('개별 해제');
  const other = register('전체 해제');
  await patch(local, { autonomy: { ...policy, enabled: false } });
  assert.equal(read(local).project.enabled, false);
  assert.equal(read(local).project.discoveryFolders, undefined);
  assert.deepEqual(effectiveAutonomy(read(other)), policy);
  db.prepare("INSERT INTO project_knowledge(projectId,revision,snapshot) VALUES(?,1,'{}')").run(
    other,
  );
  await global({ ...policy, share: false });
  await global(policy);
  const row = db.prepare('SELECT data FROM ai_profiles WHERE projectId=?').get(other);
  const stored = JSON.parse(String(row?.data));
  assert.equal(stored.autonomyRoot, undefined);
  assert.equal(stored.project.enabled, false);
  assert.equal(stored.project.discoveryFolders, undefined);
  assert.equal(
    db.prepare('SELECT snapshot FROM project_knowledge WHERE projectId=?').get(other)?.snapshot,
    null,
  );
  assert.equal(effectiveAutonomy(read(other)), undefined);
  assert.equal(effectiveAutonomy(read(local)), undefined);
});

test('직접 지정한 프로젝트는 전역 동의 없이 자율 실행할 수 없으며 기존 수동 범위를 유지한다', async (t) => {
  const { register, global, patch, read } = fixture(t);
  const id = register('직접 선택');
  const autonomy = { ...policy, inherit: false, discover: false };
  const manual = { enabled: true, sources: ['sum.ts'] };
  await assert.rejects(patch(id, { ...manual, autonomy }), { statusCode: 422 });
  await patch(id, manual);
  await global(autonomy);
  assert.equal(effectiveAutonomy(read(id)), undefined);
  await patch(id, { autonomy });
  assert.deepEqual(effectiveAutonomy(read(id)), autonomy);
  await global({ ...autonomy, enabled: false });
  await global(policy);
  assert.equal(effectiveAutonomy(read(id)), undefined);
  assert.equal(read(id).project.enabled, true);
  assert.deepEqual(read(id).project.sources, manual.sources);
});

test('등록 폴더가 바뀌면 이전 동의와 자동 탐색을 다른 경로에 적용할 수 없다', async (t) => {
  const { db, root, register, global, patch, read } = fixture(t);
  await global(policy);
  const id = register('최초');
  const path = join(root, '이동');
  mkdirSync(path);
  db.prepare('UPDATE projects SET folder=? WHERE id=?').run(JSON.stringify({ path }), id);
  assert.equal(read(id).project.enabled, false);
  assert.equal(read(id).project.discoveryFolders, undefined);
  assert.equal(effectiveAutonomy(read(id)), undefined);
  await assert.rejects(patch(id, { enabled: true, discoveryFolders: ['.'], autonomy: policy }), {
    statusCode: 409,
  });
});
