// Single-use stdio server. No filesystem, process-launch or network imports.
// A new process receives exactly one fixed handoff at initialization.
import { isDeepStrictEqual } from 'node:util';

const protocolVersion = '2025-06-18';
const tool = {
  name: 'office_inbox',
  description: '현재 실행 시도에 전달된 인계문 한 건을 읽습니다.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
};
const seen = new Set<string | number>();
let state: 'new' | 'initialized' | 'ready' | 'listed' | 'done' = 'new';
let handoff = '';

function fail(id: unknown, code: number) {
  return { jsonrpc: '2.0', id, error: { code, message: '요청을 확인해 주세요.' } };
}

function receive(line: string) {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return fail(null, -32700);
  }
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') return fail(null, -32600);
  const { id, method, params } = request;
  if (id === undefined) {
    if (method === 'notifications/initialized' && state === 'initialized') state = 'ready';
    return;
  }
  if (!(Number.isSafeInteger(id) || (typeof id === 'string' && id.length <= 64)))
    return fail(null, -32600);
  if (seen.has(id)) return fail(id, -32600);
  seen.add(id);
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id, result });
  if (method === 'initialize' && state === 'new') {
    const value = params?.initializationOptions?.handoff;
    if (
      params?.protocolVersion !== protocolVersion ||
      typeof value !== 'string' ||
      Buffer.byteLength(value) > 16 * 1024
    )
      return fail(id, -32602);
    handoff = value;
    state = 'initialized';
    return ok({
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'office', version: '1.0.0' },
    });
  }
  if (method === 'tools/list' && state === 'ready') {
    state = 'listed';
    return ok({ tools: [tool] });
  }
  if (method === 'tools/call' && state === 'listed') {
    if (!isDeepStrictEqual(params, { name: tool.name, arguments: {} })) return fail(id, -32602);
    state = 'done';
    return ok({ content: [{ type: 'text', text: handoff }], isError: false });
  }
  return fail(id, -32601);
}

const decoder = new TextDecoder('utf-8', { fatal: true });
let size = 0;
let count = 0;
let pending = '';
try {
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 128 * 1024) throw new Error();
    pending += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = pending.indexOf('\n')) >= 0) {
      if (++count > 16) throw new Error();
      const response = receive(pending.slice(0, end));
      pending = pending.slice(end + 1);
      if (response) process.stdout.write(JSON.stringify(response) + '\n');
    }
  }
  if (decoder.decode() || pending) process.exitCode = 1;
} catch {
  process.exitCode = 1;
}
