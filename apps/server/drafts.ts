import { readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { DraftResult } from '../../packages/contracts/drafts.ts';
import { fields, reject } from './projects.ts';
import { sensitive } from './inventory-files.ts';
import { transaction } from './storeDb.ts';
const sql = (name: string) =>
  readFileSync(new URL('../../packages/contracts/' + name + '.sql', import.meta.url), 'utf8');
const query = sql('draft-read'),
  save = sql('draft-save');
const conflict = () => reject('다른 창에서 초안이 변경됐습니다. 저장본을 확인하세요.', 409);
const invalid = () => reject('초안의 위치나 입력 내용을 확인하세요.');
function id(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(value)) return invalid();
  return value;
}
function address(project: string, value: unknown) {
  const b = fields(value, ['kind', 'domainId', 'boardId', 'postId', 'parentId']);
  const task = b.kind === 'task';
  if (!task && b.kind !== 'comment') return invalid();
  fields(b, task ? ['kind', 'domainId', 'boardId'] : ['kind', 'postId', 'parentId']);
  const opt = (name: string) => (Object.hasOwn(b, name) ? id(b[name]) : null);
  const domain = opt('domainId'),
    board = opt('boardId'),
    post = opt('postId'),
    parent = opt('parentId');
  if ((!task && !post) || (board && !domain)) return invalid();
  const slot = task
    ? 'task|' + (domain ?? '') + '|' + (board ?? '')
    : 'comment|' + post + '|' + (parent ?? '');
  return [id(project), slot, domain, board, post, parent];
}
export function drafts(
  db: DatabaseSync,
  project: string,
  key: string,
  value: unknown,
): DraftResult {
  const b = fields(value, ['op', 'scope', 'text', 'revision', 'requestKey']);
  const target = address(project, b.scope);
  const { op } = b;
  if (op !== 'read' && op !== 'clear' && op !== 'save' && op !== 'prepare') return invalid();
  fields(b, [
    'op',
    'scope',
    ...(op === 'read' ? [] : ['revision']),
    ...(op === 'save' || op === 'prepare' ? ['text'] : []),
    ...(op === 'prepare' ? ['requestKey'] : []),
  ]);
  const text = op === 'read' || op === 'clear' ? '' : b.text;
  if (op !== 'read' && (!Number.isSafeInteger(b.revision) || Number(b.revision) < 0))
    return invalid();
  if (
    typeof text !== 'string' ||
    text.length > (target[4] ? 2000 : 3000) ||
    /[\0-\x08\x0b\x0c\x0e-\x1f]/.test(text) ||
    ((op === 'save' || op === 'prepare') && !text.trim())
  )
    return invalid();
  if (
    sensitive(text) ||
    /(?:password|passwd|api[ _-]?key|access[ _-]?key|authorization|cookie|credential|token|secret|인증키|비밀키|비밀번호|토큰)["']?\s*[:=]|(?:gh[pousr]_|github_pat_|xox[bp]-|basic\s|bearer\s|ssh-(?:rsa|ed25519)\s|-----begin |data:image\/)/i.test(
      text,
    )
  )
    reject('인증정보로 보이는 내용은 임시 저장하지 않습니다.');
  const request = op === 'prepare' ? id(b.requestKey) : null;
  id(key);
  if (request === key) return invalid();
  return transaction(
    db,
    () => {
      const read = () => {
        const row = db.prepare(query).get(...target);
        if (!row) return reject('초안을 작성한 위치를 확인하세요.', 404);
        return JSON.parse(String(Object.values(row)[0])) as {
          text: string | null;
          lastKey: string | null;
          requestKey: string | null;
          revision: number;
          updatedAt: string | null;
          replyIds: string[];
        };
      };
      let row = read();
      if (op !== 'read') {
        if (row.lastKey === key) {
          if (
            row.text !== text ||
            row.requestKey !== request ||
            row.revision !== Number(b.revision) + 1
          )
            conflict();
        } else {
          if (row.revision !== b.revision) return conflict();
          if (
            db
              .prepare(
                'SELECT 1 FROM owner_drafts WHERE lastKey=? OR (requestKey=? AND (projectId<>? OR slot<>?))',
              )
              .get(key, request, project, target[1])
          )
            return conflict();
          if (
            request &&
            db
              .prepare(
                'SELECT 1 FROM commands WHERE key=? UNION ALL SELECT 1 FROM director_messages WHERE requestKey=?',
              )
              .get(request, request)
          )
            return conflict();
          db.prepare(save).run(...target, text, key, request);
          row = read();
        }
      }
      return {
        revision: row.revision,
        ...(row.text && { text: row.text, updatedAt: row.updatedAt! }),
        ...(row.requestKey && { uncertain: true }),
        ...(row.replyIds.length && { replyIds: row.replyIds }),
      };
    },
    op === 'read',
  );
}
