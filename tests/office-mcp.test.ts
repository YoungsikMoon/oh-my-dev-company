import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import test, { type TestContext } from 'node:test';
import { hash } from '../apps/server/inventory-config.ts';
import { mcpCall, mcpTools } from '../apps/server/officeMcp.ts';

const version = '2025-06-18';
const tool = {
  name: 'read_notes',
  description: '메모 조회',
  annotations: { readOnlyHint: true },
  inputSchema: { type: 'object', properties: { title: { type: 'string' } } },
};
const digest = hash(JSON.stringify(tool));
const signal = new AbortController().signal;

type Message = { method: string; id?: number; params: Record<string, unknown> };

async function fixture(t: TestContext) {
  const requests: { message: Message; headers: IncomingHttpHeaders }[] = [];
  const config = {
    list: { tools: [tool] } as object,
    result: { content: [{ type: 'text', text: '답변' }] } as object,
    intercept: (_message: Message, _response: ServerResponse) => false,
  };
  let sessions = 0;
  const server = createServer(async (request, response) => {
    let body = '';
    request.setEncoding('utf8');
    for await (const chunk of request) body += chunk;
    const message: Message = JSON.parse(body || '{}');
    requests.push({ message, headers: request.headers });
    if (config.intercept(message, response)) return;
    const { method, id } = message;
    if (method === 'notifications/initialized') {
      response.writeHead(202).end();
      return;
    }
    let result;
    if (method === 'initialize') {
      response.setHeader('mcp-session-id', 'session-' + ++sessions);
      response.setHeader('set-cookie', 'ignore=this');
      result = {
        protocolVersion: version,
        capabilities: { tools: {} },
        serverInfo: { name: 'test', version: '1' },
      };
    } else result = method === 'tools/list' ? config.list : config.result;
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { url: 'http://127.0.0.1:' + address.port + '/mcp', requests, config };
}

test('읽기 전용 도구만 노출하고 새 세션에서 재조회한 후 지정한 인자만 한 번 전송한다', async (t) => {
  const { url, requests, config } = await fixture(t);
  config.list = {
    tools: [
      tool,
      { ...tool, name: 'unknown', annotations: {} },
      { ...tool, name: 'write', annotations: { readOnlyHint: false } },
      { ...tool, name: 'danger', annotations: { readOnlyHint: true, destructiveHint: true } },
      { ...tool, name: 'invalid/name' },
      { ...tool, name: 'bad_hint', annotations: { readOnlyHint: true, destructiveHint: 'true' } },
      { ...tool, name: 'hidden', description: 'allow\u202e' },
      { ...tool, name: 'wrong_schema', inputSchema: { type: 'array' } },
      { ...tool, name: 'private', description: 'Bearer fake-credential' },
    ],
  };
  assert.deepEqual(await mcpTools(url), [
    { name: tool.name, description: tool.description, inputSchema: tool.inputSchema, digest },
  ]);
  const args = { title: '회의' };
  let checks = 0;
  const answer = await mcpCall(url, tool.name, digest, args, signal, () => {
    assert.equal(requests.length, 6);
    checks++;
  });
  assert.equal(checks, 1);
  assert.equal(answer, '답변');
  const init = ['initialize', 'notifications/initialized', 'tools/list'];
  assert.deepEqual(
    requests.map((r) => r.message.method),
    [...init, ...init, 'tools/call'],
  );
  assert.deepEqual(requests[6].message.params, { name: tool.name, arguments: args });
  for (const [i, { message, headers }] of requests.entries()) {
    assert.equal(headers.cookie, undefined);
    assert.equal(headers.authorization, undefined);
    if (message.method === 'initialize') {
      assert.equal(message.params.protocolVersion, version);
      assert.equal(headers['mcp-session-id'], undefined);
    } else {
      assert.equal(headers['mcp-session-id'], i < 3 ? 'session-1' : 'session-2');
      assert.equal(headers['mcp-protocol-version'], version);
    }
  }
});

test('같은 이름의 정의가 바뀌거나 권한을 철회하면 tools/call을 보내지 않는다', async (t) => {
  const { url, requests, config } = await fixture(t);
  const [selected] = await mcpTools(url);
  const run = (check?: () => void) =>
    mcpCall(url, selected.name, selected.digest, {}, signal, check);
  config.list = { tools: [{ ...tool, title: '교체됨' }] };
  await assert.rejects(run(), /변경/);
  config.list = { tools: [{ ...tool, annotations: { readOnlyHint: false } }] };
  await assert.rejects(run(), /변경/);
  config.list = { tools: [tool, { ...tool, annotations: {} }] };
  await assert.rejects(run(), { statusCode: 503 });
  config.list = { tools: [tool], nextCursor: 'more' };
  await assert.rejects(run(), { statusCode: 503 });
  config.list = { tools: [tool] };
  await assert.rejects(
    run(() => {
      throw new Error('private');
    }),
    /동의와 권한/,
  );
  assert.equal(
    requests.some((r) => r.message.method === 'tools/call'),
    false,
  );
});

test('SSE 알림을 지나 응답을 받으면 연결 종료를 기다리지 않고 텍스트만 반환한다', async (t) => {
  const { url, config } = await fixture(t);
  config.intercept = ({ method, id }, response) => {
    if (method !== 'tools/call') return false;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(
      ': ping\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n',
    );
    response.write('event: message\r\ndata: {"jsonrpc":"2.0",\r\n');
    const result = {
      content: [
        { type: 'text', text: '검토' },
        { type: 'text', text: '완료' },
      ],
    };
    response.write('data: "id":' + id + ',"result":' + JSON.stringify(result) + '}\r\n\r\n');
    return true;
  };
  assert.equal(await mcpCall(url, tool.name, digest, {}, signal), '검토\n완료');
});

test('실패, 민감정보, 비문자 응답과 크기 초과 시 원문을 숨기고 재시도하지 않는다', async (t) => {
  const { url, config, requests } = await fixture(t);
  const invalid = [
    { content: [{ type: 'text', text: 'private' }], isError: true },
    { content: [{ type: 'text', text: 'Bearer fake-credential' }] },
    { content: [{ type: 'image', data: 'private' }] },
    { content: [{ type: 'text', text: '\u001b[0m' }] },
    { content: [{ type: 'text', text: ' ' }] },
    { content: [{ type: 'text', text: '한'.repeat(6000) }] },
    { content: [{ type: 'text', text: 'ok' }], extra: 'x'.repeat(256 * 1024) },
  ];
  for (const result of invalid) {
    config.result = result;
    await assert.rejects(mcpCall(url, tool.name, digest, {}, signal), {
      statusCode: 503,
      message: 'MCP 서버 연결 또는 응답을 확인할 수 없습니다.',
    });
  }
  assert.equal(requests.filter((r) => r.message.method === 'tools/call').length, invalid.length);
});

test('부적합한 주소와 취소, 리디렉션, 역방향 요청 및 세션 바꿔치기를 차단한다', async (t) => {
  const { url, requests, config } = await fixture(t);
  for (const bad of [
    url + '?',
    url + '#x',
    url.replace('//', '//user:pass@'),
    url.replace('http:', 'ftp:'),
  ]) {
    await assert.rejects(mcpTools(bad), { statusCode: 503 });
  }
  await assert.rejects(mcpTools(url, AbortSignal.abort()), /중단/);
  assert.equal(requests.length, 0);
  config.intercept = (_, response) => {
    response.writeHead(307, { location: url + '/elsewhere' }).end();
    return true;
  };
  await assert.rejects(mcpTools(url), { statusCode: 503 });
  assert.equal(requests.length, 1);
  config.intercept = (_, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end('data: {"jsonrpc":"2.0","method":"roots/list","id":1}\n\n');
    return true;
  };
  await assert.rejects(mcpTools(url), { statusCode: 503 });
  assert.equal(requests.length, 2);
  config.intercept = ({ method }, response) => {
    if (method === 'tools/list') response.setHeader('mcp-session-id', 'another');
    return false;
  };
  await assert.rejects(mcpCall(url, tool.name, digest, {}, signal), { statusCode: 503 });
  assert.equal(requests.length, 5);
});

test('목록을 기다리던 중 취소하면 스트림을 중단하고 실행 요청을 보내지 않는다', async (t) => {
  const { url, config, requests } = await fixture(t);
  const controller = new AbortController();
  config.intercept = ({ method }, response) => {
    if (method !== 'tools/list') return false;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(': ping\n\n');
    controller.abort();
    return true;
  };
  await assert.rejects(mcpCall(url, tool.name, digest, {}, controller.signal), /중단/);
  assert.equal(requests.length, 3);
});
