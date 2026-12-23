import assert from 'node:assert/strict';
import test from 'node:test';
import { inboxId, inboxTool, type CatalogItem } from '../packages/contracts/ai.ts';
import { globalCatalogInfo, matchesGlobalItem } from '../apps/web/src/globalCatalogModel.ts';

const plugin: CatalogItem = {
  id: 'kit',
  kind: 'plugin',
  name: 'Office Kit',
  source: 'cache/office',
  description: '업무 도구',
};
const skill: CatalogItem = {
  id: 'report',
  pluginId: plugin.id,
  kind: 'skill',
  name: 'Write-Report',
  source: 'SKILL.md',
  description: '보고서 작성',
};
const server: CatalogItem = {
  id: 'docs',
  pluginId: plugin.id,
  kind: 'mcp',
  name: '자료실',
  source: '등록',
  description: '조회',
  managed: true,
  endpoint: 'https://example.invalid/mcp',
  tools: ['list_files', 'list_docs'],
  verified: {
    at: '2026-01-01',
    tools: ['list_files', 'list_docs'].map((name) => ({
      name,
      digest: name,
      description: '문서 목록',
      fields: [],
    })),
  },
};
const toolId = server.id + '#list_files';

test('플러그인 요약에는 전역 스킬과 서버만 각각 한 번 포함하며 도구는 서버에서 별도로 센다', () => {
  const local = { ...skill, id: 'local', projectId: 'private-project' };
  const items = [skill, local, server, plugin];
  const before = globalCatalogInfo(items, [local.id]).get(plugin.id)!;
  assert.deepEqual(before.children, [skill, server]);
  assert.equal(before.active, false);
  assert.equal(before.status, '미허용');
  const after = globalCatalogInfo(items, [server.id, toolId]);
  const kit = after.get(plugin.id)!;
  assert.deepEqual([kit.total, kit.allowedCount, kit.active, kit.canGrant], [2, 1, true, false]);
  assert.equal(kit.status, '1 / 2개 허용');
  const docs = after.get(server.id)!;
  assert.deepEqual([docs.total, docs.allowedCount, docs.active], [2, 1, true]);
  assert.equal(globalCatalogInfo([plugin], []).get(plugin.id)?.status, '설정 항목 없음');
  assert.equal(globalCatalogInfo(items, [skill.id]).get(plugin.id)?.active, true);
});

test('비활성 묶음이나 이전 허용은 해제할 수 있게 남겨도 새 권한이나 연결이 생기지 않는다', () => {
  const info = globalCatalogInfo([{ ...plugin, enabled: false }, server], [toolId]);
  assert.equal(info.get(plugin.id)?.active, true);
  const docs = info.get(server.id)!;
  assert.equal(docs.active, true);
  assert.equal(docs.status, '비활성');
  assert.equal(docs.tone, 'warning');
  assert.equal(docs.canGrant, false);
  assert.equal(docs.canVerify, false);
  const legacy = globalCatalogInfo([plugin, server], [plugin.id]).get(plugin.id)!;
  assert.equal(legacy.active, true);
  assert.equal(legacy.allowedCount, 0);
  assert.equal(legacy.canGrant, false);
});

test('MCP 목록의 내장·발견·등록·검증 상태는 허용 여부와 구분한다', () => {
  const inbox: CatalogItem = {
    id: inboxId,
    name: '인계함',
    kind: 'mcp',
    description: '',
    source: '앱',
    enabled: true,
    tools: ['office_inbox'],
  };
  const cases: [CatalogItem, string, boolean, boolean][] = [
    [inbox, '내장', true, false],
    [{ ...inbox, enabled: undefined }, '비활성', false, false],
    [{ ...server, managed: false }, 'PC 설정만', false, false],
    [{ ...server, endpoint: undefined }, '등록만 지원', false, false],
    [{ ...server, verified: undefined }, '연결 확인 필요', false, true],
    [{ ...server, tools: [], verified: { at: 't', tools: [] } }, '도구 없음', false, true],
    [{ ...server, enabled: false }, '비활성', false, false],
    [server, '확인됨', true, true],
  ];
  for (const [item, status, canGrant, canVerify] of cases) {
    const row = globalCatalogInfo([item], []).get(item.id)!;
    assert.deepEqual(
      [row.status, row.canGrant, row.canVerify, row.active],
      [status, canGrant, canVerify, false],
    );
  }
  assert.equal(globalCatalogInfo([inbox], [inboxId, inboxTool]).get(inboxId)?.allowedCount, 1);
});

test('플러그인은 포함된 스킬·서버 이름으로 찾고 MCP는 기존 출처·도구·상위 플러그인 검색을 유지한다', () => {
  const items = [plugin, skill, server];
  const byId = new Map(items.map((item) => [item.id, item]));
  const info = globalCatalogInfo(items, []);
  const matches = (item: CatalogItem, query: string) =>
    matchesGlobalItem(item, query, byId, info.get(item.id)?.children ?? []);
  assert.ok(matches(plugin, 'kit write-REPORT'));
  assert.ok(matches(plugin, '자료실'));
  assert.ok(matches(plugin, 'cache 도구'));
  assert.ok(matches(server, 'office list_files 문서'));
  assert.ok(matches(skill, 'office 보고서'));
  assert.ok(!matches(server, 'write-report'));
  assert.ok(!matches(plugin, '없음'));
});
