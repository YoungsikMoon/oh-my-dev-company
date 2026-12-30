import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { checkedChatFiles, type ChatFile } from '../../packages/contracts/chatFiles.ts';
import { checkedImages } from './codex.ts';
import { reject } from './projects.ts';

export function chatImages(value: unknown) {
  if (!Array.isArray(value) || !value.length) reject('첨부할 이미지를 선택하세요.');
  try {
    return checkedImages(value);
  } catch {
    return reject('첨부 이미지를 확인하세요. JPEG 최대 6장, 전체 2 MiB까지 가능합니다.');
  }
}

export function chatFiles(value: unknown, imageCount = 0) {
  try {
    return checkedChatFiles(value, imageCount);
  } catch (error) {
    return reject(error instanceof Error ? error.message : '첨부 파일을 확인하세요.');
  }
}

// Legacy image-only rows are arrays. Keep their shape, single-claim semantics
// and expiry. The original 1..6 column counts all items in a mixed upload.
export function decodeAttachments(raw: string): { images: string[]; files: ChatFile[] } {
  const value = JSON.parse(raw);
  return Array.isArray(value) ? { images: value, files: [] } : value;
}

// Store attachments outside message bodies, search, tool logs and replay payloads.
// A local comment or instruction claims its upload in the same transaction.
// AI answers can save the owner's attachments directly without staging.
export function saveImages(
  db: DatabaseSync,
  postId: string,
  images: string[],
  commentId?: string,
  files: ChatFile[] = [],
) {
  const id = randomUUID();
  db.prepare(
    'INSERT INTO chat_images(id,postId,commentId,imageCount,images,expiresAt) VALUES(?,?,?,?,?,?)',
  ).run(
    id,
    postId,
    commentId ?? null,
    images.length + files.length,
    JSON.stringify(files.length ? { images, files } : images),
    commentId ? null : Date.now() + 15 * 60_000,
  );
  return { id };
}
export function claimImages(db: DatabaseSync, postId: string, commentId: string, id?: string) {
  if (id === undefined) return;
  const result = db
    .prepare(
      'UPDATE chat_images SET commentId=?,expiresAt=NULL WHERE postId=? AND id=? AND commentId IS NULL AND expiresAt>?',
    )
    .run(commentId, postId, id, Date.now());
  if (!result.changes)
    reject('첨부 자료가 만료되었거나 다른 대화에 속합니다. 다시 첨부하세요.', 409);
}
