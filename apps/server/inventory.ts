import { opendirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import type { CatalogItem, Inventory } from '../../packages/contracts/ai.ts';
import { inspectSkillText } from '../../packages/contracts/skillRequirements.ts';
import {
  configuration,
  hash,
  identifier,
  skillDependencies,
  skillFields,
  toolNames,
  type Configuration,
  type Server,
} from './inventory-config.ts';
import {
  checkedPath,
  invalidFile,
  localRoot,
  readGuides,
  sensitive,
  textFile,
} from './inventory-files.ts';
export { readGuides, readSources } from './inventory-files.ts';

type Scope = 'project' | 'codex' | 'agents';
interface Location {
  scope: Scope;
  root: string;
  config: Configuration;
  projectId?: string;
}
interface Hint {
  scope: Scope;
  path: string;
  plugin?: string;
  projectId?: string;
}

// Keep only a bounded lookup hint. A hit never grants permission or reuses text.
const hints = new Map<string, Hint>();
function remember(id: string, hint: Hint) {
  if (hints.size >= 2500) hints.delete(hints.keys().next().value!);
  hints.set(id, hint);
}

function pathKey(value: string) {
  return process.platform === 'win32' ? normalize(value).toLowerCase() : normalize(value);
}

// Read each configuration at most once per discovery, never across approvals.
// An absolute disabled skill path in the user's config also applies to a project.
function locations(projectId: string, root: string | null, home?: string) {
  let settings: Configuration | undefined;
  return (scope: Scope): Location | null => {
    if (scope === 'project' && !root) return null;
    const user = localRoot(home ?? homedir());
    const codex =
      home === undefined && process.env.CODEX_HOME
        ? localRoot(process.env.CODEX_HOME)
        : checkedPath(user, '.codex', true);
    if (!settings) {
      settings = configuration(codex ? (textFile(codex, 'config.toml', 512 * 1024) ?? '') : '');
      settings.disabled = new Set([...settings.disabled].map(pathKey));
    }
    if (scope === 'project' && root) {
      const dir = localRoot(root);
      const config = configuration(textFile(dir, '.codex/config.toml', 512 * 1024) ?? '');
      config.disabled = new Set([...config.disabled].map(pathKey));
      for (const path of settings.disabled) if (isAbsolute(path)) config.disabled.add(path);
      return { scope, root: dir, projectId, config };
    }
    const dir = scope === 'agents' ? checkedPath(user, '.agents', true) : codex;
    return dir ? { scope, root: dir, config: settings } : null;
  };
}

function item(
  loc: Location,
  path: string,
  fields: Omit<CatalogItem, 'id' | 'source'>,
): CatalogItem {
  const source = loc.scope === 'project' ? path : '.' + loc.scope + '/' + path;
  const id = hash(JSON.stringify([loc.projectId, loc.root, source, fields]));
  return { id, source, ...(loc.projectId && { projectId: loc.projectId }), ...fields };
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pluginMetadata(loc: Location, path: string) {
  const [, , market, name, version] = path.split('/');
  const raw =
    textFile(loc.root, path + '/.codex-plugin/plugin.json', 128 * 1024) ??
    textFile(loc.root, path + '/.claude-plugin/plugin.json', 128 * 1024);
  const manifest = object(JSON.parse(raw ?? '{}'));
  const mcp = textFile(loc.root, path + '/.mcp.json', 128 * 1024);
  const declarations = object(JSON.parse(mcp ?? '{}'));
  const entries = {
    ...object(manifest.mcpServers),
    ...object(declarations.mcpServers ?? declarations),
  };
  const servers: Server[] = [];
  for (const [key, server] of Object.entries(entries).slice(0, 100)) {
    if (!identifier(key) || !Object.keys(object(server)).length) continue;
    const data = object(server);
    const excluded = new Set(toolNames(data.disabled_tools));
    servers.push({
      name: key,
      enabled: typeof data.enabled === 'boolean' ? data.enabled : undefined,
      tools: toolNames(data.enabled_tools)?.filter((tool) => !excluded.has(tool)),
      digest: hash(JSON.stringify(data)),
    });
  }
  const folders = ['skills', 'migrated-command-skills'].filter((folder) =>
    checkedPath(loc.root, path + '/' + folder, true),
  );
  const features = [];
  if (folders.length || manifest.skills) features.push('스킬');
  if (mcp || manifest.mcpServers) features.push('MCP 서버');
  if (manifest.hooks || checkedPath(loc.root, path + '/hooks/hooks.json'))
    features.push('자동 실행 훅');
  if (manifest.apps || checkedPath(loc.root, path + '/.app.json')) features.push('앱 연결');
  const enabled = loc.config.plugins.get(name + '@' + market) ?? loc.config.plugins.get(name);
  const plugin = item(loc, path, {
    kind: 'plugin',
    name,
    version,
    enabled,
    features,
    description: '로컬 캐시에서 발견한 플러그인입니다. 구성별 사용 여부는 별도입니다.',
    digest: hash(JSON.stringify([raw, mcp, features])),
  });
  return { plugin, servers, folders };
}

function skill(loc: Location, path: string, plugin?: CatalogItem) {
  const text = textFile(loc.root, path, 24 * 1024);
  if (!text?.trim()) return null;
  if (sensitive(text)) invalidFile();
  const { name: declared, description } = skillFields(text);
  const name = declared && identifier(declared) ? declared : path.split('/').at(-2)!;
  const agent =
    textFile(loc.root, path.slice(0, -'SKILL.md'.length) + 'agents/openai.yaml', 16 * 1024) ?? '';
  const dependencies = skillDependencies(agent);
  const disabled = [path, join(loc.root, path)].some(
    (value) =>
      loc.config.disabled.has(pathKey(value)) || loc.config.disabled.has(pathKey(dirname(value))),
  );
  const record = item(loc, path, {
    kind: 'skill',
    name,
    description:
      description && !/[:\\/|>]|(?:key|token|secret|password)\s*=/i.test(description)
        ? description.slice(0, 180)
        : '로컬 SKILL.md 지침',
    pluginId: plugin?.id,
    enabled: disabled ? false : plugin?.enabled,
    dependencies,
    digest: hash(text),
  });
  // Keep derived diagnostics out of the pinned source identity.
  record.skillNeed = inspectSkillText(text);
  return { record, text };
}

export function scanSettingsInventory(projectId: string, root: string | null, home?: string) {
  return scanInventory(projectId, projectId ? root : null, home, projectId !== '');
}

export function scanInventory(
  projectId: string,
  root: string | null,
  home?: string,
  projectOnly = false,
): Inventory {
  const items: CatalogItem[] = [];
  const warnings = new Set<string>();
  let guides: string[] = [];
  let entries = 0;
  // Global discovery can inspect hundreds of instruction bodies. Keep the
  // same entry/byte limits and a bounded deadline even under build load.
  const deadline = performance.now() + (projectOnly ? 5000 : 10000);
  const limit = new Error('limit');
  function attempt(fn: () => void) {
    try {
      fn();
    } catch (error) {
      if (error === limit) throw error;
      warnings.add('경로, 형식, 크기 또는 민감 정보 확인이 필요한 항목은 제외했습니다.');
    }
  }
  function add(record: CatalogItem) {
    if (items.length >= 1000) throw limit;
    items.push(record);
  }
  function directories(loc: Location, base: string, visit: (path: string) => void) {
    attempt(() => {
      const parent = checkedPath(loc.root, base, true);
      if (!parent) return;
      const dir = opendirSync(parent);
      try {
        for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
          if (++entries > 3500 || performance.now() > deadline) throw limit;
          if (entry.isDirectory() && identifier(entry.name))
            attempt(() => visit(base + '/' + entry.name));
          else if (entry.isSymbolicLink()) warnings.add('링크 또는 정션은 제외했습니다.');
        }
      } finally {
        dir.closeSync();
      }
    });
  }
  function skills(loc: Location, base: string, plugin?: CatalogItem, pluginPath?: string) {
    directories(loc, base, (dir) => {
      const path = dir + '/SKILL.md';
      const result = skill(loc, path, plugin);
      if (!result) return;
      add(result.record);
      remember(result.record.id, {
        scope: loc.scope,
        projectId: loc.projectId,
        path,
        plugin: pluginPath,
      });
    });
  }
  function mcp(loc: Location, path: string, server: Server, plugin?: CatalogItem) {
    add(
      item(loc, path, {
        kind: 'mcp',
        ...server,
        pluginId: plugin?.id,
        enabled: plugin?.enabled === false ? false : server.enabled,
        description:
          '로컬 설정에서 확인한 서버입니다. 인증과 실제 도구 목록은 확인하지 않았습니다.',
      }),
    );
  }
  function plugins(loc: Location) {
    const cached = new Set<string>();
    directories(loc, 'plugins/cache', (market) =>
      directories(loc, market, (name) =>
        directories(loc, name, (path) => {
          const { plugin, servers, folders } = pluginMetadata(loc, path);
          add(plugin);
          cached.add(plugin.name + '@' + market.split('/').at(-1));
          cached.add(plugin.name);
          for (const server of servers) mcp(loc, path, server, plugin);
          for (const folder of folders) skills(loc, path + '/' + folder, plugin, path);
        }),
      ),
    );
    for (const [key, enabled] of loc.config.plugins) {
      if (!cached.has(key))
        add(
          item(loc, 'config.toml', {
            kind: 'plugin',
            name: key,
            enabled,
            description: '설정에만 기록된 플러그인입니다. 로컬 설치 파일은 확인하지 못했습니다.',
          }),
        );
    }
  }
  if (root)
    attempt(() => {
      guides = readGuides(root).map(({ path }) => path);
    });
  try {
    const locate = locations(projectId, root, home);
    const scopes: Scope[] = projectOnly ? ['project'] : ['project', 'agents', 'codex'];
    for (const scope of scopes) {
      attempt(() => {
        const loc = locate(scope);
        if (!loc) return;
        if (scope !== 'agents')
          for (const server of loc.config.servers)
            mcp(loc, scope === 'project' ? '.codex/config.toml' : 'config.toml', server);
        if (scope === 'project') {
          skills(loc, '.agents/skills');
          skills(loc, '.codex/skills');
        } else {
          skills(loc, 'skills');
          if (scope === 'codex') {
            skills(loc, 'skills/.system');
            plugins(loc);
          }
        }
      });
    }
  } catch (error) {
    if (error !== limit) throw error;
    warnings.add('도구 및 스킬 검색 한도에 도달해 일부 항목을 표시하지 못했습니다.');
  }
  items.sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.id.localeCompare(b.id));
  return { items, guides, warnings: [...warnings], checkedAt: new Date().toISOString() };
}

export function readSkill(
  projectId: string,
  root: string | null,
  id: string,
  home?: string,
): string {
  try {
    if (!/^[a-f0-9]{64}$/.test(id)) invalidFile();
    if (!hints.has(id) && root) scanSettingsInventory(projectId, root, home);
    if (!hints.has(id)) scanSettingsInventory('', null, home);
    const hint = hints.get(id);
    if (!hint || (hint.projectId && hint.projectId !== projectId)) invalidFile();
    const loc = locations(projectId, root, home)(hint.scope);
    if (!loc) invalidFile();
    const plugin = hint.plugin ? pluginMetadata(loc, hint.plugin).plugin : undefined;
    const result = skill(loc, hint.path, plugin);
    if (result?.record.id === id && result.record.enabled !== false) return result.text;
  } catch {
    /* Do not surface local paths or parser errors. */
  }
  invalidFile(
    '선택한 스킬을 사용할 수 없습니다. 출처, 활성 상태와 변경 내역을 다시 확인해 주세요.',
  );
}
