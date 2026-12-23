import { productName, productVersion } from '../../packages/contracts/product.ts';
import { hash, identifier } from './inventory-config.ts';
import { sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';

const protocolVersion = '2025-06-18';
const changed = new Error();
const denied = new Error();
type Fields = Record<string, unknown>;
type Tool = { name: string; description: string; digest: string; inputSchema: Fields };
type Post = (method: string, id?: number, params?: Fields) => Promise<Fields>;

function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function unsafeText(text: string) {
  return /[\p{Cc}\p{Cf}]/u.test(text.replace(/[\n\r\t]/g, '')) || sensitive(text);
}

function endpoint(url: string) {
  if (
    url.length > 4096 ||
    !/^https?:\/\/[^\s\\@?#/]+(?:\/[^\s\\?#]*)?$/i.test(url) ||
    sensitive(url)
  )
    throw new Error();
  const target = new URL(url);
  const decoded = decodeURIComponent(target.href);
  if (/[?#\p{Cc}\p{Cf}]/u.test(decoded) || sensitive(decoded)) throw new Error();
  if (
    target.protocol === 'http:' &&
    !['localhost', '[::1]'].includes(target.hostname) &&
    !/^127(?:\.\d{1,3}){3}$/.test(target.hostname)
  )
    throw new Error();
  return target;
}

function result(message: unknown, id: number) {
  if (
    !object(message) ||
    message.jsonrpc !== '2.0' ||
    message.id !== id ||
    'method' in message ||
    'error' in message ||
    !object(message.result)
  )
    throw new Error();
  return message.result;
}

async function responseResult(response: Response, id: number) {
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const stream = mime === 'text/event-stream';
  if ((!stream && mime !== 'application/json') || !response.body) throw new Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let pending = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      if (stream) throw new Error();
      return result(JSON.parse(pending + decoder.decode()), id);
    }
    size += value.byteLength;
    if (size > 256 * 1024) throw new Error();
    pending += decoder.decode(value, { stream: true });
    if (!stream) continue;

    // SSE 연결이 열린 채로 유지될 수 있어 응답 이벤트에서 읽기를 끝낸다.
    let boundary;
    while ((boundary = /\r?\n\r?\n/.exec(pending))) {
      const event = pending.slice(0, boundary.index);
      pending = pending.slice(boundary.index + boundary[0].length);
      const data = event
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (!data) continue;
      const message: unknown = JSON.parse(data);
      // 알림만 건너뛴다. 서버의 역방향 요청에는 응답하지 않는다.
      if (
        object(message) &&
        message.jsonrpc === '2.0' &&
        !('id' in message) &&
        typeof message.method === 'string'
      )
        continue;
      const answer = result(message, id);
      await reader.cancel();
      return answer;
    }
  }
}

function readTools({ tools, nextCursor }: Fields): Tool[] {
  if (!Array.isArray(tools) || tools.length > 100 || nextCursor) throw new Error();
  const names = new Set<string>();
  const allowed: Tool[] = [];
  for (const tool of tools) {
    if (!object(tool) || typeof tool.name !== 'string' || !identifier(tool.name)) continue;
    const { name, description = '', annotations, inputSchema } = tool;
    if (names.has(name)) throw new Error();
    names.add(name);
    if (
      !object(annotations) ||
      annotations.readOnlyHint !== true ||
      ('destructiveHint' in annotations && annotations.destructiveHint !== false) ||
      !object(inputSchema) ||
      inputSchema.type !== 'object' ||
      typeof description !== 'string' ||
      unsafeText(description) ||
      sensitive(JSON.stringify(inputSchema))
    )
      continue;
    allowed.push({
      name,
      description: description.replace(/\s+/g, ' ').trim().slice(0, 500),
      inputSchema,
      digest: hash(JSON.stringify(tool)),
    });
  }
  return allowed;
}

async function withTools<T>(
  url: string,
  caller: AbortSignal | undefined,
  use: (tools: Tool[], post: Post) => T | Promise<T>,
): Promise<T> {
  const close = new AbortController();
  const deadline = AbortSignal.timeout(10_000);
  const signal = AbortSignal.any(
    caller ? [caller, deadline, close.signal] : [deadline, close.signal],
  );
  try {
    const target = endpoint(url);
    const headers = new Headers({
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    });
    const post: Post = async (method, id, params = {}) => {
      signal.throwIfAborted();
      const response = await fetch(target, {
        method: 'POST',
        headers,
        signal,
        credentials: 'omit',
        redirect: 'error',
        body: JSON.stringify({ jsonrpc: '2.0', method, id, params }),
      });
      if (!response.ok) throw new Error();
      const session = response.headers.get('mcp-session-id');
      if (session !== null) {
        if (
          !/^[!-~]{1,256}$/.test(session) ||
          (method !== 'initialize' && session !== headers.get('mcp-session-id'))
        )
          throw new Error();
        headers.set('mcp-session-id', session);
      }
      if (id === undefined) {
        if (response.status !== 202 && response.status !== 204) throw new Error();
        await response.body?.cancel();
        return {};
      }
      return responseResult(response, id);
    };
    const init = await post('initialize', 1, {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: 'ai-office-os', title: productName, version: productVersion },
    });
    if (
      init.protocolVersion !== protocolVersion ||
      !object(init.capabilities) ||
      !object(init.capabilities.tools)
    )
      throw new Error();
    headers.set('mcp-protocol-version', protocolVersion);
    await post('notifications/initialized');
    const tools = readTools(await post('tools/list', 2));
    signal.throwIfAborted();
    return await use(tools, post);
  } catch (error) {
    if (caller?.aborted) reject('MCP 도구 요청을 중단했습니다.', 409);
    if (deadline.aborted) reject('MCP 서버 응답 시간이 초과됐습니다.', 503);
    if (error === changed) reject('MCP 도구 목록이 변경됐습니다. 다시 확인해 주세요.', 409);
    if (error === denied) reject('MCP 도구 사용 동의와 권한을 다시 확인해 주세요.', 409);
    reject('MCP 서버 연결 또는 응답을 확인할 수 없습니다.', 503);
  } finally {
    close.abort();
  }
}

export async function mcpTools(url: string, signal?: AbortSignal): Promise<Tool[]> {
  return withTools(url, signal, (tools) => tools);
}

export async function mcpCall(
  url: string,
  name: string,
  digest: string,
  args: Fields,
  signal: AbortSignal,
  beforeCall?: () => void,
): Promise<string> {
  return withTools(url, signal, async (tools, post) => {
    if (!tools.some((tool) => tool.name === name && tool.digest === digest)) throw changed;
    try {
      beforeCall?.();
    } catch {
      throw denied;
    }
    const { content, isError = false } = await post('tools/call', 3, { name, arguments: args });
    if (isError !== false || !Array.isArray(content)) throw new Error();
    const text = content
      .map((item) => {
        if (!object(item) || item.type !== 'text' || typeof item.text !== 'string')
          throw new Error();
        return item.text;
      })
      .join('\n')
      .trim();
    if (!text || Buffer.byteLength(text) > 16 * 1024 || unsafeText(text)) throw new Error();
    return text;
  });
}
