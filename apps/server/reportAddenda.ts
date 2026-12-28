import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { activeBoard, fields, reject } from './projects.ts';

function identifier(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value))
    reject('보완할 업무와 보고서를 확인해 주세요.');
  return value;
}

function version(value: unknown) {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value >= Number.MAX_SAFE_INTEGER
  )
    reject('보고서 버전을 확인해 주세요.');
  return value;
}

// Accept only the text of a stored director proposal. This operation has no
// authority to mark work complete, verify facts or start another round.
export function acceptSupplement(
  db: DatabaseSync,
  tx: <T>(work: () => T) => T,
  postId: string,
  key: string,
  raw: unknown,
) {
  const input = fields(raw, [
    'runId',
    'reportId',
    'answerId',
    'expectedVersion',
    'expectedReportVersion',
    'expectedLastCommentId',
  ]);
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(key)) reject('요청 번호를 확인해 주세요.');
  const runId = identifier(input.runId);
  const reportId = identifier(input.reportId);
  const answerId = identifier(input.answerId);
  const expectedVersion = version(input.expectedVersion);
  const expectedReportVersion = version(input.expectedReportVersion);
  const lastComment = identifier(input.expectedLastCommentId);
  const hash = createHash('sha256')
    .update(
      JSON.stringify([
        'report-addenda',
        postId,
        runId,
        reportId,
        answerId,
        expectedVersion,
        expectedReportVersion,
        lastComment,
      ]),
    )
    .digest('hex');
  return tx(() => {
    const saved = db.prepare('SELECT hash FROM commands WHERE key=?').get(key);
    if (saved?.hash === hash) return { postId, runId };
    if (saved || db.prepare('SELECT 1 FROM project_commands WHERE key=?').get(key))
      reject('이미 다른 요청에 사용된 번호입니다.', 409);

    // Re-read the round, exact reply and visible revision together under the
    // office writer lock. A shared message may predate this report, its answer cannot.
    const row = db
      .prepare(
        `
      SELECT p.projectId,p.boardId,d.commentId,a.body
      FROM posts p
      JOIN runs r ON r.postId=p.id AND r.round=(SELECT max(round) FROM runs WHERE postId=p.id)
      JOIN comments report ON report.postId=p.id AND report.runId=r.id AND report.kind='report'
      JOIN director_messages d ON d.postId=p.id AND d.runId=r.id
      JOIN comments a ON a.id=d.answerId AND a.postId=p.id AND a.runId=r.id AND a.parentId=d.commentId
      WHERE p.id=? AND p.version=? AND r.id=? AND r.closedAt IS NOT NULL AND report.id=?
        AND d.state='completed' AND d.kind='supplement' AND a.id=? AND a.kind='reply'
        AND a.id GLOB 'director-*' AND a.rowid>report.rowid AND length(trim(a.body))>0
        AND (SELECT id FROM comments WHERE postId=p.id ORDER BY rowid DESC LIMIT 1)=?
        AND coalesce((SELECT max(version) FROM report_addenda WHERE reportId=report.id),1)=?
        AND NOT EXISTS(SELECT 1 FROM report_addenda WHERE answerId=a.id)
        AND NOT EXISTS(SELECT 1 FROM report_addenda WHERE reportId=report.id AND createdAt>a.createdAt)
    `,
      )
      .get(postId, expectedVersion, runId, reportId, answerId, lastComment, expectedReportVersion);
    if (!row) reject('보고서나 대화가 변경됐습니다. 최신 보완 제안을 확인해 주세요.', 409);
    activeBoard(db, String(row.projectId), String(row.boardId));
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO report_addenda(id,postId,runId,reportId,version,answerId,commentId,body,createdAt)
                VALUES(?,?,?,?,?,?,?,?,?)`,
    ).run(
      randomUUID(),
      postId,
      runId,
      reportId,
      expectedReportVersion + 1,
      answerId,
      row.commentId,
      row.body,
      now,
    );
    db.prepare('UPDATE posts SET updatedAt=? WHERE id=?').run(now, postId);
    db.prepare("INSERT INTO events(postId,kind,createdAt) VALUES(?,'report.supplemented',?)").run(
      postId,
      now,
    );
    db.prepare('INSERT INTO commands(key,hash,postId,runId) VALUES(?,?,?,?)').run(
      key,
      hash,
      postId,
      runId,
    );
    return { postId, runId };
  });
}
