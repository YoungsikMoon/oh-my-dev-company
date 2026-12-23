import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import {
  aiSettings,
  configureAi,
  globalAiSettings,
  type Providers,
} from '../apps/server/aiSettings.ts';
import { scanSettingsInventory } from '../apps/server/inventory.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { schema } from '../apps/server/schema.ts';
import { inboxId, type AiGlobalSettings, type AiSettingsData } from '../packages/contracts/ai.ts';

const text = '---\nname: qa-check\ndescription: 테스트 설계\n---\n경계값을 확인하세요.';
const changed = text + '\n오류 처리도 확인하세요.';
const employee = { allow: [], required: [], model: '', effort: '' };
function staff(id: string) {
  return {
    qa: { ...employee, allow: [id], required: [id], effort: 'high' },
    dev: { ...employee, exclude: [id] },
  };
}

function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'catalog-refresh-'));
  const dir = realpathSync.native(temp.path);
  const db = new DatabaseSync(join(dir, 'catalog.sqlite'));
  t.after(() => {
    db.close();
    temp.remove();
  });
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
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','서비스'),('y','문서')");
  transaction(() => migrateWorkspace(db));
  function put(path: string, body: string) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  const home = join(dir, 'user');
  put(join(home, '.codex/config.toml'), '[plugins."plugin@market"]\nenabled=true\n');
  for (const id of ['x', 'y']) {
    const path = join(dir, id);
    put(join(path, 'AGENTS.md'), '기존 프로젝트 지침');
    db.prepare('UPDATE projects SET folder=? WHERE id=?').run(JSON.stringify({ path }), id);
  }
  function plugin(version: string, body = text) {
    const root = join(home, '.codex/plugins/cache/market/plugin', version);
    put(join(root, '.codex-plugin/plugin.json'), JSON.stringify({ name: 'plugin', version }));
    put(join(root, 'skills/qa-check/SKILL.md'), body);
  }
  function local(id: string, body = text) {
    put(join(dir, id, '.agents/skills/qa-check/SKILL.md'), body);
  }
  let scans = 0;
  const providers: Providers = {
    scan(id, root) {
      scans++;
      assert.equal(db.isTransaction, false);
      // Always pass our isolated home, even for the project-only scan.
      const result = scanSettingsInventory(id, root, home);
      assert.deepEqual(result.warnings, []);
      return result;
    },
    async connect() {
      throw Error('검색에서 Codex에 연결했습니다.');
    },
  };
  const global = () => globalAiSettings(db);
  const project = (id = 'x') => aiSettings(db, id);
  let sequence = 0;
  const run = (
    id: string,
    action: 'save' | 'discover',
    data: object = {},
    key = 'settings-' + ++sequence,
    version = global().version,
  ) => configureAi(db, transaction, providers, id, key, action, { version, ...data });
  function allow(id: string) {
    return run('', 'save', {
      system: { ...global().system, allow: [inboxId, id], instructions: '공통 규칙' },
    });
  }
  function assign(id: string, skillId: string) {
    return run(id, 'save', {
      project: {
        ...project(id).project,
        allow: [skillId],
        autoSkills: true,
        turnBudget: 9,
        useGuides: true,
        instructions: '프로젝트 규칙',
      },
      members: staff(skillId),
    });
  }
  async function initial() {
    plugin('1.0.0');
    await run('', 'discover');
    const old = skill(global());
    await allow(old.id);
    await assign('x', old.id);
    return old;
  }
  return { plugin, local, run, allow, assign, initial, global, project, scans: () => scans };
}

function skill(data: AiGlobalSettings, projectId?: string) {
  const inventory = data.inventory;
  assert(inventory);
  const result = inventory.items.filter(
    (item) => item.kind === 'skill' && item.projectId === projectId,
  );
  assert.equal(result.length, 1);
  const item = result[0];
  assert.match(item.id, /^[0-9a-f]{64}$/);
  assert.match(item.digest ?? '', /^[0-9a-f]{64}$/);
  if (!projectId) {
    const plugin = inventory.items.find((p) => p.kind === 'plugin' && p.id === item.pluginId);
    assert(plugin);
    assert.equal(
      item.source,
      '.codex/plugins/cache/market/plugin/' + plugin.version + '/skills/qa-check/SKILL.md',
    );
  }
  return item;
}

function change(data: AiGlobalSettings, prior: string) {
  return data.inventory?.changes?.find((entry) => entry.before.id === prior);
}

function checkSelections(data: AiSettingsData, id: string) {
  assert.deepEqual(data.system.allow, [inboxId, id]);
  assert.deepEqual(data.project.allow, [id]);
  assert.deepEqual(data.members, staff(id));
}

test('본문이 같은 플러그인 스킬 업데이트는 선택한 권한만 한 번에 옮기고 중복 요청·구버전 충돌을 구분한다', async (t) => {
  const f = fixture(t);
  const old = await f.initial();
  await f.assign('y', old.id);
  const prior = f.project();
  f.plugin('1.0.0', '');
  f.plugin('2.0.0');
  const request = () => f.run('', 'discover', {}, 'same-refresh', prior.version);
  const first = await request();
  const scans = f.scans();
  assert.equal(first.version, prior.version + 1);
  assert.deepEqual(await request(), first);
  assert.equal(f.scans(), scans);
  await assert.rejects(f.run('', 'discover', {}, 'other-refresh', prior.version), {
    statusCode: 409,
  });
  await assert.rejects(f.run('x', 'discover', {}, 'same-refresh'), { statusCode: 409 });
  assert.equal(f.scans(), scans);
  const fresh = skill(f.global());
  assert.notEqual(fresh.id, old.id);
  assert.equal(fresh.digest, old.digest);
  const entry = change(f.global(), old.id);
  assert.equal(entry?.status, 'retained');
  assert.equal(entry?.afterId, fresh.id);
  for (const id of ['x', 'y']) checkSelections(f.project(id), fresh.id);
  assert.deepEqual(f.project().project, { ...prior.project, allow: [fresh.id] });
  assert.deepEqual(f.global().system, { ...prior.system, allow: [inboxId, fresh.id] });
  assert.equal(f.global().version, first.version);
});

for (const selection of ['프로젝트', '직원 필수', '직원 제외']) {
  test(
    '전역 허용 없이 ' + selection + '에서만 선택한 스킬도 같은 본문이면 해당 선택만 유지한다',
    async (t) => {
      const f = fixture(t);
      f.plugin('1.0.0');
      await f.run('', 'discover');
      const old = skill(f.global());
      const grants = (id: string) => ({
        allow: selection === '프로젝트' ? [id] : [],
        members:
          selection === '직원 필수'
            ? { qa: staff(id).qa }
            : selection === '직원 제외'
              ? { dev: staff(id).dev }
              : {},
      });
      const { allow, members } = grants(old.id);
      await f.run('x', 'save', { project: { ...f.project().project, allow }, members });
      f.plugin('1.0.0', '');
      f.plugin('1.0.1');
      await f.run('', 'discover');
      const next = grants(skill(f.global()).id);
      assert.deepEqual(f.global().system.allow, []);
      assert.deepEqual(f.project().project.allow, next.allow);
      assert.deepEqual(f.project().members, next.members);
      assert.deepEqual(f.project('y').members, {});
      assert.deepEqual(f.project('y').project.allow, []);
    },
  );
}

test('본문이 변경되면 이전 선택만 보존하고 검토 후 전역·프로젝트를 각각 저장할 수 있다', async (t) => {
  const f = fixture(t);
  const old = await f.initial();
  f.plugin('1.0.0', changed);
  await f.run('', 'discover');
  const next = skill(f.global());
  assert.notEqual(next.digest, old.digest);
  const entry = change(f.global(), old.id);
  assert.equal(entry?.status, 'review');
  assert.equal(entry?.afterId, next.id);
  assert.equal(entry?.before.digest, old.digest);
  checkSelections(f.project(), old.id);
  assert(!f.global().inventory?.items.some((item) => item.id === old.id));
  await f.allow(next.id);
  assert.deepEqual(f.project().project.allow, [old.id]);
  assert.deepEqual(f.project().members, staff(old.id));
  await f.assign('x', next.id);
  checkSelections(f.project(), next.id);
  assert.equal(change(f.global(), old.id), undefined);
});

test('전역 미발견 기록을 정리해도 마지막 직원 지정이 남아 있는 동안은 이름을 복원한다', async (t) => {
  const f = fixture(t);
  const old = await f.initial();
  f.plugin('1.0.0', '');
  await f.run('', 'discover');
  await f.run('', 'save', { system: { ...f.global().system, allow: [inboxId] } });
  assert.equal(change(f.project(), old.id)?.before.name, old.name);
  await f.run('x', 'save', { project: { ...f.project().project, allow: [] }, members: {} });
  assert.equal(change(f.global(), old.id), undefined);
  assert.equal(change(f.project(), old.id), undefined);
});

test('전역 재허용과 재검색 후 프로젝트만 바꾸면 직원 제외만 새 ID로 보호하고 필수 선택은 검토 상태를 유지한다', async (t) => {
  const f = fixture(t);
  const old = await f.initial();
  f.plugin('1.0.0', '');
  f.plugin('2.0.0', changed);
  await f.run('', 'discover');
  const next = skill(f.global());
  await f.allow(next.id);
  await f.run('', 'discover');
  assert.equal(change(f.global(), old.id)?.status, 'review');
  assert.deepEqual(f.global().system.allow, [inboxId, next.id]);
  assert.deepEqual(f.project().project.allow, [old.id]);
  assert.deepEqual(f.project().members, staff(old.id));
  // Switching the project's automatic candidates must not lift an opt-out
  // or silently move an employee's required skill to an unreviewed version.
  const previous = f.project();
  await f.run('x', 'save', {
    project: { ...previous.project, allow: [next.id] },
    members: previous.members,
  });
  assert.deepEqual(f.project().members.qa, staff(old.id).qa);
  assert.deepEqual(f.project().members.dev, staff(next.id).dev);
  assert.deepEqual(f.project().project.allow, [next.id]);
  await f.run('', 'discover');
  assert.equal(change(f.project(), old.id)?.status, 'review');
  assert.equal(change(f.project(), old.id)?.afterId, next.id);
  assert.deepEqual(f.project().members.qa, staff(old.id).qa);
  assert.deepEqual(f.project().members.dev, staff(next.id).dev);
});

test('두 번 연속 미발견이어도 선택과 출처가 남고 같은 원본이 돌아오면 누락이 해소된다', async (t) => {
  const f = fixture(t);
  const old = await f.initial();
  f.plugin('1.0.0', '');
  for (let i = 0; i < 2; i++) {
    await f.run('', 'discover');
    const entry = change(f.global(), old.id);
    assert.equal(entry?.status, 'missing');
    assert.equal(entry?.before.source, old.source);
    assert.equal(entry?.afterId, undefined);
    assert(!f.global().inventory?.items.some((item) => item.id === old.id));
    checkSelections(f.project(), old.id);
  }
  f.plugin('1.0.0');
  await f.run('', 'discover');
  assert.equal(skill(f.global()).id, old.id);
  assert.equal(change(f.global(), old.id), undefined);
  checkSelections(f.project(), old.id);
});

test('같은 원본의 새 버전 후보가 둘이면 하나를 임의로 허용하지 않는다', async (t) => {
  const f = fixture(t);
  const old = await f.initial();
  f.plugin('1.0.0', '');
  f.plugin('1.1.0');
  f.plugin('2.0.0');
  await f.run('', 'discover');
  const entry = change(f.global(), old.id);
  assert.equal(entry?.status, 'ambiguous');
  assert.equal(entry?.afterId, undefined);
  checkSelections(f.project(), old.id);
});

test('교체 후보를 직원이 이미 제외했다면 같은 본문이어도 기존 필수 선택과 제외를 모두 보존한다', async (t) => {
  const f = fixture(t);
  const old = await f.initial();
  f.plugin('2.0.0');
  await f.run('', 'discover');
  const next = f
    .global()
    .inventory?.items.find((item) => item.kind === 'skill' && item.id !== old.id);
  assert(next);
  const current = f.project();
  const members = { ...current.members, qa: { ...staff(old.id).qa, exclude: [next.id] } };
  await f.run('x', 'save', { project: current.project, members });
  f.plugin('1.0.0', '');
  await f.run('', 'discover');
  assert.equal(change(f.global(), old.id)?.status, 'review');
  assert.deepEqual(f.global().system.allow, [inboxId, old.id]);
  assert.deepEqual(f.project().project.allow, [old.id]);
  assert.deepEqual(f.project().members, members);
});

test('프로젝트 검색은 동명 공통 스킬이나 다른 프로젝트를 건드리지 않고 자체 변경만 검토한다', async (t) => {
  const f = fixture(t);
  const globalSkill = await f.initial();
  for (const id of ['x', 'y']) {
    f.local(id);
    await f.run(id, 'discover');
    await f.assign(id, skill(f.project(id), id).id);
  }
  const other = f.project('y');
  const old = skill(f.project(), 'x');
  f.local('x', changed);
  await f.run('x', 'discover');
  const next = skill(f.project(), 'x');
  const entry = change(f.project(), old.id);
  assert.equal(entry?.status, 'review');
  assert.equal(entry?.afterId, next.id);
  assert.deepEqual(f.project().members, staff(old.id));
  assert.deepEqual(f.project().inventory?.guides, ['AGENTS.md']);
  assert.deepEqual(f.global().system.allow, [inboxId, globalSkill.id]);
  assert.equal(change(f.global(), old.id), undefined);
  await f.assign('x', next.id);
  assert.deepEqual(f.project().members, staff(next.id));
  assert.equal(change(f.project(), old.id), undefined);
  assert.deepEqual(f.project('y'), { ...other, version: f.global().version });
});
