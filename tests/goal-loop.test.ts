import assert from 'node:assert/strict';
import test from 'node:test';
import { changedPlan, automaticGoal, verifiedScope } from '../apps/server/goalLoop.ts';
import { compareTiming, measureGoalTimings } from '../apps/server/developmentChecks.ts';
import type { GoalReview } from '../packages/contracts/goal.ts';
import type { RunSettings } from '../packages/contracts/index.ts';

const review = (missing: number[]): GoalReview => ({
  id: 'goal',
  next: '',
  checks: [1, 2, 3].map((i) => ({
    verdict: missing.includes(i) ? 'missing' : 'verified',
    reason: '검증 근거',
  })),
});

test('기준 미달 개수만 줄고 기존 통과 기준이 깨지면 중단하고 재검증을 생략하지 않는다', () => {
  const loop = automaticGoal(
    {
      members: [],
      workflow: 'general',
      boardId: 'b',
      boardName: 'b',
      criteria: '',
      restrictions: '',
      collaboration: '',
      live: { version: 1, stamp: 's', turns: 12, auto: true },
      goal: {
        id: 'goal',
        count: 3,
        objective: '할인',
        criteria: ['금액', '수량', '결제'],
        remaining: 3,
        automatic: true,
      },
    } satisfies RunSettings,
    { record() {}, reserve() {} },
    () => ({ calls: 4 }),
  )!;
  assert.equal(loop.decide(0, review([1, 2, 3]), false).outcome, 'missing');
  assert.equal(loop.decide(1, review([1, 2]), false).outcome, 'missing');
  assert.equal(loop.decide(2, review([3]), false).outcome, 'decision');
  assert.equal(loop.decide(3, review([]), false).outcome, 'decision');
  assert.equal(loop.decide(3, review([]), true).outcome, 'verified');
});

test('재계획은 동일 지시 반복과 권한 밖 수정 및 기존 담당 범위 조합을 차단한다', () => {
  const jobs = [
    { role: 'dev' as const, files: ['a.ts'], task: '세금 계산 수정', after: [] },
    { role: 'front' as const, files: ['b.ts'], task: '화면 반영', after: [] },
  ];
  const plan = {
    role: 'front',
    files: ['b.ts'],
    cause: '표시 형식 오류',
    change: '표시 단계에서 숫자로 변환',
    verification: '실제 단위 표시 확인',
  };
  const args = { jobs, changes: ['호출 위치 수정'] };
  assert.equal(changedPlan(plan, args)?.assignment.role, 'front');
  for (const invalid of [
    { role: 'qa' },
    { files: ['a.ts', 'b.ts'] },
    { cause: '' },
    { change: '호출위치 수정!' },
    { change: '세금 계산 수정' },
    { change: plan.cause },
  ]) {
    assert.equal(changedPlan({ ...plan, ...invalid }, args), undefined);
  }
});

test('외부 CI와 성능, 실제 테스트를 코드 한 줄로 통과시킬 수 없다', () => {
  const result = review([]);
  verifiedScope(result, ['GitHub Actions 성공', '브라우저 속도 45% 개선', '회귀 테스트 통과']);
  assert.deepEqual(
    result.checks.map((c) => c.verdict),
    ['unknown', 'unknown', 'unknown'],
  );
});

test('같은 입력에서 충분하고 일관된 표본만 목표 달성 또는 미달로 판정한다', () => {
  const samples = Array(9).fill(12);
  const paired = (after: number[]) => compareTiming(samples, after, 30);
  assert.equal(paired(Array(9).fill(6)).verdict, 'verified');
  assert.equal(paired(Array(9).fill(11)).verdict, 'missing');
  assert.equal(paired([6, 6]).verdict, 'unknown');
  assert.equal(paired([5, 5, 5, 5, 5, 10, 12, 11, 10]).verdict, 'unknown');
  assert.equal(paired(Array(9).fill(0)).verdict, 'unknown');
});

test('대표가 고정한 함수와 인수만 변경 전후에 격리 실행하고 반환값이 다르면 성능을 인정하지 않는다', async () => {
  const base = [
    {
      path: 'math.ts',
      text: 'export function sum(n:number){let s=0;for(let i=1;i<=n;i++)s+=i;return s;}',
    },
  ];
  const fast = [{ path: 'math.ts', text: 'export function sum(n:number){return n*(n+1)/2;}' }];
  const bad = [{ path: 'math.ts', text: 'export function sum(n:number){return n;}' }];
  const workload = 'math.ts sum(10000) 실행 시간 30% 단축';
  const measurements = await measureGoalTimings(base, fast, [
    workload,
    '미등록 파일',
    'math.ts sum(eval(1)) 실행 시간 30% 단축',
    '서버 응답 30% 개선',
  ]);
  assert.equal(measurements.size, 1);
  assert.ok(measurements.has(workload));
  const failed = await measureGoalTimings(base, bad, [workload]);
  assert.equal(failed.get(workload)?.verdict, 'unknown');
  assert.match(failed.get(workload)!.reason, /출력|반환/);
});

test('측정되지 않은 속도와 테스트 개수·범위, 외부 빌드는 코드 검토와 구분한다', () => {
  const fake = {
    passed: true,
    checks: ['통과 · 격리 테스트 1개 통과 1건'],
    tests: [],
    timings: new Map(),
  } as unknown as import('../apps/server/development.ts').Development;
  for (const criteria of [
    ['tests pass on GitHub', 'build succeeds', '응답 1초 이하'],
    ['처리량 2배', '테스트 100개 통과', 'all tests pass'],
    ['p95 < 200ms', 'CI가 성공했다', 'npm run build'],
  ]) {
    const result = review([]);
    verifiedScope(result, criteria, fake);
    assert.deepEqual(
      result.checks.map((c) => c.verdict),
      ['unknown', 'unknown', 'unknown'],
    );
  }
});
