import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FlowEvent } from '../../packages/contracts/index.ts';
import type { LiveQueue } from './liveQueue.ts';
import { clearSkillFrames } from './skillFrames.ts';
import { command, execute, fail, now, one, required, transaction } from './storeDb.ts';

type Step = Omit<FlowEvent, 'createdAt'>;
export type Plan = { events: Step[]; evidence: Record<string, string> };
type Active = { id: string; postId: string; seq: number; plan: string };

export function tick(db: DatabaseSync): boolean {
  if (
    !one(
      db,
      "SELECT 1 FROM runs WHERE closedAt IS NULL AND json_extract(settings,'$.live') IS NULL LIMIT 1",
    )
  )
    return false;
  return transaction(db, () => advance(db));
}

// Read the next sequence after acquiring the write lock. Cancellation and
// completion cannot publish past each other, including across connections.
export function advance(db: DatabaseSync): boolean {
  const active = one<Active>(
    db,
    `SELECT id,postId,seq,plan FROM runs
      WHERE closedAt IS NULL AND json_extract(settings,'$.live') IS NULL ORDER BY rowid LIMIT 1`,
  );
  if (!active) return false;
  const plan: Plan = JSON.parse(active.plan);
  publish(db, active, plan.events[active.seq], plan.evidence, now());
  return true;
}

export function cancel(db: DatabaseSync, live: LiveQueue, key: string, runId: string) {
  return command(db, key, ['cancel', runId], () => {
    const active = required(
      one<Active & { closedAt: string | null }>(
        db,
        'SELECT id,postId,seq,plan,closedAt FROM runs WHERE id=?',
        runId,
      ),
    );
    if (active.closedAt) fail(409, '이미 종료된 회차입니다.');
    if (
      one(
        db,
        "SELECT 1 FROM runs WHERE id=? AND json_extract(settings,'$.live') IS NOT NULL",
        runId,
      )
    ) {
      const commentId = live.cancel(runId);
      return { postId: active.postId, runId, ...(commentId ? { commentId } : {}) };
    }
    const plan: Plan = JSON.parse(active.plan);
    const states: Record<string, string> = {};
    for (const step of plan.events.slice(0, active.seq)) {
      for (const node of step.add ?? []) states[node.id] = node.state;
      Object.assign(states, step.changes);
    }
    const changes: Record<string, string> = {};
    for (const [id, state] of Object.entries(states)) {
      if (['queued', 'waiting', 'running'].includes(state)) changes[id] = 'cancelled';
    }
    const commentId = publish(
      db,
      active,
      {
        seq: active.seq + 1,
        kind: 'round.closed',
        status: 'cancelled',
        changes,
        report: {
          kind: 'report',
          source: 'team_records',
          owner: 'lead',
          summary: '[합성 보고] 대표 요청으로 작업을 중단했습니다. 원본에 반영된 변경은 없습니다.',
        },
      },
      {},
      now(),
    );
    return { postId: active.postId, runId, commentId };
  });
}

export function publish(
  db: DatabaseSync,
  run: Pick<Active, 'id' | 'postId' | 'seq'>,
  step: Step,
  evidence: Record<string, string>,
  createdAt: string,
) {
  if (step.seq !== run.seq + 1) throw new Error('회차 순번이 일치하지 않습니다.');
  const event: FlowEvent = { ...step, createdAt };
  const { id, postId } = run;
  const closing = event.kind === 'round.closed';
  if (closing !== !!event.report) throw new Error('회차 종료와 보고가 일치하지 않습니다.');
  if (event.report) {
    const commentId = id === 'r1' ? 'c1' : randomUUID();
    event.report = { ...event.report, id: commentId };
    execute(
      db,
      `INSERT INTO comments(id,postId,runId,kind,body,createdAt)
        VALUES(?,?,?,'report',?,?)`,
      commentId,
      postId,
      id,
      event.report.summary,
      createdAt,
    );
    execute(db, 'UPDATE posts SET updatedAt=?,version=version+1 WHERE id=?', createdAt, postId);
  }
  const submitted = Object.fromEntries((event.evidence ?? []).map((key) => [key, evidence[key]]));
  execute(
    db,
    `INSERT INTO events(postId,runId,seq,kind,createdAt,payload,evidence)
      VALUES(?,?,?,?,?,?,?)`,
    postId,
    id,
    event.seq,
    event.kind,
    createdAt,
    JSON.stringify(event),
    JSON.stringify(submitted),
  );
  execute(
    db,
    `UPDATE runs SET seq=?,status=?,closedAt=?,plan=CASE WHEN ? THEN NULL ELSE plan END
      WHERE id=?`,
    event.seq,
    event.status,
    closing ? createdAt : null,
    Number(closing),
    id,
  );
  if (closing || event.kind === 'execution.unknown') clearSkillFrames(db, id);
  return event.report?.id;
}
