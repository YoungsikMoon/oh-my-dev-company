import assert from 'node:assert/strict';
import { ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createCodexClient } from '../apps/server/codex.ts';
import { codexCloser, CodexError, disabledFeatures } from '../apps/server/codex-process.ts';
import { loginAddress, maskedAccount } from '../apps/server/codexBrowser.ts';
import { createOffice } from '../apps/server/server.ts';
import type { AiConnection } from '../packages/contracts/ai.ts';

const callback = 'http://localhost:1455/auth/callback';
const address =
  'https://auth.openai.com/oauth/authorize?state=opaque&redirect_uri=' +
  encodeURIComponent(callback);
const home = 'C:\\isolated\\home';
const features = {
  ...Object.fromEntries(disabledFeatures.map((key) => [key, false])),
  skip_host_skill_discovery: true,
};
const config = {
  features,
  model_provider: 'openai',
  sandbox_mode: 'read-only',
  approval_policy: 'never',
  web_search: 'disabled',
};
const entry = {
  model: 'example',
  hidden: false,
  displayName: 'Model',
  defaultReasoningEffort: 'low',
  supportedReasoningEfforts: [{ reasoningEffort: 'low' }],
};
type Mode =
  | 'ok'
  | 'untrusted'
  | 'denied'
  | 'expired'
  | 'cancel'
  | 'isolation'
  | 'noModels'
  | 'noLogout'
  | 'browserError';
function fixture(mode: Mode, failClose = false) {
  const signal = new AbortController();
  const calls: string[] = [];
  const homes: boolean[] = [];
  let closes = 0,
    opens = 0;
  const client = createCodexClient(
    async (_, signIn = false) => {
      homes.push(signIn);
      const stdout = new PassThrough();
      const frame = (value: object) => stdout.write(JSON.stringify(value) + '\n');
      const completed = (loginId: string, success: boolean) =>
        frame({
          method: 'account/login/completed',
          params: { loginId, success, error: success ? null : 'opaque error' },
        });
      return {
        home,
        version: '0.179.0',
        cwd: 'C:\\isolated\\work',
        stdout,
        async close() {
          closes++;
          stdout.destroy();
          if (failClose) throw new CodexError('종료 확인 실패');
        },
        write(line: string) {
          const { id, method, params } = JSON.parse(line);
          calls.push(method);
          const result = (value: object) => frame({ id, result: value });
          switch (method) {
            case 'initialize':
              return result({ platformOs: 'windows', codexHome: home });
            case 'initialized':
              return;
            case 'config/read':
              return result({
                config: mode === 'isolation' ? { ...config, plugins: { other: {} } } : config,
                layers: [],
              });
            case 'account/login/start':
              assert.deepEqual(params, { type: 'chatgpt' });
              result({
                type: 'chatgpt',
                loginId: 'mine',
                authUrl: mode === 'untrusted' ? 'https://example.org/?state=opaque' : address,
              });
              completed('other', true);
              if (mode !== 'cancel') completed('mine', mode !== 'denied');
              return;
            case 'account/login/cancel':
              assert.deepEqual(params, { loginId: 'mine' });
              return result({ status: 'canceled' });
            case 'account/logout':
              frame({ method: 'account/updated', params: { authMode: null } });
              return result({});
            case 'account/read':
              return result({
                account:
                  (calls.includes('account/logout') && mode !== 'noLogout') || mode === 'expired'
                    ? null
                    : { type: 'chatgpt', email: 'private@example.org' },
              });
            case 'model/list':
              return result({ data: mode === 'noModels' ? [] : [entry], nextCursor: null });
            default:
              throw Error('Unexpected protocol method');
          }
        },
      };
    },
    async (url) => {
      opens++;
      assert.equal(url, address);
      if (mode === 'cancel') signal.abort();
      if (mode === 'browserError') throw new Error('opaque ' + url);
    },
  );
  return {
    change: (op: 'login' | 'logout' = 'login') => client.changeCodexAccount(op, signal.signal),
    calls,
    homes,
    counts: () => [opens, closes],
  };
}

test('인증 거부와 종료 확인 실패를 함께 알리고 종료 미확인 시 연결 성공으로 처리하지 않는다', async () => {
  await assert.rejects(
    fixture('denied', true).change(),
    /로그인을 완료하지 못했습니다.*종료 확인 실패/,
  );
  const f = fixture('ok', true);
  await assert.rejects(f.change(), /종료 확인 실패/);
  assert.deepEqual(f.homes, [true]);
});

test('프로세스 종료와 스트림 닫힘을 구분하고 늦게 종료돼도 한 번만 정리한다', async () => {
  for (const late of [false, true]) {
    const child = new ChildProcess();
    let calls = 0;
    const close = codexCloser(
      child,
      () => {
        calls++;
      },
      late ? 10 : 500,
    );
    const result = close();
    assert.equal(close(), result);
    if (late) await assert.rejects(result, /종료를 확인하지 못했습니다/);
    assert.equal(calls, 0);
    child.emit('exit', 0, null);
    if (!late) await result;
    await Promise.resolve();
    assert.equal(calls, 1);
    child.emit('close', 0, null);
    await Promise.resolve();
    assert.equal(calls, 1);
  }
});

test('출력 중인 실제 자식 프로세스를 종료하고 작업 공간을 정리한다', async () => {
  const child = spawn(
    process.execPath,
    ['-e', 'process.stdout.write("ready");setTimeout(()=>{},10000)'],
    {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    },
  );
  let cleaned = false;
  const close = codexCloser(child, () => {
    assert.ok(child.exitCode !== null || child.signalCode !== null);
    cleaned = true;
  });
  try {
    await once(child.stdout, 'data');
  } finally {
    await close();
  }
  assert.equal(cleaned, true);
});

test('ChatGPT 인증 완료 후 새 격리 세션에서 모델과 계정만 확인하고 식별 정보는 가린다', async () => {
  const f = fixture('ok');
  const value = await f.change();
  assert.equal(value.ready, true);
  assert.equal(value.accountLabel, 'p•••@e•••');
  assert.doesNotMatch(JSON.stringify(value), /private|opaque|example\.org|loginId|authUrl/);
  assert.deepEqual(f.homes, [true, false]);
  assert.deepEqual(f.counts(), [1, 2]);
  assert.deepEqual(f.calls, [
    'initialize',
    'initialized',
    'config/read',
    'account/login/start',
    'initialize',
    'initialized',
    'config/read',
    'account/read',
    'model/list',
  ]);
});
test('로그인 주소는 공식 HTTPS 및 로컬 콜백만 허용하며 서버·계정 원문을 반영하지 않는다', () => {
  assert.equal(loginAddress(address), address);
  const hosted = address.replace('auth.openai.com', 'chatgpt.com');
  assert.equal(loginAddress(hosted), hosted);
  for (const invalid of [
    null,
    address.replace('https:', 'http:'),
    address.replace('.com/', '.com.evil/'),
    address.replace('.com/', '.com@evil/'),
    address.replace('localhost', 'remote.com'),
    address.replace('callback', 'elsewhere'),
    address + '\n',
    address + '&redirect_uri=' + encodeURIComponent(callback),
    address + '\\x',
    address + 'a'.repeat(8192),
  ])
    assert.throws(() => loginAddress(invalid), /공식 로그인/);
  assert.equal(maskedAccount('untrusted'), undefined);
});
test('다른 로그인 성공은 무시하고 취소 시 요청 세션만 종료한다. 실패 후 모델 조회나 업무를 시작하지 않는다', async () => {
  for (const mode of ['cancel', 'untrusted', 'denied', 'isolation', 'browserError'] as const) {
    const f = fixture(mode);
    await assert.rejects(
      f.change(),
      (error: Error & { statusCode?: number }) =>
        error.statusCode === 422 && !/opaque|example.org|auth.openai.com/.test(error.message),
    );
    assert.deepEqual(f.counts(), [mode === 'untrusted' || mode === 'isolation' ? 0 : 1, 1]);
    assert.equal(f.calls.includes('model/list'), false);
    assert.equal(
      f.calls.includes('account/login/cancel'),
      ['cancel', 'untrusted', 'browserError'].includes(mode),
    );
  }
});
test('인증 뒤 세션이 만료되거나 사용 가능한 모델이 없으면 업무 준비 완료로 처리하지 않는다', async () => {
  for (const mode of ['expired', 'noModels'] as const) {
    const result = await fixture(mode).change();
    assert.equal(result.ready, false);
    assert.equal(result.login, mode === 'expired' ? 'unknown' : 'chatgpt');
    assert.deepEqual(result.models, []);
  }
});
test('로그아웃은 전용 계정이 비어 있는지 재확인하고 브라우저와 모델은 열지 않는다', async () => {
  const f = fixture('ok');
  assert.equal((await f.change('logout')).ready, false);
  assert.deepEqual(f.counts(), [0, 1]);
  assert.deepEqual(f.calls.slice(3), ['account/logout', 'account/read']);
  await assert.rejects(fixture('noLogout').change('logout'), /로그아웃을 확인하지/);
});

test('계정 API는 전역에서만 명시적으로 실행하고 중복, 버전 충돌 및 외부 입력을 검사한다', async (t) => {
  function gate() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { resolve, promise };
  }
  const entered = gate();
  const finish = gate();
  const calls: string[] = [];
  const { app } = createOffice({
    database: ':memory:',
    interval: 0,
    providers: {
      scan() {
        throw Error('unexpected');
      },
      async connect() {
        throw Error('unexpected');
      },
      async account(action) {
        calls.push(action);
        entered.resolve();
        await finish.promise;
        const value: AiConnection = {
          login: action === 'login' ? 'chatgpt' : 'unknown',
          ready: false,
          version: 'example',
          checkedAt: '2026-01-01',
          models: [],
          message: 'test',
        };
        return value;
      },
    },
  });
  t.after(async () => {
    finish.resolve();
    await app.close();
  });
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const api = origin + '/api/v1';
  const headers = { 'X-Office-Client': 'board', origin };
  const session = await fetch(api + '/session', { headers });
  const cookie = session.headers.get('set-cookie')!.split(';')[0];
  const post = async (path: string, body: object, status: number, key = crypto.randomUUID()) => {
    const res = await fetch(api + path, {
      method: 'POST',
      headers: { ...headers, cookie, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, status, path);
    return res.json();
  };
  await post('/ai/login', { version: 0 }, 409);
  await post('/ai/login', { version: 1, url: address }, 422);
  await post('/projects/p/ai/login', { version: 1 }, 404);
  assert.deepEqual(calls, []);
  const key = crypto.randomUUID();
  const first = post('/ai/login', { version: 1 }, 200, key);
  await entered.promise;
  for (const action of ['connect', 'login', 'logout', 'discover'])
    await post('/ai/' + action, { version: 1 }, 409);
  finish.resolve();
  const saved = await first;
  assert.equal(saved.version, 2);
  assert.deepEqual(await post('/ai/login', { version: 1 }, 200, key), saved);
  const end = await post('/ai/logout', { version: 2 }, 200);
  assert.equal(end.version, 3);
  assert.deepEqual(saved.system, end.system);
  assert.deepEqual(calls, ['login', 'logout']);
});
