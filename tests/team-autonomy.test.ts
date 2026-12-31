import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { analyze, type Tick, type Ticket } from '../apps/server/team.ts';
import { prepareTeam, type Dependencies } from '../apps/server/teamSession.ts';
import { teamModel } from '../apps/server/teamModel.ts';
import { assignTurn } from '../apps/server/teamTurn.ts';
import type { AutonomyPolicy } from '../packages/contracts/ai.ts';
import type { GoalStep } from '../packages/contracts/goal.ts';
import { runPlan, validatePlan } from '../apps/server/teamPlan.ts';
import { defaultTeam } from '../packages/contracts/team.ts';

const policy: AutonomyPolicy = {
  enabled: true,
  inherit: false,
  discover: true,
  share: true,
  parallel: true,
  repair: true,
  review: true,
  commit: true,
  apply: false,
};

function fixture(options: { ask?: boolean; reject?: boolean; badFiles?: boolean } = {}) {
  const ticket: Ticket = {
    mode: 'analysis',
    id: 'run',
    projectId: 'p',
    postId: 'post',
    title: '안내 화면',
    instruction: '사용자 안내를 확인하세요.',
    settings: {
      live: { auto: true, stamp: 'test', version: 1, turns: 8 },
      workflow: 'analysis',
      collaboration: '',
      criteria: '',
      restrictions: '',
      boardId: 'b',
      boardName: '화면',
      members: (['lead', 'design', 'security', 'ops', 'qa'] as const).map((role) => ({
        ...defaultTeam[role],
        id: role,
        role,
        projectId: 'p',
        active: true,
        instructions: '',
        skills: [],
      })),
    },
  };
  const defaults = { allow: [], instructions: '', models: [], model: '', effort: '' };
  const events: Tick[] = [];
  const history: GoalStep[] = [];
  let peak = 0,
    active = 0,
    reviews = 0,
    asked = false;
  const deps: Dependencies = {
    root: '',
    signal: new AbortController().signal,
    data: {
      system: { ...defaults, autonomy: { ...policy } },
      project: {
        ...defaults,
        autonomy: { ...policy },
        enabled: true,
        useGuides: false,
        sources: [],
        autoSkills: true,
        skillAutomation: {
          web: false,
          documents: false,
          media: false,
          review: false,
          extraCalls: 0,
        },
      },
      members: { ops: { ...defaults, required: [], model: 'unavailable' } },
      version: 1,
      inventory: null,
      recent: [],
      connection: {
        login: 'chatgpt',
        version: '1',
        ready: true,
        message: '',
        checkedAt: '',
        models: ['standard', 'small-mini'].map((id) => ({
          id,
          name: id,
          defaultEffort: 'medium',
          efforts: ['low', 'medium', 'high'],
          isDefault: id === 'standard',
        })),
      },
    },
    check: () => {},
    publish: (e) => events.push(e),
    registeredSkill: () => assert.fail(),
    lookup: () => assert.fail(),
    goalLoop: { reserve: () => assert.fail(), record: (step) => history.push(step) },
    runner: async ({ model, effort, prompt, schema }) => {
      peak = Math.max(peak, ++active);
      await flush();
      active--;
      const fields = schema.properties as object;
      const { role, capabilities, handoff } = JSON.parse(
        prompt.split('\n').find((s) => s.startsWith('{'))!,
      );
      const submit = (result: object) => ({
        model,
        effort,
        tokens: 7,
        text: JSON.stringify({
          status: 'done',
          role: '',
          summary: role + ' 검토 결과',
          citations: [{ path: '업무지시', line: 1, quote: '업무 제목 · 안내 화면' }],
          ...result,
        }),
      });
      if ('assignments' in fields) {
        if (capabilities)
          assert.deepEqual(
            capabilities.map((c: { role: string }) => c.role),
            ['design', 'security'],
          );
        return submit({
          role: 'design',
          citations: [],
          assignments: [
            {
              role: 'design',
              task: '문구 요약',
              files: [],
              after: [],
              readFiles: options.badFiles ? ['unknown.ts'] : [],
            },
            { role: 'security', task: '접근 조건 검토', files: [], after: [] },
          ],
        });
      }
      if (role === 'design' && options.ask && !asked) {
        assert.ok('questionTo' in fields);
        asked = true;
        return submit({
          status: 'needs_help',
          questionTo: 'security',
          summary: '접근 조건은 무엇입니까?',
        });
      }
      if (role === 'qa') {
        if (options.ask) assert.match(handoff, /접근 조건은 무엇입니까/);
        if (options.reject && ++reviews === 1)
          return submit({
            status: 'needs_changes',
            summary: '문구 보완 필요',
            next: '',
            checks: [{ verdict: 'missing', reason: '안내 누락', citation: 0 }],
          });
      }
      return submit({});
    },
  };
  const run = () => analyze(ticket, deps);
  const finished = () => events.filter((e) => e.finish).map((e) => e.execution!);
  return { deps, ticket, run, history, finished, peak: () => peak };
}

test('전역 또는 프로젝트 제한으로 순차 실행해도 질문과 재개, 독립 QA를 유지한다', async () => {
  for (const scope of ['system', 'project', undefined] as const) {
    const f = fixture({ ask: true });
    if (scope) f.deps.data[scope].autonomy!.parallel = false;
    assert.equal((await f.run()).ok, true);
    assert.equal(f.peak(), scope ? 1 : 2);
    const events = f.finished();
    assert.equal(events.length, 6);
    assert.equal(events.at(-1)?.node, 'Q');
    for (const e of events) {
      assert.equal(e.tokens, 7);
      assert.equal(e.confirmed, true);
      assert.match(e.why, /KiB.*잔여/);
      const summary = ['D', 'R1'].includes(e.node);
      assert.equal(e.model, summary ? 'small-mini' : 'standard');
      assert.equal(e.effort, summary ? 'low' : e.node === 'L' ? 'medium' : 'high');
    }
  }
});

test('수동 선택과 허용 모델을 우선하며 복합 업무와 단순 보완을 구분한다', async () => {
  const f = fixture({ reject: true });
  f.deps.data.members.security = { allow: [], required: [], model: 'small-mini', effort: 'medium' };
  f.ticket.instruction = '화면 통합과 이용 조건을 검토하세요.';
  assert.equal((await f.run()).ok, true);
  assert.deepEqual(
    f.finished().map((e) => [e.node, e.model, e.effort]),
    [
      ['L', 'standard', 'high'],
      ['D', 'small-mini', 'low'],
      ['W1', 'small-mini', 'medium'],
      ['Q', 'standard', 'high'],
      ['D2', 'standard', 'medium'],
      ['Q2', 'standard', 'high'],
    ],
  );
  const limited = fixture();
  limited.deps.data.project.models = ['standard'];
  await limited.run();
  assert.ok(limited.finished().every((e) => e.model === 'standard'));
});

test('전송할 문맥과 남은 호출을 다시 계산하고 검토 강도는 유지한다', () => {
  const { ticket, deps } = fixture();
  const session = prepareTeam(ticket, deps);
  const turn = assignTurn(session, 'analyst', session.actor('design'), 'D', '분석', {});
  const qa = assignTurn(session, 'qa', session.qa, 'Q', '검토', {});
  session.budget.count = 2;
  assert.equal(teamModel(session, turn).effort, 'medium');
  turn.material = [{ path: '업무지시', text: 'a'.repeat(32 * 1024) }];
  assert.equal(teamModel(session, turn).effort, 'high');
  session.budget.count = ticket.settings.live.turns - 1;
  assert.equal(teamModel(session, turn).effort, 'medium');
  session.budget.count++;
  assert.equal(teamModel(session, qa).effort, 'high');
});

test('자동 보완을 끄면 파일 재배정과 QA 후 수정 모두 차단하고 목표 판정을 남긴다', async () => {
  const invalid = fixture({ badFiles: true });
  invalid.deps.data.project.autonomy!.repair = false;
  await assert.rejects(invalid.run, /자동 보완/);
  assert.deepEqual(
    invalid.finished().map((e) => e.node),
    ['L'],
  );
  for (const goal of [true, false]) {
    const f = fixture({ reject: true });
    f.deps.data.system.autonomy!.repair = false;
    if (goal)
      f.ticket.settings.goal = {
        id: 'goal',
        automatic: true,
        count: 1,
        remaining: 1,
        objective: '안내 확인',
        criteria: ['안내 문구 포함'],
      };
    assert.equal((await f.run()).ok, false);
    assert.deepEqual(
      f.finished().map((e) => e.node),
      ['L', 'D', 'W1', 'Q'],
    );
    assert.deepEqual(
      f.history.map((s) => s.outcome),
      goal ? ['decision'] : [],
    );
  }
});

test('선행 작업이 긴 경로를 우선 시작하되 전달 자료와 결과 순서는 변경하지 않는다', async () => {
  const workers = validatePlan(
    [
      { role: 'ops', task: '원본 검토', after: [], files: [] },
      { role: 'dev', task: '공통 계약', after: [], files: [] },
      { role: 'front', task: '연동', after: ['dev'], files: [] },
    ],
    'dev',
    ['ops', 'dev', 'front'],
    5,
    [],
  );
  for (const parallel of [true, false]) {
    const started: string[] = [];
    const result = await runPlan<string>(
      workers,
      async (job, inputs) => {
        started.push(job.role);
        assert.deepEqual([...inputs.keys()], job.after);
        return job.role;
      },
      parallel,
    );
    assert.equal(started[0], parallel ? 'dev' : 'ops');
    assert.deepEqual([...result.keys()], ['ops', 'dev', 'front']);
  }
});
