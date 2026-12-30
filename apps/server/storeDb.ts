import { createHash } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { Result } from '../../packages/contracts/index.ts';

export function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}
export function required<T>(value: T | undefined): T {
  return value ?? fail(404, '요청한 항목을 찾을 수 없습니다.');
}

export function now() {
  return new Date().toISOString();
}

export function one<T>(db: DatabaseSync, sql: string, ...args: SQLInputValue[]) {
  return db.prepare(sql).get(...args) as T | undefined;
}

export function all<T>(db: DatabaseSync, sql: string, ...args: SQLInputValue[]) {
  return db
    .prepare(sql)
    .all(...args)
    .map((row) => ({ ...row })) as T[];
}

export function execute(db: DatabaseSync, sql: string, ...args: SQLInputValue[]) {
  db.prepare(sql).run(...args);
}

export function transaction<T>(db: DatabaseSync, work: () => T, readOnly = false): T {
  try {
    db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    const code = (error as { errcode?: number }).errcode;
    if (code && [5, 6].includes(code & 255)) {
      fail(503, '저장소가 사용 중입니다. 잠시 후 같은 요청을 다시 시도해 주세요.');
    }
    throw error;
  }
}

type CommandRow = { hash: string; postId: string; runId: string | null; commentId: string | null };

// Tuple order is fixed for each command and includes its path targets. A
// retry must be resolved before checking a now-stale version or report.
export function command(
  db: DatabaseSync,
  key: string,
  args: readonly unknown[],
  mutate: () => Result,
): Result {
  if (!key.trim()) fail(422, '요청 키가 필요합니다.');
  const hash = createHash('sha256').update(JSON.stringify(args)).digest('hex');
  return transaction(db, () => {
    const saved = one<CommandRow>(db, 'SELECT * FROM commands WHERE key=?', key);
    if (saved) {
      if (saved.hash !== hash) fail(409, '이 요청 키로 이미 다른 요청이 처리되었습니다.');
      return {
        postId: saved.postId,
        ...(saved.runId && { runId: saved.runId }),
        ...(saved.commentId && { commentId: saved.commentId }),
      };
    }
    if (one(db, 'SELECT 1 FROM project_commands WHERE key=?', key))
      fail(409, '이미 사용한 요청 키입니다.');
    const result = mutate();
    execute(
      db,
      'INSERT INTO commands(key,hash,postId,runId,commentId) VALUES(?,?,?,?,?)',
      key,
      hash,
      result.postId,
      result.runId ?? null,
      result.commentId ?? null,
    );
    return result;
  });
}
