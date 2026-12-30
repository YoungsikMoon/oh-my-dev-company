import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { selectSources } from '../apps/server/sourceSelection.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { registeredSkill } from '../apps/server/toolStore.ts';
import { schema } from '../apps/server/schema.ts';
import {
  aiSettings,
  configureAi,
  globalAiSettings,
  type Providers,
} from '../apps/server/aiSettings.ts';
test('AI 환경은 전역 허용과 프로젝트별 후보를 분리하고 중복 저장과 다른 프로젝트 도구를 거부한다', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','예시'),('y','비교')");
  migrateWorkspace(db);
  function transact<T>(fn: () => T) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  let reads = 0;
  const providers: Providers = {
    scan(id) {
      reads++;
      assert.equal(db.isTransaction, false);
      return {
        checkedAt: '1',
        items: [
          {
            id: 's',
            name: '지침',
            kind: 'skill',
            description: '',
            source: '프로젝트',
            digest: 'scanned',
            projectId: id,
          },
          {
            id: 'g',
            name: '지침',
            kind: 'skill',
            description: '',
            source: '공통',
            digest: 'scanned',
          },
        ],
        guides: [],
        warnings: [],
      };
    },
    async connect() {
      throw Error('unexpected');
    },
  };
  const run = async (key: string, action: 'save' | 'discover', body: object) => {
    const saved = await configureAi(db, transact, providers, 'x', key, action, body);
    assert('project' in saved);
    return saved;
  };
  const global = (key: string, action: 'save' | 'discover', body: object) =>
    configureAi(db, transact, providers, '', key, action, body);
  assert.equal(aiSettings(db, 'x').inventory, null);
  const { version, system, project } = await run('1', 'discover', { version: 1 });
  assert.equal((await run('1', 'discover', { version: 1 })).version, version);
  assert.equal(reads, 1);
  const shared = await global('scan', 'discover', { version });
  assert.deepEqual(
    shared.inventory?.items.map((i) => i.id),
    ['office-inbox-v1', 'g'],
  );
  await assert.rejects(
    global('grant', 'save', { version: shared.version, system: { ...system, allow: ['s'] } }),
    /목록/,
  );
  const registered = await global('grant', 'save', {
    version: shared.version,
    system: { ...system, allow: ['g'] },
  });
  const patch = { version: registered.version, project, members: {} };
  await assert.rejects(run('2', 'save', { ...patch, system }), /항목/);
  await assert.rejects(global('bad', 'save', { ...patch, system }), /항목/);
  await assert.rejects(
    run('2', 'save', { ...patch, project: { ...project, sources: ['../secret'] } }),
    /상대/,
  );
  await assert.rejects(run('2', 'save', { ...patch, members: { other: {} } }), /항목/);
  const input = {
    ...patch,
    project: { ...project, allow: ['s', 'g'] },
    members: { dev: { allow: ['s'], required: ['s'], model: '', effort: '' } },
  };
  const saved = await run('2', 'save', input);
  assert.deepEqual(saved.members.dev?.required, ['s']);
  assert.deepEqual(aiSettings(db, 'y').project.allow, []);
  assert.deepEqual(aiSettings(db, 'y').system.allow, ['g']);
  assert.equal((await run('2', 'save', input)).version, saved.version);
  await assert.rejects(run('2', 'save', patch), /요청 키/);
  await assert.rejects(run('3', 'save', patch), /변경/);
  assert.equal(aiSettings(db, 'x').version, saved.version);
  const settings = { ...input, version: saved.version };
  const member = { ...input.members.dev, exclude: ['g'] };
  await assert.rejects(
    run('auto', 'save', { ...settings, project: { ...settings.project, autoSkills: 'false' } }),
    /자동 선택/,
  );
  for (const id of ['s', 'unknown', 'office-inbox-v1']) {
    await assert.rejects(
      run('auto', 'save', { ...settings, members: { dev: { ...member, exclude: [id] } } }),
      /동시에|목록/,
    );
  }
  await assert.rejects(
    run('bad-team', 'save', {
      ...settings,
      project: { ...settings.project, defaultParallel: 'false' },
    }),
    /이전 협업/,
  );
  const updated = await run('auto', 'save', {
    ...settings,
    project: { ...settings.project, autoSkills: true, defaultParallel: true },
    members: { dev: member },
  });
  assert.equal(updated.project.autoSkills, true);
  assert.equal(updated.project.turnBudget, 12);
  assert.equal(aiSettings(db, 'x').project.defaultParallel, undefined);
  assert.equal(aiSettings(db, 'y').project.defaultParallel, undefined);
  const reset = await run('reset-team', 'save', {
    ...settings,
    version: updated.version,
    project: { ...updated.project, turnBudget: 3 },
    members: updated.members,
  });
  assert.equal(reset.project.turnBudget, 3);
  assert.equal(aiSettings(db, 'x').project.turnBudget, 3);
  assert.equal(aiSettings(db, 'y').project.turnBudget, undefined);
  assert.equal(reset.project.autoSkills, true);
  assert.deepEqual(aiSettings(db, 'x').members.dev?.exclude, ['g']);
  assert.equal(aiSettings(db, 'y').project.autoSkills, undefined);
});

test('직접 지정 자료의 Windows 경로는 저장·이전 설정 조회·실행 시 한 경로로 취급한다', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','예시')");
  migrateWorkspace(db);
  const dir = mkdtempDisposableSync(join(tmpdir(), 'office-sources-'));
  t.after(() => dir.remove());
  mkdirSync(join(dir.path, 'src'));
  writeFileSync(join(dir.path, 'src', '예시.ts'), 'export const ok = true;');
  db.prepare("UPDATE projects SET folder=? WHERE id='x'").run(JSON.stringify({ path: dir.path }));
  const providers: Providers = {
    scan: () => assert.fail('unexpected scan'),
    connect: async () => assert.fail('unexpected connection'),
  };
  const { project, version } = aiSettings(db, 'x');
  const save = (sources: string[]) =>
    configureAi(db, (fn) => fn(), providers, 'x', 'files', 'save', {
      version,
      project: { ...project, enabled: true, sources },
      members: {},
    });
  for (const path of ['..\\예시.ts', 'src\\.hidden.ts', '\\\\host\\예시.ts', 'D:\\src\\예시.ts'])
    await assert.rejects(save([path]), { statusCode: 422 });
  const windows = 'src\\예시.ts';
  const expected = ['src/예시.ts'];
  await assert.rejects(save(Array(9).fill(windows)), { statusCode: 422 });
  const saved = await save([windows, ...expected]);
  assert('project' in saved);
  assert.deepEqual(saved.project.sources, expected);
  const row = db.prepare("SELECT data FROM ai_profiles WHERE projectId='x'").get();
  const legacy = JSON.parse(String(row?.data));
  assert.deepEqual(legacy.project.sources, expected);
  legacy.project.sources = [windows, ...expected];
  db.prepare("UPDATE ai_profiles SET data=? WHERE projectId='x'").run(JSON.stringify(legacy));
  const loaded = aiSettings(db, 'x');
  assert.deepEqual(loaded.project.sources, expected);
  loaded.project.sources = [windows];
  const selected = selectSources(dir.path, loaded, '', '');
  assert.deepEqual(selected.paths, expected);
  assert.deepEqual(
    selected.paths,
    selected.sources.map((file) => file.path),
  );
});

test('설치된 도구 실행은 프로젝트별 명시적 동의가 필요하며 허용을 취소할 수 있다', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','예시'),('y','다른 프로젝트')");
  migrateWorkspace(db);
  db.prepare("UPDATE projects SET folder=? WHERE id='x'").run(JSON.stringify({ path: '/example' }));
  const providers: Providers = {
    scan: () => assert.fail('unexpected scan'),
    connect: async () => assert.fail('unexpected connection'),
  };
  const save = (id: string, localChecks?: unknown) => {
    const { version, project } = aiSettings(db, id);
    return configureAi(db, (fn) => fn(), providers, id, 'checks-' + version, 'save', {
      version,
      project: { ...project, localChecks },
      members: {},
    });
  };
  await save('x');
  assert.equal(aiSettings(db, 'x').project.localChecks, undefined);
  await assert.rejects(save('y', true), /프로젝트 폴더/);
  for (const invalid of ['true', 'false', 1, null]) {
    await assert.rejects(save('x', invalid), /자동 검사/);
  }
  await save('x', true);
  assert.equal(aiSettings(db, 'x').project.localChecks, true);
  assert.equal(aiSettings(db, 'y').project.localChecks, undefined);
  await save('x', false);
  assert.equal(aiSettings(db, 'x').project.localChecks, false);
});

test('언어별 검사와 파일 이동·삭제는 서로 독립적인 프로젝트 권한이며 탐색 범위를 벗어날 수 없다', async (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'opt-in-'));
  t.after(() => dir.remove());
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','예시'),('y','다른 프로젝트')");
  migrateWorkspace(db);
  db.prepare("UPDATE projects SET folder=? WHERE id='x'").run(JSON.stringify({ path: dir.path }));
  const providers: Providers = { scan: () => assert.fail(), connect: async () => assert.fail() };
  let request = 0;
  function save(p: Record<string, unknown>, id = 'x') {
    const { version, project } = aiSettings(db, id);
    return configureAi(db, (fn) => fn(), providers, id, 'policy-' + ++request, 'save', {
      version,
      project: { ...project, ...p },
      members: {},
    });
  }
  await save({ localChecks: true });
  const read = () => aiSettings(db, 'x').project;
  assert(!read().languageChecks && !read().fileOperations);
  for (const key of ['languageChecks', 'fileOperations', 'browserChecks']) {
    for (const v of [null, 'true', 1])
      await assert.rejects(save({ [key]: v }), { statusCode: 422 });
  }
  await assert.rejects(save({ languageChecks: true }, 'y'), /프로젝트 폴더/);
  await assert.rejects(save({ browserChecks: true }, 'y'), /프로젝트 폴더/);
  await assert.rejects(save({ browserChecks: true }), /HTML/);
  await save({ browserChecks: true, sources: ['index.html'] });
  assert(read().browserChecks && !read().languageChecks && !read().fileOperations);
  await save({ browserChecks: false, sources: [] });
  assert(!read().browserChecks);
  await assert.rejects(save({ fileOperations: true, discoveryFolders: ['.'] }), /파일 추가/);
  await assert.rejects(save({ fileOperations: true, createFiles: true }), /탐색 폴더/);
  await save({ languageChecks: true, localChecks: false });
  assert(read().languageChecks && !read().fileOperations && !read().localChecks);
  await save({ fileOperations: true, createFiles: true, discoveryFolders: ['.'] });
  assert(read().fileOperations && read().languageChecks);
  assert(!aiSettings(db, 'y').project.fileOperations);
  await save({
    fileOperations: false,
    createFiles: false,
    languageChecks: false,
    discoveryFolders: [],
  });
  assert(!read().languageChecks && !read().fileOperations);
});

test('프로젝트 호출 한도는 정수 3~14회만 저장하고 이전 설정을 다시 저장해도 한도를 유지한다', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','예시')");
  migrateWorkspace(db);
  const { project } = aiSettings(db, 'x');
  const providers: Providers = {
    scan: () => {
      throw Error('unexpected scan');
    },
    connect: async () => {
      throw Error('unexpected connection');
    },
  };
  const save = (version: number, turnBudget?: unknown) =>
    configureAi(db, (fn) => fn(), providers, 'x', 'limit-' + version, 'save', {
      version,
      project: { ...project, ...(turnBudget !== undefined && { turnBudget }) },
      members: {},
    });
  const first = await save(1, 3);
  for (const bad of [0, 2, 3.5, 15, '12', true, null, []]) {
    await assert.rejects(save(first.version, bad), /Codex 호출 한도/);
    assert.equal(aiSettings(db, 'x').version, first.version);
    assert.equal(aiSettings(db, 'x').project.turnBudget, 3);
  }
  const legacy = await save(first.version);
  assert.equal(aiSettings(db, 'x').project.turnBudget, 3);
  const maximum = await save(legacy.version, 14);
  assert.equal(aiSettings(db, 'x').project.turnBudget, 14);
  assert.equal((await save(legacy.version, 14)).version, maximum.version);
  await assert.rejects(save(legacy.version, 12), /요청 키/);
  await save(maximum.version, 7);
  assert.equal(aiSettings(db, 'x').project.turnBudget, 7);
});

test('검색한 공통 스킬 465개를 프로젝트 단위로 허용해도 직원마다 목록을 저장하지 않는다', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('bulk','예시')");
  migrateWorkspace(db);
  const items = Array.from({ length: 465 }, (_, i) => ({
    kind: 'skill' as const,
    id: i.toString(16).padStart(64, '0'),
    name: 'check-' + i,
    description: '합계',
    source: '공통',
    digest: '1',
  }));
  const providers: Providers = {
    scan: () => ({ items: [...items], guides: [], warnings: [], checkedAt: '1' }),
    connect: async () => {
      throw Error('unexpected');
    },
  };
  const run = (id: string, key: string, action: 'discover' | 'save', body: object) =>
    configureAi(db, (fn) => fn(), providers, id, key, action, body);
  const { version, system } = await run('', 'scan', 'discover', { version: 1 });
  const allow = items.map((s) => s.id);
  const shared = await run('', 'common', 'save', { version, system: { ...system, allow } });
  const settings = aiSettings(db, 'bulk');
  assert.equal(settings.inventory?.items.length, 466);
  const saved = await run('bulk', 'save', 'save', {
    version: shared.version,
    project: { ...settings.project, allow, autoSkills: true },
    members: {},
  });
  assert('project' in saved);
  assert.equal(saved.project.allow.length, 465);
  assert.equal(saved.system.allow.length, 465);
  assert.deepEqual(saved.members, {});
  const raw = db.prepare("SELECT data FROM ai_profiles WHERE projectId='bulk'").get();
  assert.equal(JSON.parse(String(raw?.data)).inventory, null);
});

test('전역 검색은 프로젝트 없이 공통 도구만 확인하고 기존 프로젝트의 지침·설정을 보존한다', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','예시')");
  migrateWorkspace(db);
  const original = aiSettings(db, 'x');
  const previous = {
    id: 'old',
    kind: 'skill' as const,
    name: '과거 공통',
    description: '',
    source: 'common',
  };
  const own = { ...previous, id: 'local', projectId: 'x', name: '로컬', source: 'project' };
  const local = {
    project: { ...original.project, instructions: '프로젝트 규칙' },
    members: {},
    inventory: { items: [previous, own], guides: ['AGENTS.md'], warnings: [], checkedAt: '1' },
  };
  db.prepare("INSERT INTO ai_profiles(projectId,data) VALUES('x',?)").run(JSON.stringify(local));
  db.prepare('INSERT INTO ai_global(id,data) VALUES(1,?)').run(
    JSON.stringify({
      version: 6,
      connection: null,
      system: { ...original.system, instructions: '기존 공통 규칙', allow: ['old'] },
    }),
  );
  const providers: Providers = {
    scan(id, root) {
      assert.equal(root, null);
      if (id === 'x') return local.inventory;
      assert.equal(id, '');
      return {
        items: [own, { ...previous, id: 'latest' }],
        warnings: [],
        guides: ['AGENTS.md'],
        checkedAt: '2',
      };
    },
    availability: () => ({ claude: true, gemini: false }),
    async connect() {
      throw Error('unexpected');
    },
  };
  const scan = (id: string, key: string, version: number) =>
    configureAi(db, (fn) => fn(), providers, id, key, 'discover', { version });
  assert.equal(globalAiSettings(db).inventory, null);
  assert.deepEqual(aiSettings(db, 'x').inventory?.items, [previous, own]);
  const updated = await scan('x', 'project-scan', 6);
  assert.deepEqual(updated.inventory?.items, [previous, own]);
  const checked = await scan('', 'global-scan', 7);
  assert.equal(checked.system.instructions, '기존 공통 규칙');
  assert.deepEqual(checked.system.allow, ['old']);
  assert.deepEqual(checked.inventory?.providers, { claude: true, gemini: false });
  assert.deepEqual(checked.inventory?.guides, []);
  assert.deepEqual(
    checked.inventory?.items.map((i) => i.id),
    ['office-inbox-v1', 'latest'],
  );
  assert.equal('project' in checked, false);
  const result = aiSettings(db, 'x');
  assert.deepEqual(
    result.inventory?.items.map((i) => i.id),
    ['office-inbox-v1', 'latest', 'local'],
  );
  assert.deepEqual(result.inventory?.guides, ['AGENTS.md']);
  assert.equal(result.project.instructions, local.project.instructions);
  assert.equal(result.inventory?.checkedAt, '1');
  assert.equal((await scan('', 'global-scan', 7)).version, 8);
  await assert.rejects(scan('x', 'global-scan', 7), { statusCode: 409 });
  await assert.rejects(scan('x', 'new-key', 7), { statusCode: 409 });
});

test('앱 플러그인은 재검색 후에도 보존하고, 사용 중 삭제는 롤백하며 재등록에 이전 권한을 넘기지 않는다', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','예시'),('y','비교')");
  migrateWorkspace(db);
  const tx = <T>(work: () => T) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const providers: Providers = {
    scan: () => ({ items: [], warnings: [], guides: [], checkedAt: 'now' }),
    async connect() {
      throw Error('unexpected');
    },
  };
  const run = (key: string, body: object, id = '') =>
    configureAi(db, tx, providers, id, key, 'save', body);
  const text = '승인 대상에게만 전달할 사내 지침';
  const add = {
    kind: 'plugin',
    manifest: JSON.stringify({ name: '검토 묶음', version: '1.2.3' }),
    skills: [{ path: 'skills/check/SKILL.md', text }],
    mcp: JSON.stringify({
      mcpServers: { docs: { command: 'node', args: ['private-fixture.js'] } },
    }),
  };
  const one = await run('one', { version: 1, add });
  assert.deepEqual(await run('one', { version: 1, add }), one);
  assert.equal(one.inventory?.items.length, 3);
  const [plugin, skill, mcp] = one.inventory!.items;
  assert.equal(mcp.pluginId, plugin.id);
  assert.equal(skill.pluginId, plugin.id);
  assert.equal(registeredSkill(db, skill), text);
  assert.deepEqual(one.system.allow, []);
  assert(!JSON.stringify(one).includes(text));
  assert(!JSON.stringify(aiSettings(db, 'x')).includes('private-fixture.js'));
  assert(!JSON.stringify(db.prepare('SELECT * FROM project_commands').all()).includes(text));
  await assert.rejects(run('same', { version: one.version, add }), { statusCode: 409 });
  await assert.rejects(run('other', { version: one.version, add }, 'x'), { statusCode: 422 });
  await assert.rejects(run('child', { version: one.version, remove: skill.id }), {
    statusCode: 422,
  });
  await assert.rejects(run('mixed', { version: one.version, system: one.system, add }), {
    statusCode: 422,
  });
  const scan = await configureAi(db, tx, providers, '', 'pc', 'discover', { version: one.version });
  assert.deepEqual(scan.inventory!.items.slice(0, 3), one.inventory!.items);
  await assert.rejects(run('inbox', { version: scan.version, remove: 'office-inbox-v1' }), {
    statusCode: 422,
  });
  const allow = [skill.id];
  const grant = await run('grant', { version: scan.version, system: { ...one.system, allow } });
  const assign = (id: string, key: string, version: number, required: string[]) =>
    run(
      key,
      {
        version,
        project: { ...aiSettings(db, id).project, allow },
        members: { dev: { model: '', effort: '', allow, required } },
      },
      id,
    );
  const first = await assign('x', 'x1', grant.version, []);
  const second = await assign('y', 'y1', first.version, allow);
  await assert.rejects(run('delete', { version: second.version, remove: plugin.id }), {
    statusCode: 409,
  });
  assert.deepEqual(aiSettings(db, 'x').project.allow, allow);
  assert.equal(registeredSkill(db, skill), text);
  const released = await assign('y', 'y2', second.version, []);
  const gone = await run('deleted', { version: released.version, remove: plugin.id });
  assert.deepEqual(
    gone.inventory!.items.map((i) => i.id),
    ['office-inbox-v1'],
  );
  assert.deepEqual(gone.system.allow, []);
  assert.deepEqual(aiSettings(db, 'x').project.allow, []);
  assert.deepEqual(aiSettings(db, 'y').members.dev?.allow, []);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ai_tool_contents').get()?.n, 0);
  assert.throws(() => registeredSkill(db, skill));
  const again = await run('again', { version: gone.version, add });
  const next = again.inventory!.items[1];
  assert.notEqual(next.id, skill.id);
  db.prepare("UPDATE ai_tool_contents SET content='수정' WHERE id=?").run(next.id);
  assert.throws(() => registeredSkill(db, next));
});
