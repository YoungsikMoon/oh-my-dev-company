import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import test from 'node:test';
import type { Role } from '../packages/contracts/index.ts';
import {
  FileAssignmentError,
  runPlan,
  validatePlan,
  type Assignment,
} from '../apps/server/teamPlan.ts';

const roles: Role[] = ['pm', 'pl', 'front', 'dev', 'design', 'security', 'ops', 'skills'];
const job = (role: Role, after: Role[] = [], files: string[] = []): Assignment => ({
  role,
  task: role + ' 담당 범위 점검',
  after,
  files,
});

function barrier() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

test('예산에 기술이사와 QA를 남기고 독립 직무 8명이 누구의 완료도 기다리지 않고 진입한다', async () => {
  const jobs = roles.map((r) => job(r));
  assert.throws(() => validatePlan(jobs, 'dev', roles, 9, []), { statusCode: 422 });
  const plan = validatePlan(jobs, 'dev', roles, 10, []);
  const gate = barrier();
  const started: Role[] = [];
  const work = runPlan(plan, async ({ role }, inputs) => {
    assert.equal(inputs.size, 0);
    started.push(role);
    await gate.wait;
    return role + ' 완료';
  });
  await flush();
  const beforeRelease = [...started];
  gate.release();
  const results = await work;
  assert.deepEqual(beforeRelease.sort(), [...roles].sort());
  assert.deepEqual(results, new Map(roles.map((r) => [r, r + ' 완료'])));
});

test('동일 직무 세 명은 독립 실행하고 수정 중인 계약의 소비자만 결과를 기다린다', async () => {
  const files = ['order.ts', 'billing.ts', 'user.ts', 'view.ts'];
  const tasks = files.map((file, index) => ({
    ...job(index === 3 ? 'front' : 'dev', [], [file]),
    worker: ['dev', 'dev2', 'dev3', 'front'][index],
    task: file + ' 작업',
    readFiles: index === 3 ? [files[1]] : [],
  }));
  const plan = validatePlan(tasks.toReversed(), 'dev', ['dev', 'front'], 6, files, []);
  const gate = barrier();
  const started: string[] = [];
  const work = runPlan<string>(plan, async ({ role, worker }, inputs) => {
    const id = worker ?? role;
    started.push(id);
    if (id === 'dev2') await gate.wait;
    if (role === 'front') assert.deepEqual([...inputs], [['dev2', 'billing']]);
    else assert.equal(inputs.size, 0);
    return id === 'dev2' ? 'billing' : id;
  });
  await flush();
  const active = [...started].sort();
  gate.release();
  const results = await work;
  assert.deepEqual(active, ['dev', 'dev2', 'dev3']);
  assert.equal(results.size, 4);
  assert.equal(results.get('front'), 'front');
  const invalid = (patch: Partial<Assignment>) => () =>
    validatePlan([tasks[0], { ...tasks[1], ...patch }], 'dev', ['dev'], 4, files, []);
  for (const worker of ['dev', 'dev1', 'front', 'dev3', '', 'qa', 'dev02'])
    assert.throws(invalid({ worker }), { statusCode: 422 });
  assert.throws(invalid({ after: ['dev2'] }), /순환/);
  assert.throws(invalid({ after: ['dev3'] }), /누락/);
  assert.throws(invalid({ files: [files[0]] }), FileAssignmentError);
  assert.throws(
    () =>
      validatePlan(
        [
          { ...tasks[0], readFiles: [files[1]] },
          { ...tasks[1], readFiles: [files[0]] },
        ],
        'dev',
        ['dev'],
        4,
        files,
        [],
      ),
    (error: unknown) => error instanceof FileAssignmentError && /순환/.test(error.message),
  );
  assert.throws(() => validatePlan(tasks, 'dev', ['dev', 'front'], 5, files, []), /예산/);
});

test('선행 작업을 거꾸로 제출해도 공통 조상은 한 번만 전달하고 무관한 지연은 기다리지 않는다', async () => {
  const plan = validatePlan(
    [
      job('dev', ['pm', 'pl']),
      job('ops'),
      job('pl', ['design']),
      job('pm', ['design']),
      job('design'),
    ],
    'dev',
    roles,
    7,
    [],
  );
  const gate = barrier();
  const delivered = new Map<Role, Map<string, string>>();
  const work = runPlan<string>(plan, async ({ role }, inputs) => {
    if (role === 'ops') await gate.wait;
    delivered.set(role, inputs);
    return role + ' 산출물';
  });
  await flush();
  const beforeRelease = delivered.get('dev');
  gate.release();
  await work;
  assert.deepEqual(
    beforeRelease,
    new Map([
      ['design', 'design 산출물'],
      ['pm', 'pm 산출물'],
      ['pl', 'pl 산출물'],
    ]),
  );
  assert.deepEqual(delivered.get('ops'), new Map());
});

test('순환·자기 참조·누락된 선행자·비활성 직무와 중복 배정을 실행 전에 거부한다', () => {
  const invalid = [
    [job('dev', ['pm']), job('pm', ['front']), job('front', ['dev'])],
    [job('dev', ['dev']), job('pm')],
    [job('dev', ['pl']), job('pm')],
    [job('dev', ['pm', 'pm']), job('pm'), job('pl')],
    [job('dev'), job('qa')],
    [job('dev'), job('dev')],
    [job('dev'), { ...job('pm'), task: ' DEV 담당범위   점검' }],
    [job('pm')],
  ];
  for (const jobs of invalid)
    assert.throws(() => validatePlan(jobs, 'dev', roles, 10, []), { statusCode: 422 });
  assert.throws(() => validatePlan([job('dev'), job('ops')], 'dev', ['dev', 'pm'], 4, []), {
    statusCode: 422,
  });
});

test('주 담당자·수정 권한·허용 폴더·신규 파일 한도와 파일별 단독 소유를 함께 검증한다', () => {
  const paths = ['src/App.ts', 'src/업무.ts'];
  const plan = (a: string[], b: string[], second: Role = 'front') =>
    validatePlan([job('dev', [], a), job(second, [], b)], 'dev', roles, 4, paths, ['src']);
  const extra = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'];
  assert.deepEqual(
    plan([paths[0]], [paths[1], ...extra]).flatMap((j) => j.files),
    [...paths, ...extra],
  );
  for (const duplicate of [paths[0], 'src/app.ts', paths[1].normalize('NFD')])
    assert.throws(() => plan(paths, [duplicate]), { statusCode: 422 });
  assert.throws(() => plan([paths[0]], ['src/e.ts', ...extra]), { statusCode: 422 });
  assert.throws(() => plan(['src/../outside.ts'], []), { statusCode: 422 });
  assert.throws(() => plan([], [paths[0]]), { statusCode: 422 });
  assert.throws(() => plan([paths[0]], [paths[1]], 'security'), { statusCode: 422 });
  assert.throws(() => validatePlan([job('dev', [], paths)], 'dev', roles, 3, paths), {
    statusCode: 422,
  });
});

test('새 파일을 허용해도 한 담당자가 기존 경로의 표기만 바꾸면 실행 전 재배정을 요청한다', () => {
  const paths = ['src/App.ts', 'src/업무.ts'];
  for (const operations of [false, true]) {
    const plan = (path: string) =>
      validatePlan(
        [{ ...job('dev', [], [path]), readFiles: paths }],
        'dev',
        roles,
        4,
        paths,
        ['src'],
        undefined,
        operations,
      );
    for (const alias of ['src/app.ts', paths[1].normalize('NFD')]) {
      assert.throws(
        () => plan(alias),
        (e) =>
          e instanceof FileAssignmentError &&
          e.role === 'dev' &&
          e.message.includes('sourceFiles') &&
          !e.message.includes('src/'),
      );
    }
    for (const allowed of [...paths, 'src/AppView.ts'])
      assert.deepEqual(plan(allowed)[0].files, [allowed]);
  }
});

test('읽기 배정은 기존 공유 파일만 허용하고 여러 파일일 때 전체 전달로 대체하지 않는다', () => {
  const files = ['src/first.ts', 'src/second.ts'];
  const plan = (readFiles?: string[]) =>
    validatePlan([{ ...job('dev'), readFiles }], 'dev', roles, 3, files);
  for (const input of [undefined, [], ['src/secret.ts'], [files[0], files[0]]]) {
    assert.throws(() => plan(input), /검토 자료/);
  }
  assert.deepEqual(plan([files[1]])[0].readFiles, [files[1]]);
  assert.throws(
    () => validatePlan([{ ...job('dev'), channel: 'C1' }], 'dev', roles, 3, []),
    /채널/,
  );
});

test('잘못된 파일과 함께 권한·채널·선행 관계 오류가 있으면 파일 보완 대상으로 처리하지 않는다', () => {
  const invalid = { ...job('dev'), readFiles: ['private.ts'] };
  const check = (jobs: Assignment[]) => validatePlan(jobs, 'dev', roles, 5, ['allowed.ts']);
  assert.throws(
    () => check([invalid]),
    (err) =>
      err instanceof FileAssignmentError &&
      err.role === 'dev' &&
      !err.message.includes('private.ts'),
  );
  for (const jobs of [
    [invalid, job('qa')],
    [invalid, { ...job('ops'), channel: 'C99' }],
    [invalid, job('front', ['ops']), job('ops', ['front'])],
  ]) {
    assert.throws(
      () => check(jobs),
      (err) => err instanceof Error && !(err instanceof FileAssignmentError) && 'statusCode' in err,
    );
  }
});

test('결과불명은 실제 전송한 직원에게만 귀속하고 전송 전 중단된 직원에게 복제하지 않는다', async () => {
  const plan = validatePlan([job('dev'), job('ops')], 'dev', roles, 4, []);
  const unknown = Object.assign(new Error('응답 유실'), { unknown: true });
  let cancelled: unknown;
  const work = runPlan(plan, async ({ role }, _inputs, checkPlan) => {
    if (role === 'ops') throw unknown;
    await flush();
    try {
      checkPlan();
    } catch (error) {
      cancelled = error;
      throw error;
    }
  });
  await assert.rejects(work, (error) => error === unknown);
  assert.ok(cancelled instanceof Error && !('unknown' in cancelled));
});

test('선행 거절 뒤 후속 업무는 시작하지 않고 진행 중인 동료의 늦은 결과불명 오류를 우선 보존한다', async () => {
  const plan = validatePlan([job('dev'), job('front', ['dev']), job('ops')], 'dev', roles, 5, []);
  const gate = barrier();
  const unknown = Object.assign(new Error('응답 유실'), { unknown: true });
  const started: Role[] = [];
  let settled = false;
  const work = runPlan(plan, async ({ role }) => {
    started.push(role);
    if (role === 'dev') throw Error('선행 거절');
    if (role === 'ops') {
      await gate.wait;
      throw unknown;
    }
  })
    .catch((error: unknown) => error)
    .finally(() => {
      settled = true;
    });
  await flush();
  const premature = settled;
  gate.release();
  assert.equal(await work, unknown);
  assert.equal(premature, false);
  assert.deepEqual(started, ['dev', 'ops']);
});
