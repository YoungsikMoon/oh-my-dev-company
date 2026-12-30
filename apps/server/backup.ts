import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempDisposableSync, renameSync } from 'node:fs';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';

const unsafe = '데이터와 백업 폴더에 링크나 다른 종류의 파일을 사용할 수 없습니다.';
const invalid = '이전 업무의 백업 무결성을 확인할 수 없어 이관을 중단했습니다.';

function checkDirectory(path: string) {
  let current = parse(path).root;
  for (const part of path.slice(current.length).split(sep)) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return false;
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(unsafe);
  }
  return true;
}

function checkDatabase(path: string) {
  if (!checkDirectory(dirname(path))) return false;
  let found = false;
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const stat = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) throw new Error(unsafe);
    if (!suffix) found = true;
  }
  return found;
}

function checkIntegrity(db: DatabaseSync) {
  if (
    db.prepare('PRAGMA integrity_check(1)').get()?.integrity_check !== 'ok' ||
    db.prepare('PRAGMA foreign_key_check').get()
  )
    throw new Error(invalid);
}

// Compare every legacy row, including the SSE high-water mark and command
// hashes. Stream rows in storage order so memory use stays bounded.
function verify(source: DatabaseSync, path: string) {
  if (!checkDatabase(path)) throw new Error(invalid);
  const restored = new DatabaseSync(path, { readOnly: true });
  try {
    restored.exec('PRAGMA trusted_schema=OFF; BEGIN');
    const version = source.prepare('PRAGMA user_version').get()?.user_version;
    if (restored.prepare('PRAGMA user_version').get()?.user_version !== version)
      throw new Error(invalid);
    checkIntegrity(restored);
    for (const table of [
      'projects',
      'posts',
      'runs',
      'comments',
      'events',
      'commands',
      'sqlite_sequence',
      'sqlite_schema',
      'members',
      'boards',
      'project_commands',
      'domains',
      'domain_memories',
      'task_routes',
      'task_completion',
      'task_goals',
      'goal_control',
      'goal_steps',
      'goal_dispatch',
      'project_memory',
      'project_knowledge',
      'knowledge_requests',
      'owner_drafts',
      'project_team_usage',
      'memory_receipts',
      'memory_changes',
      'memory_proposals',
      'director_messages',
      'report_addenda',
      'github_settings',
      'github_runs',
      'ai_global',
      'ai_profiles',
      'ai_tool_contents',
      'chat_images',
    ]) {
      if (!source.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))
        continue;
      const rows = (db: DatabaseSync) => {
        const query = db.prepare(
          'SELECT rowid AS backupRowId, * FROM ' + table + ' ORDER BY rowid',
        );
        query.setReadBigInts(true);
        return query.iterate();
      };
      const copy = rows(restored);
      for (const row of rows(source)) {
        if (!isDeepStrictEqual(row, copy.next().value)) throw new Error(invalid);
      }
      if (!copy.next().done) throw new Error(invalid);
    }
  } finally {
    restored.close();
  }
}

// Called before the application opens its writable connection. A SQLite
// snapshot includes committed WAL pages, even when no checkpoint has run.
export async function backupLegacy(path: string): Promise<string | null> {
  const dbPath = resolve(path);
  if (!checkDatabase(dbPath)) return null;
  const source = new DatabaseSync(dbPath, { readOnly: true });
  try {
    source.exec('PRAGMA trusted_schema=OFF; BEGIN');
    const version = source.prepare('PRAGMA user_version').get()!.user_version;
    if (version === 4) return null;
    if (version !== 0 && version !== 2 && version !== 3)
      throw new Error('이 앱에서 지원하지 않는 저장 형식입니다.');
    const revision = source.prepare('PRAGMA data_version');
    const before = revision.get()!.data_version;
    checkIntegrity(source);

    const dir = join(dirname(dbPath), 'backups');
    if (!checkDirectory(dir)) mkdirSync(dir, { mode: 0o700 });
    if (!checkDirectory(dir)) throw new Error(unsafe);
    const staging = mkdtempDisposableSync(join(dir, '.pending-'));
    try {
      const file = join(staging.path, 'office.sqlite');
      await backup(source, file);
      verify(source, file);
      source.exec('COMMIT');
      if (before !== revision.get()!.data_version) {
        throw new Error(
          '백업 중 이전 업무가 변경되었습니다. 다른 실행을 종료하고 다시 시작해 주세요.',
        );
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const ready = join(dir, 'office-v' + version + '-' + stamp + '-' + randomUUID() + '.sqlite');
      if (!checkDirectory(dir) || checkDatabase(ready)) throw new Error(unsafe);
      renameSync(file, ready);
      return ready;
    } finally {
      staging.remove();
    }
  } finally {
    source.close();
  }
}
