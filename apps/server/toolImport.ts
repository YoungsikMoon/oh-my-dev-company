import { randomBytes } from 'node:crypto';
import { managedSource, type CatalogItem } from '../../packages/contracts/ai.ts';
import { inspectSkillText } from '../../packages/contracts/skillRequirements.ts';
import { hash, identifier, skillDependencies, skillFields } from './inventory-config.ts';
import { sensitive } from './inventory-files.ts';
import { fields, reject } from './projects.ts';

type Imported = { item: CatalogItem; content?: string };
type Data = Record<string, unknown>;

// A new registration must not silently inherit grants from a removed tool.
function record(info: Omit<CatalogItem, 'id' | 'managed' | 'source'>, content?: string): Imported {
  const item: CatalogItem = {
    ...info,
    id: randomBytes(32).toString('hex'),
    managed: true,
    source: managedSource,
  };
  if (!content) return { item };
  item.digest = hash(content);
  return { item, content };
}

function object(value: unknown): Data {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    reject('도구 설정은 JSON 객체로 입력해 주세요.');
  return value as Data;
}

function file(value: unknown, kib: number) {
  if (
    typeof value !== 'string' ||
    Buffer.byteLength(value) > kib * 1024 ||
    /[\0\p{Cs}]/u.test(value)
  )
    reject('파일의 UTF-8 형식과 크기(' + kib + ' KiB 이하)를 확인해 주세요.');
  if (sensitive(value)) reject('파일에서 인증 정보와 비밀 값을 제거해 주세요.');
  return value;
}

function json(raw: unknown) {
  const text = file(raw, 128);
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    reject('플러그인의 plugin.json 또는 .mcp.json 형식을 확인해 주세요.');
  }
  return object(data);
}

const control = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
function label(value: unknown) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 100 ||
    control.test(value) ||
    /[:=\\?#]/.test(value) ||
    sensitive(value)
  )
    reject('이름과 버전은 인증 정보 없이 한 줄로 100자 이내로 입력해 주세요.');
  return value.trim();
}

function description(value: unknown, fallback: string) {
  if (value === undefined) return fallback;
  if (
    typeof value !== 'string' ||
    control.test(value) ||
    sensitive(value) ||
    /:\/\/|(?:key|token|secret|password)\s*=/i.test(value)
  )
    reject('설명에서 주소와 인증 정보, 제어 문자를 제거해 주세요.');
  return Array.from(value.trim()).slice(0, 500).join('') || fallback;
}

function skill(data: Data, pluginId?: string, folder?: string) {
  const text = file(data.text, 24);
  const { name, description: summary, body } = skillFields(text);
  if (!body.trim()) reject('스킬 본문에 업무 지침을 입력해 주세요.');
  const agent = data.agent === undefined ? '' : file(data.agent, 16);
  const nameToUse = data.name === undefined ? name || folder : data.name;
  if (!nameToUse) reject('스킬 이름을 입력하거나 SKILL.md 머리말에 name을 지정해 주세요.');
  const short = summary && !/^[>|]|:\/\//.test(summary) ? summary : undefined;
  return record(
    {
      kind: 'skill',
      pluginId,
      name: label(nameToUse),
      description: description(
        data.description === undefined ? short : data.description,
        '직접 추가한 스킬 지침',
      ),
      dependencies: skillDependencies(agent),
      skillNeed: inspectSkillText(text),
    },
    text,
  );
}

// Accept declarations only. No environment, headers, tokens or connection probe.
const credential =
  /(?:^|[^\p{L}\p{N}])(?:api[-_]?key|access[-_]?key|auth(?:orization)?|bearer|(?:access|refresh|auth|id)?[-_]?token|(?:client[-_]?)?secret|password|passwd|cookie|headers?|env|credentials?)(?:$|[^\p{L}\p{N}])/iu;
function parameter(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > 4096 ||
    control.test(value) ||
    sensitive(value) ||
    credential.test(value) ||
    /[?#]|^-H/.test(value)
  )
    reject('MCP 주소와 명령에서 인증 정보, 헤더, 환경 변수와 쿼리를 제거해 주세요.');
  return value;
}

function serverConfig(value: unknown) {
  const config = object(value);
  if ('url' in config) {
    fields(config, ['url', 'type']);
    const url = parameter(config.url);
    if (
      (config.type !== undefined && config.type !== 'http' && config.type !== 'sse') ||
      !/^https?:\/\/[^\s\\/@]+(?:\/[^\s\\]*)?$/i.test(url) ||
      !URL.canParse(url)
    )
      reject('MCP 서버의 HTTP 또는 SSE 주소를 확인해 주세요.');
    const target = new URL(url);
    if (
      target.protocol !== 'https:' &&
      !/^(?:localhost|127(?:\.\d+){3}|\[::1\])$/.test(target.hostname)
    )
      reject('MCP 서버는 HTTPS 또는 로컬 루프백 HTTP 주소만 사용할 수 있습니다.');
    let decoded: string;
    try {
      decoded = decodeURIComponent(target.href);
    } catch {
      reject('MCP 서버 주소의 인코딩을 확인해 주세요.');
    }
    parameter(decoded);
    return { type: config.type, url: target.href };
  }
  fields(config, ['command', 'args', 'type']);
  if (typeof config.command !== 'string' || !config.command.trim())
    reject('MCP 서버 주소 또는 표준 입출력 명령을 입력해 주세요.');
  const command = parameter(config.command).trim();
  if (
    (config.type !== undefined && config.type !== 'stdio') ||
    (config.args !== undefined && (!Array.isArray(config.args) || config.args.length > 100))
  )
    reject('MCP 표준 입출력 명령과 인자 목록을 확인해 주세요.');
  return { type: config.type, command, args: config.args?.map(parameter) };
}

function mcp(name: string, config: unknown, pluginId?: string) {
  const parsed = serverConfig(config);
  const endpoint = parsed.type === 'sse' ? undefined : parsed.url;
  return record(
    {
      kind: 'mcp',
      pluginId,
      name,
      ...(endpoint && { endpoint }),
      description: endpoint
        ? '연결 후 읽기 전용 도구를 선택할 수 있습니다.'
        : '기존 SSE 방식과 로컬 명령은 설정 등록만 지원합니다.',
    },
    JSON.stringify(parsed),
  );
}

function plugin(data: Data) {
  const manifest = json(data.manifest);
  const inline = manifest.mcpServers;
  if (
    typeof inline === 'string' &&
    (!['.mcp.json', './.mcp.json'].includes(inline) || data.mcp === undefined)
  )
    reject('플러그인의 MCP 파일은 루트의 .mcp.json만 지원합니다.');
  const declared = inline === undefined || typeof inline === 'string' ? {} : object(inline);
  const external = data.mcp === undefined ? {} : json(data.mcp);
  if ('mcpServers' in external) fields(external, ['mcpServers']);
  const servers = [
    ...Object.entries(declared),
    ...Object.entries('mcpServers' in external ? object(external.mcpServers) : external),
  ];
  if (!Array.isArray(data.skills) || data.skills.length + servers.length > 50)
    reject('플러그인의 스킬과 MCP 서버는 합계 50개까지 추가할 수 있습니다.');
  const features: string[] = [];
  if (data.skills.length) features.push('스킬');
  if (servers.length) features.push('MCP 서버');
  const root = record({
    kind: 'plugin',
    name: label(manifest.name),
    features,
    version: manifest.version === undefined ? undefined : label(manifest.version),
    description: description(manifest.description, '직접 추가한 플러그인'),
  });
  const results = [root];
  const paths = new Set<string>();
  for (const raw of data.skills) {
    const entry = fields(raw, ['path', 'text', 'agent']);
    const path = entry.path;
    if (typeof path !== 'string') reject('플러그인 스킬의 상대 경로를 지정해 주세요.');
    const folder = /^(?:skills|migrated-command-skills)\/([^/]+)\/SKILL\.md$/.exec(path)?.[1];
    if (
      !folder ||
      !identifier(folder.replaceAll(' ', '_')) ||
      /^ |[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(folder) ||
      paths.has(path.toLowerCase())
    )
      reject('플러그인 스킬의 상대 경로와 중복 여부를 확인해 주세요.');
    paths.add(path.toLowerCase());
    results.push(skill(entry, root.item.id, folder));
  }
  const names = new Set<string>();
  for (const [key, config] of servers) {
    const name = label(key);
    const normalized = name.normalize('NFC').toLowerCase();
    if (names.has(normalized)) reject('플러그인에 같은 이름의 MCP 서버가 여러 개 있습니다.');
    names.add(normalized);
    results.push(mcp(name, config, root.item.id));
  }
  return results;
}

export function parseToolImport(raw: unknown): Imported[] {
  const data = object(raw);
  let bytes: number;
  try {
    bytes = Buffer.byteLength(JSON.stringify(data));
  } catch {
    reject('도구 설정의 JSON 형식을 확인해 주세요.');
  }
  if (bytes > 256 * 1024) reject('한 번에 추가할 수 있는 도구의 크기는 256 KiB까지입니다.');
  switch (data.kind) {
    case 'skill':
      return [skill(fields(data, ['kind', 'name', 'description', 'text', 'agent']))];
    case 'mcp':
      fields(data, ['kind', 'name', 'config']);
      return [mcp(label(data.name), data.config)];
    case 'plugin':
      return plugin(fields(data, ['kind', 'manifest', 'skills', 'mcp']));
    default:
      reject('추가할 도구의 종류를 확인해 주세요.');
  }
}
