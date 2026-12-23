import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schema } from '../apps/server/schema.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { aiSettings, configureAi, type Providers } from '../apps/server/aiSettings.ts';
import { scanSettingsInventory } from '../apps/server/inventory.ts';
import { parseToolImport } from '../apps/server/toolImport.ts';
import type { CatalogItem } from '../packages/contracts/ai.ts';
import { autoSkill, diagnoseSkill, skillProblem } from '../packages/contracts/skillAvailability.ts';
import { inspectSkillText } from '../packages/contracts/skillRequirements.ts';

function skill(name: string, patch: Partial<CatalogItem> = {}): CatalogItem {
  return {
    kind: 'skill',
    name,
    id: name,
    description: '',
    source: 'catalog',
    digest: 'ok',
    ...patch,
  };
}

test('저장된 목록은 권한과 별개로 진단하며 비활성화와 원본 확인, MCP 의존성을 우선한다', () => {
  for (const name of [
    'video-understanding',
    'documents',
    'create-pet',
    'update-pet',
    'openai-docs',
    'figma-design-to-code',
    'computer-use',
    'github-ops',
    'skill-installer',
  ]) {
    const item = Object.freeze(skill(name));
    assert.equal(diagnoseSkill(item).status, 'blocked', name);
    assert.ok(skillProblem(item));
    assert.ok(diagnoseSkill(item).action);
  }
  assert.match(skillProblem(skill('react-patterns', { enabled: false })), /비활성/);
  assert.match(skillProblem(skill('react-patterns', { dependencies: ['my-server'] })), /MCP/);
  assert.match(skillProblem(skill('react-patterns', { digest: undefined })), /출처/);
  assert.ok(autoSkill(skill('react-patterns')));
  assert.equal(diagnoseSkill(skill('react-testing')).status, 'limited');
  assert.equal(autoSkill(skill('react-testing')), false);
  assert.equal(skillProblem(skill('react-testing')), '');
});

test('새 이름의 스킬도 본문으로 진단하고 예시·금지·선택 단계를 구분한다', () => {
  for (const [line, key] of [
    ['Must call mcp__demo__list to retrieve data.', 'mcp'],
    ['브라우저를 열고 로그인하세요.', 'browser'],
    ['반드시 터미널에서 npm test를 실행하세요.', 'shell'],
    ['Run python scripts/export.py', 'shell'],
    ['Search the web for current prices.', 'web'],
    ['사용자가 공유한 자막을 요약하세요.', 'text'],
    ['브라우저를 실행하지 마세요.', 'text'],
    ['Do not call the API.', 'text'],
    ['If available, open the browser.', 'validation'],
    ['~~~ts\n// run git commit\n~~~\nSummarize the snippet.', 'text'],
  ])
    assert.equal(inspectSkillText(line), key, line);
  const added = parseToolImport({
    kind: 'skill',
    name: '우리 회사용',
    text: '브라우저를 열고 private-line을 입력합니다.',
  })[0];
  assert.equal(added.item.skillNeed, 'browser');
  assert.ok(skillProblem(added.item));
  assert.doesNotMatch(JSON.stringify(added.item), /private-line/);
  const custom = parseToolImport({
    kind: 'skill',
    name: 'documents',
    text: '주어진 텍스트의 어조만 다듬으세요.',
  })[0];
  assert.ok(autoSkill(custom.item));
  assert.throws(() =>
    parseToolImport({ kind: 'skill', name: '임의', text: '내용', skillNeed: 'text' }),
  );
});

test('검색 시 원문이나 사용자 경로를 진단에 넣지 않고 사용 조건을 다시 판정한다', (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'availability-'));
  t.after(() => dir.remove());
  const location = join(dir.path, '.codex/skills/unique');
  mkdirSync(location, { recursive: true });
  const scan = (text: string) => {
    writeFileSync(join(location, 'SKILL.md'), text);
    return scanSettingsInventory('', null, dir.path).items[0];
  };
  const first = scan('Run python scripts/private-job.py');
  assert.equal(first.skillNeed, 'shell');
  assert.ok(skillProblem(first));
  assert.doesNotMatch(JSON.stringify(first), /private-job/);
  assert.equal(scan('Run python scripts/private-job.py').id, first.id);
  const second = scan('입력한 글을 요약하세요.');
  assert.notEqual(second.id, first.id);
  assert.ok(autoSkill(second));
});

test('기존 허용을 보존하고 해제할 수 있지만 사용 불가 스킬의 신규 지정과 중복 필수 지정은 거부한다', async (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec("INSERT INTO projects VALUES('x','예시')");
  migrateWorkspace(db);
  const initial = aiSettings(db, 'x');
  const items = [skill('imagegen'), skill('React'), skill('react'), skill('react-testing')];
  const legacy = { ...initial.system, allow: ['imagegen'] };
  db.prepare('INSERT INTO ai_global(id,data) VALUES(1,?)').run(
    JSON.stringify({
      version: 1,
      system: legacy,
      inventory: { items, checkedAt: 'now', warnings: [], guides: [] },
    }),
  );
  const providers: Providers = { scan: () => assert.fail(), connect: () => assert.fail() };
  let i = 0;
  function save(id: string, body: object) {
    return configureAi(db, (fn) => fn(), providers, id, String(++i), 'save', {
      version: aiSettings(db, 'x').version,
      ...body,
    });
  }
  await save('', { system: { ...legacy, instructions: '설정 보존' } });
  assert.deepEqual(aiSettings(db, 'x').system.allow, ['imagegen']);
  await save('', { system: { ...initial.system, allow: ['React', 'react', 'react-testing'] } });
  await assert.rejects(save('', { system: legacy }), /사용 가능/);
  const project = { ...initial.project, allow: ['React', 'react', 'react-testing'] };
  await assert.rejects(
    save('x', { project: { ...project, allow: ['imagegen'] }, members: {} }),
    /사용 가능/,
  );
  const add = (allow: string[], required: string[]) =>
    save('x', { project, members: { dev: { allow, required, model: '', effort: '' } } });
  await assert.rejects(add(['imagegen'], []), /사용 가능/);
  await assert.rejects(add(['React', 'react'], ['React', 'react']), /같은 이름/);
  await add(['react-testing'], ['react-testing']);
  assert.deepEqual(aiSettings(db, 'x').members.dev?.required, ['react-testing']);
});
