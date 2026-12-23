import type { ToolImport } from '../../../packages/contracts/ai.ts';

type Plugin = Extract<ToolImport, { kind: 'plugin' }>;
type Config = Record<string, unknown>;
const maxBytes = 256 * 1024;

export function checkImportSize(add: ToolImport) {
  const bytes = (text: string) => new TextEncoder().encode(text).length;
  if (add.kind === 'skill' && bytes(add.text) > 24 * 1024)
    throw new Error('스킬 지침을 24KB 이하로 줄여 주세요.');
  // Include JSON escapes and reserve space for the settings version.
  if (bytes(JSON.stringify({ version: Number.MAX_SAFE_INTEGER, add })) >= maxBytes)
    throw new Error('한 번에 추가할 수 있는 전체 용량은 256KB 미만입니다.');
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
  throw new Error(label + '에 올바른 JSON 객체가 필요합니다.');
}

export function mcpFromJson(source: string, fallbackName: string): ToolImport {
  const data = json(source, '서버 설정');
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
      throw new Error('서버 한 개의 설정만 붙여 넣어 주세요.');
    name ||= entries[0][0].trim();
    config = entries[0][1];
  }
  if (!name) throw new Error('JSON에 서버 이름이 없습니다. 서버 이름을 입력해 주세요.');
  if (Object.keys(config).some((key) => !['url', 'command', 'args', 'type'].includes(key)))
    throw new Error(
      'url, command, args, type만 지원합니다. 인증 정보와 환경 변수를 제외해 주세요.',
    );
  return { kind: 'mcp', name, config };
}

async function read(file: File, limitKB: number) {
  if (file.size > limitKB * 1024)
    throw new Error(file.name + ' 파일은 ' + limitKB + 'KB 이하여야 합니다.');
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      await file.arrayBuffer(),
    );
  } catch {
    throw new Error(file.name + ' 파일을 읽을 수 없습니다. UTF-8 파일인지 확인하세요.');
  }
}

export async function readSkill(file: File) {
  if (file.name !== 'SKILL.md') throw new Error('SKILL.md 파일을 선택해 주세요.');
  const text = await read(file, 24);
  if (!text.trim()) throw new Error('SKILL.md 파일이 비어 있습니다.');
  return text;
}

// Preview only. The server still validates the complete import before registering any item.
function serverPreview([name, config]: [string, unknown]) {
  if (object(config)) {
    const keys = Object.keys(config);
    if (typeof config.url === 'string' && keys.every((key) => ['url', 'type'].includes(key))) {
      if (config.type === 'sse') return { name, state: '기존 SSE · 등록만 가능' };
      if (config.type === undefined || config.type === 'http')
        return { name, state: 'HTTP · 등록 후 연결 확인 필요' };
    }
    if (
      typeof config.command === 'string' &&
      keys.every((key) => ['command', 'args', 'type'].includes(key)) &&
      (config.type === undefined || config.type === 'stdio')
    )
      return { name, state: '로컬 명령 · 등록만 가능' };
  }
  return { name, state: '지원하지 않는 서버 설정', unsupported: true };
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
      throw new Error('플러그인 한 개가 들어 있는 폴더를 선택해 주세요.');
    root = folder;
    const path = parts.join('/');
    if (parts.some((part) => !part || part === '.' || part === '..' || /[:\\]/.test(part)))
      continue;
    if (
      !manifests.includes(path) &&
      path !== '.mcp.json' &&
      !/^(skills|migrated-command-skills)\/[^/]+\/(SKILL\.md|agents\/openai\.yaml)$/.test(path)
    ) {
      if (/^hooks\//i.test(path)) ignored.add('자동 실행 훅');
      else if (/^(commands|agents)\//i.test(path)) ignored.add('명령과 에이전트');
      else if (/(^|\/)scripts\/|\.(?:m?js|py|sh|ps1|bat|cmd|exe)$/i.test(path))
        ignored.add('스크립트와 실행 파일');
      else if (/\/SKILL\.md$/.test(path)) ignored.add('지원하지 않는 위치의 SKILL.md');
      continue;
    }
    if (entries.has(path)) throw new Error('폴더 안에 같은 경로의 파일이 중복되어 있습니다.');
    entries.set(path, file);
    if (path.endsWith('/SKILL.md')) paths.push(path);
  }
  const manifestPath = manifests.find((path) => entries.has(path));
  if (!manifestPath)
    throw new Error(
      '.codex-plugin 또는 .claude-plugin 폴더가 있는 플러그인 상위 폴더를 선택하세요.',
    );

  const manifest = await read(entries.get(manifestPath)!, 128);
  const data = json(manifest, manifestPath);
  if (typeof data.name !== 'string' || !data.name.trim())
    throw new Error(manifestPath + '에 플러그인 이름(name)을 입력해 주세요.');
  const mcpFile = entries.get('.mcp.json');
  const declarations = mcpFile ? await read(mcpFile, 128) : undefined;
  const servers = declarations === undefined ? {} : json(declarations, '.mcp.json');
  const declared = servers.mcpServers ?? servers;
  const declarationsList = [
    ...Object.entries(object(data.mcpServers) ? data.mcpServers : {}),
    ...Object.entries(object(declared) ? declared : {}),
  ].map(serverPreview);
  const names = declarationsList.map(({ name }) => name);
  if (paths.length + names.length > 50)
    throw new Error('플러그인에 포함된 스킬과 MCP 서버는 합쳐서 최대 50개입니다.');

  // Read only matching SKILL.md files and their own optional dependency declarations.
  const input: Plugin = { kind: 'plugin', manifest, skills: [], mcp: declarations };
  let size = entries.get(manifestPath)!.size + (mcpFile?.size ?? 0);
  for (const path of paths.sort()) {
    const file = entries.get(path)!;
    const agent = entries.get(path.slice(0, -'SKILL.md'.length) + 'agents/openai.yaml');
    size += file.size + (agent?.size ?? 0);
    if (size >= maxBytes) throw new Error('플러그인 용량을 256KB 미만으로 줄여 주세요.');
    input.skills.push({
      path,
      text: await readSkill(file),
      agent: agent ? await read(agent, 16) : undefined,
    });
  }
  checkImportSize(input);
  if ('hooks' in data) ignored.add('자동 실행 훅');
  if ('commands' in data || 'agents' in data) ignored.add('명령과 에이전트');
  if ('scripts' in data) ignored.add('스크립트와 실행 파일');
  const issues: string[] = [];
  if (
    data.mcpServers !== undefined &&
    !object(data.mcpServers) &&
    !(mcpFile && (data.mcpServers === './.mcp.json' || data.mcpServers === '.mcp.json'))
  )
    issues.push('서버 설정 파일은 플러그인 최상위 폴더의 .mcp.json만 지원합니다.');
  if ('mcpServers' in servers && (!object(servers.mcpServers) || Object.keys(servers).length !== 1))
    issues.push('.mcp.json에는 mcpServers 객체만 넣어 주세요.');
  if (
    new Set(names.map((name) => name.trim().normalize('NFC').toLowerCase())).size !== names.length
  )
    issues.push('이름이 같은 서버가 있습니다. 중복된 설정을 제거하세요.');
  if (declarationsList.some((entry) => entry.unsupported))
    issues.push(
      '지원하지 않는 서버 설정을 제거하세요. 인증 정보와 환경 변수는 가져올 수 없습니다.',
    );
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
