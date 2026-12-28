import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { goalInstruction, goalRemaining, type Goal } from '../../packages/contracts/goal.ts';
import type { GoalInput } from '../../packages/contracts/goal.ts';
import type { Post, LiveChoice } from '../../packages/contracts/index.ts';
import { fields, reject } from './projects.ts';
import { excerpt } from './directorModel.ts';
import { analysisOutput } from './analysisPolicy.ts';
import type { GoalReview } from '../../packages/contracts/goal.ts';

const configKeys = ['objective', 'criteria', 'budget', 'automatic'];

function loadGoal(db: DatabaseSync, postId: string): Goal | undefined {
  const row = db
    .prepare(
      `SELECT g.id,g.objective,g.criteria,g.baseRound,g.budget,g.state,c.automatic,c.autoUsed
    FROM task_goals g LEFT JOIN goal_control c ON c.goalId=g.id WHERE g.postId=? AND g.state!='ended'`,
    )
    .get(postId);
  if (!row) return;
  return {
    ...row,
    criteria: JSON.parse(String(row.criteria)),
    automatic: !!row.automatic,
    autoUsed: Number(row.autoUsed ?? 0),
  } as Goal;
}

export function taskGoal(db: DatabaseSync, postId: string): Goal | undefined {
  const goal = loadGoal(db, postId);
  if (!goal) return;
  const rows = db
    .prepare(
      `SELECT s.runId,r.round,s.createdAt,s.step FROM goal_steps s
  JOIN runs r ON r.id=s.runId WHERE r.postId=? AND s.goalId=? ORDER BY s.seq`,
    )
    .all(postId, goal.id);
  if (rows.length)
    goal.attempts = rows.map((row) => ({
      ...JSON.parse(String(row.step)),
      runId: row.runId,
      round: row.round,
      createdAt: row.createdAt,
    }));
  return goal;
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

export function goalInput(raw: unknown): GoalInput {
  const b = fields(raw, configKeys);
  const objective = line(b.objective, 240);
  if (
    !Array.isArray(b.criteria) ||
    b.criteria.length < 1 ||
    b.criteria.length > 6 ||
    typeof b.budget !== 'number' ||
    !Number.isInteger(b.budget) ||
    b.budget < 1 ||
    b.budget > 5 ||
    (b.automatic !== undefined && typeof b.automatic !== 'boolean')
  )
    reject('완료 기준 1~6개와 추가 실행 한도 1~5회를 확인해 주세요.');
  const criteria = b.criteria.map((c) => line(c, 180));
  if (new Set(criteria).size !== criteria.length) reject('중복된 완료 기준을 합쳐 주세요.');
  return { objective, criteria, budget: b.budget, automatic: b.automatic === true };
}

function insertGoal(
  db: DatabaseSync,
  postId: string,
  baseRound: number,
  input: GoalInput,
  state: Goal['state'] = 'active',
  autoUsed = 0,
): Goal {
  const id = randomUUID();
  db.prepare(
    'INSERT INTO task_goals(id,postId,objective,criteria,baseRound,budget,state,updatedAt) VALUES(?,?,?,?,?,?,?,?)',
  ).run(
    id,
    postId,
    input.objective,
    JSON.stringify(input.criteria),
    baseRound,
    input.budget,
    state,
    new Date().toISOString(),
  );
  db.prepare('INSERT INTO goal_control(goalId,automatic,autoUsed) VALUES(?,?,?)').run(
    id,
    Number(!!input.automatic),
    autoUsed,
  );
  return { ...input, id, baseRound, state, autoUsed };
}

function snapshot(goal: Goal, round: number, automatic: boolean, team?: boolean) {
  const remaining = goalRemaining(goal, round);
  if (automatic && (!team || !remaining))
    reject('자동 보완에는 자동 배정과 추가 실행 여유가 필요합니다.', 409);
  return {
    id: goal.id,
    count: goal.criteria.length,
    objective: goal.objective,
    criteria: goal.criteria,
    ...(team && { automatic, remaining }),
  };
}

export function initialGoal(db: DatabaseSync, postId: string, raw: unknown, live?: LiveChoice) {
  const input = goalInput(raw);
  if (input.automatic && !live?.auto)
    reject('실제 자동 배정 업무에서만 자동 보완을 허용할 수 있습니다.');
  return snapshot(insertGoal(db, postId, 1, input), 1, !!input.automatic, live?.auto);
}

function revoke(db: DatabaseSync, id: string) {
  db.prepare('UPDATE goal_dispatch SET revoked=1 WHERE goalId=? AND revoked=0').run(id);
}

export function goalChanged(db: DatabaseSync, postId: string) {
  const time = new Date().toISOString();
  db.prepare('UPDATE posts SET version=version+1,updatedAt=? WHERE id=?').run(time, postId);
  db.prepare("INSERT INTO events(postId,kind,createdAt) VALUES(?,'goal.changed',?)").run(
    postId,
    time,
  );
}

export function editGoal(db: DatabaseSync, post: Post, raw: unknown) {
  const common = ['action', 'expectedVersion', 'runId', 'goalId'];
  const b = fields(raw, [...common, ...configKeys, 'confirmChange']);
  const current = loadGoal(db, post.id);
  if (post.version !== b.expectedVersion || post.runId !== b.runId || current?.id !== b.goalId)
    reject('업무 또는 목표가 변경되었습니다. 최신 상태를 확인하세요.', 409);
  const time = new Date().toISOString();
  if (b.action === 'start' || b.action === 'update') {
    if (
      (b.action === 'start') === !!current ||
      !['succeeded', 'failed', 'cancelled'].includes(post.status) ||
      post.approvalPending ||
      (post.githubState && !['failed', 'cancelled', 'succeeded'].includes(post.githubState))
    )
      reject('이번 회차와 필요한 승인을 먼저 마쳐 주세요.', 409);
    if (
      b.confirmChange !== undefined &&
      (b.action !== 'update' || typeof b.confirmChange !== 'boolean')
    )
      reject('변경 확인을 다시 확인하세요.');
    const input = goalInput({
      objective: b.objective,
      criteria: b.criteria,
      budget: b.budget,
      automatic: b.automatic,
    });
    if (!current) insertGoal(db, post.id, post.round, input);
    else {
      const changed =
        input.objective !== current.objective ||
        JSON.stringify(input.criteria) !== JSON.stringify(current.criteria);
      if (input.budget < post.round - current.baseRound + (current.autoUsed ?? 0))
        reject('이미 사용한 추가 횟수보다 한도를 낮출 수 없습니다.', 409);
      if (changed && b.confirmChange !== true)
        reject('변경한 목표는 이전 판정을 이어받지 않습니다. 변경을 확인해 주세요.', 409);
      revoke(db, current.id);
      if (changed) {
        db.prepare("UPDATE task_goals SET state='ended',updatedAt=? WHERE id=?").run(
          time,
          current.id,
        );
        insertGoal(db, post.id, current.baseRound, input, current.state, current.autoUsed);
      } else {
        db.prepare('UPDATE task_goals SET budget=?,updatedAt=? WHERE id=?').run(
          input.budget,
          time,
          current.id,
        );
        db.prepare(
          'INSERT INTO goal_control(goalId,automatic) VALUES(?,?) ON CONFLICT(goalId) DO UPDATE SET automatic=excluded.automatic',
        ).run(current.id, Number(!!input.automatic));
      }
    }
  } else {
    if (!current) reject('현재 목표가 없습니다.', 409);
    fields(b, common);
    const state =
      b.action === 'pause' && current.state === 'active'
        ? 'paused'
        : b.action === 'resume' && current.state === 'paused'
          ? 'active'
          : b.action === 'end'
            ? 'ended'
            : b.action === 'disable' && current.automatic
              ? current.state
              : undefined;
    if (!state) reject('현재 목표 상태에서 사용할 수 없는 요청입니다.', 409);
    revoke(db, current.id);
    if (b.action === 'disable' || state === 'ended')
      db.prepare('UPDATE goal_control SET automatic=0 WHERE goalId=?').run(current.id);
    db.prepare('UPDATE task_goals SET state=?,updatedAt=? WHERE postId=? AND id=?').run(
      state,
      time,
      post.id,
      current.id,
    );
  }
  goalChanged(db, post.id);
  return { postId: post.id, runId: post.runId };
}

export function goalForRound(
  db: DatabaseSync,
  post: Post,
  instruction: string,
  live?: LiveChoice,
  consent?: string,
) {
  const goal = loadGoal(db, post.id);
  if (consent !== undefined && (!goal?.automatic || consent !== goal.id || !live?.auto))
    reject('현재 목표와 자동 보완 동의를 다시 확인해 주세요.', 409);
  if (!goal) return;
  if (goal.state === 'paused')
    reject('목표가 일시정지 상태입니다. 목표를 재개한 뒤 시작하세요.', 409);
  if (!goalRemaining(goal, post.round))
    reject('목표 실행 한도에 도달했습니다. 대표가 결과를 검토하고 목표를 종료해 주세요.', 409);
  const text = goalInstruction(goal);
  if (instruction === text || instruction.startsWith(text + '\n'))
    return snapshot(goal, post.round + 1, consent !== undefined, live?.auto);
  if (consent !== undefined)
    reject('자동 보완을 요청하려면 원래 목표와 기준을 유지해 주세요.', 409);
}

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
    '대표가 지정한 목표의 완료 기준 ' +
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
