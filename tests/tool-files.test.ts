import assert from 'node:assert/strict';
import test from 'node:test';
import { checkImportSize, mcpFromJson, readPlugin, readSkill } from '../apps/web/src/toolFiles.ts';

function file(path: string, content: BlobPart) {
  const file = new File([content], path.split('/').at(-1)!);
  return Object.defineProperty(file, 'webkitRelativePath', { value: path });
}

const manifest = file(
  'plugin/.codex-plugin/plugin.json',
  '{"name":"도움","mcpServers":"./.mcp.json"}',
);

test('플러그인 루트 한 단계만 빼고 스킬과 해당 의존성, 선언 파일만 읽는다', async () => {
  const skipped = [
    'plugin/.env',
    'plugin/hooks/hooks.json',
    'plugin/scripts/run.js',
    'plugin/skills/../SKILL.md',
    'plugin/skills/x\\y/SKILL.md',
    'plugin/skills/missing/agents/openai.yaml',
    'plugin/nested/skills/example/SKILL.md',
  ].map((path) => {
    const item = file(path, '제외');
    item.arrayBuffer = () => assert.fail('불필요한 파일을 읽었습니다.');
    return item;
  });
  const mcp = '\uFEFF{"mcpServers":{"docs":{"url":"https://example.org/mcp"}}}';
  const { name, input, names } = await readPlugin([
    manifest,
    file('plugin/.mcp.json', mcp),
    file('plugin/skills/a/SKILL.md', '검토'),
    file('plugin/skills/a/agents/openai.yaml', 'dependencies: []'),
    file('plugin/migrated-command-skills/b/SKILL.md', '요약'),
    ...skipped,
  ]);
  assert.equal(name, '도움');
  assert.deepEqual(names, ['docs']);
  assert.equal(input.mcp, mcp);
  await assert.rejects(readPlugin([file('plugin/.codex-plugin/plugin.json', '{}')]), /name/);
  assert.deepEqual(input.skills, [
    { path: 'migrated-command-skills/b/SKILL.md', text: '요약', agent: undefined },
    { path: 'skills/a/SKILL.md', text: '검토', agent: 'dependencies: []' },
  ]);
});

test('다른 폴더, 중첩된 선언 파일과 스킬·서버 합계 50개 초과를 거절한다', async () => {
  await assert.rejects(readPlugin([manifest, file('other/skills/x/SKILL.md', 'x')]), /한 개/);
  await assert.rejects(readPlugin([file('root/plugin/.codex-plugin/plugin.json', '{}')]), /폴더/);
  const claude = file('plugin/.claude-plugin/plugin.json', '{"name":"a","mcpServers":{"docs":{}}}');
  const skills = Array.from({ length: 50 }, (_, index) =>
    file('plugin/skills/' + index + '/SKILL.md', 'x'),
  );
  await assert.rejects(readPlugin([claude, ...skills]), /50개/);
  assert.equal((await readPlugin([claude, ...skills.slice(0, 49)])).input.skills.length, 49);
});

test('스킬 파일의 종류와 UTF-8 바이트 수, JSON 이스케이프를 포함한 요청 크기를 검사한다', async () => {
  await assert.rejects(readSkill(file('README.md', '다른 파일')), /SKILL.md/);
  await assert.rejects(readSkill(file('SKILL.md', new Uint8Array([255]))), /UTF-8/);
  const original = '\uFEFF---\r\nname: 검토\r\n---\r\n내용';
  assert.equal(await readSkill(file('SKILL.md', original)), original);
  const text = '가'.repeat(8192);
  assert.equal(await readSkill(file('SKILL.md', text)), text);
  await assert.rejects(readSkill(file('SKILL.md', text + 'x')), /24KB/);
  assert.throws(() => checkImportSize({ kind: 'skill', text: text + 'x' }), /24KB/);
  await assert.rejects(
    readPlugin([
      manifest,
      ...Array.from({ length: 6 }, (_, index) =>
        file('plugin/skills/' + index + '/SKILL.md', '"'.repeat(24000)),
      ),
    ]),
    /256KB/,
  );
});

test('MCP 서버 JSON은 이름이 있는 단일 설정이나 이름을 따로 입력한 구성만 받는다', () => {
  const config = { command: 'node', args: ['a b.js', '--stdio'], type: 'stdio' };
  const expected = { kind: 'mcp', name: 'docs', config };
  for (const data of [
    { mcpServers: { docs: config } },
    { docs: config },
    { name: 'docs', ...config },
  ])
    assert.deepEqual(mcpFromJson(JSON.stringify(data), ''), expected);
  assert.deepEqual(mcpFromJson(JSON.stringify(config), ' docs '), expected);
  assert.throws(() => mcpFromJson(JSON.stringify(config), ''), /이름/);
  assert.throws(() => mcpFromJson('{"mcpServers":{"a":{},"b":{}}}', ''), /한 개/);
  assert.throws(() => mcpFromJson('{"url":"https://example.org","headers":{}}', 'docs'), /인증/);
  assert.throws(() => mcpFromJson('{"command":"node","env":{}}', 'docs'), /인증/);
  assert.throws(() => mcpFromJson('{invalid', 'docs'), /JSON/);
});

test('플러그인 미리보기에서 연결 가능 방식과 등록 전용 선언, 제외할 기능을 구분한다', async () => {
  const preview = await readPlugin([
    manifest,
    file(
      'plugin/.mcp.json',
      JSON.stringify({
        docs: { url: 'https://example.org/mcp' },
        local: { command: 'node' },
        legacy: { type: 'sse', url: 'https://example.org/sse' },
      }),
    ),
    file('plugin/skills/review/SKILL.md', '---\nname: 검토\n---\n본문'),
    file('plugin/skills/review/agents/openai.yaml', '- type: mcp\n  value: docs'),
    file('plugin/hooks/hooks.json', '무시'),
    file('plugin/scripts/init.js', '무시'),
  ]);
  assert.deepEqual(preview.issues, []);
  assert.deepEqual(preview.skills, [{ name: '검토', requiresMcp: true }]);
  assert.match(preview.servers[0].state, /연결 확인/);
  assert.match(preview.servers[1].state, /등록만/);
  assert.match(preview.servers[2].state, /등록만/);
  assert.deepEqual(preview.ignored, ['자동 실행 훅', '스크립트와 실행 파일']);
  assert.equal(JSON.stringify(preview.input).includes('무시'), false);
  const unsupported = await readPlugin([
    manifest,
    file('plugin/.mcp.json', '{"docs":{"url":"https://example.org/mcp","headers":{}}}'),
  ]);
  assert.match(unsupported.issues.join(' '), /지원하지 않는 서버/);
  assert.match((await readPlugin([manifest])).issues.join(' '), /mcp.json/);
});
