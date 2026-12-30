import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { TeamUsage } from '../../packages/contracts/ai.ts';
import type { LiveChoice } from '../../packages/contracts/index.ts';
import { reject } from './projects.ts';

const query = readFileSync(
  new URL('../../packages/contracts/team-usage-read.sql', import.meta.url),
  'utf8',
);
export function teamUsage(db: DatabaseSync, project: string): TeamUsage {
  const row = db.prepare(query).get({ ':project': project })!;
  return JSON.parse(String(row.usage)) as TeamUsage;
}

export function dailyLimit(value: unknown) {
  if (value === undefined || value === 0) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 3 || value > 10000)
    return reject('팀 일일 한도는 3~10,000회 또는 무제한(0)을 선택하세요.');
  return value;
}

function capacity(usage: TeamUsage, limit: number, minimum: number) {
  const left = limit - usage.calls - usage.held;
  if (left < minimum)
    reject(
      '프로젝트 일일 팀 호출 한도 부족 · ' +
        usage.calls +
        '/' +
        limit +
        '회 사용' +
        (usage.held ? ' · 진행 중인 업무에 ' + usage.held + '회 확보' : '') +
        ' · 독립 QA까지 ' +
        minimum +
        '회가 필요합니다. 진행 상황과 한도를 확인해 주세요.',
      409,
    );
  return left;
}

// A fixed legacy team must not be silently switched to another size.
// Automatic plans may use fewer turns, but always keep room for independent QA.
export function dailyTurns(
  db: DatabaseSync,
  project: string,
  choice: LiveChoice,
  limit: number | undefined,
) {
  const cap = dailyLimit(limit);
  if (!cap) return choice.turns;
  const left = capacity(teamUsage(db, project), cap, choice.auto ? 3 : choice.turns);
  return Math.min(left, choice.turns);
}

const conflict = () => reject('업무 호출 예약이 달라졌습니다. 중복 호출을 중단했습니다.', 409);

// Run inside the queue's owner-checked BEGIN IMMEDIATE. The plan is discarded
// at completion. A fresh queue cannot reuse an interrupted round's reservation.
export function reserveTeam(
  db: DatabaseSync,
  project: string,
  id: string,
  choice: LiveChoice,
  limit: number | undefined,
) {
  if (!db.isTransaction) return conflict();
  const cap = dailyLimit(limit);
  const usage = teamUsage(db, project);
  const total = cap
    ? Math.min(choice.turns, capacity(usage, cap, choice.auto ? 3 : choice.turns))
    : choice.turns;
  if (
    db
      .prepare(
        `UPDATE runs SET plan=json_set(plan,'$.daily',json_object('day',?,'total',?,'used',0))
      WHERE id=? AND status='running' AND closedAt IS NULL AND json_type(plan,'$.daily') IS NULL
      AND EXISTS(SELECT 1 FROM posts p WHERE p.id=runs.postId AND p.projectId=?)`,
      )
      .run(usage.day, total, id, project).changes !== 1
  )
    return conflict();
  return total;
}

// The caller checks ownership, the saved policy stamp and (for an automatic
// goal) its remaining allowance in this same transaction. Duplicate ordinals
// fail before dispatch. Provider activity runs outside the transaction.
export function debitTeam(
  db: DatabaseSync,
  project: string,
  id: string,
  ordinal: number,
  limit: number | undefined,
) {
  if (!db.isTransaction) return conflict();
  const cap = dailyLimit(limit);
  const row = db
    .prepare(
      `UPDATE runs SET plan=json_set(plan,'$.daily.used',?,'$.daily.day',date('now','+9 hours'))
    WHERE id=? AND status='running' AND closedAt IS NULL AND json_extract(plan,'$.daily.used')=?
    AND json_extract(plan,'$.daily.total')>=? AND EXISTS(SELECT 1 FROM posts p WHERE p.id=runs.postId AND p.projectId=?)
    RETURNING json_extract(plan,'$.daily.day') AS day`,
    )
    .get(ordinal, id, ordinal - 1, ordinal, project);
  if (typeof row?.day !== 'string') return conflict();
  if (cap) {
    // On a KST date change this also re-acquires the remaining QA capacity
    // against the new day's counter. Roll back both changes on contention.
    const after = teamUsage(db, project);
    if (after.day !== row.day)
      reject('일일 팀 호출 한도 초기화 시점과 겹쳤습니다. 사용량을 확인해 주세요.', 409);
    capacity(after, cap, 1);
  }
  db.prepare(
    `INSERT INTO project_team_usage(projectId,day,calls) VALUES(?,?,1)
    ON CONFLICT(projectId,day) DO UPDATE SET calls=calls+1`,
  ).run(project, row.day);
  return row.day;
}

// An exception or lost response never gives the call back. Count only a
// provider's final usage sample rather than summing cumulative stream events.
export function recordTeamReply(
  db: DatabaseSync,
  project: string,
  day: string,
  tokens: number | undefined,
) {
  const known = typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= 0;
  if (
    db
      .prepare(
        `UPDATE project_team_usage SET replies=replies+1, known=known+?, tokens=tokens+?
      WHERE projectId=? AND day=? AND replies<calls`,
      )
      .run(Number(known), known ? tokens : 0, project, day).changes !== 1
  )
    return conflict();
}
