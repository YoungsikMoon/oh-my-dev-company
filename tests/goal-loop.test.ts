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

test('담당자를 교체해도 선택한 실행자의 파일과 채널만 유지하고 임의 직무·파일 추가를 거부한다', () => {
  const jobs = ['dev', 'dev2'].map((worker) => ({
    role: 'dev' as const,
    worker,
    files: [worker + '.ts'],
    after: [],
    task: worker + ' 처리',
    route: { boardId: worker, boardName: worker, domainId: 'd', domainName: 'test' },
  }));
  const original = {
    worker: 'dev2',
    role: 'front',
    files: ['dev2.ts'],
    cause: '표시 형식 오류',
    change: '문자열 예외 처리',
    verification: '오류 입력 확인',
  };
  const args = { jobs, changes: [], substitutes: ['front' as const, 'security' as const] };
  const result = changedPlan(original, args)!;
  assert.equal(result.owner, 'dev2');
  assert.equal(result.assignment.role, 'front');
  assert.equal(result.assignment.route?.boardId, 'dev2');
  assert.equal(result.assignment.worker, undefined);
  for (const invalid of [
    { worker: 'dev3' },
    { role: 'qa' },
    { role: 'security' },
    { worker: 'front' },
    { files: ['dev.ts'] },
    { files: ['dev2.ts', 'dev.ts'] },
  ])
    assert.equal(changedPlan({ ...original, ...invalid }, args), undefined);
  assert.equal(changedPlan(original, { jobs, changes: [] }), undefined);
});

test('외부 CI와 성능, 실제 테스트를 코드 한 줄로 통과시킬 수 없다', () => {
  const result = review([]);
  verifiedScope(result, ['GitHub Actions 성공', '브라우저 속도 45% 개선', '회귀 테스트 통과']);
  assert.deepEqual(
    result.checks.map((c) => c.verdict),
    ['unknown', 'unknown', 'unknown'],
  );
});

test('목표 판정은 언어별 현재 후보의 검사 기록을 요구하며 테스트 이름과 기존 검사만으로 통과하지 않는다', () => {
  const pytest = '통과 · 실제 pytest · 통과 1건 · 패키지 backend';
  const cargo = '통과 · 실제 Cargo test · 통과 2건 · 패키지 native';
  const node = '통과 · 격리 테스트 1개 통과 1건';
  const verify = (checks: string[], criteria: string[], passed = true) => {
    const result = review([]);
    verifiedScope(result, criteria, {
      passed,
      checks: [pytest, ...checks],
      tests: [{}],
      timings: new Map(),
    } as unknown as import('../apps/server/development.ts').Development);
    return result.checks.map((c) => c.verdict);
  };
  const targets = ['pytest 통과', 'Rust 테스트 통과', 'cargo test succeeds'];
  const unknown = ['unknown', 'unknown', 'unknown'];
  assert.deepEqual(verify([node], targets), unknown);
  assert.deepEqual(verify([], ['TypeScript 검사 통과', 'npm test 통과', 'tsc 실행']), unknown);
  assert.deepEqual(
    verify(
      [pytest],
      ['JavaScript 회귀 테스트 통과', 'Python 타입 검사 통과', '프런트엔드 테스트 통과'],
    ),
    unknown,
  );
  assert.deepEqual(
    verify([pytest], ['테스트 전부 통과', '테스트 모두 성공', 'full tests pass']),
    unknown,
  );
  assert.deepEqual(
    verify([pytest, cargo], ['npm test 통과', 'cargo check 성공', 'mypy 성공']),
    unknown,
  );
  assert.deepEqual(verify([pytest.replace('pytest', 'pytest (기존 테스트)')], targets), unknown);
  assert.deepEqual(verify([pytest], targets), ['verified', 'unknown', 'unknown']);
  assert.deepEqual(verify([cargo], targets), ['unknown', 'verified', 'verified']);
  assert.deepEqual(verify([pytest, cargo], targets, false), unknown);
  assert.deepEqual(
    verify([pytest, cargo], ['파이썬 테스트 성공', '회귀 테스트 통과', 'run cargo test']),
    ['verified', 'verified', 'verified'],
  );
  assert.deepEqual(
    verify([cargo], ['Python tests pass', 'Vitest 통과', 'pytest 및 cargo test 통과']),
    unknown,
  );
});

test('브라우저 QA는 현재 작업본에서 실행한 근거가 필요하며 외부·전체 범위를 대체하지 않는다', () => {
  const assess = (browserVerified: boolean, first = '브라우저 QA 통과') => {
    const result = review([]);
    verifiedScope(
      result,
      [first, '브라우저 QA 및 GitHub Actions 성공', '브라우저 QA 및 전체 테스트 통과'],
      {
        passed: true,
        browserVerified,
        checks: ['통과 · 브라우저 QA'],
        tests: [{}],
        timings: new Map(),
      } as unknown as import('../apps/server/development.ts').Development,
    );
    return result.checks.map((c) => c.verdict);
  };
  assert.deepEqual(assess(false), ['unknown', 'unknown', 'unknown']);
  assert.deepEqual(assess(true), ['verified', 'unknown', 'unknown']);
  assert.equal(assess(true, '(@browser-v1) 로그인 성공')[0], 'unknown');
  assert.equal(assess(true, '브라우저 QA에서 모든 API 동작 성공')[0], 'unknown');
});

test('SQL 파일 검사·다른 테스트·합성 브라우저 통과로 실제 DB 변경과 외부 인증을 입증하지 않는다', () => {
  const candidate = {
    passed: true,
    browserVerified: true,
    integrationVerified: true,
    tests: [{}],
    timings: new Map(),
    checks: [
      '통과 · 마이그레이션 구문',
      '통과 · 실제 pytest · 통과 1건 · 패키지 api',
      '미검증 · SQL은 텍스트 조건만 확인했으며 DB에 실행하지 않았습니다.',
      '통과 · 브라우저 QA',
    ],
  } as unknown as import('../apps/server/development.ts').Development;
  for (const claim of [
    'SQL 마이그레이션 실제 실행 성공',
    'DB 마이그레이션 실환경 적용 성공',
    'SQL 파일을 테스트 DB에서 실행 성공',
    '마이그레이션 파일 작성 후 실제 DB에 반영',
    'Execute the SQL migration on SQLite',
    'Database migration applied successfully',
    '실제 브라우저에서 로그인 성공',
    'Chrome·Edge 화면 동작 확인',
    '외부 계정으로 로그인 성공',
    '실제 서버 인증 완료',
    'Log in to a real account in Chrome',
    '(@contract-v1) 외부 서비스 로그인 성공',
    '실계정 인증 성공',
    '브라우저에서 페이지 접속 확인',
    'SQL 실행 코드 정적 검토 후 DB에 적용 완료',
  ]) {
    for (const dev of [undefined, candidate]) {
      const result = review([]);
      verifiedScope(result, [claim], dev);
      assert.equal(result.checks[0].verdict, 'unknown', claim);
    }
  }
});

test('파일 작성·정적 검토와 화면 동작의 실제 확인을 구별한다', () => {
  for (const criterion of [
    'SQL 마이그레이션 파일 작성',
    'DB 마이그레이션 적용 순서 문서화',
    'SQL 실행 코드 정적 검토',
    'DB에 적용하지 않고 쿼리 작성',
    '브라우저에서 로그인 성공 문구 변경',
    'Chrome 로그인 처리 코드 확인',
    '외부 계정 인증 오류 처리 추가',
    '실제 로그인 없이 모의 화면 구현',
    '브라우저 호환성 정적 확인',
    '브라우저 로그인 성공 문구',
    '외부 로그인 성공 처리 로직 변경',
    'SQL 실행 계획 분석',
    'DB 적용 전 정적 검토',
    'Do not run SQL. Write the migration file.',
  ]) {
    const result = review([]);
    verifiedScope(result, [criterion]);
    assert.equal(result.checks[0].verdict, 'verified', criterion);
  }
});

test('연결 기준은 후보가 보낸 문구로 통과하지 않고 실제 연결 검사 외의 요건도 유지한다', () => {
  const criteria = [
    '(@contract-v1) 연결 동작 확인',
    '(@contract-v1) Vitest 통과',
    '(@contract-v1) GitHub Actions 성공',
  ];
  const verify = (integrationVerified: boolean, actual = false) => {
    const result = review([]);
    verifiedScope(result, criteria, {
      integrationVerified,
      passed: true,
      checks: [
        '통과 · (@contract-v1)',
        ...(actual ? ['통과 · 실제 Vitest · 선택 파일 1개 · 통과 1건'] : []),
      ],
      tests: [{}],
      timings: new Map(),
    } as unknown as import('../apps/server/development.ts').Development);
    return result.checks;
  };
  const absent = verify(false, true);
  assert.ok(
    absent.every((c) => c.verdict === 'unknown' && c.reason.includes('연결 검사 근거 없음')),
  );
  assert.deepEqual(
    verify(true).map((c) => c.verdict),
    ['verified', 'unknown', 'unknown'],
  );
  assert.deepEqual(
    verify(true, true).map((c) => c.verdict),
    ['verified', 'verified', 'unknown'],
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
