import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { analyze, type Tick, type Ticket } from '../apps/server/team.ts';
import type { GoalStep } from '../packages/contracts/goal.ts';

const original = 'export const due = (n:number) => n - 1;';
const initial = 'export const due = (n:number) => n;';
const fixed = 'export const due = (n:number) => Math.max(0,n);';
const guard = { name: '음수를 제외한다', expression: 'load("due.ts").due(-1) === 0' };
const positive = { name: '양수를 유지한다', expression: 'load("due.ts").due(10) === 10' };
const objective = '청구액의 최솟값은 0원이다';

type Scenario = {
  independent?: boolean;
  protectedFile?: boolean;
  constraint?: string;
  advisory?: boolean;
  advisoryRace?: 'deleted' | 'changed';
  automatic?: boolean;
  remaining?: number;
  turns?: number;
  stop?: boolean;
  firstFailed?: boolean;
  stubborn?: boolean;
  blocked?: boolean;
  unknown?: boolean;
  badPlan?: boolean;
  firstSuccess?: boolean;
  analysis?: boolean;
  peers?: boolean;
  tamper?: boolean;
  workspaceDrift?: boolean;
  manualGoal?: boolean;
  dirty?: boolean;
  alone?: boolean;
};

async function run(t: TestContext, opts: Scenario = {}) {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'goal-team-'));
  t.after(() => tmp.remove());
  const dir = realpathSync(tmp.path);
  const root = join(dir, 'source'),
    workspace = join(dir, 'workspace');
  mkdirSync(root);
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=fixture', '-c', 'user.email=fixture@localhost', ...args],
      {
        cwd: root,
        encoding: 'utf8',
        windowsHide: true,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        },
      },
    ).trim();
  git('init', '--template=', '--initial-branch=trunk', '-q');
  writeFileSync(join(root, 'due.ts'), original);
  git('add', '--', 'due.ts');
  if (opts.independent) {
    writeFileSync(join(root, 'calendar.ts'), 'export {};\n' + '// calendar data\n'.repeat(300));
    git('add', '--', 'calendar.ts');
  }
  if (opts.tamper) {
    writeFileSync(join(root, 'due.test.ts'), original);
    git('add', '--', 'due.test.ts');
  }
  git('commit', '-qm', 'base');
  const head = git('rev-parse', 'HEAD');
  const ticket: Ticket = {
    mode: opts.analysis ? 'analysis' : 'development',
    id: 'run',
    postId: 'post',
    projectId: 'p',
    title: '청구액 고치기',
    instruction:
      (opts.independent ? 'due.ts를 수정하세요. ' : '') + '기존 할인 규칙은 유지해주세요.',
    settings: {
      workflow: 'development',
      collaboration: '',
      criteria: opts.advisory ? '양수 유지\n음수 제외' : '',
      restrictions:
        opts.constraint ?? (opts.protectedFile ? 'calendar.ts와 대조하되 이 파일은 수정 금지' : ''),
      boardId: 'b',
      boardName: '계산',
      live: { stamp: 'x', version: 1, auto: true, turns: opts.turns ?? 12 },
      goal: {
        id: 'g',
        count: 2,
        automatic: opts.automatic ?? true,
        remaining: opts.remaining ?? 3,
        objective,
        criteria: ['양수 유지', opts.unknown ? '운영 서버 응답 속도 30% 향상' : '음수 제외'],
      },
      members: (['lead', 'dev', 'front', 'qa'] as const).map((role) => ({
        id: role,
        name: role,
        role,
        active: true,
        projectId: 'p',
        position: role,
        manager: null,
        responsibility: role,
        specialty: '',
        instructions: '',
        skills: [],
      })),
    },
  };
  if (opts.manualGoal) {
    delete ticket.settings.goal;
    ticket.settings.manualGoal = true;
  }
  const defaults = { model: '', effort: '', models: [], allow: [], instructions: '' };
  const events: Tick[] = [],
    history: GoalStep[] = [],
    reserved: number[] = [],
    prompts: string[] = [];
  let author = 0,
    qa = 0;
  const result = await analyze(ticket, {
    root,
    workspace,
    scope: opts.advisory
      ? {
          domain: {
            id: 'money',
            name: '계산',
            projectId: 'p',
            position: 0,
            color: '',
            icon: '',
            description: '',
            archived: false,
            share: true,
            memories: [],
            instructions: '',
            paths: [],
            tables: [],
            relatedIds: [],
            roles: [],
            skills: [],
          },
          related: [],
          channel: '계산',
          collaboration: '',
        }
      : undefined,
    advisory: (task, paths) => {
      assert.ok(opts.advisory);
      assert.ok(task.includes('청구'));
      assert.deepEqual(paths, ['due.ts']);
      if (prompts.length && opts.advisoryRace === 'deleted') return [];
      const text =
        prompts.length && opts.advisoryRace === 'changed'
          ? '다른 청구 규칙'
          : '지난 청구 예외 처리';
      return [{ id: 'local-only-id', source: 'owner', scope: 'project', text }];
    },
    data: {
      version: 1,
      system: defaults,
      project: {
        ...defaults,
        enabled: true,
        sources: opts.independent
          ? ['due.ts', 'calendar.ts']
          : opts.tamper
            ? ['due.ts', 'due.test.ts']
            : ['due.ts'],
        useGuides: false,
      },
      members: {},
      recent: [],
      inventory: null,
      connection: {
        login: 'chatgpt',
        version: 'a',
        ready: true,
        message: '',
        checkedAt: '',
        models: [
          {
            id: 'm',
            name: 'm',
            efforts: ['high', 'medium'],
            defaultEffort: 'medium',
            isDefault: true,
          },
        ],
      },
    },
    registeredSkill: () => assert.fail(),
    lookup: () => assert.fail(),
    signal: new AbortController().signal,
    publish: (e) => events.push(e),
    check: () => {},
    goalLoop: opts.alone
      ? undefined
      : {
          reserve: (n) => {
            reserved.push(n);
            if (opts.stop) throw new Error('권한 회수');
          },
          record: (step) => history.push(structuredClone(step)),
        },
    runner: async ({ prompt, schema, onEvent, model, effort }) => {
      prompts.push(prompt);
      if (!opts.manualGoal) assert.ok(prompt.includes(objective));
      onEvent({ kind: 'thread', id: 't' });
      if (opts.advisoryRace) assert.fail('근거가 바뀐 요청이 전송 단계까지 진행됐습니다.');
      const fields = schema.properties as object;
      const response = (value: object) => ({
        text: JSON.stringify(value),
        tokens: 10,
        model,
        effort,
      });
      const cite = (quote: string) => [{ path: 'due.ts', line: 1, quote }];
      if ('assignments' in fields)
        return response({
          status: 'done',
          role: 'dev',
          summary: '청구 계산 수정',
          citations: [],
          assignments: [
            {
              role: 'dev',
              task: '할인 계산을 고치고 검증',
              files: opts.analysis ? [] : opts.tamper ? ['due.test.ts'] : ['due.ts'],
              readFiles: opts.independent ? ['due.ts', 'calendar.ts'] : ['due.ts'],
              after: [],
            },
            ...(opts.peers
              ? [
                  {
                    role: 'front',
                    task: '화면에 표시할 수치 조건 검토',
                    readFiles: ['due.ts'],
                    files: [],
                    after: [],
                  },
                ]
              : []),
          ],
        });
      if ('change' in fields) {
        assert.match(prompt, /음수/);
        return response({
          status: opts.blocked ? 'blocked' : 'done',
          role: opts.peers && qa === 1 ? 'front' : 'dev',
          summary: opts.blocked ? '정책을 다시 검토해 주세요.' : '금액 범위 수정',
          citations: [],
          cause: '음수 입력에 대한 하한 처리가 없음',
          change: qa === 2 ? '금액 단위와 음수 경계 대조' : '청구 연산 결과와 0 중 큰 값을 반환',
          verification: '양수와 음수 각각의 결과 검사',
          files: opts.badPlan ? ['pay.ts'] : opts.analysis ? [] : ['due.ts'],
        });
      }
      if (opts.analysis && !('checks' in fields) && !prompt.includes('"role":"qa"')) {
        author++;
        return response({
          status: 'done',
          summary: '계산식의 부호 분석',
          role: '',
          citations: cite(original),
        });
      }
      if ('edits' in fields) {
        author++;
        const before = author === 1 ? original : initial;
        const after = opts.firstSuccess
          ? fixed
          : author === 1
            ? initial
            : opts.stubborn
              ? 'export const due = (n:number) => +n;'
              : fixed;
        if (author === 2) assert.ok(prompt.includes('청구 연산 결과와 0 중 큰 값'));
        return response({
          role: '',
          summary: '입력 범위 수정',
          status: 'done',
          citations: opts.tamper
            ? [{ path: 'due.test.ts', line: 1, quote: original }]
            : cite(before),
          edits: [{ path: opts.tamper ? 'due.test.ts' : 'due.ts', before, after }],
          tests:
            author === 1
              ? opts.firstFailed
                ? [positive, guard]
                : [positive]
              : opts.stubborn
                ? [positive]
                : [guard],
        });
      }
      if (opts.manualGoal) {
        assert.ok(!('checks' in fields));
        return response({
          role: '',
          status: 'needs_changes',
          summary: '미달',
          citations: cite(original),
        });
      }
      assert.ok('checks' in fields);
      if (opts.workspaceDrift) writeFileSync(join(workspace, 'due.ts'), original);
      if (opts.dirty) git('commit', '--allow-empty', '-qm', '원본 기준 이동');
      qa++;
      const quote = opts.analysis
        ? original
        : opts.firstSuccess
          ? fixed
          : author === 1
            ? initial
            : opts.stubborn
              ? 'export const due = (n:number) => +n;'
              : fixed;
      const missing = opts.unknown ? false : opts.peers ? qa < 3 : quote !== fixed;
      return response({
        status: 'done',
        summary: missing ? '음수 처리 보완' : '범위 확인',
        role: '',
        citations: cite(quote),
        checks: [
          {
            reason: '양수 유지',
            citation: 1,
            verdict: opts.peers && qa === 1 ? 'missing' : 'verified',
          },
          {
            reason: missing ? '음수 포함' : '계산식 대조',
            citation: 1,
            verdict: missing ? 'missing' : 'verified',
          },
        ],
        next: missing ? '하한 보완' : '',
      });
    },
  });
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(readFileSync(join(root, 'due.ts'), 'utf8'), original);
  return {
    result,
    history,
    reserved,
    prompts,
    events,
    author,
    qa,
    changed: opts.analysis ? undefined : readFileSync(join(workspace, 'due.ts'), 'utf8'),
  };
}

// UTF-8 bytes captured from these same scripted responses on the public
// 0.8.0 tree c8d0c188e28e73131a591023ffa57ddb3df6153d. Not API token counts.
function checkBudget(t: TestContext, prompts: string[], baseline: number, previous: number) {
  const bytes = prompts.reduce((n, p) => n + Buffer.byteLength(p), 0);
  t.diagnostic(
    '모의 실행 입력 UTF-8 바이트 · 0.8.0 ' +
      baseline +
      ' → 0.13.0 ' +
      previous +
      ' → 현재 ' +
      bytes,
  );
  assert.ok(bytes < baseline);
  assert.ok(bytes <= previous * 0.9);
}

test('명시한 모듈 개발과 독립 QA는 전체 수정본·검사·diff를 받고 독립 자료 본문은 제외한다', async (t) => {
  const { result, events, prompts } = await run(t, { firstSuccess: true, independent: true });
  assert.ok(result.ok);
  assert.match(result.summary, /읽기 전용 파일 1개의 경로만/);
  for (const prompt of prompts.slice(1)) {
    assert.ok(prompt.includes('"omittedReadOnly":["calendar.ts"]'));
    assert.ok(!prompt.includes('// calendar data'));
  }
  assert.ok(prompts[1].includes(original));
  assert.ok(prompts[2].includes(fixed));
  assert.match(prompts[2], /"diff":/);
  assert.match(prompts[2], /"checks":/);
  assert.match(prompts[2], /"tests":/);
  const counts = events.filter((e) => e.finish && e.execution?.contextUse?.excludedSourceCount);
  assert.equal(counts.length, 2);
  for (const event of counts) {
    assert.deepEqual(event.execution?.readFiles, ['due.ts']);
    assert.equal(event.execution?.contextUse?.excludedSourceBytes, 5111);
  }
});

test('자동 보완은 같은 격리 작업본에서 목표 미달 원인을 기술이사가 재계획하고 QA가 모든 기준을 재검증한다', async (t) => {
  const { result, history, reserved, events, changed, prompts } = await run(t);
  checkBudget(t, prompts, 24634, 18605);
  assert.equal(result.ok, true);
  assert.ok(result.delivery);
  assert.equal(changed, fixed);
  assert.deepEqual(reserved, [1]);
  assert.deepEqual(
    history.map(({ node, outcome }) => [node, outcome]),
    [
      ['Q', 'missing'],
      ['P2', 'repair'],
      ['Q2', 'verified'],
    ],
  );
  assert.equal(history[2].tokens, 60);
  assert.equal(history[2].calls, 6);
  assert.equal(history[2].commit, result.delivery.commit);
  assert.notEqual(history[0].commit, history[2].commit);
  assert.deepEqual(
    events.flatMap((e) => e.add ?? []).map((n) => n.id),
    ['L', 'D', 'I', 'Q', 'P2', 'D2', 'Q2'],
  );
  assert.ok(history[1].plan?.includes('청구 연산 결과'));
  assert.ok(history[0].review?.checks.some((c) => c.verdict === 'missing'));
  assert.ok(result.goalReview?.checks.every((c) => c.verdict === 'verified'));
});

test('대표의 추가 제한사항에서만 언급한 파일도 담당자와 QA에게 전달한다', async (t) => {
  const { prompts } = await run(t, { firstSuccess: true, independent: true, protectedFile: true });
  assert.equal(prompts.length, 3);
  for (const prompt of prompts.slice(1)) {
    assert.ok(prompt.includes('// calendar data'));
    assert.ok(!prompt.includes('"omittedReadOnly"'));
  }
});

test('독립 모듈에 대한 단순 쓰기 제한은 지시 원문과 경로를 유지하고 본문 재전송만 피한다', async (t) => {
  const constraint =
    '변경 범위는 유지. 지정한 파일만 수정하고 calendar.ts는 읽기 전용입니다. 배포 금지.';
  const { prompts } = await run(t, { firstSuccess: true, independent: true, constraint });
  assert.equal(prompts.length, 3);
  for (const p of prompts.slice(1)) {
    assert.ok(p.includes(constraint));
    assert.ok(p.includes('"omittedReadOnly":["calendar.ts"]'));
    assert.ok(!p.includes('// calendar data'));
  }
});

test('잘 해결된 업무는 여유가 있어도 추가 호출하지 않는다', async (t) => {
  const { result, reserved, prompts, history } = await run(t, { firstSuccess: true });
  checkBudget(t, prompts, 12222, 8900);
  assert.ok(result.delivery);
  assert.deepEqual(reserved, []);
  assert.equal(prompts.length, 3);
  assert.match(prompts[0], /기본 1명/);
  assert.deepEqual(
    prompts.map((p) => JSON.parse(p.split('\n').find((line) => line.startsWith('{'))!).role),
    ['lead', 'dev', 'qa'],
  );
  assert.equal(history.at(-1)?.outcome, 'verified');
});

test('스레드 준비 중 근거가 삭제·수정되면 같은 프로젝트 버전에서도 전송을 중단한다', async (t) => {
  for (const advisoryRace of ['deleted', 'changed'] as const)
    await assert.rejects(
      run(t, { analysis: true, advisory: true, advisoryRace }),
      /근거 업무가 변경되어 전송을 중단/,
    );
});

test('승인한 기억은 최초 기술이사만 받으며 요건·제약과 재검증 근거는 줄이지 않는다', async (t) => {
  const { prompts, events } = await run(t, { advisory: true });
  assert.equal(prompts.length, 6);
  assert.match(prompts[0], /과거 참고 정보/);
  assert.match(prompts[0], /지난 청구 예외 처리/);
  assert.doesNotMatch(prompts.slice(1).join('\n'), /지난 청구 예외 처리/);
  assert.doesNotMatch(prompts.join('\n'), /local-only-id/);
  assert.doesNotMatch(JSON.stringify(events), /지난 청구 예외 처리|local-only-id/);
  const finals = events.flatMap((e) => (e.finish && e.execution ? [e.execution] : []));
  assert.deepEqual(
    finals.map((x) => x.promptBytes),
    prompts.map((p) => Buffer.byteLength(p)),
  );
  assert.deepEqual(
    finals.map((e) => e.contextUse?.sourceCount),
    [0, 1, 1, 0, 1, 1],
  );
  assert.deepEqual(
    finals.map((e) => e.contextUse?.memoryCount),
    [1, 0, 0, 0, 0, 0],
  );
  assert.equal(finals[0].contextUse?.memorySources?.owner, 1);
  assert.ok(finals.every((e) => e.contextUse && e.contextUse.savedBytes > 0));
  for (const prompt of prompts) {
    assert.ok(prompt.includes('기존 할인 규칙은 유지해주세요.'));
    const context = JSON.parse(prompt.split('\n').find((line) => line.startsWith('{'))!);
    assert.match(context.ownerGoal, /1\. 양수 유지\n2\. 음수 제외/);
    assert.equal(context.criteria, undefined);
  }
  const latest = prompts.at(-1)!;
  assert.ok(
    latest.includes(fixed) &&
      latest.includes('diff --git') &&
      latest.includes('음수를 제외한다') &&
      latest.includes('양수를 유지한다'),
  );
});

test('초기 인수 검사 실패를 수정하고 기존 검사와 새 검사를 함께 통과한 후보만 독립 QA에 보낸다', async (t) => {
  const { result, history, qa } = await run(t, { firstFailed: true });
  assert.equal(result.ok, true);
  assert.equal(qa, 1);
  assert.deepEqual(
    history.map((s) => s.node),
    ['I', 'P2', 'Q2'],
  );
  assert.ok(history[0].checks?.some((c) => c.startsWith('실패')));
});

test('실패한 검사식을 다음 제출에서 빼거나 같은 기준에 반복 실패하면 자동 실행을 종료한다', async (t) => {
  for (const firstFailed of [true, false]) {
    const { result, history, author, qa, reserved } = await run(t, { firstFailed, stubborn: true });
    assert.equal(result.ok, false);
    assert.equal(result.delivery, undefined);
    assert.equal(author, 2);
    assert.equal(qa, firstFailed ? 0 : 2);
    assert.deepEqual(reserved, [1]);
    assert.equal(history.at(-1)?.outcome, 'decision');
  }
});

test('한도 부족, 권한 회수, 미허용, 외부 근거 부재, 허용되지 않은 재계획에서 보완이 시작되지 않는다', async (t) => {
  for (const [opts, outcome] of [
    [{ turns: 5 }, 'limit'],
    [{ remaining: 0 }, 'limit'],
    [{ blocked: true }, 'decision'],
    [{ badPlan: true }, 'decision'],
    [{ unknown: true }, 'unknown'],
    [{ automatic: false }, undefined],
    [{ manualGoal: true }, undefined],
  ] as const) {
    const { result, history, author } = await run(t, { ...opts, analysis: true });
    assert.equal(result.delivery, undefined);
    assert.equal(author, 1);
    assert.equal(history.at(-1)?.outcome, outcome);
    if (outcome === 'unknown') assert.equal(result.goalReview?.checks[1].verdict, 'unknown');
  }
  await assert.rejects(run(t, { stop: true, analysis: true }), /권한 회수/);
  await assert.rejects(run(t, { alone: true }), /자동 보완/);
});

test('미달 항목이 줄면 기존 담당자 중에서 다시 배정하고 보완별 실행 기록과 QA를 분리한다', async (t) => {
  const { history, events, result, reserved, prompts } = await run(t, {
    analysis: true,
    peers: true,
  });
  checkBudget(t, prompts, 31080, 24707);
  assert.equal(result.ok, true);
  assert.deepEqual(reserved, [1, 2]);
  assert.deepEqual(
    history.map((h) => h.node),
    ['Q', 'P2', 'Q2', 'P3', 'Q3'],
  );
  const fixes = events.flatMap((e) =>
    (e.add ?? []).filter((n) => /^D[23]$/.test(n.id)).map((n) => [n.role, e.reworkOf]),
  );
  assert.deepEqual(fixes, [
    ['front', 'W1'],
    ['dev', 'D'],
  ]);
  assert.deepEqual(
    history.map((h) => h.calls),
    [4, 5, 7, 8, 10],
  );
  assert.match(result.summary, /자동 보완 2회/);
});

test('직원의 기존 테스트 변경과 검토 중 변경된 원본 커밋을 차단한다', async (t) => {
  await assert.rejects(run(t, { tamper: true }), /기존 테스트/);
  await assert.rejects(run(t, { dirty: true, firstSuccess: true }), /저장소 또는 검토한 변경/);
  await assert.rejects(run(t, { workspaceDrift: true, firstSuccess: true }), /검사 대상 파일/);
});
