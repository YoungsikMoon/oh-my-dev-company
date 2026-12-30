import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { DirectorRequest, DirectorResponse } from '../../packages/contracts/director.ts';
import type { PostDetail } from '../../packages/contracts/index.ts';
import { chatFiles, chatImages, decodeAttachments, saveImages } from './chatImages.ts';
import { reject } from './projects.ts';
import { excerpt, type ConversationFacts } from './directorModel.ts';

// Project names are covered by the same opt-in as new task discussions.
// Aggregate only this round's confirmed push events. Neither log lines,
// remote names, workflow labels nor any endpoint or URL enters the prompt.
export function conversationFacts(db: DatabaseSync, post: PostDetail): ConversationFacts {
  const project = excerpt(
    String(db.prepare('SELECT name FROM projects WHERE id=?').get(post.projectId)!.name),
    60,
  );
  if (!post.githubState) return { project, ci: [] };
  const rows = db
    .prepare(
      `SELECT f.value->>'$.status' AS status, f.value->>'$.attempt' AS attempt,
      f.value->>'$.minutes' AS minutes, f.value->>'$.cost' AS cost,
      count(*) AS jobCount, sum((j.value->>'$.status')='success') AS passed,
      CASE WHEN count(*)=count(j.value->>'$.seconds') THEN sum(j.value->>'$.seconds') END AS seconds
    FROM github_runs g JOIN json_each(g.data,'$.results') f JOIN json_each(f.value,'$.jobs') j
    WHERE g.projectId=? AND g.runId=? AND g.data->>'$.scope.context.postId'=?
      AND g.data->>'$.scope.context.run'=g.runId AND g.data->>'$.scope.context.projectId'=g.projectId
      AND g.data->>'$.commit'=g.data->>'$.scope.delivery.commit'
      AND f.value->>'$.event'='push'
      AND f.value->>'$.status' IN ('waiting','running','succeeded','failed','cancelled')
    GROUP BY f.key ORDER BY f.key LIMIT 6`,
    )
    .all(post.projectId, post.runId, post.id);
  const numeric = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
  return {
    project,
    ci: rows.map((row) => ({
      status: String(row.status),
      attempt: numeric(row.attempt),
      jobCount: Number(row.jobCount),
      passed: Number(row.passed),
      jobSeconds: numeric(row.seconds),
      estimatedMinutes: numeric(row.minutes),
      estimatedCost: numeric(row.cost),
    })),
  };
}

export function requestHash(postId: string, request: DirectorRequest) {
  // The replacer whitelist also applies to nested objects. Include both file
  // fields so changing a name or its contents cannot replay an earlier answer.
  return createHash('sha256')
    .update(JSON.stringify([postId, request], [...Object.keys(request), 'name', 'text'].sort()))
    .digest('hex');
}

export function priorAnswer(
  db: DatabaseSync,
  postId: string,
  key: string,
  hash: string,
): DirectorResponse | undefined {
  const row = db
    .prepare(
      `SELECT d.requestHash,d.state,d.kind,d.workflow,d.mode,d.commentId,d.answerId,a.body
    FROM director_messages d LEFT JOIN comments a ON a.postId=d.postId AND a.id=d.answerId
    WHERE d.postId=? AND d.requestKey=?`,
    )
    .get(postId, key);
  if (!row) return;
  if (row.requestHash !== hash) reject('이 요청 번호로 이미 다른 메시지가 접수됐습니다.', 409);
  if (row.state !== 'completed' || !row.body)
    reject('이미 접수한 메시지입니다. 대화에서 처리 상태를 확인하세요.', 409);
  return {
    postId,
    commentId: row.commentId,
    answerId: row.answerId,
    kind: row.kind,
    text: row.body,
    workflow: row.workflow,
    mode: row.mode,
  } as DirectorResponse;
}

// Local notes stay private even if the owner shared their text once. Only
// include the explicit target on this turn, never its parent or attachments.
// A failed/cancelled owner message also stays outside other turns' history.
export function prepareTurn(db: DatabaseSync, post: PostDetail, input: DirectorRequest) {
  const privateNotes = new Set(
    db
      .prepare(
        `SELECT c.id FROM comments c
      JOIN commands k ON k.postId=c.postId AND k.commentId=c.id
      WHERE c.postId=? AND c.kind IN ('note','reply')`,
      )
      .all(post.id)
      .map((row) => row.id),
  );
  const incomplete = new Set(
    db
      .prepare("SELECT commentId FROM director_messages WHERE postId=? AND state<>'completed'")
      .all(post.id)
      .map((row) => row.commentId),
  );
  const request = { ...input };
  if (request.retryCommentId) {
    const original = db
      .prepare(
        `SELECT d.sharedCommentId,c.body,c.parentId,i.images
      FROM director_messages d JOIN comments c ON c.postId=d.postId AND c.id=d.commentId
      LEFT JOIN chat_images i ON i.postId=d.postId AND i.commentId=d.commentId AND c.id IS NOT d.sharedCommentId
      WHERE d.postId=? AND d.commentId=? AND d.runId=? AND d.state IN ('failed','cancelled')`,
      )
      .get(post.id, request.retryCommentId, post.runId);
    if (!original) reject('이번 회차에 실패하거나 취소된 메시지만 다시 요청할 수 있습니다.', 409);
    if (original.sharedCommentId) request.shareCommentId = String(original.sharedCommentId);
    if (original.sharedCommentId !== request.retryCommentId) {
      request.text = String(original.body);
      if (original.parentId) request.parentId = String(original.parentId);
    }
    const { images, files } = original.images
      ? decodeAttachments(String(original.images))
      : { images: [], files: [] };
    if (!!images.length !== !!request.shareImages || !!files.length !== !!request.shareFiles)
      reject('이 메시지의 첨부 자료를 다시 보낼지 확인해 주세요.');
    if (images.length) request.images = chatImages(images);
    if (files.length) request.files = chatFiles(files, images.length);
  }
  let existingId = request.retryCommentId;
  if (request.shareCommentId) {
    const target = post.comments.find((c) => c.id === request.shareCommentId);
    if (!target || !privateNotes.has(target.id))
      reject('이 업무에서 직접 남긴 로컬 댓글만 선택해 주세요.', 409);
    if (!request.text) {
      request.text = target.body;
      existingId = target.id;
    } else {
      request.parentId = target.id;
    }
  }
  if (
    request.parentId &&
    request.parentId !== request.shareCommentId &&
    (privateNotes.has(request.parentId) || incomplete.has(request.parentId))
  )
    reject(
      '이 글은 AI 대화에 포함되지 않았습니다. 글을 선택해 전송하거나 다시 요청해 주세요.',
      409,
    );
  const comments = post.comments.flatMap((c) => {
    if (c.id === request.shareCommentId && c.id === request.parentId)
      return [{ ...c, imageCount: undefined, fileCount: undefined }];
    return privateNotes.has(c.id) || incomplete.has(c.id) ? [] : [c];
  });
  return { request, existingId, shared: { ...post, comments } };
}

function notify(db: DatabaseSync, postId: string, now: string) {
  db.prepare('UPDATE posts SET updatedAt=? WHERE id=?').run(now, postId);
  db.prepare("INSERT INTO events(postId,kind,createdAt) VALUES(?,'comment.created',?)").run(
    postId,
    now,
  );
}

export function appendOwner(db: DatabaseSync, post: PostDetail, req: DirectorRequest) {
  const commentId = randomUUID();
  const parent = post.comments.find((c) => c.id === req.parentId);
  db.prepare(
    'INSERT INTO comments(id,postId,runId,parentId,kind,body,createdAt) VALUES(?,?,?,?,?,?,?)',
  ).run(
    commentId,
    post.id,
    parent?.runId ?? post.runId,
    parent?.id ?? null,
    parent ? 'reply' : 'note',
    req.text,
    new Date().toISOString(),
  );
  if (req.images || req.files) saveImages(db, post.id, req.images ?? [], commentId, req.files);
  return commentId;
}

export function appendAnswer(db: DatabaseSync, post: PostDetail, commentId: string, text?: string) {
  const now = new Date().toISOString();
  const answerId = text ? 'director-' + randomUUID() : undefined;
  if (answerId)
    db.prepare(
      "INSERT INTO comments(id,postId,runId,parentId,kind,body,createdAt) VALUES(?,?,?,?, 'reply',?,?)",
    ).run(answerId, post.id, post.runId, commentId, text!, now);
  notify(db, post.id, now);
  return { commentId, answerId };
}

// Called inside the same transaction as the request key reservation. No model
// call starts before this durable owner message and its attachment are visible.
export function receive(
  db: DatabaseSync,
  post: PostDetail,
  request: DirectorRequest,
  existingId: string | undefined,
  key: string,
  hash: string,
) {
  if (
    db
      .prepare("SELECT 1 FROM director_messages WHERE postId=? AND state IN ('reading','writing')")
      .get(post.id)
  )
    reject('이 업무에서 기술이사가 답변하고 있습니다. 답변 후 다시 시도해 주세요.', 409);
  const commentId = existingId ?? appendOwner(db, post, request);
  const now = new Date().toISOString();
  const saved = request.retryCommentId
    ? db
        .prepare(
          `UPDATE director_messages SET state='reading',requestKey=?,requestHash=?,updatedAt=?,error='',preview=''
      WHERE postId=? AND commentId=? AND runId=? AND state IN ('failed','cancelled')`,
        )
        .run(key, hash, now, post.id, commentId, post.runId)
    : db
        .prepare(
          `INSERT INTO director_messages(commentId,postId,runId,requestKey,requestHash,state,sharedCommentId,updatedAt)
      VALUES(?,?,?,?,?,'reading',?,?) ON CONFLICT(commentId) DO NOTHING`,
        )
        .run(commentId, post.id, post.runId, key, hash, request.shareCommentId ?? null, now);
  if (!saved.changes) reject('이미 전달한 글입니다. 대화에서 처리 상태를 확인하세요.', 409);
  notify(db, post.id, now);
  return commentId;
}

const active = "postId=? AND requestKey=? AND state IN ('reading','writing')";

export function finish(
  db: DatabaseSync,
  post: PostDetail,
  key: string,
  commentId: string,
  answer: DirectorResponse,
) {
  const saved = appendAnswer(db, post, commentId, answer.text);
  const update = db
    .prepare(
      `UPDATE director_messages SET state='completed',kind=?,mode=?,workflow=?,answerId=?,preview='',updatedAt=? WHERE ${active}`,
    )
    .run(
      answer.kind,
      answer.mode,
      answer.workflow,
      saved.answerId!,
      new Date().toISOString(),
      post.id,
      key,
    );
  if (!update.changes) reject('취소되었거나 이전 시도에 대한 답변입니다.', 409);
  return { ...answer, ...saved };
}

export function failTurn(
  db: DatabaseSync,
  postId: string,
  key: string,
  cancelled: boolean,
  error: string,
) {
  const now = new Date().toISOString();
  const saved = db
    .prepare(`UPDATE director_messages SET state=?,preview='',error=?,updatedAt=? WHERE ${active}`)
    .run(cancelled ? 'cancelled' : 'failed', error, now, postId, key);
  if (saved.changes)
    db.prepare("INSERT INTO events(postId,kind,createdAt) VALUES(?,'director.failed',?)").run(
      postId,
      now,
    );
}

// Only accept an ordered, quoted public text field. Never expose JSON,
// untrusted keys, a split escape sequence or an unfinished sensitive word.
function safePrefix(raw: string) {
  const match =
    /^\s*\{\s*"kind"\s*:\s*"(?:answer|clarify|draft|revise|follow|supplement|separate|opinion|resume|review)"\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)(")?/.exec(
      raw,
    );
  if (!match) return '';
  let text: string;
  try {
    text = JSON.parse('"' + match[1] + '"');
  } catch {
    return '';
  }
  if (text.length > 2600 || /[\0\p{Cs}]/u.test(text) || excerpt(text, text.length) !== text.trim())
    return '';
  return match[2] ? text.trim() : text.slice(0, -32).replace(/\S*$/, '').trim();
}

// The single-writer slot is in SQLite so cancellation and retries also work
// when the Rust service and this Codex worker have separate connections.
export function trackTurn(db: DatabaseSync, postId: string, key: string) {
  const stop = new AbortController();
  const current = db.prepare('SELECT 1 FROM director_messages WHERE ' + active);
  const update = db.prepare(
    "UPDATE director_messages SET state='writing',preview=?,updatedAt=? WHERE " + active,
  );
  let raw = '',
    last: string | undefined;
  function poll() {
    try {
      if (raw.length) {
        const preview = safePrefix(raw);
        if (preview !== last) {
          last = preview;
          if (!update.run(preview, new Date().toISOString(), postId, key).changes) stop.abort();
          return;
        }
      }
      if (!current.get(postId, key)) stop.abort();
    } catch {
      stop.abort();
    }
  }
  const timer = setInterval(poll, 180);
  return {
    signal: stop.signal,
    dispose: () => clearInterval(timer),
    onDelta(delta: string) {
      if (raw.length + delta.length > 20000) reject('기술이사 응답이 너무 깁니다.', 409);
      raw += delta;
      if (last === undefined) poll();
    },
  };
}
