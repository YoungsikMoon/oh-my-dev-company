import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { builtIn } from './localDefaults.ts';
import type { DatabaseSync } from 'node:sqlite';
import {
  presets,
  type Domain,
  type DomainCommand,
  type DomainFields,
} from '../../packages/contracts/index.ts';
import { reject } from './projects.ts';

const query = readFileSync(
  new URL('../../packages/contracts/domains.sql', import.meta.url),
  'utf8',
);

export function domains(db: DatabaseSync, projectId?: string, domainId?: string): Domain[] {
  return db
    .prepare(query)
    .all(projectId ?? null, domainId ?? null)
    .map((row) => JSON.parse(String(row.domain)));
}

function conflict(message: string): never {
  return reject(message, 409);
}

function missing(): never {
  return reject('항목을 찾을 수 없습니다.', 404);
}

export function requireDomain(
  db: DatabaseSync,
  projectId: string,
  id: string,
  allowArchived = false,
) {
  const row = db
    .prepare('SELECT name,archived FROM domains WHERE projectId=? AND id=?')
    .get(projectId, id);
  if (!row) missing();
  if (row.archived && !allowArchived) conflict('보관된 도메인입니다. 복원한 뒤 변경해 주세요.');
  return row;
}

function settings(db: DatabaseSync, projectId: string, id: string, fields: DomainFields) {
  const { name, ...data } = fields;
  if (
    db
      .prepare('SELECT 1 FROM domains WHERE projectId=? AND name=? AND id<>?')
      .get(projectId, name, id)
  )
    conflict('같은 이름의 도메인이 있습니다. 보관된 도메인도 확인해 주세요.');
  if (data.relatedIds.length > 20 || data.relatedIds.includes(id))
    reject('자기 자신을 제외하고 관련 도메인을 20개까지 선택해 주세요.');
  for (const target of data.relatedIds) requireDomain(db, projectId, target, true);
  return JSON.stringify(data);
}

export function positions(
  db: DatabaseSync,
  projectId: string,
  table: 'domains' | 'boards',
  ids: string[],
) {
  const existing = new Set(
    db
      .prepare('SELECT id FROM ' + table + ' WHERE projectId=?')
      .all(projectId)
      .map((row) => row.id),
  );
  if (ids.length !== existing.size || ids.some((id) => !existing.delete(id)))
    reject('현재 프로젝트의 모든 항목을 한 번씩 선택해 주세요.');
  db.prepare('UPDATE ' + table + ' SET position=-position-1 WHERE projectId=?').run(projectId);
  const update = db.prepare('UPDATE ' + table + ' SET position=? WHERE projectId=? AND id=?');
  ids.forEach((id, index) => update.run(index, projectId, id));
}

// Only the current round can be applied. Keep its domain context fixed until
// the approval is resolved. Reordering inside a parent never moves a scope.
function canRelocate(db: DatabaseSync, projectId: string, boardId: string) {
  const busy = db
    .prepare(
      `SELECT 1 FROM posts p JOIN runs r ON p.id=r.postId
    JOIN task_channels c ON c.postId=p.id
    LEFT JOIN github_runs g ON g.runId=r.id AND g.projectId=p.projectId
    WHERE p.projectId=? AND c.boardId=? AND (r.closedAt IS NULL OR
      g.state IN ('applying','pushing','checking','unknown','waiting') OR
      (r.mode='development' AND r.status='succeeded' AND json_extract(r.settings,'$.live') IS NOT NULL
       AND NOT EXISTS(SELECT 1 FROM runs newer WHERE newer.postId=p.id AND newer.round>r.round)
       AND CASE WHEN json_valid(r.plan) THEN json_type(r.plan,'$.delivery')='object'
         AND json_extract(r.plan,'$.delivery.appliedAt') IS NULL END))
    LIMIT 1`,
    )
    .get(projectId, boardId);
  if (busy)
    conflict('진행 중이거나 승인 대기 중인 업무를 마친 뒤 채널을 이동하거나 보관해 주세요.');
}

function relocate(
  db: DatabaseSync,
  projectId: string,
  moving: string[],
  targetId: string | null,
  beforeId?: string,
) {
  if (moving.length && !targetId) reject('채널을 옮길 도메인을 선택해 주세요.');
  if (targetId) requireDomain(db, projectId, targetId);
  const all = db
    .prepare('SELECT id,domainId,name FROM boards WHERE projectId=? ORDER BY position')
    .all(projectId);
  const selected = new Set(moving);
  const remaining = all.filter((row) => !selected.has(String(row.id)));
  const at =
    beforeId === undefined
      ? remaining.length
      : remaining.findIndex((row) => row.id === beforeId && row.domainId === targetId);
  if (at < 0 || remaining.length + moving.length !== all.length) missing();
  const duplicate = db.prepare(
    'SELECT 1 FROM boards WHERE projectId=? AND domainId IS ? AND name=?',
  );
  const move = db.prepare('UPDATE boards SET domainId=? WHERE projectId=? AND id=?');
  for (const row of all) {
    if (!selected.has(String(row.id)) || row.domainId === targetId) continue;
    canRelocate(db, projectId, String(row.id));
    if (duplicate.get(projectId, targetId, row.name))
      conflict(
        '이동할 위치에 같은 이름의 채널이 있습니다. ‘' +
          row.name +
          '’ 채널의 이름을 먼저 변경해 주세요.',
      );
    move.run(targetId, projectId, row.id);
  }
  const ids = remaining.map((row) => String(row.id));
  ids.splice(at, 0, ...moving);
  positions(db, projectId, 'boards', ids);
}

// Both AI drafts and manual saves must use a verified, latest report. A
// previous report cannot prove the contents of an unapproved working copy.
export function memoryReport(
  db: DatabaseSync,
  projectId: string,
  domainId: string,
  postId: string,
  runId: string,
) {
  const report = db
    .prepare(
      `SELECT p.title,c.body,r.mode,json_extract(r.settings,'$.live') IS NOT NULL AS actual,
    CASE WHEN json_valid(r.plan) THEN json_extract(r.plan,'$.delivery.appliedAt') END AS appliedAt
    FROM projects owner JOIN domains d ON d.projectId=owner.id
    JOIN boards b ON b.domainId=d.id JOIN posts p ON p.boardId=b.id AND p.projectId=owner.id
    JOIN runs r ON r.postId=p.id JOIN comments c ON c.postId=p.id AND c.runId=r.id AND c.kind='report'
    WHERE owner.id=? AND d.id=? AND p.id=? AND r.id=? AND owner.archived=0 AND d.archived=0
      AND b.active=1 AND b.archived=0 AND r.status='succeeded' AND r.closedAt IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM runs newer WHERE newer.postId=r.postId AND newer.round>r.round)`,
    )
    .get(projectId, domainId, postId, runId) as
    | { title: string; body: string; mode: string; actual: number; appliedAt: string | null }
    | undefined;
  if (!report) conflict('이 도메인에서 완료된 업무의 최신 보고서를 선택해 주세요.');
  if (report.mode === 'development' && report.actual && !report.appliedAt)
    conflict('원본에 반영되지 않은 개발 결과는 지식으로 저장할 수 없습니다.');
  return report;
}

function remember(
  db: DatabaseSync,
  projectId: string,
  command: Extract<DomainCommand, { op: 'remember' }>,
) {
  const { domainId, text, memoryId } = command;
  const updatedAt = new Date().toISOString();
  if (memoryId) {
    const old = db
      .prepare('SELECT postId,runId FROM domain_memories WHERE domainId=? AND id=?')
      .get(domainId, memoryId);
    if (!old) missing();
    if (command.postId && (old.postId !== command.postId || old.runId !== command.runId))
      reject('기존 지식의 근거 업무를 바꿀 수 없습니다.');
    if (old.postId) memoryReport(db, projectId, domainId, String(old.postId), String(old.runId));
    db.prepare(
      'UPDATE domain_memories SET text=?,updatedAt=?,needsReview=0 WHERE domainId=? AND id=?',
    ).run(text, updatedAt, domainId, memoryId);
    return;
  }
  if (command.postId && command.runId) {
    memoryReport(db, projectId, domainId, command.postId, command.runId);
    if (
      db
        .prepare('SELECT 1 FROM domain_memories WHERE domainId=? AND runId=?')
        .get(domainId, command.runId)
    )
      conflict('이 보고서에서 등록한 지식이 있습니다. 기존 항목을 수정해 주세요.');
  }
  if (db.prepare('SELECT 1 FROM domain_memories WHERE domainId=? LIMIT 1 OFFSET 39').get(domainId))
    conflict('도메인별 지식은 40개까지 저장됩니다. 오래된 지식을 정리해 주세요.');
  db.prepare(
    'INSERT INTO domain_memories(id,domainId,text,updatedAt,postId,runId) VALUES(?,?,?,?,?,?)',
  ).run(randomUUID(), domainId, text, updatedAt, command.postId ?? null, command.runId ?? null);
}

// configure owns the immediate transaction, idempotency, optimistic version
// check, version increment and project.changed event for the whole batch.
export function changeDomain(
  db: DatabaseSync,
  projectId: string,
  command: DomainCommand,
): string | undefined {
  if (command.op === 'create') {
    const batch = command.items.map((item) => ({ item, id: randomUUID() }));
    const current = Number(
      db.prepare('SELECT count(*) n FROM domains WHERE projectId=?').get(projectId)!.n,
    );
    if (current + batch.length > 1000)
      reject('한 프로젝트에서 도메인을 1,000개까지 관리할 수 있습니다.');
    const board =
      db.prepare(`INSERT INTO boards(id,projectId,domainId,name,icon,workflow,collaboration,position)
      VALUES(?,?,?,?,?,?,?,(SELECT count(*) FROM boards WHERE projectId=?))`);
    for (const [index, { item, id }] of batch.entries()) {
      const { presets: flows, relatedNames, ...fields } = item;
      db.prepare('INSERT INTO domains(id,projectId,name,position,settings) VALUES(?,?,?,?,?)').run(
        id,
        projectId,
        item.name,
        current + index,
        settings(db, projectId, id, fields),
      );
      for (const flow of flows) {
        const preset = presets[flow];
        board.run(
          randomUUID(),
          projectId,
          id,
          builtIn(preset.name),
          preset.icon,
          flow,
          builtIn(preset.collaboration),
          projectId,
        );
      }
    }
    for (const { id, item } of batch) {
      const { presets: _, relatedNames, ...fields } = item;
      if (!relatedNames?.length) continue;
      const links = relatedNames.map(
        (name) => batch.find((row) => row.item.name === name)?.id ?? missing(),
      );
      fields.relatedIds = [...new Set([...fields.relatedIds, ...links])];
      db.prepare('UPDATE domains SET settings=? WHERE id=?').run(
        settings(db, projectId, id, fields),
        id,
      );
    }
    return batch[0].id;
  }
  if (command.op === 'order') {
    positions(db, projectId, 'domains', command.ids);
    return;
  }
  if (command.op === 'move') {
    const board = db
      .prepare('SELECT domainId FROM boards WHERE projectId=? AND id=?')
      .get(projectId, command.boardId);
    if (!board) missing();
    if (board.domainId) requireDomain(db, projectId, String(board.domainId));
    relocate(db, projectId, [command.boardId], command.targetId, command.beforeId);
    return command.targetId ?? undefined;
  }
  const id = command.domainId;
  const domain = requireDomain(
    db,
    projectId,
    id,
    command.op === 'archive' || command.op === 'delete',
  );
  if (command.op === 'update') {
    db.prepare('UPDATE domains SET name=?,settings=? WHERE id=?').run(
      command.fields.name,
      settings(db, projectId, id, command.fields),
      id,
    );
  } else if (command.op === 'remember') {
    remember(db, projectId, command);
  } else if (command.op === 'forget') {
    if (
      !db.prepare('DELETE FROM domain_memories WHERE domainId=? AND id=?').run(id, command.memoryId)
        .changes
    )
      missing();
  } else {
    const children = db
      .prepare('SELECT id FROM boards WHERE projectId=? AND domainId=? ORDER BY position')
      .all(projectId, id)
      .map((row) => String(row.id));
    if (command.op === 'archive') {
      if (command.archived) {
        for (const child of children) canRelocate(db, projectId, child);
        if (
          !db
            .prepare(
              `SELECT 1 FROM boards b LEFT JOIN domains d ON b.domainId=d.id
           WHERE b.projectId=? AND b.active=1 AND b.archived=0 AND b.domainId IS NOT ? AND coalesce(d.archived,0)=0`,
            )
            .get(projectId, id)
        )
          conflict('사용 중인 채널을 하나 이상 남겨 주세요.');
      }
      db.prepare('UPDATE domains SET archived=? WHERE id=?').run(+command.archived, id);
    } else {
      if (command.confirmName !== domain.name) reject('도메인 이름을 정확히 입력해 주세요.');
      if (command.targetId === id) reject('삭제할 도메인 이외의 위치를 선택해 주세요.');
      relocate(db, projectId, children, command.targetId);
      db.prepare('DELETE FROM domains WHERE id=?').run(id);
      db.prepare(
        `UPDATE domains SET settings=json_set(settings,'$.relatedIds',
        json((SELECT json_group_array(value) FROM json_each(settings,'$.relatedIds') WHERE value<>?)))
        WHERE projectId=? AND EXISTS(SELECT 1 FROM json_each(settings,'$.relatedIds') WHERE value=?)`,
      ).run(id, projectId, id);
      const ids = db
        .prepare('SELECT id FROM domains WHERE projectId=? ORDER BY position')
        .all(projectId);
      positions(
        db,
        projectId,
        'domains',
        ids.map((row) => String(row.id)),
      );
      return;
    }
  }
  return id;
}
