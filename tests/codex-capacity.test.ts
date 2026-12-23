import test from 'node:test';
import assert from 'node:assert/strict';
import { CodexQuota, codexCapacity } from '../apps/server/codexCapacity.ts';

const owner = { userId: 'first', workspaceRouting: { chatgptAccountId: 'workspace-a' } };
const rate = (usedPercent: number, resetsAt?: number) => ({ usedPercent, resetsAt });
const limits = (usedPercent: number) => ({ rateLimits: { primary: rate(usedPercent) } });

test('기본 Codex 버킷만 읽고, 일부 갱신은 나머지 한도와 더 빠른 초기화 시각을 보존한다', (t) => {
  const now = 1_800_000_000;
  t.mock.timers.enable({ apis: ['Date'], now: now * 1000 });
  const quota = new CodexQuota();
  quota.read(owner, {
    ...limits(100),
    rateLimitsByLimitId: {
      codex: { primary: rate(90, now + 15), secondary: rate(50) },
      review: { primary: rate(100) },
    },
  });
  assert.equal(codexCapacity(), 1);
  quota.updated({ rateLimits: { limitId: 'review', primary: rate(100) } });
  quota.updated({ rateLimits: { primary: null, secondary: rate(100, now + 2) } });
  assert.equal(codexCapacity(), 0);
  assert.equal(quota.exhausted, true);
  t.mock.timers.tick(2000);
  assert.equal(codexCapacity(), 1);
  t.mock.timers.tick(13000);
  assert.equal(codexCapacity(), undefined);
  quota.updated(limits(95));
  assert.equal(codexCapacity(), 1);
  t.mock.timers.tick(60001);
  assert.equal(codexCapacity(), undefined);
});

test('기본 사용 거절은 백분율·크레딧·초기화 시각으로 해제하지 않는다', (t) => {
  const now = 1_900_000_000;
  t.mock.timers.enable({ apis: ['Date'], now: now * 1000 });
  const quota = new CodexQuota();
  quota.read(owner, {
    ordinaryUsageAllowed: false,
    rateLimits: { primary: rate(100, now + 1), credits: { unlimited: true } },
  });
  quota.updated(limits(30));
  t.mock.timers.tick(1001);
  assert.equal(codexCapacity(), 0);
  const pending = new CodexQuota();
  pending.read(owner, { ordinaryUsageAllowed: null });
  assert.equal(pending.exhausted, true);
  const recovered = new CodexQuota();
  recovered.read(owner, { ordinaryUsageAllowed: true, ...limits(20) });
  assert.equal(codexCapacity(), undefined);
  recovered.updated({ rateLimits: { spendControlReached: true } });
  assert.equal(codexCapacity(), 0);
  recovered.updated({ rateLimits: { spendControlReached: null } });
  assert.equal(codexCapacity(), 0);
  recovered.updated({
    rateLimits: {
      spendControlReached: false,
      individualLimit: { limit: 'unlimited', remainingPercent: 0 },
    },
  });
  assert.equal(codexCapacity(), undefined);
});

test('병렬 실행 중 한 세션에서 소진을 확인하면 같은 계정의 다음 턴도 중단한다', () => {
  const first = new CodexQuota();
  first.read(owner, limits(30));
  const second = new CodexQuota();
  second.read(owner, limits(30));
  first.updated(limits(100));
  assert.equal(second.exhausted, true);
  assert.equal(codexCapacity(), 0);
  first.updated(limits(30));
  assert.equal(codexCapacity(), 0);
  second.updated(limits(30));
  assert.equal(codexCapacity(), undefined);
});

test('다른 사용자와 워크스페이스, 과거 세션의 늦은 갱신과 로그아웃은 현재 신호에 섞이지 않는다', () => {
  const old = new CodexQuota();
  old.read(owner, limits(100));
  const next = new CodexQuota();
  next.read({ ...owner, userId: 'second' }, limits(91));
  assert.equal(old.changed, true);
  old.updated(limits(100));
  old.invalidate();
  assert.equal(codexCapacity(), 1);
  const workspace = new CodexQuota();
  workspace.read({ userId: 'second' }, { accountId: 'workspace-b' });
  assert.equal(codexCapacity(), undefined);
  workspace.updated(limits(99));
  assert.equal(codexCapacity(), 1);
  assert.equal(JSON.stringify(workspace), '{}');
  workspace.invalidate();
  workspace.updated(limits(100));
  assert.equal(codexCapacity(), undefined);
  const mismatch = new CodexQuota();
  assert.equal(mismatch.read(owner, { accountId: 'workspace-b', ...limits(100) }), false);
  assert.equal(codexCapacity(), undefined);
});

test('정보 없음·오래된 초기화·잘못된 비율은 소진으로 판정하지 않는다', () => {
  const quota = new CodexQuota();
  quota.read({}, null);
  for (const value of [
    null,
    {},
    limits(-1),
    limits(101),
    limits(NaN),
    { rateLimits: { primary: rate(100, 50) } },
    { rateLimits: { primary: { usedPercent: '100' } } },
  ]) {
    quota.updated(value);
    assert.equal(codexCapacity(), undefined);
  }
  quota.updated({
    rateLimits: {
      individualLimit: {
        limit: '10',
        remainingPercent: 7,
        resetsAt: Math.floor(Date.now() / 1000) + 10,
      },
    },
  });
  assert.equal(codexCapacity(), 1);
  new CodexQuota().read({}, null);
  assert.equal(codexCapacity(), undefined);
});
