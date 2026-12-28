import type { DatabaseSync } from 'node:sqlite';
import type { GoalStep } from '../../packages/contracts/goal.ts';
import type { Ticket } from './team.ts';
import { goalChanged } from './taskGoal.ts';
import { reject } from './projects.ts';

export const automaticDuration = 30 * 60_000;
const denied = () =>
  reject(
    '자동 보완 권한이 만료되었거나 목표 또는 실행 상태가 변경되었습니다. 대표가 결과를 확인해 주세요.',
    409,
  );

// The owner confirms one run, not a standing permission to spend on every new
// instruction. Keep charges in the same database as the dispatched work. No
// automatic refunds on cancellation or an uncertain provider response.
export function dispatchState(db: DatabaseSync, ticket: Ticket) {
  const goal = ticket.settings.goal;
  if (!goal?.automatic || !ticket.settings.live.auto || !ticket.round) return denied();
  const row = db
    .prepare(
      `SELECT d.startedAt,d.used,d.calls,g.baseRound+g.budget-r.round-c.autoUsed AS available
  FROM goal_dispatch d JOIN task_goals g ON g.id=d.goalId
  JOIN goal_control c ON c.goalId=g.id
  JOIN runs r ON r.id=d.runId AND r.postId=g.postId
  WHERE r.id=? AND g.id=? AND g.postId=? AND r.round=?
    AND r.closedAt IS NULL AND r.status='running'
    AND d.revoked=0 AND c.automatic=1 AND g.state='active'
    AND json_extract(r.settings,'$.goal.id')=g.id AND json_extract(r.settings,'$.goal.automatic')=1
    AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.postId=g.postId AND n.round>r.round)`,
    )
    .get(ticket.id, goal.id, ticket.postId, ticket.round);
  if (
    !row ||
    Number(row.available) < 0 ||
    Number(row.used) + Number(row.available) !== goal.remaining
  )
    return denied();
  const elapsed = Date.now() - Number(row.startedAt);
  if (elapsed < 0 || elapsed >= automaticDuration)
    reject('자동 실행 제한 시간 30분에 도달했습니다. 대표가 결과를 확인해 주세요.', 409);
  return {
    elapsed,
    used: Number(row.used),
    calls: Number(row.calls),
    remaining: Number(row.available),
    goalId: goal.id,
  };
}

// Called under BEGIN IMMEDIATE, immediately before invoking the provider.
export function chargeCall(db: DatabaseSync, ticket: Ticket) {
  const state = dispatchState(db, ticket);
  if (state.calls >= ticket.settings.live.turns) reject('허용한 AI 호출 횟수에 도달했습니다.', 409);
  if (
    db
      .prepare('UPDATE goal_dispatch SET calls=calls+1 WHERE runId=? AND calls=? AND revoked=0')
      .run(ticket.id, state.calls).changes !== 1
  )
    denied();
}

export function reserveAttempt(db: DatabaseSync, ticket: Ticket, attempt: number) {
  const state = dispatchState(db, ticket);
  const previous = db
    .prepare('SELECT step FROM goal_steps WHERE runId=? AND goalId=? ORDER BY seq DESC LIMIT 1')
    .get(ticket.id, state.goalId);
  const review = previous && (JSON.parse(String(previous.step)) as GoalStep);
  if (
    !state.remaining ||
    state.used + 1 !== attempt ||
    state.calls + 3 > ticket.settings.live.turns ||
    !review ||
    review.attempt !== state.used ||
    review.outcome !== 'missing' ||
    review.calls !== state.calls
  )
    return denied();
  if (
    db
      .prepare('UPDATE goal_dispatch SET used=used+1 WHERE runId=? AND used=? AND revoked=0')
      .run(ticket.id, attempt - 1).changes !== 1
  )
    return denied();
  if (
    db
      .prepare(
        'UPDATE goal_control SET autoUsed=autoUsed+1 WHERE goalId=? AND automatic=1 AND autoUsed<5',
      )
      .run(state.goalId).changes !== 1
  )
    return denied();
  goalChanged(db, ticket.postId);
}

export function recordStep(db: DatabaseSync, ticket: Ticket, step: GoalStep) {
  const state = dispatchState(db, ticket);
  if (
    step.attempt !== state.used ||
    step.calls !== state.calls ||
    !step.calls ||
    (step.review &&
      (step.review.id !== state.goalId ||
        step.review.checks.length !== ticket.settings.goal!.count)) ||
    (step.outcome === 'verified' &&
      (!step.review ||
        step.review.checks.some((item) => item.verdict !== 'verified' || !item.source)))
  )
    return denied();
  const saved = db
    .prepare(
      `INSERT INTO goal_steps(goalId,runId,step,createdAt) VALUES(?,?,?,?)
  ON CONFLICT DO NOTHING`,
    )
    .run(state.goalId, ticket.id, JSON.stringify(step), new Date().toISOString());
  if (saved.changes !== 1) return denied();
  goalChanged(db, ticket.postId);
}
