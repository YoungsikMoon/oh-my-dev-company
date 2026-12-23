import assert from 'node:assert/strict';
import test from 'node:test';
import { hash } from '../apps/server/inventory-config.ts';
import { parseToolImport } from '../apps/server/toolImport.ts';
import { catalogSource, inboxId, skillRestriction } from '../packages/contracts/ai.ts';

function invalid(raw: unknown) {
  assert.throws(
    () => parseToolImport(raw),
    (error: Error & { statusCode?: number }) =>
      error.statusCode === 422 && !error.message.includes('hidden'),
  );
}

const text = '\uFEFF---\r\nname: "검토 보조"\r\ndescription: 문서 정리\r\n---\r\nbody-hidden  \r\n';
const agent = 'dependencies:\n  tools:\n    - type: "mcp"\n      value: "lookup"\n';

test('스킬 등록은 원문을 보존하며 재등록해도 이전 ID와 권한을 재사용하지 않는다', () => {
  const [loaded] = parseToolImport({ kind: 'skill', text, agent });
  assert.equal(loaded.content, text);
  assert.equal(loaded.item.digest, hash(text));
  assert.equal(loaded.item.name, '검토 보조');
  assert.equal(loaded.item.description, '문서 정리');
  assert.deepEqual(loaded.item.dependencies, ['lookup']);
  assert.match(skillRestriction(loaded.item), /MCP/);
  assert.doesNotMatch(JSON.stringify(loaded.item), /hidden/);
  const input = { kind: 'skill', name: '업무 안내', description: '작성 지침', text: '  본문  ' };
  const [draft] = parseToolImport(input);
  assert.equal(draft.item.name, input.name);
  assert.equal(draft.item.description, input.description);
  assert.equal(draft.content, input.text);
  assert.equal(skillRestriction(draft.item), '');
  assert.notEqual(parseToolImport(input)[0].item.id, draft.item.id);
});

test('기존 도구 출처는 표시할 때만 새 이름을 쓰고 외부 출처는 보존한다', () => {
  const [{ item }] = parseToolImport({ kind: 'skill', text, agent });
  const old = Object.freeze({ ...item, source: 'AI Office OS · 직접 추가' });
  assert.equal(catalogSource(old), item.source);
  assert.equal(catalogSource({ ...old, managed: false }), old.source);
  assert.equal(catalogSource({ ...old, source: '개인 스킬' }), '개인 스킬');
  const inbox = {
    ...item,
    id: inboxId,
    kind: 'mcp' as const,
    managed: false,
    source: 'AI Office OS',
  };
  assert.equal(catalogSource(inbox), 'Oh My Dev Company');
  assert.equal(catalogSource({ ...inbox, id: 'external' }), inbox.source);
});

test('MCP는 정규화된 주소만 공개하고 표준 입출력 명령과 인자를 설정에만 저장한다', () => {
  const add = (config: unknown) => parseToolImport({ kind: 'mcp', name: '자료 검색', config })[0];
  const remote = add({ url: 'https://MCP.example:443/a/../server' });
  assert.equal(remote.item.endpoint, 'https://mcp.example/server');
  assert.deepEqual(JSON.parse(remote.content!), { url: remote.item.endpoint });
  const sse = { type: 'sse', url: 'https://example.test/sse' };
  const legacy = add(sse);
  assert.deepEqual(JSON.parse(legacy.content!), sse);
  assert.equal(legacy.item.endpoint, undefined);
  assert.equal(remote.item.digest, hash(remote.content!));
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    const url = 'http://' + host + ':8080/mcp';
    assert.equal(add({ url, type: 'http' }).item.endpoint, url);
  }
  const config = { type: 'stdio', command: 'hidden-binary', args: ['-y', '@example/hidden-tool'] };
  const local = add(config);
  assert.deepEqual(JSON.parse(local.content!), config);
  assert.equal(local.item.digest, hash(local.content!));
  assert.doesNotMatch(JSON.stringify(local.item), /hidden/);
  assert.equal(local.item.endpoint, undefined);
  assert.equal(local.item.enabled, undefined);
  assert.equal(local.item.tools, undefined);
});

const plugin = {
  kind: 'plugin',
  manifest: JSON.stringify({
    name: '업무 도구',
    description: '업무용',
    version: '1.2.0',
    hooks: 'hidden-hook',
    mcpServers: { lookup: { command: 'hidden-bin' } },
  }),
  skills: [
    { path: 'skills/검토/SKILL.md', text, agent },
    { path: 'migrated-command-skills/요약/SKILL.md', text: '본문' },
  ],
  mcp: JSON.stringify({ mcpServers: { remote: { url: 'https://example.test/mcp' } } }),
};
test('플러그인은 허용된 스킬·서버만 부모 ID로 묶고 파일과 인라인 선언을 모두 읽는다', () => {
  const all = parseToolImport(plugin);
  const [root, first, second] = all;
  assert.equal(root.content, undefined);
  assert.equal(root.item.version, '1.2.0');
  assert.deepEqual(root.item.features, ['스킬', 'MCP 서버']);
  assert.deepEqual(
    all.map(({ item }) => item.name),
    ['업무 도구', '검토 보조', '요약', 'lookup', 'remote'],
  );
  assert.deepEqual(first.item.dependencies, ['lookup']);
  assert.equal(second.content, '본문');
  assert.equal(new Set(all.map(({ item }) => item.id)).size, all.length);
  assert.ok(
    all.every(({ item }) => item.managed && item.source === 'Oh My Dev Company · 직접 추가'),
  );
  assert.ok(all.slice(1).every(({ item }) => item.pluginId === root.item.id));
  assert.doesNotMatch(JSON.stringify(all.map(({ item }) => item)), /hidden/);
  const manifest = JSON.stringify({ name: '원격', mcpServers: './.mcp.json' });
  const [pkg, server] = parseToolImport({
    ...plugin,
    manifest,
    skills: [],
    mcp: JSON.stringify({ lookup: { command: 'node' } }),
  });
  assert.equal(server.item.pluginId, pkg.item.id);
  assert.deepEqual(pkg.item.features, ['MCP 서버']);
});

test('스킬의 빈 본문, 민감 정보, 위조 필드와 바이트 단위 한도 초과를 거부한다', () => {
  const base = { kind: 'skill', name: '검토', text: '검토 지침' };
  for (const change of [
    { name: undefined },
    { name: 'a\nb' },
    { text: '---\nname: test\n---\n  ' },
    { text: 'password=hidden' },
    { agent: 'token=hidden' },
    { text: 'abc\0' },
    { text: '가'.repeat(8193) },
    { agent: 'a'.repeat(16 * 1024 + 1) },
    { id: 'office-inbox-v1' },
    { enabled: true },
    { projectId: 'one' },
    { dependencies: [] },
  ])
    invalid({ ...base, ...change });
  const skills = Array.from({ length: 11 }, (_, i) => ({
    path: 'skills/s' + i + '/SKILL.md',
    text: '가'.repeat(8192),
  }));
  assert.equal(parseToolImport({ ...plugin, skills: skills.slice(0, 10) }).length, 13);
  invalid({ ...plugin, skills });
  invalid({
    ...plugin,
    skills: Array.from({ length: 49 }, (_, i) => ({
      path: 'skills/s' + i + '/SKILL.md',
      text: '본문',
    })),
  });
});

test('인증, 원격 HTTP, 쿼리, 헤더, 환경 변수와 잘못된 전송 설정은 MCP에 저장하지 않는다', () => {
  for (const url of [
    'http://localhost.example/mcp',
    'http://192.168.0.1/mcp',
    'file:///hidden',
    'https://user:hidden@example.test',
    'https://hidden@example.test',
    'https://example.test?hidden',
    'https://example.test/#hidden',
    'https://example.test/%74oken/hidden',
    'https://example.test/%3Fhidden',
  ])
    invalid({ kind: 'mcp', name: '검색', config: { url } });
  const url = 'https://example.test/mcp';
  const command = 'node';
  for (const config of [
    null,
    {},
    { url, command },
    { url, type: 'stdio' },
    { url, headers: { Authorization: 'hidden' } },
    { command, type: 'http' },
    { command, env: { key: 'hidden' } },
    { command, args: ['--api-key', 'hidden'] },
    { command, args: ['--token=hidden'] },
    { command, args: ['-H', 'hidden'] },
    { command, args: [42] },
  ])
    invalid({ kind: 'mcp', name: '검색', config });
  invalid({ ...plugin, mcp: JSON.stringify({ bad: { url, headers: { key: 'hidden' } } }) });
});

test('위험하거나 중복된 경로와 잘못된 매니페스트는 플러그인 전체를 거부한다', () => {
  for (const path of [
    '../skills/a/SKILL.md',
    'skills/../SKILL.md',
    'skills/a/b/SKILL.md',
    'skills/a\\b/SKILL.md',
    '/skills/a/SKILL.md',
    'skills/a:stream/SKILL.md',
    'hooks/a/SKILL.md',
    'skills/a/run.js',
  ])
    invalid({ ...plugin, skills: [{ path, text }] });
  invalid({ ...plugin, skills: [plugin.skills[0], plugin.skills[0]] });
  for (const manifest of ['{hidden', '[]', '{}', '{"name":"x","mcpServers":"../.mcp.json"}'])
    invalid({ ...plugin, manifest });
  invalid({ ...plugin, mcp: JSON.stringify({ lookup: { command: 'hidden' } }) });
});
