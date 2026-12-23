import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogUpdates } from '../apps/server/catalogUpdates.ts';
import type { CatalogItem, Inventory } from '../packages/contracts/ai.ts';

function inventory(...items: CatalogItem[]): Inventory {
  return { items, guides: [], warnings: [], checkedAt: '' };
}

function cached(version: string, market = 'official', bundle = 'toolkit') {
  const root = '.codex/plugins/cache/' + market + '/' + bundle + '/' + version;
  const plugin: CatalogItem = {
    id: root,
    kind: 'plugin',
    name: bundle,
    source: root,
    description: '',
    version,
  };
  const skill: CatalogItem = {
    id: root + '-skill',
    pluginId: plugin.id,
    kind: 'skill',
    name: 'lint',
    source: root + '/skills/lint/SKILL.md',
    description: '검토 순서',
    digest: 'same',
  };
  return { plugin, skill, items: [plugin, skill] };
}

const before = cached('1.0');
const after = cached('2.0');
const original = inventory(...before.items);
const selected = new Set([before.skill.id]);

test('다른 마켓의 동명 스킬과 무관하게 같은 출처에서 버전만 바뀐 스킬을 찾는다', () => {
  const mirror = cached('2.0', 'mirror');
  const next = inventory(...mirror.items, ...after.items);
  const refs = new Set([before.skill.id, after.skill.id]); // another scope already accepted
  const sourceCopy = structuredClone(original);
  const targetCopy = structuredClone(next);
  assert.deepEqual(catalogUpdates(original, next, refs), [
    { before: { ...before.skill, version: '1.0' }, afterId: after.skill.id, status: 'retained' },
  ]);
  assert.deepEqual(original, sourceCopy);
  assert.deepEqual(next, targetCopy);
  assert.deepEqual(catalogUpdates(null, next, refs), []);
  assert.deepEqual(catalogUpdates(original, next, new Set()), []);
  assert.deepEqual(catalogUpdates(original, original, selected), []);
});

test('같은 위치여도 지침 변경, 출처 미확인, 비활성화, 외부 의존성은 양쪽 모두 검토한다', () => {
  for (const change of [
    { digest: 'edited' },
    { digest: undefined },
    { enabled: false },
    { dependencies: ['external'] },
  ]) {
    const updated = inventory(after.plugin, { ...after.skill, ...change });
    const [forward] = catalogUpdates(original, updated, selected);
    assert.equal(forward.status, 'review');
    assert.equal(forward.afterId, after.skill.id);
    const [reverse] = catalogUpdates(updated, original, new Set([after.skill.id]));
    assert.equal(reverse.status, 'review');
  }
  const disabled = inventory({ ...after.plugin, enabled: false }, after.skill);
  assert.equal(catalogUpdates(original, disabled, selected)[0].status, 'review');
  const wrongParent = inventory({ ...after.plugin, source: 'different/cache' }, after.skill);
  assert.equal(catalogUpdates(original, wrongParent, selected)[0].status, 'review');
  const registered = inventory({ ...after.plugin, managed: true }, after.skill);
  assert.equal(catalogUpdates(original, registered, selected)[0].status, 'ambiguous');
  const [plugin] = catalogUpdates(original, inventory(...after.items), new Set([before.plugin.id]));
  assert.equal(plugin.status, 'review');
  assert.equal(plugin.afterId, after.plugin.id);
});

test('마켓·소속·상대 경로가 달라지거나 후보가 여럿이면 이름이나 본문만으로 연결하지 않는다', () => {
  for (const next of [
    inventory(...cached('2.0', 'elsewhere').items),
    inventory(...cached('2.0', 'official', 'another').items),
    inventory(after.plugin, {
      ...after.skill,
      source: after.plugin.source + '/skills/moved/SKILL.md',
    }),
    inventory(after.plugin, {
      ...after.skill,
      source: after.plugin.source + '/migrated-command-skills/lint/SKILL.md',
    }),
    inventory({ ...after.skill, pluginId: undefined }),
    inventory(...after.items, ...cached('3.0').items),
    inventory(...after.items, { ...after.skill, id: 'duplicate' }),
  ]) {
    const [change] = catalogUpdates(original, next, selected);
    assert.equal(change.status, 'ambiguous');
    assert.equal(change.afterId, undefined);
  }
  const [missing] = catalogUpdates(
    original,
    inventory({ ...after.skill, name: 'renamed' }),
    selected,
  );
  assert.equal(missing.status, 'missing');
});

test('이전 두 지정이 하나의 새 스킬로 합쳐지면 둘 다 보류하고 미지정 항목은 무시한다', () => {
  const older = cached('0.9');
  const previous = inventory(...older.items, ...before.items);
  const next = inventory(...after.items);
  const refs = new Set([older.skill.id, before.skill.id]);
  const changes = catalogUpdates(previous, next, refs);
  assert.equal(changes.length, 2);
  assert.ok(changes.every((c) => c.status === 'ambiguous' && !c.afterId));
  assert.equal(catalogUpdates(previous, next, selected)[0].status, 'retained');
});

test('미해결 지정만 반복 검색하며 원본이 돌아오거나 지정이 해제되면 표시를 지운다', () => {
  const missing = { ...inventory(), changes: catalogUpdates(original, inventory(), selected) };
  assert.equal(missing.changes[0].status, 'missing');
  const next = inventory(after.plugin, { ...after.skill, digest: 'changed' });
  const review = { ...next, changes: catalogUpdates(missing, next, selected) };
  assert.equal(review.changes[0].before.version, '1.0');
  assert.equal(review.changes[0].status, 'review');
  assert.deepEqual(catalogUpdates(review, next, selected), review.changes);
  assert.deepEqual(catalogUpdates(review, original, selected), []);
  assert.deepEqual(catalogUpdates(review, next, new Set()), []);
  const restored = inventory(...after.items);
  restored.changes = catalogUpdates(review, restored, selected);
  assert.equal(restored.changes[0].status, 'retained');
  assert.deepEqual(catalogUpdates(restored, restored, selected), []);
});

test('프로젝트 스킬은 해당 프로젝트와 경로를 구분하고 직접 등록 항목은 자동 허용하지 않는다', () => {
  const skill: CatalogItem = {
    id: 'a',
    kind: 'skill',
    name: 'lint',
    source: '.agents/skills/lint/SKILL.md',
    projectId: 'p1',
    description: '',
    digest: 'same',
  };
  const compare = (old: CatalogItem, update: CatalogItem) =>
    catalogUpdates(inventory(old), inventory({ ...update, id: 'b' }), new Set([old.id]))[0];
  assert.equal(compare(skill, skill).status, 'retained');
  assert.equal(compare(skill, { ...skill, projectId: 'p2' }).status, 'missing');
  assert.equal(compare(skill, { ...skill, projectId: undefined }).status, 'missing');
  assert.equal(compare(skill, { ...skill, kind: 'mcp' }).status, 'missing');
  const managed = { ...skill, managed: true, projectId: undefined, source: '직접 추가' };
  assert.equal(compare(managed, managed).status, 'review');
  assert.equal(compare(skill, { ...skill, managed: true }).status, 'ambiguous');
});

test('MCP의 서버와 개별 도구 지정을 분리하고 주소, 확인 결과와 부가 정보는 이력에 남기지 않는다', () => {
  const server: CatalogItem = {
    kind: 'mcp',
    id: 'old',
    source: '.codex/config.toml',
    name: 'docs',
    description: 'private',
    digest: 'server-hash',
    tools: ['list', 'read'],
    endpoint: 'https://example.invalid/private',
    verified: {
      at: 'now',
      tools: [{ name: 'list', description: 'private', fields: [], digest: 'internal' }],
    },
  };
  const updated = { ...server, id: 'new', tools: ['list'] };
  const changes = catalogUpdates(
    inventory(server),
    inventory(updated),
    new Set(['old', 'old#list', 'old#read']),
  );
  assert.deepEqual(
    changes.map((c) => [c.before.id, c.before.name, c.status, c.afterId]),
    [
      ['old', 'docs', 'review', 'new'],
      ['old#list', 'docs · list', 'review', 'new#list'],
      ['old#read', 'docs · read', 'missing', undefined],
    ],
  );
  for (const { before } of changes) {
    assert.equal(before.endpoint, undefined);
    assert.equal(before.verified, undefined);
    assert.equal(before.tools, undefined);
    assert.equal(before.digest, undefined);
    assert.equal(before.description, '');
  }
  const [tool] = catalogUpdates(
    inventory(server),
    inventory({ ...updated, id: 'old' }),
    new Set(['old#read']),
  );
  assert.equal(tool.before.id, 'old#read');
  assert.equal(tool.status, 'missing');
});
