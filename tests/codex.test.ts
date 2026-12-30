import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  bundledExe,
  checkHome,
  disabledFeatures,
  reviewedVersion,
  startup,
} from '../apps/server/codex-process.ts';
import { createCodexClient, type CodexInput, type WireEvent } from '../apps/server/codex.ts';
import { codexCapacity } from '../apps/server/codexCapacity.ts';

const cwd = 'C:\\isolated\\workspace';
const home = 'C:\\isolated\\codex-home';
const model = 'test-model';
const effort = 'high';
const schema = { type: 'object', required: ['status'] };
const ids = { threadId: 't', turnId: 'a' };
const final = {
  type: 'agentMessage',
  phase: 'final_answer',
  id: 'answer',
  text: '{"status":"완료"}',
};
const message = (item: object = final) => ({ method: 'item/completed', params: { ...ids, item } });
const end = (status = 'completed') => ({
  method: 'turn/completed',
  params: { threadId: 't', turn: { id: 'a', status } },
});
const usage = (totalTokens: number) => ({
  method: 'thread/tokenUsage/updated',
  params: { ...ids, tokenUsage: { total: { totalTokens } } },
});
const config = () => ({
  chatgpt_base_url: 'https://chatgpt.com/backend-api/',
  model_provider: 'openai',
  sandbox_mode: 'read-only',
  approval_policy: 'never',
  web_search: 'disabled',
  features: {
    ...Object.fromEntries(disabledFeatures.map((f) => [f, false])),
    skip_host_skill_discovery: true,
  },
});
const thread = () => ({
  model,
  modelProvider: 'openai',
  reasoningEffort: effort,
  cwd,
  approvalPolicy: 'never',
  sandbox: { type: 'readOnly', networkAccess: false },
  instructionSources: [],
  thread: { id: 't', ephemeral: true, environments: [], cwd },
});
const entry = (name: string) => ({
  model: name,
  displayName: name,
  hidden: false,
  supportedReasoningEfforts: [{ reasoningEffort: effort }],
  defaultReasoningEffort: effort,
  isDefault: name === model,
});

interface Overrides {
  version?: string;
  identity?: object;
  limits?: object | null;
  beforeTurn?: object[];
  account?: object | null;
  config?: object;
  thread?: object;
  inputModalities?: string[];
  start?: (id: number, send: (...frames: object[]) => void, stream: PassThrough) => void;
  interrupt?: object[];
  cursor?: string;
}
function fake(options: Overrides = {}) {
  const control = new AbortController();
  const events: WireEvent[] = [];
  const calls: { method: string; params: Record<string, unknown>; error?: unknown }[] = [];
  const launches: boolean[] = [];
  const stream = new PassThrough();
  let closed = false;
  function send(...frames: object[]) {
    for (const frame of frames) {
      const bytes = Buffer.from(JSON.stringify(frame) + '\n');
      const split = bytes.indexOf('완료') + 1;
      if (split > 0) stream.write(bytes.subarray(0, split));
      stream.write(bytes.subarray(split));
    }
  }
  const pipe = {
    version: options.version ?? '0.179.0',
    cwd,
    home,
    stdout: stream,
    async close() {
      closed = true;
      stream.destroy();
    },
    write(line: string) {
      const req = JSON.parse(line);
      calls.push(req);
      const { method, id, params } = req;
      const respond = (result: object) => send({ id, result });
      switch (method) {
        case 'initialize':
          return respond({ platformOs: 'windows', codexHome: home.toUpperCase() + '\\' });
        case 'initialized':
          return;
        case 'config/read':
          return respond({ config: options.config ?? config(), layers: [] });
        case 'account/read':
          return respond({
            ...options.identity,
            account:
              options.account === undefined
                ? { type: 'chatgpt', email: 'secret@example.org' }
                : options.account,
          });
        case 'account/rateLimits/read':
          if (options.limits === null)
            return send({ id, error: { code: -32601, message: 'private' } });
          return respond(options.limits ?? {});
        case 'model/list':
          return respond({
            data: [
              {
                ...entry(params.cursor ? model : 'basic'),
                inputModalities: options.inputModalities,
              },
            ],
            nextCursor: options.cursor ?? (params.cursor ? null : 'page-2'),
          });
        case 'thread/start':
          send(...(options.beforeTurn ?? []));
          return respond(options.thread ?? thread());
        case 'turn/start': {
          if (options.start) return options.start(id, send, stream);
          return send({ id, result: { turn: { id: 'a' } } }, message(), end());
        }
        case 'turn/interrupt':
          send({ id, result: {} }, ...(options.interrupt ?? [end('interrupted')]));
          stream.end();
          return;
      }
    },
  };
  const client = createCodexClient(async (_signal, _signIn, webSearch) => {
    launches.push(webSearch === true);
    return pipe;
  });
  const input: CodexInput = {
    model,
    effort,
    prompt: 'approved',
    schema,
    signal: control.signal,
    onEvent: (e) => events.push(e),
  };
  return {
    client,
    input,
    events,
    launches,
    calls,
    control,
    closed: () => closed,
    turns: () => calls.filter((c) => c.method === 'turn/start'),
  };
}

test('설치본 경로와 격리 인수를 제한하고 API 키나 자격 증명을 상속하지 않는다', () => {
  const location = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1212.2500.0_x64__2p2nqsd0c76g0';
  assert.equal(bundledExe(location).release, '26.1212.2500.0');
  for (const bad of [
    location.replace('Program Files', 'temp'),
    location + '\\other',
    location + '\r\n' + location,
    location.replace('_x64__', '_x86__'),
    location.replace('OpenAI.Codex', 'Other.Codex'),
    location.replace('2p2nqsd0c76g0', 'other'),
  ])
    assert.throws(() => bundledExe(bad));
  const { args, env } = startup(home, cwd);
  assert.equal(env.CODEX_HOME, home);
  assert.equal('OPENAI_API_KEY' in env, false);
  assert.equal('CODEX_API_KEY' in env, false);
  assert.deepEqual(args.slice(0, 3), ['app-server', '--stdio', '--strict-config']);
  for (const flag of [
    'apps',
    'plugins',
    'hooks',
    'multi_agent',
    'shell_tool',
    'unified_exec',
    'skill_mcp_dependency_install',
  ]) {
    assert.equal(args[args.indexOf(flag) - 1], '--disable');
  }
});

test('웹 검색 선택 시 기동 옵션 중 검색 모드만 달라지고 계정·기본 설정은 그대로다', async () => {
  const normal = startup(home, cwd);
  assert.ok(normal.args.includes('web_search="disabled"'));
  assert.deepEqual(startup(home, cwd, true), {
    ...normal,
    args: normal.args.map((arg) => (arg === 'web_search="disabled"' ? 'web_search="live"' : arg)),
  });
  const unrequested = fake({ config: { ...config(), web_search: 'live' } });
  assert.equal((await unrequested.client.checkCodex()).ready, false);
  assert.deepEqual(unrequested.launches, [false]);
  assert.equal(unrequested.turns().length, 0);
});

test('Store 26.1218.6710.0의 검토한 CLI와 내용이 다른 실행 파일을 구별한다', () => {
  const release = '26.1218.6710.0';
  const digest = '354298e06c4272b6e5413bfd0554bc8f35e7862bc0dabe432909948964751beb';
  assert.equal(reviewedVersion(digest, release), '0.180.0-alpha.5.1');
  assert.throws(() => reviewedVersion(digest.slice(0, -1) + '0', release), /검토/);
  assert.throws(() => reviewedVersion('0.180.0-alpha.5.1', release), /검토/);
});

test('설치 버전 문자열만으로 미검토한 Codex 실행 파일을 허용하지 않는다', () => {
  const release = '26.1215.8310.0';
  const current = '26.1218.5643.0';
  const digest = '572ad2b9778a2ff7c793b82321290502dcc518dd933d9f24af27bf520535c024';
  assert.equal(reviewedVersion(digest, current), '0.180.0-alpha.5');
  assert.throws(() => reviewedVersion('0' + digest.slice(1), current), /검토/);
  assert.equal(
    reviewedVersion('682a6cdcb52e465a186ec5f075d12a38d1cf49a9b220bb2303303e922fdc5f4e', release),
    '0.179.0',
  );
  assert.equal(
    reviewedVersion('99abe8e68b162c0fea1b4ebd536bd71d15bfb573f5fd884bc1782c8b2cbc1a44', 'old'),
    '0.178.0-alpha.5',
  );
  assert.throws(() => reviewedVersion('0'.repeat(64), release), /검토/);
  assert.throws(() => reviewedVersion('0.179.0', release), /검토/);
});

test('격리 팀의 텍스트 요청에만 고정 지침을 쓰고 프로젝트 원문은 격리 확인 후에만 전송한다', async () => {
  const cli = '0.180.0-alpha.5.1';
  const start = async (options: Partial<CodexInput>, version = cli) => {
    const f = fake({ version });
    await f.client.runCodex({ ...f.input, ...options });
    const first = f.calls.find((c) => c.method === 'thread/start')!.params;
    assert.equal(first.ephemeral, true);
    assert.equal(first.sandbox, 'read-only');
    assert.equal(first.approvalPolicy, 'never');
    assert.deepEqual(first.dynamicTools, []);
    assert.deepEqual(first.environments, []);
    assert.deepEqual(first.selectedCapabilityRoots, []);
    assert.match(String(first.developerInstructions), /도구·환경·하위/);
    assert.doesNotMatch(JSON.stringify(first), /approved|untrusted/);
    assert.equal(f.turns().length, 1);
    return first.baseInstructions;
  };
  const base = await start({ teamText: true });
  assert.equal(typeof base, 'string');
  assert.match(String(base), /자료/);
  assert.equal(await start({ teamText: true, prompt: 'untrusted' }), base);
  assert.equal(await start({}), undefined);
  assert.equal(await start({ teamText: true, onDelta: () => {} }), undefined);
  assert.equal(await start({ teamText: true }, '0.180.0-alpha.5'), undefined);
  const picture = fake({ version: cli, inputModalities: ['image', 'text'] });
  const search = webFixture([webStart(), webDone], { version: cli });
  const handoff = fake({
    version: cli,
    start(id, send) {
      send(
        { id, result: { turn: { id: 'a' } } },
        inboxStart,
        inboxCall,
        inboxDone,
        message(),
        end(),
      );
    },
  });
  picture.input.images = [jpeg()];
  handoff.input.inbox = async () => '인계 본문';
  for (const session of [picture, search, handoff]) {
    await session.client.runCodex({ ...session.input, teamText: true });
    assert.equal(
      session.calls.find((c) => c.method === 'thread/start')!.params.baseInstructions,
      undefined,
    );
  }
  assert.equal(await start({ teamText: true }, '0.179.0'), undefined);
  const bad = fake({
    version: cli,
    thread: { ...thread(), sandbox: { type: 'readOnly', networkAccess: true } },
  });
  await assert.rejects(bad.client.runCodex({ ...bad.input, teamText: true }));
  assert.equal(bad.turns().length, 0);
});

test('전용 홈의 자동 설정과 실행 규칙을 기동 전에 거절한다', (t) => {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'office-codex-'));
  t.after(() => tmp.remove());
  const root = realpathSync.native(tmp.path);
  for (const name of [
    'config.toml',
    'hooks.json',
    '.env',
    'rules/external.rules',
    'skills/other',
  ]) {
    const folder = join(root, String(Math.random()));
    mkdirSync(join(folder, 'rules'), { recursive: true });
    mkdirSync(join(folder, 'skills'));
    checkHome(folder);
    writeFileSync(join(folder, name), 'example');
    assert.throws(() => checkHome(folder));
  }
});

test('연결 확인은 페이지 전체를 읽고 모델 턴을 보내지 않으며 계정 원문을 노출하지 않는다', async () => {
  const f = fake();
  const result = await f.client.checkCodex();
  assert.equal(result.ready, true);
  assert.equal(result.login, 'chatgpt');
  assert.equal(result.version, '0.179.0');
  assert.deepEqual(
    result.models.map((m) => m.id),
    ['basic', model],
  );
  assert.equal(JSON.stringify(result).includes('secret'), false);
  assert.deepEqual(
    f.calls.map((c) => c.method),
    ['initialize', 'initialized', 'config/read', 'account/read', 'model/list', 'model/list'],
  );
  assert.equal(f.closed(), true);
  for (const opts of [
    { account: { type: 'apiKey' } },
    { account: null },
    { cursor: 'loop' },
    { config: { ...config(), chatgpt_base_url: 'https://chatgpt.com/backend-api/other' } },
    { config: { ...config(), mcp_servers: { secret: {} } } },
    { config: { ...config(), features: {} } },
  ]) {
    const fixture = fake(opts);
    assert.equal((await fixture.client.checkCodex()).ready, false);
    assert.equal(fixture.turns().length, 0);
  }
});

test('전용 계정의 소진·계정 교체·늦은 한도 알림은 턴과 지시 전달 전에 차단한다', async () => {
  const identity = { userId: 'user', workspaceRouting: { chatgptAccountId: 'private-workspace' } };
  const update = {
    method: 'account/rateLimits/updated',
    params: { rateLimits: { limitId: 'codex', primary: { usedPercent: 100 } } },
  };
  for (const options of [
    { limits: { ordinaryUsageAllowed: false, rateLimits: { primary: { usedPercent: 2 } } } },
    { identity, limits: { accountId: 'other' } },
    { beforeTurn: [update] },
    { beforeTurn: [{ method: 'account/updated', params: { authMode: 'chatgpt', reason: null } }] },
  ]) {
    const f = fake(options);
    await assert.rejects(f.client.runCodex(f.input), { unknown: false });
    assert.equal(f.turns().length, 0);
    assert.doesNotMatch(JSON.stringify([f.events, f.calls]), /approved|private-workspace/);
    assert.equal(f.closed(), true);
  }
});

test('명시적 실행만 기본 한도를 확인하고 일반 연결·사용량 정보 미지원은 모델 요청과 구분한다', async () => {
  const fallback = fake({ limits: null });
  assert.equal((await fallback.client.runCodex(fallback.input)).text, final.text);
  assert.equal(codexCapacity(), undefined);
  assert.equal(fallback.turns().length, 1);
  const f = fake({
    beforeTurn: [
      {
        method: 'account/updated',
        params: { authMode: 'chatgpt', reason: 'workspaceRoutingReady' },
      },
      {
        method: 'account/rateLimits/updated',
        params: { rateLimits: { primary: { usedPercent: 92 } } },
      },
    ],
  });
  const result = await f.client.runCodex(f.input);
  assert.equal(codexCapacity(), 1);
  assert.deepEqual(
    f.calls.filter((c) => c.method === 'account/rateLimits/read').map((c) => c.params),
    [{ excludeResetCreditDetails: true, supportsLunaReserve: false }],
  );
  assert.doesNotMatch(JSON.stringify([f.events, result]), /secret|usedPercent|rateLimits/);
});

test('지침·네트워크·작업 환경·강도 불일치 및 재검사 거절은 본문 전달 전에 차단한다', async () => {
  for (const opts of [
    { account: { type: 'apiKey' } },
    { thread: { ...thread(), instructionSources: ['AGENTS.md'] } },
    { thread: { ...thread(), thread: { ...thread().thread, environments: [{ id: 'local' }] } } },
    { thread: { ...thread(), sandbox: { type: 'readOnly', networkAccess: true } } },
    { thread: { ...thread(), reasoningEffort: 'low' } },
  ]) {
    const f = fake(opts);
    await assert.rejects(f.client.runCodex(f.input), { unknown: false });
    assert.equal(f.turns().length, 0);
  }
  for (const mode of ['throw', 'abort']) {
    const f = fake();
    f.input.onEvent = () => {
      if (mode === 'throw') throw Error('secret');
      f.control.abort();
    };
    await assert.rejects(f.client.runCodex(f.input), { unknown: false });
    assert.equal(f.turns().length, 0);
  }
});

test('동일 턴의 최종 제출만 읽고 중복·역순 누적 사용량을 반복 합산하지 않는다', async () => {
  const f = fake({
    start(id, send) {
      send(
        usage(4),
        { id, result: { turn: { id: 'a' } } },
        {
          ...usage(7),
          params: {
            ...ids,
            tokenUsage: { total: { totalTokens: 7, inputTokens: 5, outputTokens: 2 } },
          },
        },
        usage(7),
        usage(5),
        {
          method: 'item/completed',
          params: { ...ids, turnId: 'other', item: { ...final, text: 'secret' } },
        },
        {
          method: 'turn/completed',
          params: { threadId: 'other', turn: { id: 'a', status: 'failed' } },
        },
        message({ ...final, phase: 'commentary', text: 'secret' }),
        message(),
        message(),
        end(),
      );
    },
  });
  assert.deepEqual(await f.client.runCodex(f.input), {
    text: final.text,
    model,
    effort,
    tokens: 7,
  });
  assert.deepEqual(f.events, [
    { kind: 'thread', id: 't' },
    { kind: 'turn', id: 'a' },
    { kind: 'usage', tokens: 4 },
    { kind: 'usage', tokens: 7, split: { input: 5, output: 2 } },
  ]);
  const params = f.turns()[0].params;
  assert.deepEqual(params.environments, []);
  assert.deepEqual(params.outputSchema, schema);
  assert.deepEqual(params.input, [{ type: 'text', text: 'approved', text_elements: [] }]);
  assert.equal(f.closed(), true);
});

test('캐시 입력은 보고된 입력의 일부로만 전달하고 비정상 값은 미확인으로 둔다', async () => {
  for (const cachedInputTokens of [0, 5, 6, -1, 0.8, '1']) {
    const f = fake({
      start(id, send) {
        send(
          { id, result: { turn: { id: 'a' } } },
          {
            ...usage(7),
            params: {
              ...ids,
              tokenUsage: {
                total: {
                  totalTokens: 7,
                  inputTokens: 5,
                  outputTokens: 2,
                  cachedInputTokens,
                },
              },
            },
          },
          message(),
          end(),
        );
      },
    });
    await f.client.runCodex(f.input);
    assert.deepEqual(f.events.at(-1), {
      kind: 'usage',
      tokens: 7,
      split: {
        input: 5,
        output: 2,
        ...((cachedInputTokens === 0 || cachedInputTokens === 5) && {
          cachedInput: cachedInputTokens,
        }),
      },
    });
  }
});

test('최종 답변 조각만 해당 스레드와 턴의 요청자에게 전달하며 업무 이벤트에는 남기지 않는다', async () => {
  const start = (item: object) => ({ method: 'item/started', params: { ...ids, item } });
  const delta = (text: string, extra: object = {}) => ({
    method: 'item/agentMessage/delta',
    params: { ...ids, itemId: final.id, delta: text, ...extra },
  });
  const f = fake({
    start(id, send) {
      send(
        start({ ...final, id: 'notice', phase: 'commentary', text: '' }),
        delta('private', { itemId: 'notice' }),
        delta('private'),
        start({ ...final, text: '' }),
        delta('{"status":"'),
        { id, result: { turn: { id: 'a' } } },
        delta('private', { turnId: 'wrong' }),
        delta('private', { threadId: 'wrong' }),
        delta('private', { itemId: 'other' }),
        { ...delta('private'), method: 'item/reasoning/textDelta' },
        delta('완료"}'),
        message(),
        delta('private'),
        end(),
      );
    },
  });
  const chunks: string[] = [];
  const result = await f.client.runCodex({ ...f.input, onDelta: (s) => chunks.push(s) });
  assert.deepEqual(chunks, ['{"status":"', '완료"}']);
  assert.equal(result.text, final.text);
  assert.deepEqual(f.events, [
    { kind: 'thread', id: 't' },
    { kind: 'turn', id: 'a' },
  ]);
});

test('단계가 생략된 모델도 의논용 구조화 응답만 허용하고 일반 업무의 최종 확인은 유지한다', async () => {
  for (const phase of [null, undefined]) {
    const item = { ...final, phase };
    const options: Overrides = {
      start(id, send) {
        send(
          { id, result: { turn: { id: 'a' } } },
          { method: 'item/started', params: { ...ids, item: { ...item, id: 'note', text: '' } } },
          {
            method: 'item/agentMessage/delta',
            params: { ...ids, itemId: 'note', delta: 'private' },
          },
          message({ ...item, id: 'note', text: 'private' }),
          { method: 'item/started', params: { ...ids, item: { ...item, text: '' } } },
          {
            method: 'item/agentMessage/delta',
            params: { ...ids, itemId: item.id, delta: item.text },
          },
          message(item),
          end(),
        );
      },
    };
    const plan = fake(options);
    const chunks: string[] = [];
    const result = await plan.client.runCodex({ ...plan.input, onDelta: (s) => chunks.push(s) });
    assert.equal(result.text, item.text);
    assert.deepEqual(chunks, [item.text]);
    const normal = fake(options);
    await assert.rejects(normal.client.runCodex(normal.input), /최종 제출/);
  }
});

test('답변 조각만으로 업무 초안을 확정하지 않고 잘못된 조각은 거부한다', async () => {
  for (const delta of [final.text, {}, '{' + '가'.repeat(128 * 1024)]) {
    const f = fake({
      start(id, send) {
        send(
          { id, result: { turn: { id: 'a' } } },
          { method: 'item/started', params: { ...ids, item: { ...final, text: '' } } },
          { method: 'item/agentMessage/delta', params: { ...ids, itemId: final.id, delta } },
          end(),
        );
      },
    });
    const chunks: string[] = [];
    await assert.rejects(f.client.runCodex({ ...f.input, onDelta: (s) => chunks.push(s) }));
    assert.deepEqual(chunks, delta === final.text ? [final.text] : []);
  }
});

test('턴 실패와 최종 제출 누락은 완료 메시지가 있어도 성공으로 간주하지 않는다', async () => {
  for (const frames of [[message(), end('failed')], [message(), end('interrupted')], [end()]]) {
    const f = fake({
      start(id, send) {
        send({ id, result: { turn: { id: 'a' } } }, ...frames);
      },
    });
    await assert.rejects(f.client.runCodex(f.input), { unknown: false });
  }
});

test('중단 접수만으로 종료를 확정하지 않고 연결 유실 후 재요청하지 않는다', async () => {
  for (const interrupt of [[], [end('interrupted')]]) {
    const f = fake({
      interrupt,
      start(id, send) {
        send({ id, result: { turn: { id: 'a' } } });
      },
    });
    f.input.onEvent = (e) => {
      if (e.kind === 'turn') f.control.abort();
    };
    await assert.rejects(f.client.runCodex(f.input), { unknown: interrupt.length === 0 });
    assert.equal(f.turns().length, 1);
    assert.equal(f.calls.filter((c) => c.method === 'turn/interrupt').length, 1);
    assert.equal(f.closed(), true);
  }
  const pending = fake({
    start(id, send) {
      pending.control.abort();
      send({ id, result: { turn: { id: 'a' } } }, usage(100));
    },
  });
  pending.input.onEvent = (event) => {
    if (event.kind !== 'thread') throw Error('no late updates');
  };
  await assert.rejects(pending.client.runCodex(pending.input), { unknown: false });
  assert.equal(pending.calls.filter((c) => c.method === 'turn/interrupt').length, 1);
  const lost = fake({
    start(_id, _send, stream) {
      stream.end();
    },
  });
  await assert.rejects(lost.client.runCodex(lost.input), { unknown: true });
  assert.equal(lost.turns().length, 1);
});

test('예기치 않은 도구 요청과 호출 이벤트를 거절하고 인자와 결과를 숨긴다', async () => {
  for (const frame of [
    { id: 99, method: 'item/tool/call', params: { ...ids, callId: 'call1', arguments: 'secret' } },
    message({ type: 'mcpToolCall', id: 'mcp1', arguments: 'secret', result: 'secret' }),
  ]) {
    const f = fake({
      start(id, send) {
        send({ id, result: { turn: { id: 'a' } } }, frame, message(), end());
      },
    });
    await assert.rejects(f.client.runCodex(f.input), { unknown: true });
    assert.equal(JSON.stringify(f.events).includes('secret'), false);
    if ('id' in frame) {
      assert.ok(f.calls.at(-1)?.error);
      assert.deepEqual(f.events.at(-1), {
        kind: 'tool',
        name: 'dynamicToolCall',
        id: 'call1',
        state: 'failed',
      });
    } else
      assert.deepEqual(f.events.at(-1), {
        kind: 'tool',
        name: 'mcpToolCall',
        id: 'mcp1',
        state: 'failed',
      });
  }
});

const web = { type: 'webSearch', id: 'w1', action: null, query: '', results: null };
const webStart = (item = web) => ({ method: 'item/started', params: { ...ids, item } });
const webDone = message({
  ...web,
  query: 'private-query',
  action: { type: 'search', query: 'private-query', queries: null },
  results: [{ url: 'private-result' }],
});
function webFixture(frames: object[], options: Overrides = {}) {
  const f = fake({
    config: { ...config(), web_search: 'live' },
    start(id, send) {
      send({ id, result: { turn: { id: 'a' } } }, ...frames, message(), end());
    },
    ...options,
  });
  f.input.webSearch = true;
  return f;
}

test('웹 검색은 명시한 한 세션에만 허용하고 같은 턴의 활동만 한 번씩 전달한다', async () => {
  const f = webFixture([webStart(), webStart(), webDone, webDone]);
  const run = f.client.runCodex(f.input);
  f.input.webSearch = false;
  assert.equal((await run).text, final.text);
  assert.deepEqual(f.launches, [true]);
  assert.deepEqual(
    f.events.filter((e) => e.kind === 'tool'),
    ['started', 'completed'].map((state) => ({
      kind: 'tool',
      name: 'web_search',
      id: 'w1',
      state,
    })),
  );
  const init = f.calls.find((c) => c.method === 'thread/start')!.params;
  assert.deepEqual(init.dynamicTools, []);
  assert.deepEqual(init.environments, []);
  assert.equal(init.approvalPolicy, 'never');
  assert.match(String(init.developerInstructions), /web_search/);
  assert.deepEqual(f.turns()[0].params.sandboxPolicy, { type: 'readOnly', networkAccess: false });
  const defaults = webFixture([webStart(), webDone], { config: config() });
  delete defaults.input.webSearch;
  await assert.rejects(defaults.client.runCodex(defaults.input));
  assert.deepEqual(defaults.launches, [false]);
  assert.doesNotMatch(JSON.stringify(defaults.events), /web_search|private/);
});

test('웹 검색 선택이 검색 설정 불일치나 별도 도구·환경·네트워크 권한을 허용하지 않는다', async () => {
  for (const options of [
    { config: config() },
    { config: { ...config(), web_search: 'cached' } },
    { config: { ...config(), web_search: 'live', mcp_servers: { extra: {} } } },
    { thread: { ...thread(), sandbox: { type: 'readOnly', networkAccess: true } } },
  ]) {
    const f = webFixture([], options);
    await assert.rejects(f.client.runCodex(f.input), { unknown: false });
    assert.equal(f.turns().length, 0);
  }
  for (const extra of [
    message({ id: 'm', type: 'mcpToolCall' }),
    message({ id: 'shell1', type: 'commandExecution' }),
    { id: 44, method: 'item/tool/call', params: { ...ids, callId: 'd1', tool: 'web_search' } },
  ]) {
    const f = webFixture([webStart(), webDone, extra]);
    await assert.rejects(f.client.runCodex(f.input), { unknown: true });
  }
});

test('미실행·잘못된 턴·미완료·페이지 열기만으로는 검색을 완료 처리하지 않는다', async () => {
  for (const frames of [
    [],
    [webStart()],
    [webDone],
    [webStart(), { ...webDone, params: { ...webDone.params, turnId: 'else' } }],
    [webStart(), message({ ...web, action: { type: 'search', queries: [] } })],
    [
      webStart(),
      message({ ...web, query: 'private', action: { type: 'openPage', url: 'private' } }),
    ],
    [webStart(), message({ ...web, query: 'private', status: 'failed' })],
  ]) {
    const f = webFixture(frames);
    await assert.rejects(f.client.runCodex(f.input), /웹 검색 완료/);
    assert.doesNotMatch(JSON.stringify(f.events), /private/);
  }
  const many = webFixture(
    Array.from({ length: 17 }, (_, index) => webStart({ ...web, id: 'w' + index })),
  );
  await assert.rejects(many.client.runCodex(many.input), /검색 횟수/);
  assert.equal(many.events.filter((e) => e.kind === 'tool').length, 16);
});

// These fake protocol payloads exercise JPEG framing and byte limits without decoding pixels.
function jpeg(length = 16) {
  const bytes = Buffer.alloc(length);
  bytes.set([0xff, 0xd8, 0xff]);
  bytes.set([0xff, 0xd9], length - 2);
  return 'data:image/jpeg;base64,' + bytes.toString('base64');
}

test('이미지는 로컬 경로나 도구 없이 해당 모델 턴에만 URL로 보내고 큰 입력 재전송을 처리한다', async () => {
  const images = [jpeg(2 * 1024 * 1024 - 5 * 16), ...Array(5).fill(jpeg())];
  const parts = images.map((url) => ({ type: 'image', url }));
  const f = fake({
    inputModalities: ['image', 'text'],
    start(id, send) {
      send(
        { id, result: { turn: { id: 'a' } } },
        message({ id: 'u', type: 'userMessage', content: parts }),
        message(),
        end(),
      );
    },
  });
  f.input.images = images;
  const run = f.client.runCodex(f.input);
  images[0] = 'https://example.org/late';
  assert.equal((await run).text, final.text);
  assert.deepEqual(f.launches, [false]);
  assert.deepEqual(f.turns()[0].params.input, [
    { type: 'text', text: 'approved', text_elements: [] },
    ...parts,
  ]);
  assert.doesNotMatch(
    JSON.stringify([f.events, f.calls.filter((c) => c.method !== 'turn/start')]),
    /base64|example\.org\/late/,
  );
  const combined = webFixture([webStart(), webDone], { inputModalities: ['image', 'text'] });
  combined.input.images = [jpeg()];
  assert.equal((await combined.client.runCodex(combined.input)).text, final.text);
});

test('잘못된 이미지와 인계 혼용은 기동 전, 이미지 미지원 모델은 입력 전달 전에 거절한다', async () => {
  for (const images of [
    ['https://example.org/pic.jpg'],
    ['file:///C:/pic.jpg'],
    [jpeg().replace('jpeg', 'png')],
    [jpeg() + ' '],
    ['data:image/jpeg;base64,AAAA'],
    Array(7).fill(jpeg()),
    [jpeg(1024 * 1024), jpeg(1024 * 1024 + 1)],
  ]) {
    const f = fake();
    await assert.rejects(f.client.runCodex({ ...f.input, images }), /JPEG/);
    assert.equal(f.launches.length, 0);
  }
  for (const extra of [{ webSearch: true }, { images: [jpeg()] }]) {
    const f = fake();
    await assert.rejects(f.client.runCodex({ ...f.input, ...extra, inbox: async () => 'secret' }));
    assert.equal(f.launches.length, 0);
  }
  for (const inputModalities of [undefined, ['text']]) {
    const f = fake({ inputModalities });
    await assert.rejects(f.client.runCodex({ ...f.input, images: [jpeg()] }), /이미지 입력/);
    assert.equal(f.turns().length, 0);
  }
});

const inbox = { tool: 'office_inbox', namespace: null, arguments: {} };
const inboxItem = { type: 'dynamicToolCall', id: 'call1', ...inbox };
const inboxStart = {
  method: 'item/started',
  params: { ...ids, item: { ...inboxItem, status: 'inProgress' } },
};
const inboxCall = {
  id: 92,
  method: 'item/tool/call',
  params: { ...ids, callId: 'call1', ...inbox },
};
const inboxDone = message({
  ...inboxItem,
  status: 'completed',
  success: true,
  contentItems: [{ type: 'inputText', text: '인계 본문' }],
});
const inboxSession = (...frames: object[]) =>
  fake({
    start(id, send) {
      send({ id, result: { turn: { id: 'a' } } }, ...frames, message(), end());
    },
  });

test('승인된 인계만 한 번 읽고 요청과 완료 이벤트의 중복을 제거한다', async () => {
  let reads = 0;
  const f = inboxSession(
    inboxStart,
    inboxStart,
    inboxCall,
    { ...inboxCall, id: 93 },
    inboxDone,
    inboxDone,
  );
  f.input.inbox = async () => {
    reads++;
    return '인계 본문';
  };
  await f.client.runCodex(f.input);
  const tools = f.calls.find((c) => c.method === 'thread/start')!.params.dynamicTools as {
    name: string;
    inputSchema: object;
  }[];
  assert.deepEqual(
    tools.map((t) => t.name),
    ['office_inbox'],
  );
  assert.deepEqual(tools[0].inputSchema, {
    type: 'object',
    properties: {},
    required: [],
    additionalProperties: false,
  });
  assert.equal(reads, 1);
  assert.deepEqual(
    f.events.filter((e) => e.kind === 'tool'),
    ['started', 'completed'].map((state) => ({
      kind: 'tool',
      name: 'office_inbox',
      id: 'call1',
      state,
    })),
  );
  assert.deepEqual(
    f.calls.slice(-2),
    [92, 93].map((id) => ({
      id,
      result: { success: true, contentItems: [{ type: 'inputText', text: '인계 본문' }] },
    })),
  );
  assert.equal(JSON.stringify(f.events).includes('인계 본문'), false);
});

test('인계 미승인·시작 증거 누락·다른 턴이나 도구·추가 인자를 조회 전에 거절한다', async () => {
  const disabled = inboxSession(inboxStart, inboxCall);
  await assert.rejects(disabled.client.runCodex(disabled.input));
  assert.deepEqual(
    disabled.calls.find((c) => c.method === 'thread/start')!.params.dynamicTools,
    [],
  );
  let reads = 0;
  for (const patch of [
    null,
    { threadId: 'other' },
    { turnId: 'other' },
    { callId: 'other' },
    { namespace: 'other' },
    { tool: 'other' },
    { arguments: { path: 'outside' } },
    { arguments: [] },
  ]) {
    const f = patch
      ? inboxSession(inboxStart, { ...inboxCall, params: { ...inboxCall.params, ...patch } })
      : inboxSession(inboxCall);
    f.input.inbox = async () => {
      reads++;
      return 'secret';
    };
    await assert.rejects(f.client.runCodex(f.input), { unknown: true });
    assert.ok(f.calls.at(-1)?.error);
  }
  assert.equal(reads, 0);
});

test('인계 조회 실패·미종료·오류 응답은 턴이 완료돼도 성공으로 확정하지 않는다', async () => {
  const missing = inboxSession();
  missing.input.inbox = async () => '인계';
  await assert.rejects(missing.client.runCodex(missing.input), { unknown: false });
  for (const mode of ['error', 'pending', 'failed', 'mismatch']) {
    const f = inboxSession(
      inboxStart,
      inboxCall,
      ...(mode === 'pending'
        ? []
        : [
            mode === 'error' || mode === 'mismatch'
              ? inboxDone
              : message({ ...inboxItem, status: 'completed', success: false }),
          ]),
    );
    f.input.inbox = async () => {
      if (mode === 'error') throw Error('secret');
      return '인계';
    };
    await assert.rejects(f.client.runCodex(f.input), { unknown: false });
    assert.deepEqual(
      f.events.filter((e) => e.kind === 'tool').map((e) => e.state),
      ['started', 'failed'],
    );
    assert.equal(JSON.stringify(f.calls).includes('secret'), false);
  }
});

test('병렬 연결에서 계정이 바뀌면 이미 조회한 인계도 이전 세션에 전달하지 않는다', async () => {
  const workspaceRouting = { chatgptAccountId: 'workspace' };
  const first = fake({
    identity: { userId: 'first', workspaceRouting },
    start(id, send) {
      send(
        { id, result: { turn: { id: 'a' } } },
        inboxStart,
        inboxCall,
        inboxDone,
        message(),
        end(),
      );
    },
  });
  first.input.inbox = async () => {
    const second = fake({ identity: { userId: 'second', workspaceRouting } });
    assert.equal((await second.client.checkCodex()).ready, true);
    return '인계 본문';
  };
  await assert.rejects(first.client.runCodex(first.input), { unknown: true });
  assert.doesNotMatch(JSON.stringify(first.calls), /인계 본문/);
});

test('조회 도중 취소하면 늦게 받은 인계 자료를 전달하지 않는다', async () => {
  const f = inboxSession(inboxStart, inboxCall, inboxDone);
  f.input.inbox = async () => {
    f.control.abort();
    return 'secret';
  };
  await assert.rejects(f.client.runCodex(f.input));
  assert.equal(JSON.stringify(f.calls).includes('secret'), false);
  assert.ok(!f.events.some((e) => e.kind === 'tool' && e.state === 'completed'));
});
