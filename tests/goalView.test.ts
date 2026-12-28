import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Goal, GoalReview } from '../packages/contracts/goal.ts';
import { goalInstruction } from '../packages/contracts/goal.ts';
import { draftGoal, goalChanged, goalFollow, reviewOf } from '../apps/web/src/goalView.ts';
import { projectFlow, repairGroups, foldRepairs } from '../apps/web/src/graphLayout.ts';
import type { Run } from '../packages/contracts/index.ts';

const goal: Goal = {
  id: 'g',
  baseRound: 1,
  state: 'active',
  objective: '검색 유지',
  criteria: ['페이지 유지', '검색어 유지'],
  budget: 3,
  automatic: true,
};

test('입력한 목표와 순서, 중복, 길이를 검사하고 한도와 문구 변경을 구별한다', () => {
  const draft = draftGoal(' 검색 유지 ', ' 페이지 유지 \r\n\n 검색어 유지 ', 2, false);
  assert.deepEqual(draft.input, { objective: goal.objective, criteria: goal.criteria, budget: 2 });
  assert.equal(goalChanged(goal, draft.input!), false);
  assert.equal(goalChanged(goal, { ...goal, criteria: [...goal.criteria].reverse() }), true);
  assert.equal(goalChanged(goal, { ...goal, objective: '검색 초기화' }), true);
  for (const text of ['', '1\n2\n3\n4\n5\n6\n7', '가'.repeat(181), '1\n 1']) {
    assert.equal(draftGoal('목표', text, 2, false).input, undefined);
  }
  assert.equal(draftGoal('', '한 가지', 2, true).input, undefined);
  assert.equal(draftGoal('다른 목표', '한 가지', 0, true).input, undefined);
});

test('자동 보완은 대표가 승인할 수 있는 정확한 목표 지시와 남은 한도에만 표시한다', () => {
  const text = goalInstruction(goal);
  assert.equal(goalFollow(goal, 1, text, true).allowAuto, true);
  assert.equal(goalFollow(goal, 1, text + '\n자료만 사용', true).allowAuto, true);
  for (const result of [
    goalFollow(undefined, 1, text, true),
    goalFollow(goal, 1, text, false),
    goalFollow(goal, 1, text + '을 바꿔줘', true),
    goalFollow({ ...goal, state: 'paused' }, 1, text, true),
    goalFollow({ ...goal, automatic: false }, 1, text, true),
    goalFollow({ ...goal, criteria: ['다른 조건'] }, 1, text, true),
    goalFollow({ ...goal, autoUsed: 1 }, 2, text, true),
    goalFollow(goal, 3, text, true),
  ])
    assert.equal(result.allowAuto, false);
  assert.equal(goalFollow(goal, 3, text, true).blocked, false);
  assert.equal(goalFollow(goal, 4, text, true).blocked, true);
});

test('현재 목표와 일치하는 회차의 마지막 판정만 표시한다', () => {
  const report: GoalReview = {
    id: 'g',
    checks: goal.criteria.map((reason) => ({ verdict: 'verified', reason })),
    next: '',
  };
  assert.equal(reviewOf(goal, report), report);
  assert.equal(reviewOf(undefined, report), undefined);
  assert.equal(reviewOf({ ...goal, id: 'changed' }, report), undefined);
  assert.equal(reviewOf(goal, { ...report, checks: report.checks.slice(1) }), undefined);
});

test('그래프의 보완 단계 접기는 완료된 직렬 구간만 묶고 이전 시점이나 실제 이력을 바꾸지 않는다', () => {
  const ids = ['S', 'L', 'D', 'I', 'Q', 'P2', 'D2', 'Q2', 'P3', 'D3', 'Q3'];
  const run = {
    events: ids.map((id, i) => ({
      seq: i + 1,
      kind: 'task.assigned',
      add: [
        {
          id,
          role: id.startsWith('P') ? 'lead' : 'dev',
          parents: i ? [ids[i - 1]] : [],
          state: id === 'Q3' ? 'running' : 'passed',
        },
        ...(!i ? [{ id: 'F', role: 'lead', parents: ['S'], state: 'waiting' }] : []),
      ],
    })),
  } as Run;
  const view = projectFlow(run, 11);
  assert.equal(repairGroups(projectFlow(run, 5).nodes).size, 0);
  assert.equal(repairGroups(view.nodes).size, 2);
  const folded = foldRepairs(view);
  assert.deepEqual(
    folded.nodes.map((n) => n.id),
    ['S', 'L', 'D', 'I', 'Q', 'Q2', 'P3', 'D3', 'Q3', 'F'],
  );
  const columns = new Map(folded.nodes.map((n) => [n.id, n.column]));
  for (const edge of folded.edges) assert.ok(columns.get(edge.source)! < columns.get(edge.target)!);
  assert.equal(folded.edges.length, folded.nodes.length - 1);
  assert.equal(view.nodes.length, 12);
  assert(!view.nodes.some((n) => n.folded));
  assert.equal(foldRepairs(projectFlow(run, 7)).nodes.length, 8);
});
