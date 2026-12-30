import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { execute, restorePending, storedPending, type Pending } from '../apps/web/src/api.ts';
import { setPreferences } from '../apps/web/src/i18n.ts';

function session(t: TestContext, original: Pending) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map([['office.pending.v1', JSON.stringify(original)]]);
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
  return values;
}

for (const path of ['/posts', '/posts/post/follow-ups']) {
  test(
    path + ' 이전 모의 요청은 일반 업무를 막지 않고 테스트 모드에서만 다시 확인한다',
    async (t) => {
      const mock = { path, key: 'old', body: { mode: 'analysis', instruction: '이전 요청' } };
      const values = session(t, mock);
      const sent: unknown[] = [];
      t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
        sent.push([
          url,
          new Headers(init.headers).get('Idempotency-Key'),
          JSON.parse(String(init.body)),
        ]);
        if (sent.length === 1) throw new Error('응답 유실');
        return Response.json({ postId: 'new' });
      });
      assert.deepEqual(restorePending('unsupported'), mock);
      assert.equal(restorePending('codex'), null);
      assert.equal(restorePending('codex'), null);
      assert.equal(storedPending(), null);
      assert.deepEqual(sent, []);

      const live = {
        path: '/posts',
        key: 'new',
        body: { live: { version: 1, turns: 3 }, instruction: '새 지시' },
      };
      await assert.rejects(execute(live), /응답 유실/);
      const saved = { ...live, language: { display: 'ko', ai: 'display' } };
      assert.deepEqual(restorePending('codex'), saved);
      assert.deepEqual(restorePending('demo'), saved);
      await execute(restorePending('codex')!);
      assert.equal(restorePending('codex'), null);
      const retry = restorePending('demo');
      assert.deepEqual(retry, mock);
      assert.equal(sent.length, 2);
      await execute(retry);
      assert.deepEqual(sent, [
        ['/api/v1/posts', 'new', live.body],
        ['/api/v1/posts', 'new', live.body],
        ['/api/v1' + path, 'old', mock.body],
      ]);
      assert.equal(values.size, 0);
    },
  );
}

test('모의 요청 보관 중 저장에 실패해도 기존 요청의 본문과 키를 지우지 않는다', (t) => {
  const original = { path: '/posts', key: 'old', body: { instruction: '이전 모의 업무' } };
  session(t, original);
  t.mock.method(sessionStorage, 'setItem', () => {
    throw new Error('저장 공간 부족');
  });
  assert.throws(() => restorePending('codex'), /저장 공간 부족/);
  assert.deepEqual(storedPending(), original);
});

test('응답 유실 후 언어를 바꿔도 재전송은 원래 업무 언어로 처리한다', async (t) => {
  session(t, { path: '/posts', key: 'old', body: {} });
  const headers: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const h = new Headers(init.headers);
    headers.push([h.get('X-OMDC-Language')!, h.get('X-OMDC-AI-Language')!]);
    if (headers.length === 1) throw Error('응답 유실');
    return Response.json({ postId: 'example' });
  });
  t.after(() => {
    setPreferences({ display: 'ko', ai: 'display' });
  });
  setPreferences({ display: 'en', ai: 'ko' });
  const command = { path: '/posts', key: 'key', body: { instruction: 'test' } };
  await assert.rejects(execute(command), /응답 유실/);
  setPreferences({ display: 'ko', ai: 'en' });
  await execute(storedPending()!);
  await execute({ ...command, key: 'next' });
  assert.deepEqual(headers, [
    ['en', 'ko'],
    ['en', 'ko'],
    ['ko', 'en'],
  ]);
});

test('실제 실행·원본 반영·댓글·설정의 미확인 요청은 환경 전환으로 해제되지 않는다', (t) => {
  const values = session(t, { path: '/posts', key: 'init', body: {} });
  for (const path of [
    '/posts',
    '/posts/task/follow-ups',
    '/runs/id/apply',
    '/posts/task/comments',
    '/projects',
  ]) {
    const pending = {
      path,
      key: 'existing',
      body:
        path === '/posts' || path.endsWith('/follow-ups') ? { live: { version: 1, turns: 3 } } : {},
    };
    values.set('office.pending.v1', JSON.stringify(pending));
    for (const execution of ['unsupported', 'demo', 'codex'] as const) {
      assert.deepEqual(restorePending(execution), pending);
      assert.deepEqual(storedPending(), pending);
    }
  }
});
