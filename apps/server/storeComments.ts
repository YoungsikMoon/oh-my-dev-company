import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { chatFiles, chatImages, saveImages, claimImages, decodeAttachments } from './chatImages.ts';
import { activeBoard, fields, reject } from './projects.ts';
import { command, execute, fail, now, one, required, transaction } from './storeDb.ts';
import { completionCandidate, getPost, type CompletionInput } from './storeQueries.ts';

export function cancelDirector(
  db: DatabaseSync,
  postId: string,
  key: string,
  commentId: string,
  requestKey: string,
) {
  return command(db, key, ['director-cancel', postId, commentId, requestKey], () => {
    const time = now();
    const changed = db
      .prepare(
        `UPDATE director_messages SET state='cancelled', preview='',error='',updatedAt=?
         WHERE postId=? AND commentId=? AND requestKey=? AND state IN ('reading','writing')`,
      )
      .run(time, postId, commentId, requestKey);
    if (!changed.changes)
      fail(409, '이미 처리가 끝났거나 변경된 요청입니다. 대화를 확인해 주세요.');
    execute(
      db,
      "INSERT INTO events(postId,kind,createdAt) VALUES(?,'director.cancelled',?)",
      postId,
      time,
    );
    return { postId };
  });
}

export function stageChatImages(db: DatabaseSync, postId: string, body: unknown) {
  const data = fields(body, ['images', 'files']);
  const images = data.images === undefined ? [] : chatImages(data.images);
  const files = data.files === undefined ? [] : chatFiles(data.files, images.length);
  if (!images.length && !files.length) reject('첨부할 이미지나 파일을 선택하세요.');
  return transaction(db, () => {
    const post = getPost(db, postId);
    activeBoard(db, post.projectId, post.boardId);
    execute(db, 'DELETE FROM chat_images WHERE expiresAt<=?', Date.now());
    return saveImages(db, postId, images, undefined, files);
  });
}

export function commentAttachments(db: DatabaseSync, postId: string, commentId: string) {
  const row = required(
    one<{ images: string }>(
      db,
      'SELECT images FROM chat_images WHERE postId=? AND commentId=?',
      postId,
      commentId,
    ),
  );
  return decodeAttachments(row.images);
}

export function comment(
  db: DatabaseSync,
  key: string,
  postId: string,
  body: string,
  parentId?: string,
  chatImagesId?: string,
) {
  return command(
    db,
    key,
    [
      'comment',
      postId,
      body,
      parentId,
      ...(chatImagesId === undefined ? [] : ['images', chatImagesId]),
    ],
    () => {
      const post = getPost(db, postId);
      activeBoard(db, post.projectId, post.boardId);
      const runId =
        parentId === undefined
          ? post.runId
          : required(
              one<{ runId: string }>(
                db,
                'SELECT runId FROM comments WHERE postId=? AND id=?',
                postId,
                parentId,
              ),
            ).runId;
      const commentId = randomUUID();
      const createdAt = now();
      execute(
        db,
        `INSERT INTO comments(id,postId,runId,parentId,kind,body,createdAt)
        VALUES(?,?,?,?,?,?,?)`,
        commentId,
        postId,
        runId,
        parentId ?? null,
        parentId ? 'reply' : 'note',
        body,
        createdAt,
      );
      claimImages(db, postId, commentId, chatImagesId);
      execute(db, 'UPDATE posts SET updatedAt=? WHERE id=?', createdAt, postId);
      execute(
        db,
        `INSERT INTO events(postId,kind,createdAt) VALUES(?,'comment.created',?)`,
        postId,
        createdAt,
      );
      return { postId, commentId };
    },
  );
}

export function read(db: DatabaseSync, key: string, commentId: string) {
  return command(db, key, ['read', commentId], () => {
    const { postId, readAt } = required(
      one<{ postId: string; readAt: string | null }>(
        db,
        "SELECT postId,readAt FROM comments WHERE id=? AND kind='report'",
        commentId,
      ),
    );
    if (!readAt) {
      const time = now();
      execute(db, 'UPDATE comments SET readAt=? WHERE id=?', time, commentId);
      execute(
        db,
        `INSERT INTO events(postId,kind,createdAt) VALUES(?,'report.read',?)`,
        postId,
        time,
      );
    }
    return { postId, commentId };
  });
}

export function completion(db: DatabaseSync, key: string, postId: string, input: CompletionInput) {
  const { runId, reportId, expectedVersion, expectedRevision, completed } = input;
  return command(
    db,
    key,
    ['completion', postId, runId, reportId, expectedVersion, expectedRevision, completed],
    () => {
      const post = completionCandidate(db, postId, input);
      activeBoard(db, post.projectId, post.boardId);
      if (!post.eligible)
        fail(
          409,
          '업무 상태가 변경되었거나 처리를 마치지 않았습니다. 최신 최종 보고를 확인해 주세요.',
        );

      const time = now();
      execute(
        db,
        `INSERT INTO task_completion(runId,completedAt,revision) VALUES(?,?,1)
           ON CONFLICT(runId) DO UPDATE SET completedAt=excluded.completedAt,revision=revision+1`,
        runId,
        completed ? time : null,
      );
      if (completed)
        execute(db, 'UPDATE comments SET readAt=coalesce(readAt,?) WHERE id=?', time, reportId);
      execute(db, 'UPDATE posts SET updatedAt=? WHERE id=?', time, postId);
      execute(
        db,
        'INSERT INTO events(postId,kind,createdAt) VALUES(?,?,?)',
        postId,
        completed ? 'post.completed' : 'post.reopened',
        time,
      );
      return { postId, runId };
    },
  );
}
