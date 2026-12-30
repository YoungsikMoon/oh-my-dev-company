import { t } from './i18n.ts';
import type { ToolImport } from '../../../packages/contracts/ai.ts';

type Plugin = Extract<ToolImport, { kind: 'plugin' }>;
type Config = Record<string, unknown>;
const maxBytes = 256 * 1024;

export function checkImportSize(add: ToolImport) {
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  if (add.kind === 'skill' && bytes(add.text) > 24 * 1024)
    throw new Error(t('tools.shortenSkillInstructionsTo24Kb'));
  // Include JSON escapes and reserve space for the settings version.
  if (bytes(JSON.stringify({ version: Number.MAX_SAFE_INTEGER, add })) >= maxBytes)
    throw new Error(t('tools.theCombinedImportMustBeUnder256'));
}

function object(value: unknown): value is Config {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function json(source: string, label: string): Config {
  try {
    const value: unknown = JSON.parse(source.replace(/^\uFEFF/, ''));
    if (object(value)) return value;
  } catch {
    // Parser messages can include credentials from pasted configuration.
  }
  throw new Error(t('tools.enterAValidJsonObjectIn', { label }));
}

export function mcpFromJson(source: string, fallbackName: string): ToolImport {
  const data = json(source, t('tools.serverSettings'));
  let name = fallbackName.trim();
  let config: Config;
  if ('url' in data || 'command' in data) {
    const { name: embedded, ...settings } = data;
    if (!name && typeof embedded === 'string') name = embedded.trim();
    config = settings;
  } else {
    const servers = 'mcpServers' in data ? data.mcpServers : data;
    const entries = object(servers) ? Object.entries(servers) : [];
    if (entries.length !== 1 || !object(entries[0][1]))
      throw new Error(t('tools.pasteSettingsForOneServerOnly'));
    name ||= entries[0][0].trim();
    config = entries[0][1];
  }
  if (!name) throw new Error(t('tools.theJsonHasNoServerNameEnter'));
  if (Object.keys(config).some((key) => !['url', 'command', 'args', 'type'].includes(key)))
    throw new Error(t('tools.onlyUrlCommandArgsAndTypeAre'));
  return { kind: 'mcp', name, config };
}

async function read(file: File, limitKB: number) {
  if (file.size > limitKB * 1024)
    throw new Error(t('tools.mustBeKbOrSmaller', { file: file.name, limit: limitKB }));
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      await file.arrayBuffer(),
    );
  } catch {
    throw new Error(t('tools.couldnTReadMakeSureTheFile', { file: file.name }));
  }
}

export async function readSkill(file: File) {
  if (file.name !== 'SKILL.md') throw new Error(t('tools.chooseASkillMdFile'));
  const text = await read(file, 24);
  if (!text.trim()) throw new Error(t('tools.skillMdIsEmpty'));
  return text;
}

// Preview only. The server still validates the complete import before registering any item.
function serverPreview([name, config]: [string, unknown]) {
  if (object(config)) {
    const keys = Object.keys(config);
    if (typeof config.url === 'string' && keys.every((key) => ['url', 'type'].includes(key))) {
      if (config.type === 'sse') return { name, state: t('tools.legacySseRegistrationOnly') };
      if (config.type === undefined || config.type === 'http')
        return { name, state: t('tools.httpCheckConnectionAfterRegistration') };
    }
    if (
      typeof config.command === 'string' &&
      keys.every((key) => ['command', 'args', 'type'].includes(key)) &&
      (config.type === undefined || config.type === 'stdio')
    )
      return { name, state: t('tools.localCommandRegistrationOnly') };
  }
  return { name, state: t('tools.unsupportedServerSettings'), unsupported: true };
}

export async function readPlugin(files: Iterable<File>) {
  const entries = new Map<string, File>();
  const paths: string[] = [];
  const manifests = ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json'];
  const ignored = new Set<string>();
  let root = '';
  for (const file of files) {
    const [folder, ...parts] = file.webkitRelativePath.split('/');
    if (
      !folder ||
      folder === '.' ||
      folder === '..' ||
      /[:\\]/.test(folder) ||
      !parts.length ||
      (root && folder !== root)
    )
      throw new Error(t('tools.chooseAFolderContainingOnePlugin'));
    root = folder;
    const path = parts.join('/');
    if (parts.some((part) => !part || part === '.' || part === '..' || /[:\\]/.test(part)))
      continue;
    if (
      !manifests.includes(path) &&
      path !== '.mcp.json' &&
      !/^(skills|migrated-command-skills)\/[^/]+\/(SKILL\.md|agents\/openai\.yaml)$/.test(path)
    ) {
      if (/^hooks\//i.test(path)) ignored.add(t('tools.automaticHooks'));
      else if (/^(commands|agents)\//i.test(path)) ignored.add(t('tools.commandsAndAgents'));
      else if (/(^|\/)scripts\/|\.(?:m?js|py|sh|ps1|bat|cmd|exe)$/i.test(path))
        ignored.add(t('tools.scriptsAndExecutables'));
      else if (/\/SKILL\.md$/.test(path)) ignored.add(t('tools.skillMdInAnUnsupportedLocation'));
      continue;
    }
    if (entries.has(path)) throw new Error(t('tools.duplicateFilePathsInThisFolder'));
    entries.set(path, file);
    if (path.endsWith('/SKILL.md')) paths.push(path);
  }
  const manifestPath = manifests.find((path) => entries.has(path));
  if (!manifestPath) throw new Error(t('tools.chooseThePluginRootFolderContainingCodex'));

  const manifest = await read(entries.get(manifestPath)!, 128);
  const data = json(manifest, manifestPath);
  if (typeof data.name !== 'string' || !data.name.trim())
    throw new Error(t('tools.enterThePluginNameNameIn', { file: manifestPath }));
  const mcpFile = entries.get('.mcp.json');
  const declarations = mcpFile ? await read(mcpFile, 128) : undefined;
  const servers = declarations === undefined ? {} : json(declarations, '.mcp.json');
  const declared = servers.mcpServers ?? servers;
  const declarationsList = [
    ...Object.entries(object(data.mcpServers) ? data.mcpServers : {}),
    ...Object.entries(object(declared) ? declared : {}),
  ].map(serverPreview);
  const names = declarationsList.map(({ name }) => name);
  if (paths.length + names.length > 50) throw new Error(t('tools.aPluginCanContainUpTo50'));

  // Read only matching SKILL.md files and their own optional dependency declarations.
  const input: Plugin = { kind: 'plugin', manifest, skills: [], mcp: declarations };
  let size = entries.get(manifestPath)!.size + (mcpFile?.size ?? 0);
  for (const path of paths.sort()) {
    const file = entries.get(path)!;
    const agent = entries.get(path.slice(0, -'SKILL.md'.length) + 'agents/openai.yaml');
    size += file.size + (agent?.size ?? 0);
    if (size >= maxBytes) throw new Error(t('tools.reduceThePluginSizeToUnder256'));
    input.skills.push({
      path,
      text: await readSkill(file),
      agent: agent ? await read(agent, 16) : undefined,
    });
  }
  checkImportSize(input);
  if ('hooks' in data) ignored.add(t('tools.automaticHooks'));
  if ('commands' in data || 'agents' in data) ignored.add(t('tools.commandsAndAgents'));
  if ('scripts' in data) ignored.add(t('tools.scriptsAndExecutables'));
  const issues: string[] = [];
  if (
    data.mcpServers !== undefined &&
    !object(data.mcpServers) &&
    !(mcpFile && (data.mcpServers === './.mcp.json' || data.mcpServers === '.mcp.json'))
  )
    issues.push(t('tools.onlyMcpJsonInThePluginRoot'));
  if ('mcpServers' in servers && (!object(servers.mcpServers) || Object.keys(servers).length !== 1))
    issues.push(t('tools.includeOnlyTheMcpserversObjectInMcp'));
  if (
    new Set(names.map((name) => name.trim().normalize('NFC').toLowerCase())).size !== names.length
  )
    issues.push(t('tools.duplicateServerNamesRemoveTheDuplicateSettings'));
  if (declarationsList.some((entry) => entry.unsupported))
    issues.push(t('tools.removeUnsupportedServerSettingsCredentialsAndEnvironment'));
  const skills = input.skills.map(({ path, text, agent }) => {
    const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1];
    const name = header
      ?.match(/^name:[ \t]*(.+)$/m)?.[1]
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2');
    return {
      name: name || path.split('/')[1],
      requiresMcp: /^\s*-\s*type:\s*["']?mcp["']?\s*\r?\n\s*value:\s*["']?[\w.-]+["']?\s*$/m.test(
        agent ?? '',
      ),
    };
  });
  return {
    input,
    manifestPath,
    name: data.name,
    names,
    skills,
    servers: declarationsList,
    ignored: [...ignored],
    issues,
  };
}
