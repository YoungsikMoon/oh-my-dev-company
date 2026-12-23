import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { downloads, updateQuery, updateStatus } from '../apps/web/src/updateCheck.ts';

test('로컬 앱 연결과 인터넷 상태를 구분하고 이전 검사 결과보다 연결 실패를 먼저 안내한다', () => {
  const previous = { data: { status: 'current' as const }, isFetching: false, isError: false };
  assert.match(updateStatus(true, true, previous), /최신 버전을 사용/);
  assert.match(updateStatus(false, true, previous), /앱과 연결/);
  assert.match(updateStatus(true, false, previous), /오프라인/);
  assert.match(updateStatus(true, true, { ...previous, isError: true }), /확인하지 못했/);
  assert.match(
    updateStatus(true, true, {
      ...previous,
      data: { status: 'available', latestVersion: '0.4.1' },
    }),
    /새 버전 v0\.4\.1/,
  );
});

test('인터넷 연결 시 한 번 확인하고 끊겼다가 복구되면 다시 확인한다', async () => {
  const client = new QueryClient();
  let requests = 0;
  const options = (connected: boolean) =>
    updateQuery('codex', connected, async () => {
      requests++;
      return { status: 'current' };
    });
  const observer = new QueryObserver(client, options(false));
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.equal(requests, 0);
    observer.setOptions(options(true));
    await observer.refetch({ cancelRefetch: false });
    assert.equal(requests, 1);
    observer.setOptions(options(true));
    assert.equal(requests, 1);
    observer.setOptions(options(false));
    observer.setOptions(options(true));
    await observer.refetch({ cancelRefetch: false });
    assert.equal(requests, 2);
    assert.deepEqual(observer.getCurrentResult().data, { status: 'current' });
  } finally {
    unsubscribe();
    client.clear();
  }
});

test('데모와 미지원 서버에서 자동으로 확인하지 않고 다운로드 링크를 응답으로 교체하지 않는다', async () => {
  let requests = 0;
  const check = updateQuery('demo', true, async () => {
    requests++;
    return { status: 'available', latestVersion: '0.4.0-alpha.10', url: 'https://example.org' };
  });
  const client = new QueryClient();
  const observer = new QueryObserver(client, check);
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.equal(requests, 0);
    assert.equal(updateQuery('unsupported', true, async () => ({})).enabled, false);
    await client.invalidateQueries();
    assert.equal(requests, 0);
    const manual = await observer.refetch();
    assert.equal(requests, 1);
    assert.deepEqual(manual.data, { status: 'available', latestVersion: '0.4.0-alpha.10' });
    assert.equal(downloads, 'https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest');
  } finally {
    unsubscribe();
    client.clear();
  }
});

test('확인 실패 시 자동 재시도가 없고 잘못된 응답을 최신판으로 표시하지 않는다', async () => {
  const controller = new AbortController();
  const options = updateQuery('codex', true, async () => null);
  assert.equal(options.retry, false);
  assert.equal(options.refetchOnWindowFocus, false);
  for (const value of [
    null,
    {},
    { status: 'unavailable' },
    { status: 'available' },
    { status: 'available', latestVersion: 'https://example.org' },
  ]) {
    assert.deepEqual(
      await updateQuery('codex', true, async () => value).queryFn({ signal: controller.signal }),
      { status: 'unavailable' },
    );
  }
});
