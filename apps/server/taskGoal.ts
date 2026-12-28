import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { goalInstruction, goalRemaining, type Goal } from '../../packages/contracts/goal.ts';
import type { Post } from '../../packages/contracts/index.ts';
import { fields, reject } from './projects.ts';
import { excerpt } from './directorModel.ts';
import { analysisOutput } from './analysisPolicy.ts';
import type { GoalReview } from '../../packages/contracts/goal.ts';

export function taskGoal(db: DatabaseSync, postId: string): Goal | undefined {
  const row = db
    .prepare(
      "SELECT id,objective,criteria,baseRound,budget,state FROM task_goals WHERE postId=? AND state!='ended'",
    )
    .get(postId);
  if (row) return { ...row, criteria: JSON.parse(String(row.criteria)) } as Goal;
}

function line(text: unknown, max: number) {
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > max ||
    /[\x00-\x1f\x7f\p{Cs}]/u.test(text) ||
    excerpt(text, max) !== text.trim()
  )
    return reject('목표와 완료 기준을 한 줄씩 적고 민감한 내용은 지워 주세요.');
  return text.trim();
}

export function editGoal(db: DatabaseSync, post: Post, raw: unknown) {
  const b = fields(raw, [
    'action',
    'expectedVersion',
    'runId',
    'objective',
    'criteria',
    'budget',
    'goalId',
  ]);
  const current = taskGoal(db, post.id);
  if (post.version !== b.expectedVersion || post.runId !== b.runId || current?.id !== b.goalId)
    reject('업무 또는 목표가 변경되었습니다. 최신 상태를 확인하세요.', 409);
  const time = new Date().toISOString();
  if (b.action === 'start') {
    if (
      current ||
      !['succeeded', 'failed', 'cancelled'].includes(post.status) ||
      post.approvalPending ||
      (post.githubState && !['failed', 'cancelled', 'succeeded'].includes(post.githubState))
    )
      reject('이번 회차와 필요한 승인을 먼저 마쳐 주세요.', 409);
    const objective = line(b.objective, 240);
    if (
      !Array.isArray(b.criteria) ||
      b.criteria.length < 1 ||
      b.criteria.length > 6 ||
      typeof b.budget !== 'number' ||
      !Number.isInteger(b.budget) ||
      b.budget < 1 ||
      b.budget > 5
    )
      return reject('완료 기준 1~6개와 추가 실행 한도 1~5회를 확인해 주세요.');
    const criteria = b.criteria.map((c) => line(c, 180));
    if (new Set(criteria).size !== criteria.length) reject('중복된 완료 기준을 합쳐 주세요.');
    db.prepare(
      "INSERT INTO task_goals(id,postId,objective,criteria,baseRound,budget,state,updatedAt) VALUES(?,?,?,?,?,?,'active',?)",
    ).run(randomUUID(), post.id, objective, JSON.stringify(criteria), post.round, b.budget, time);
  } else {
    if (!current) return reject('현재 목표가 없습니다.', 409);
    fields(b, ['action', 'expectedVersion', 'runId', 'goalId']);
    const state =
      b.action === 'pause' && current.state === 'active'
        ? 'paused'
        : b.action === 'resume' && current.state === 'paused'
          ? 'active'
          : b.action === 'end'
            ? 'ended'
            : undefined;
    if (!state) return reject('현재 목표 상태에서 사용할 수 없는 요청입니다.', 409);
    db.prepare('UPDATE task_goals SET state=?,updatedAt=? WHERE postId=? AND id=?').run(
      state,
      time,
      post.id,
      current.id,
    );
  }
  db.prepare('UPDATE posts SET version=version+1,updatedAt=? WHERE id=?').run(time, post.id);
  db.prepare("INSERT INTO events(postId,kind,createdAt) VALUES(?,'goal.changed',?)").run(
    post.id,
    time,
  );
  return { postId: post.id, runId: post.runId };
}

export function goalForRound(db: DatabaseSync, post: Post, instruction: string) {
  const goal = taskGoal(db, post.id);
  if (!goal) return;
  if (goal.state === 'paused')
    reject('목표가 일시정지 상태입니다. 목표를 재개한 뒤 시작하세요.', 409);
  if (!goalRemaining(goal, post.round))
    reject('목표 실행 한도에 도달했습니다. 대표가 결과를 검토하고 목표를 종료해 주세요.', 409);
  const text = goalInstruction(goal);
  if (instruction === text || instruction.startsWith(text + '\n'))
    return { id: goal.id, count: goal.criteria.length };
}

// Reuse the independent review and verified source citations. This assessment
// never completes a task, accepts a change or starts a paid follow-up.
export const goalSchema = {
  ...analysisOutput,
  required: [...analysisOutput.required, 'checks', 'next'],
  properties: {
    ...analysisOutput.properties,
    checks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['verdict', 'reason', 'citation'],
        properties: {
          citation: { type: 'integer' },
          verdict: { type: 'string', enum: ['verified', 'missing', 'unknown'] },
          reason: { type: 'string' },
        },
      },
    },
    next: { type: 'string' },
  },
};

export function goalGuidance(count: number) {
  return (
    '대표의 지시 맨 앞에 적힌 목표의 완료 기준 ' +
    count +
    '개를 적힌 순서로 각각 checks에 평가하세요. 현재 자료에서 근거를 직접 확인한 기준만 verified, 충족하지 못하면 missing, 외부 확인이 필요하거나 근거가 부족하면 unknown입니다. verified이면 인용한 소스 줄이 해당 기준을 직접 뒷받침할 때만 citation에 citations의 1부터 시작하는 번호를 적으세요. 그 외는 0입니다. 실행 증거가 없는 외부 상황은 파일로 입증할 수 없습니다. reason은 근거 또는 부족한 점을 140자 이내로 쓰세요. missing이면 needs_changes로 반려하고 summary에도 보완할 점을 적으세요. next는 최우선 조치 하나를 240자 이내로, 모두 확인했다면 빈 문자열로 쓰세요. 상태 판정과 근거 인용 규칙을 그대로 지키세요.\n'
  );
}

export function goalAssessment(
  raw: string,
  goal: { id: string; count: number },
  references: string[],
): GoalReview {
  const { checks, next, citations } = JSON.parse(raw);
  if (!Array.isArray(checks) || checks.length !== goal.count || typeof next !== 'string')
    return reject('목표 기준별 검토 수와 다음 조치를 확인할 수 없습니다.');
  return {
    id: goal.id,
    checks: checks.map((item) => {
      const { verdict, reason, citation } = fields(item, ['verdict', 'reason', 'citation']);
      if (verdict !== 'verified' && verdict !== 'missing' && verdict !== 'unknown')
        return reject('목표 검토 결과가 올바르지 않습니다.');
      const why = line(reason, 140);
      if (verdict !== 'verified') return { verdict, reason: why };
      const source =
        typeof citation === 'number' &&
        Number.isSafeInteger(citation) &&
        citation > 0 &&
        Array.isArray(citations)
          ? citations[citation - 1]
          : undefined;
      const ref =
        source &&
        references.find((value) => value.startsWith(source.path + ':' + source.line + ' · '));
      if (!ref)
        return { verdict: 'unknown', reason: '이 기준에 연결된 소스 근거를 확인하지 못했습니다.' };
      return { verdict, reason: why, source: ref.split(' · ')[0] };
    }),
    next: next.trim() ? line(next, 240) : '',
  };
}
