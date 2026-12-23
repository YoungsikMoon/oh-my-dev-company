import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { simulate } from '../apps/server/workflow.ts';
import {
  presets,
  workflows,
  type Role,
  type RunSettings,
  type Workflow,
} from '../packages/contracts/index.ts';
import { scenario, validateScenario } from '../apps/server/scenario.ts';

const example = JSON.parse(
  readFileSync(new URL('../examples/order-flow.json', import.meta.url), 'utf8'),
);
const input = {
  title: '대시보드 색 대비',
  instruction: '모바일에서도 확인해 주세요.',
  round: 1,
  mode: 'development',
  sample: true,
} as const;

test('주문 예시를 재생할 때 모든 시점에 시작과 끝은 하나이고 순환이 없다', () => {
  const data = scenario(input);
  assert.deepEqual(data, { events: example.events, evidence: example.evidence });
  const parents = new Map<string, string[]>();
  let active = 0;
  let peak = 0;
  for (const event of data.events) {
    if (event.attempt) peak = Math.max(peak, ++active);
    if (event.finish) active--;
    for (const node of event.add ?? []) {
      assert(!parents.has(node.id));
      parents.set(node.id, node.parents);
    }
    // Add the temporary edges from every leaf to the one report node.
    const dag = new Map(parents);
    dag.delete('F');
    const used = new Set([...dag.values()].flat());
    for (const id of used) assert(dag.has(id), '없는 선행 작업');
    const frontier = [...dag.keys()].filter((id) => !used.has(id));
    const expected = example.expected.snapshots.find((s: { at: number }) => s.at === event.seq);
    if (expected) assert.deepEqual(frontier, expected.frontier);
    dag.set('F', frontier);
    assert.deepEqual(
      [...dag.keys()].filter((id) => !dag.get(id)?.length),
      ['S'],
    );
    const outgoing = new Set([...dag.values()].flat());
    assert.deepEqual(
      [...dag.keys()].filter((id) => !outgoing.has(id)),
      ['F'],
    );
    while (dag.size) {
      const ready = [...dag].filter(([, deps]) => deps.every((id) => !dag.has(id)));
      assert(ready.length, '순환 경로');
      for (const [id] of ready) dag.delete(id);
    }
  }
  const { expected } = example;
  assert.equal(parents.size, expected.nodes);
  assert.equal(active, 0);
  assert.equal(peak, expected.maxRunning);
  assert.equal(data.events.filter((e) => e.attempt).length, expected.turns);
  assert.equal(data.events.filter((e) => e.reworkOf).length, expected.rework);
  assert.equal(data.events.filter((e) => e.report).length, expected.reportCount);
});

test('새 글과 후속 요청은 지시별 모의 보고를 생성하고 원본 예시를 바꾸지 않는다', () => {
  const development = scenario({ ...input, sample: false });
  const analysis = scenario({ ...input, round: 2, mode: 'analysis' });
  for (const data of [development, analysis]) {
    const report = data.events.at(-1)!.report!;
    assert.equal(data.events.length, 17);
    assert(report.summary.includes(input.title));
    assert(report.summary.includes(input.instruction));
    assert.match(report.summary, /합성 보고/);
    assert.doesNotMatch(JSON.stringify(data), /검색 조건|쪽 번호|새로고침/);
  }
  assert.match(development.events[16].report!.summary, /1차 개발/);
  assert.match(analysis.events[16].report!.summary, /2차 분석/);
  assert.equal(analysis.events[15].kind, 'analysis.recorded');
  assert.doesNotMatch(JSON.stringify(analysis), /tree-|test-|commit|verifiedTree/);
  assert.deepEqual(scenario(input).events, example.events);
  analysis.events[15] = development.events[15];
  assert.throws(() => validateScenario(analysis, 'analysis'), /커밋/);
});

test('동시 3번째 시작 요청과 7번째 턴은 실행을 예약할 수 없다', () => {
  for (const seq of [7, 16]) {
    const data = scenario(input);
    data.events[seq - 1] = {
      seq,
      kind: 'attempt.started',
      status: 'running',
      changes: { Q: 'running' },
      attempt: { id: 'extra', role: 'qa', node: 'Q' },
    };
    assert.throws(() => validateScenario(data, 'development'), /실행 한도 초과/);
  }
});

type Data = ReturnType<typeof scenario>;
const invalid: [string, (data: Data) => void][] = [
  ['순번 건너뛰기', (d) => d.events[3].seq++],
  ['시작점 누락', (d) => d.events[0].add!.shift()],
  ['종료점 중복', (d) => d.events[3].add!.push(d.events[0].add![1])],
  ['종료점에서 나가는 선', (d) => (d.events[1].add![0].parents = ['F'])],
  ['도달 불가', (d) => (d.events[3].add![1].parents = [])],
  ['자기 순환', (d) => (d.events[3].add![0].parents = ['U'])],
  [
    '교차 순환',
    (d) => {
      d.events[3].add![0].parents = ['D'];
      d.events[3].add![1].parents = ['U'];
    },
  ],
  ['실행 역할 불일치', (d) => (d.events[4].attempt!.role = 'dev')],
  ['같은 시도 재사용', (d) => (d.events[5].attempt!.id = 'a2')],
  ['잘못된 대화 상대', (d) => (d.events[6].message!.to = 'Q2')],
  ['작업 근거 누락', (d) => delete d.evidence['qa-1']],
  ['QA 합류 누락', (d) => (d.events[8].add![0].parents = ['D'])],
  ['제3자 작업에 대한 보완', (d) => (d.events[10].reworkOf = 'U')],
  ['반려 없는 보완', (d) => (d.events[10].changes!.Q = 'passed')],
  ['첫 검토 우회', (d) => (d.events[10].add![0].parents = ['D'])],
  ['재검토 우회', (d) => (d.events[12].add![0].parents = ['U'])],
  ['재작업 한도 초과', (d) => (d.events[14].changes!.Q2 = 'changes_requested')],
  ['이전 버전 검증', (d) => (d.events[14].verifiedTree = 'tree-1')],
  ['다른 트리 커밋', (d) => (d.events[15].tree = 'tree-1')],
  ['이전 검사로 보고', (d) => (d.events[16].report!.evidence = ['list-1', 'test-1', 'qa-2'])],
  ['다른 커밋 보고', (d) => (d.events[16].report!.commit = 'other')],
  ['조기 보고', (d) => (d.events[6].report = d.events[16].report)],
  ['종료 보고 누락', (d) => d.events.pop()],
  ['종료 뒤 추가 이벤트', (d) => d.events.push({ ...d.events[16], seq: 18 })],
];

for (const [name, mutate] of invalid) {
  test(`합성 기록 거부 — ${name}`, () => {
    const data = scenario(input);
    mutate(data);
    assert.throws(() => validateScenario(data, 'development'));
  });
}

function policy(workflow: Workflow): RunSettings {
  const roles: Role[] = [
    'lead',
    'pm',
    'pl',
    'design',
    'dev',
    'front',
    'ops',
    'qa',
    'security',
    'skills',
  ];
  return {
    workflow,
    boardId: 'b1',
    boardName: '주간 요청',
    collaboration: presets[workflow].collaboration,
    criteria: '회귀 검사 포함',
    restrictions: '외부 전송 금지',
    members: roles.map((role) => ({
      role,
      id: 'member-' + role,
      projectId: 'orders',
      name: role,
      position: role,
      specialty: '',
      responsibility: '',
      manager: null,
      instructions: '',
      skills: [],
      active: true,
    })),
  };
}

const expected: Record<Workflow, Role[]> = {
  general: ['lead', 'pm', 'qa'],
  development: ['lead', 'pm', 'dev', 'qa', 'dev', 'qa'],
  bug: ['lead', 'pl', 'dev', 'qa'],
  analysis: ['lead', 'security', 'dev', 'qa'],
  design: ['lead', 'design', 'front', 'qa'],
  idea: ['lead', 'pm', 'pl', 'qa'],
};

for (const workflow of Object.keys(expected) as Workflow[]) {
  test(`${workflows[workflow]}에서 활성 직원에게 배정하고 지시 조건과 검토 근거를 같은 회차에 남긴다`, () => {
    const settings = policy(workflow);
    const snapshot = structuredClone(settings);
    for (const mode of ['analysis', 'development'] as const) {
      const { events, evidence } = simulate({ ...input, mode, settings });
      assert.deepEqual(settings, snapshot);
      assert.deepEqual(
        events.flatMap((e) => (e.attempt ? [e.attempt.role] : [])),
        expected[workflow],
      );
      const review = events.flatMap((e) => e.add ?? []).find((n) => n.id === 'Q')!;
      const parallel = workflow === 'development' || workflow === 'analysis';
      assert.deepEqual(review.parents, parallel ? ['U', 'D'] : ['D']);
      const message = events.find((e) => e.message)!.message!;
      assert.equal(message.kind, parallel ? 'advice' : 'handoff');
      assert.equal(message.from, parallel ? 'D' : workflow === 'general' ? 'L' : 'U');
      assert.ok(evidence['criteria-1'].includes(settings.criteria));
      assert.ok(evidence['criteria-1'].includes(settings.restrictions));
      assert.ok(evidence['criteria-1'].includes(settings.collaboration));
      assert.equal(events.filter((e) => e.report).length, 1);
      const report = events.at(-1)!.report!;
      assert.match(report.summary, /합성 보고/);
      assert.ok(report.summary.includes(workflows[workflow]));
      assert.ok(report.summary.includes(input.instruction));
      const submitted = new Set(events.flatMap((e) => e.evidence ?? []));
      assert.ok(report.evidence!.every((id) => evidence[id] && submitted.has(id)));
      if (mode === 'analysis') {
        assert.equal(report.commit, undefined);
        assert.ok(
          events.every(
            (e) => !e.commit && !e.verifiedTree && !e.tree && e.kind !== 'commit.recorded',
          ),
        );
      } else {
        const commit = events.at(-2)!;
        assert.ok(commit.commit);
        assert.equal(report.commit, commit.commit);
        assert.equal(commit.tree, events.find((e) => e.verifiedTree)!.verifiedTree);
      }
    }
  });
}

test('비활성 개발자는 프런트엔드가 대체하고 동일인이 두 분기를 맡을 수 없으면 409로 거부한다', () => {
  const settings = policy('development');
  for (const m of settings.members) if (m.role === 'dev') m.active = false;
  const { events } = simulate({ ...input, settings });
  assert.deepEqual(
    events.flatMap((e) => (e.attempt ? [e.attempt.role] : [])),
    ['lead', 'pm', 'front', 'qa', 'front', 'qa'],
  );
  for (const m of settings.members) m.active = ['lead', 'qa', 'front'].includes(m.role);
  assert.throws(() => simulate({ ...input, settings }), { statusCode: 409, message: /담당자/ });
});

test('필수 직원 없이 업무를 시작하거나 배정되지 않은 사람의 인계·검토 기록을 만들지 않는다', () => {
  for (const role of ['lead', 'qa', 'design']) {
    const settings = policy('design');
    settings.members = settings.members.filter((m) => m.role !== role);
    assert.throws(() => simulate({ ...input, settings }), { statusCode: 409, message: /활성화/ });
  }
  const settings = policy('design');
  const result = simulate({ ...input, settings });
  const assignment = {
    specialist: 'design',
    author: 'front',
    recheck: false,
    sequential: true,
  } as const;
  result.events.find((e) => e.message)!.message!.from = 'L';
  assert.throws(() => validateScenario(result, input.mode, assignment), /대화 대상/);
});
