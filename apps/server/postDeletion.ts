import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FolderInfo } from '../../packages/contracts/index.ts';
import type { Snapshot } from './delivery.ts';
import { planWorkspaces, removeWorkspace } from './postWorkspaces.ts';
import { activeBoard, fields, reject } from './projects.ts';
import { clearSkillFrames } from './skillFrames.ts';

function confirmation(raw: unknown) {
  const { expectedVersion, expectedRound, confirmNumber, expectedLastCommentId } = fields(raw, [
    'expectedVersion',
    'expectedRound',
    'confirmNumber',
    'expectedLastCommentId',
  ]);
  if (
    [expectedVersion, expectedRound, confirmNumber].some(
      (n) => typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1,
    ) ||
    (expectedLastCommentId !== null &&
      (typeof expectedLastCommentId !== 'string' ||
        !expectedLastCommentId.trim() ||
        expectedLastCommentId.length > 200))
  )
    reject('삭제할 업무와 마지막 대화를 다시 확인해 주세요.');
  return { expectedVersion, expectedRound, confirmNumber, expectedLastCommentId };
}

function erase(db: DatabaseSync, key: string, postId: string, raw: unknown) {
  const request = confirmation(raw);
  const hash = createHash('sha256')
    .update(JSON.stringify(['delete-post', postId, request]))
    .digest('hex');
  const prior = db.prepare('SELECT hash,result FROM project_commands WHERE key=?').get(key);
  if (prior?.hash === hash) return { ...JSON.parse(String(prior.result)), postId, deleted: true };
  if (prior || db.prepare('SELECT 1 FROM commands WHERE key=?').get(key))
    reject('이미 사용한 요청 키입니다.', 409);

  const post = db
    .prepare(
      `SELECT number,projectId,boardId,version,
      (SELECT id FROM comments WHERE postId=p.id ORDER BY rowid DESC LIMIT 1) lastCommentId
     FROM posts p WHERE p.id=?`,
    )
    .get(postId);
  if (!post) reject('삭제할 업무를 찾을 수 없습니다.', 404);
  const projectId = String(post.projectId);
  if (
    db
      .prepare(
        "SELECT 1 FROM github_runs g JOIN runs r ON r.id=g.runId WHERE r.postId=? AND g.state IN ('applying','pushing','checking','unknown')",
      )
      .get(postId)
  )
    reject('GitHub 반영과 원격 대조가 끝난 뒤 삭제할 수 있습니다.', 409);
  const board = activeBoard(db, projectId, String(post.boardId));
  const rounds = db
    .prepare(
      `SELECT id,round,closedAt,status,mode,json_type(settings,'$.live') AS live,
       CASE WHEN json_valid(plan) THEN json_extract(plan,'$.delivery') END AS delivery
     FROM runs WHERE postId=? ORDER BY round`,
    )
    .all(postId);
  if (
    rounds.some(
      (r) => !r.closedAt || !['succeeded', 'failed', 'cancelled'].includes(String(r.status)),
    )
  )
    reject(
      '진행 중인 업무는 삭제할 수 없습니다. 작업이 끝나거나 중단된 뒤 다시 시도해 주세요.',
      409,
    );
  if (
    post.number !== request.confirmNumber ||
    post.version !== request.expectedVersion ||
    rounds.at(-1)?.round !== request.expectedRound ||
    post.lastCommentId !== request.expectedLastCommentId
  )
    reject('업무나 대화가 바뀌었습니다. 최신 내용을 확인한 뒤 다시 삭제해 주세요.', 409);

  // A failed or cancelled live run can have a workspace even without a delivery.
  // Never take a filesystem path or run ID from the delete request.
  const development = rounds.filter((r) => r.mode === 'development' && r.live === 'object');
  const expected: Record<string, Snapshot> = Object.create(null);
  for (const run of development) {
    if (run.delivery) expected[String(run.id)] = JSON.parse(String(run.delivery));
  }
  const roots = db
    .prepare('SELECT folder FROM projects WHERE folder IS NOT NULL')
    .all()
    .flatMap(({ folder }) => {
      const info: FolderInfo = JSON.parse(String(folder));
      return [info.path, info.gitRoot, info.gitCommon].filter((p): p is string => !!p);
    });
  const copies = planWorkspaces(
    db.location(),
    board.folder ? JSON.parse(String(board.folder)).path : null,
    development.map((r) => String(r.id)),
    roots,
    expected,
  );

  // Retire request keys so a delayed retry cannot recreate the task. No task
  // body, post ID, comment ID, or run ID is retained in the receipts.
  db.prepare(
    `INSERT INTO project_commands(key,hash,result)
              SELECT key,'','{}' FROM commands WHERE postId=?`,
  ).run(postId);
  for (const run of rounds) clearSkillFrames(db, String(run.id));
  // The composite foreign keys also remove the chat images and domain memories
  // tied to these comments or reports, leaving manual knowledge intact.
  for (const table of ['commands', 'events', 'comments', 'runs'])
    db.prepare('DELETE FROM ' + table + ' WHERE postId=?').run(postId);
  db.prepare('DELETE FROM posts WHERE id=?').run(postId);
  const result = { projectId, removedWorkspaces: copies.length };
  db.prepare('INSERT INTO project_commands(key,hash,result) VALUES(?,?,?)').run(
    key,
    hash,
    JSON.stringify(result),
  );
  db.prepare("INSERT INTO events(projectId,kind,createdAt) VALUES(?,'project.changed',?)").run(
    projectId,
    new Date().toISOString(),
  );

  // Complete all checks and SQL statements before any removal. Missing copies
  // on a later retry are fine. Never report success if cleanup is blocked.
  for (const copy of copies) removeWorkspace(copy);
  return { ...result, postId, deleted: true };
}

// Both HTTP servers use the same writer lock as follow-ups and original approval.
export function deletePost(db: DatabaseSync, key: string, postId: string, raw: unknown) {
  if (!key.trim() || !postId.trim()) reject('업무와 요청 번호를 확인해 주세요.');
  try {
    db.exec('BEGIN IMMEDIATE');
    const result = erase(db, key, postId, raw);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    const code = (error as { errcode?: number }).errcode;
    if (code && [5, 6].includes(code & 255))
      reject('다른 작업이 저장 중입니다. 잠시 후 다시 삭제해 주세요.', 409);
    throw error;
  }
}
