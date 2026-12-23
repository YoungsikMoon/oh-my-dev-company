import type { DatabaseSync } from 'node:sqlite';
import type {
  AiSettingsData,
  CatalogItem,
  Inventory,
  McpTool,
  McpValues,
} from '../../packages/contracts/ai.ts';
import type { Role } from '../../packages/contracts/index.ts';
import { identifier, hash } from './inventory-config.ts';
import { sensitive } from './inventory-files.ts';
import { mcpTools, mcpCall } from './officeMcp.ts';
import { fields, reject } from './projects.ts';

// The request only confirms a previously registered endpoint. Never connect
// to a target supplied by a job, the model or a scanned PC configuration.
function destination(db: DatabaseSync, item: CatalogItem) {
  const content = db
    .prepare('SELECT content FROM ai_tool_contents WHERE id=?')
    .get(item.id)?.content;
  if (
    !item.managed ||
    item.kind !== 'mcp' ||
    !item.endpoint ||
    typeof content !== 'string' ||
    hash(content) !== item.digest
  )
    reject('등록한 HTTP 서버 주소를 다시 확인하세요.', 409);
  const config: { url?: string; type?: string } = JSON.parse(content);
  if (config.url !== item.endpoint || (config.type && config.type !== 'http'))
    reject('등록한 HTTP 서버 주소를 다시 확인하세요.', 409);
  return item.endpoint;
}

function supportedTool({
  name,
  description,
  digest,
  inputSchema,
}: Awaited<ReturnType<typeof mcpTools>>[number]): McpTool[] {
  const { properties = {}, required = [] } = inputSchema;
  if (
    !properties ||
    typeof properties !== 'object' ||
    Array.isArray(properties) ||
    Object.keys(properties).length > 12 ||
    !Array.isArray(required) ||
    required.some((key) => typeof key !== 'string' || !Object.hasOwn(properties, key))
  )
    return [];
  const params: McpTool['fields'] = [];
  for (const [key, field] of Object.entries(properties)) {
    if (
      !identifier(key) ||
      Object.hasOwn(Object.prototype, key) ||
      /secret|auth|password|passwd|token|api.?key|header|cookie/i.test(key)
    )
      return [];
    const type: unknown = field?.type;
    if (type !== 'string' && type !== 'integer' && type !== 'number' && type !== 'boolean') {
      if (required.includes(key)) return [];
      continue;
    }
    params.push({ name: key, type, required: required.includes(key) });
  }
  return [{ name, description, digest, fields: params }];
}

export async function verifyMcp(
  db: DatabaseSync,
  inventory: Inventory | null,
  id: unknown,
  endpoint: unknown,
) {
  const item = inventory?.items.find((i) => i.id === id);
  if (!item || !endpoint || item.endpoint !== endpoint)
    reject('확인할 MCP 서버 주소가 일치하지 않습니다.', 409);
  const tools = (
    await mcpTools(destination(db, item)).catch(() => {
      reject(
        'MCP 연결을 확인할 수 없습니다. 인증 없이 접속할 수 있는 Streamable HTTP 주소인지 확인하세요.',
      );
    })
  ).flatMap(supportedTool);
  const outdated =
    item.verified?.tools.filter(
      (prev) => !tools.some((t) => t.digest === prev.digest && t.name === prev.name),
    ) ?? [];
  item.verified = { at: new Date().toISOString(), tools };
  item.tools = tools.map((tool) => tool.name);
  return new Set(outdated.map((tool) => item.id + '#' + tool.name));
}

function valuesFor(tool: McpTool, value: unknown) {
  const raw = fields(
    value,
    tool.fields.map((f) => f.name),
  );
  const values: Record<string, string> = {};
  const args: Record<string, string | number | boolean> = {};
  for (const field of tool.fields) {
    const v = raw[field.name];
    if (v === undefined || (typeof v === 'string' && !v.trim())) {
      if (field.required) reject(tool.name + '의 필수 조회값을 입력하세요.');
      continue;
    }
    if (typeof v !== 'string' || v.length > 500 || /[\p{Cc}\p{Cf}]/u.test(v) || sensitive(v))
      reject('조회값은 비밀 정보 없이 한 줄에 500자 이내로 입력하세요.');
    if (field.type === 'boolean') {
      if (v !== 'true' && v !== 'false') reject('조회값의 참·거짓을 선택하세요.');
      args[field.name] = v === 'true';
    } else if (field.type === 'string') args[field.name] = v;
    else {
      const n = Number(v);
      if (
        !/^-?\d+(\.\d+)?$/.test(v) ||
        !Number.isFinite(n) ||
        Math.abs(n) > Number.MAX_SAFE_INTEGER ||
        (field.type === 'integer' && !Number.isSafeInteger(n))
      )
        reject('숫자 조회값을 확인하세요.');
      args[field.name] = n;
    }
    values[field.name] = v;
  }
  return { values, args };
}

export function validateMcpValues(inventory: Inventory | null, allow: string[], input: unknown) {
  const tools = new Map<string, McpTool>();
  for (const item of inventory?.items ?? []) {
    for (const tool of item.verified?.tools ?? []) {
      const id = item.id + '#' + tool.name;
      if (allow.includes(id)) tools.set(id, tool);
    }
  }
  const raw = fields(input === undefined ? {} : input, [...tools.keys()]);
  const normalized: McpValues = {};
  for (const [id, tool] of tools) {
    const { values } = valuesFor(tool, raw[id] === undefined ? {} : raw[id]);
    if (Object.keys(values).length) normalized[id] = values;
  }
  return normalized;
}

// Broker only explicitly selected lookups. No model-generated parameters,
// source files, task text, headers or environment values go to MCP servers.
export function assignedLookups(data: AiSettingsData, role: Role) {
  const employee = data.members[role];
  if (!employee) return [];
  const granted = (id: string) =>
    [data.system, data.project, employee].every((p) => p.allow.includes(id));
  const lookups = [];
  for (const item of data.inventory?.items ?? []) {
    if (!item.managed || !item.endpoint || !item.verified || !granted(item.id)) continue;
    for (const tool of item.verified.tools) {
      const id = item.id + '#' + tool.name;
      if (!granted(id)) continue;
      const { args } = valuesFor(tool, data.project.mcpValues?.[id] ?? {});
      lookups.push({ item, tool, args });
    }
  }
  if (lookups.length > 4)
    reject('직원 한 명이 배정될 때 조회할 외부 도구를 4개 이내로 선택하세요.');
  return lookups;
}

export function readAssignedTool(
  db: DatabaseSync,
  lookup: ReturnType<typeof assignedLookups>[number],
  signal: AbortSignal,
  check: () => void,
) {
  const { item, tool, args } = lookup;
  check();
  return mcpCall(destination(db, item), tool.name, tool.digest, args, signal, check);
}
