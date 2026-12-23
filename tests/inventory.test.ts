import assert from 'node:assert/strict';
import {
  linkSync,
  mkdirSync,
  mkdtempDisposableSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  readGuides,
  readSkill,
  readSources,
  scanInventory,
  scanSettingsInventory,
} from '../apps/server/inventory.ts';

function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'office-inventory-'));
  t.after(() => temp.remove());
  const dir = realpathSync.native(temp.path);
  const home = join(dir, 'user');
  const root = join(dir, 'project');
  mkdirSync(home);
  mkdirSync(root);
  function put(folder: string, path: string, text: string | Buffer) {
    const target = join(folder, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
    return target;
  }
  const scan = () => scanInventory('one', root, home);
  return { home, root, put, scan };
}

test('설정의 서버·허용 도구 및 버전별 플러그인을 찾고 인자, 인증 정보, 명령과 본문은 반환하지 않는다', (t) => {
  const { home, root, put, scan } = fixture(t);
  const base = '.codex/plugins/cache/ecc/ecc/2.2.3';
  const config = [
    'instructions = """',
    '[mcp_servers.decoy]',
    '"""',
    '[mcp_servers."local-test"] # comment',
    'command = "unsafe-command"',
    'args = ["--arg-hidden"]',
    'enabled_tools = ["inspect", # comment',
    "'write', 'https://hidden', 'inspect', ]",
    'disabled_tools=["write"]',
    'enabled = true',
    '[mcp_servers."local-test".env]',
    'KEY="value-hidden"',
    '[mcp_servers.disabled]',
    'enabled_tools=["ignored, \'hidden\', list", "lookup"]',
    'enabled=false',
    'url = "https://hidden"',
    '[plugins."ecc@ecc"]',
    'enabled=true',
  ].join('\r\n');
  put(home, '.codex/config.toml', config);
  put(
    home,
    base + '/.codex-plugin/plugin.json',
    JSON.stringify({ hooks: 'unsafe-command', apps: 'https://hidden' }),
  );
  put(
    home,
    base + '/.mcp.json',
    JSON.stringify({
      mcpServers: {
        example: { args: ['--arg-hidden'], url: 'https://hidden', enabled_tools: ['lookup'] },
      },
    }),
  );
  put(
    home,
    base + '/skills/demo/SKILL.md',
    '---\nname: included\ndescription: 예시\n---\nbody-hidden',
  );
  put(
    home,
    base + '/skills/demo/agents/openai.yaml',
    'dependencies:\n  tools:\n    - type: "mcp"\n      value: "example"\n',
  );
  put(root, '.codex/config.toml', '[mcp_servers.disabled]\nenabled=true');
  const catalog = scan();
  const local = catalog.items.find((item) => item.name === 'local-test')!;
  assert.equal(local.enabled, true);
  assert.deepEqual(local.tools, ['inspect']);
  assert.equal(catalog.items.filter((item) => item.name === 'disabled').length, 2);
  const disabled = catalog.items.find((item) => item.name === 'disabled' && !item.projectId)!;
  assert.equal(disabled.enabled, false);
  assert.deepEqual(disabled.tools, ['lookup']);
  const plugin = catalog.items.find((item) => item.kind === 'plugin')!;
  assert.equal(plugin.version, '2.2.3');
  assert.equal(plugin.name, 'ecc');
  assert.deepEqual(plugin.features, ['스킬', 'MCP 서버', '자동 실행 훅', '앱 연결']);
  const included = catalog.items.find((item) => item.name === 'included')!;
  assert.equal(included.pluginId, plugin.id);
  assert.equal(included.enabled, true);
  assert.deepEqual(included.dependencies, ['example']);
  assert.equal(catalog.items.find((item) => item.name === 'example')?.pluginId, plugin.id);
  assert.deepEqual(scan().items, catalog.items);
  const json = JSON.stringify(catalog);
  assert.doesNotMatch(json, /decoy|unsafe-command|hidden|https:|--arg/);
  assert.ok(!json.includes(JSON.stringify(home).slice(1, -1)));
  put(home, '.codex/config.toml', config.replace('enabled=true', 'enabled=false'));
  assert.throws(() => readSkill('one', root, included.id, home), { statusCode: 422 });
  assert.equal(scan().items.find((item) => item.name === 'included')?.enabled, false);
});

test('동명 스킬은 출처와 프로젝트별로 고정하고 수정 및 비활성화 시 재사용하지 않는다', (t) => {
  const { home, root, put, scan } = fixture(t);
  const text = '---\nname: shared\ndescription: "검토 지침"\n---\n확인';
  const path = '.agents/skills/different/SKILL.md';
  const project = put(root, path, text);
  put(root, '.codex/skills/other/SKILL.md', text);
  put(home, path, text);
  put(home, '.codex/skills/.system/builtin/SKILL.md', text);
  const { items } = scan();
  assert.equal(items.length, 4);
  const common = scanSettingsInventory('', null, home);
  const local = scanSettingsInventory('one', root, home);
  assert.deepEqual(
    common.items,
    items.filter((i) => !i.projectId),
  );
  assert.deepEqual(
    local.items,
    items.filter((i) => i.projectId === 'one'),
  );
  assert.equal(new Set(items.map((item) => item.id)).size, 4);
  assert.ok(items.every((item) => item.name === 'shared' && item.description === '검토 지침'));
  const id = items.find((item) => item.projectId === 'one' && item.source === path)!.id;
  assert.equal(readSkill('one', root, id, home), text);
  assert.throws(() => readSkill('two', root, id, home), { statusCode: 422 });
  put(root, path, text + ' 수정됨');
  assert.throws(() => readSkill('one', root, id, home), { statusCode: 422 });
  assert.ok(!scan().items.some((item) => item.id === id));
  put(root, path, text);
  const disabled = '[[skills.config]]\npath=' + JSON.stringify(project) + '\nenabled=false';
  put(home, '.codex/config.toml', disabled);
  assert.throws(() => readSkill('one', root, id, home), { statusCode: 422 });
  assert.equal(
    scan().items.find((item) => item.projectId === 'one' && item.source === path)?.enabled,
    false,
  );
  put(home, '.codex/config.toml', '');
  assert.equal(readSkill('one', root, id, home), text);
  put(root, '.codex/config.toml', disabled);
  assert.throws(() => readSkill('one', root, id, home), { statusCode: 422 });
  assert.equal(
    scan().items.find((item) => item.projectId === 'one' && item.source === path)?.enabled,
    false,
  );
});

test('프로젝트 지침은 override 우선, 빈 파일만 대체하며 일반 자료는 직접 지정한 상대 경로만 읽는다', (t) => {
  const { root, put, scan } = fixture(t);
  put(root, 'AGENTS.md', '기본');
  put(root, 'AGENTS.override.md', '\n');
  assert.deepEqual(readGuides(root), [{ path: 'AGENTS.md', text: '기본' }]);
  put(root, 'AGENTS.override.md', '우선');
  assert.deepEqual(scan().guides, ['AGENTS.override.md']);
  put(root, 'src/예시.ts', 'export const v = 1;');
  assert.deepEqual(readSources(root, ['src\\예시.ts']), [
    { path: 'src/예시.ts', text: 'export const v = 1;' },
  ]);
  put(root, 'src/token.py', 'private');
  put(root, 'src/dev.ts', 'const DB_PASSWORD = "sensitive"');
  put(root, 'src/dev.txt', 'DEPLOY_TOKEN=sensitive');
  put(root, 'src/zero.tsx', Buffer.from([0]));
  put(root, 'src/config.json', '{"password":"sensitive"}');
  put(root, '.env.local.ts', 'sensitive');
  put(root, 'src/binary.ts', Buffer.from([0xff, 0xff]));
  put(root, 'large.md', 'a'.repeat(48 * 1024));
  for (const path of [
    '../user/a.py',
    'src/../../a.py',
    '/abs.js',
    '\\\\host\\shared\\a.js',
    'D:\\other\\a.js',
    'src/예시.ts:stream.js',
    '.env.local.ts',
    'src/token.py',
    'src/dev.txt',
    'src/dev.ts',
    'src/config.json',
    'src/binary.ts',
    'src/zero.tsx',
    'AGENTS.md',
    'missing.ts',
  ]) {
    assert.throws(
      () => readSources(root, [path]),
      (error: Error & { statusCode?: number }) =>
        error.statusCode === 422 && !error.message.includes(root),
    );
  }
  assert.throws(() => readSources(root, ['large.md', 'src/예시.ts']), { statusCode: 422 });
  assert.throws(() => readSources(root, Array(9).fill('src/예시.ts')), { statusCode: 422 });
});

test('정션과 하드링크를 따라가거나 재검증 이전의 본문을 사용하지 않는다', (t) => {
  const { home, root, put, scan } = fixture(t);
  const file = put(home, 'outside/test.py', 'private');
  symlinkSync(dirname(file), join(root, 'src'), process.platform === 'win32' ? 'junction' : 'dir');
  linkSync(file, join(root, 'hard.py'));
  symlinkSync(
    dirname(file),
    join(root, '.agents'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  linkSync(file, join(root, 'AGENTS.override.md'));
  put(root, 'AGENTS.md', '무시');
  assert.throws(() => readSources(root, ['src/test.py']), { statusCode: 422 });
  assert.throws(() => readSources(root, ['hard.py']), { statusCode: 422 });
  assert.throws(() => readGuides(root), { statusCode: 422 });
  assert.deepEqual(scan().items, []);
  assert.ok(scan().warnings.length > 0);
  const skill = put(root, '.codex/skills/local/SKILL.md', '읽기');
  const { id } = scan().items[0];
  linkSync(skill, join(home, 'changed.md'));
  assert.throws(() => readSkill('one', root, id, home), { statusCode: 422 });
});
