import assert from 'node:assert/strict';
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  readdirSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { backupLegacy } from '../apps/server/backup.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { schema } from '../apps/server/schema.ts';

function fixture(t: TestContext) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'office-backup-'));
  const path = join(dir.path, 'office.sqlite');
  const opened: DatabaseSync[] = [];
  function open(file = path) {
    const db = new DatabaseSync(file);
    opened.push(db);
    return db;
  }
  t.after(() => {
    for (const db of opened) if (db.isOpen) db.close();
    dir.remove();
  });
  return { path, open, backups: join(dir.path, 'backups') };
}

function populate(db: DatabaseSync) {
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;');
  db.exec(schema);
  db.exec(`
    INSERT INTO projects VALUES ('p','합성 프로젝트');
    INSERT INTO posts VALUES (8,'b','p','검색 조건','첫 지시','analysis',2,'t1','t2');
    INSERT INTO runs VALUES ('r','b',1,'첫 지시','analysis','succeeded',1,NULL,'t1','t2');
    INSERT INTO comments VALUES ('report','b','r',NULL,'report','완료 보고','t2','t3');
    INSERT INTO comments VALUES ('reply','b','r','report','reply','답글','t4',NULL);
    INSERT INTO events VALUES (41,'b','r',1,'round.closed','t2','{"seq":1}','{}');
    INSERT INTO events VALUES (42,'b',NULL,NULL,'comment.created','t4',NULL,NULL);
    INSERT INTO commands VALUES ('retry','hash','b',NULL,'reply');
  `);
}

test('v2 실사용 형식의 채널과 업무를 백업하고 중간 오류 시 이름 제약과 모든 연결을 되돌린다', async (t) => {
  const { path, open } = fixture(t);
  const db = open();
  populate(db);
  db.exec(readFileSync(new URL('../apps/native/src/migrate_v2.sql', import.meta.url), 'utf8'));
  db.exec(`INSERT INTO boards(id,projectId,name,position,icon,workflow,collaboration)
        VALUES('preserved','p','유지할 이름',0,'folder','general','보고');
    UPDATE posts SET boardId='preserved';
    UPDATE runs SET settings='{"boardId":"preserved"}';
    INSERT INTO project_commands VALUES('old','hash','{"projectId":"p"}');
    INSERT INTO ai_profiles VALUES('p','{"version":4}');
    CREATE TRIGGER fixed_scope BEFORE UPDATE OF projectId,boardId ON posts BEGIN SELECT RAISE(ABORT,'fixed scope'); END;
    CREATE TRIGGER frozen_settings BEFORE UPDATE OF settings ON runs BEGIN SELECT RAISE(ABORT,'fixed snapshot'); END;
    PRAGMA user_version=2;`);
  const backup = await backupLegacy(path);
  assert.ok(backup && backup.includes('office-v2-'));
  const copy = open(backup);
  assert.equal(copy.prepare('PRAGMA user_version').get()?.user_version, 2);
  assert.equal(copy.prepare('SELECT hash FROM project_commands').get()?.hash, 'hash');
  assert.equal(copy.prepare('SELECT data FROM ai_profiles').get()?.data, '{"version":4}');
  db.exec('CREATE INDEX root_board_name ON projects(name)');
  assert.throws(() => migrateWorkspace(db), /root_board_name/);
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 2);
  assert.throws(() => db.prepare('SELECT domainId FROM boards'), /domainId/);
  assert.equal(db.prepare('SELECT id FROM boards').get()?.id, 'preserved');
  db.exec('DROP INDEX root_board_name');
  migrateWorkspace(db);
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 4);
  const parent = db.prepare('SELECT * FROM domains').get()!;
  assert.equal(db.prepare('SELECT domainId FROM boards').get()?.domainId, parent.id);
  assert.equal(JSON.parse(String(parent.settings)).share, false);
  for (const table of [
    'posts',
    'runs',
    'comments',
    'events',
    'commands',
    'project_commands',
    'members',
    'ai_profiles',
  ]) {
    const sql = 'SELECT rowid,* FROM ' + table + ' ORDER BY rowid';
    assert.deepEqual(db.prepare(sql).all(), copy.prepare(sql).all());
  }
  assert.throws(() => db.exec("UPDATE boards SET projectId='other'"), /fixed owner/);
  assert.throws(() => db.exec("UPDATE runs SET settings='{}'"), /fixed snapshot/);
  assert.throws(() => db.exec("UPDATE posts SET boardId='other'"), /fixed scope/);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
  assert.equal(await backupLegacy(path), null);
});

test('v3 직속 채널과 보관 채널을 새 비공개 도메인에 묶고 기존 공유 범위·업무 이력을 보존한다', async (t) => {
  const { path, open } = fixture(t);
  const db = open();
  populate(db);
  db.exec(readFileSync(new URL('../apps/native/src/migrate_v2.sql', import.meta.url), 'utf8'));
  db.exec(`INSERT INTO boards(id,projectId,name,position,icon,workflow,collaboration)
    VALUES('active','p','일반 업무',0,'folder','general','보고'),
    ('archived','p','오래된 업무',1,'folder','general','보고');
    UPDATE boards SET archived=1 WHERE id='archived';
    UPDATE posts SET boardId='active';
    UPDATE runs SET settings='{"boardId":"active"}';`);
  db.exec('BEGIN IMMEDIATE');
  db.exec(readFileSync(new URL('../packages/contracts/migrate-v3.sql', import.meta.url), 'utf8'));
  db.exec('COMMIT');
  db.exec(`INSERT INTO domains VALUES ('shared','p','기본',0,0,'{"share":true}');
    INSERT INTO domain_memories(id,domainId,text,updatedAt) VALUES ('m','shared','업무 지식','t1');
    INSERT INTO boards(id,projectId,domainId,name,position,icon,workflow,collaboration)
    VALUES('owned','p','shared','일반 업무',2,'folder','general','보고');`);
  const backup = await backupLegacy(path);
  assert.ok(backup?.includes('office-v3-'));
  const copy = open(backup!);
  assert.equal(copy.prepare("SELECT domainId FROM boards WHERE id='active'").get()!.domainId, null);
  db.exec('CREATE TRIGGER require_board_domain BEFORE INSERT ON boards BEGIN SELECT 1; END');
  assert.throws(() => migrateWorkspace(db), /require_board_domain/);
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 3);
  assert.equal(db.prepare('SELECT count(*) n FROM domains').get()?.n, 1);
  db.exec('DROP TRIGGER require_board_domain');
  migrateWorkspace(db);
  migrateWorkspace(db);
  const parents = db.prepare('SELECT * FROM domains ORDER BY position').all();
  assert.equal(parents.length, 2);
  assert.deepEqual(parents[0], copy.prepare('SELECT * FROM domains').get());
  assert.equal(JSON.parse(String(parents[1].settings)).share, false);
  assert.deepEqual(
    db
      .prepare('SELECT domainId FROM boards ORDER BY position')
      .all()
      .map((b) => b.domainId),
    [parents[1].id, parents[1].id, 'shared'],
  );
  for (const table of ['posts', 'comments', 'runs', 'events', 'domain_memories', 'projects']) {
    const sql = 'SELECT rowid,* FROM ' + table + ' ORDER BY rowid';
    assert.deepEqual(db.prepare(sql).all(), copy.prepare(sql).all());
  }
  const sql = 'SELECT rowid,id,projectId,name,position,archived FROM boards ORDER BY rowid';
  assert.deepEqual(db.prepare(sql).all(), copy.prepare(sql).all());
  assert.throws(() => db.exec('UPDATE boards SET domainId=NULL'), /missing board domain/);
  assert.throws(
    () =>
      db.exec(
        "INSERT INTO boards(id,projectId,name,position,icon,workflow,collaboration) VALUES('bad','p','오류',4,'folder','general','')",
      ),
    /missing board domain/,
  );
  assert.equal(await backupLegacy(path), null);
});

test('WAL에 남은 업무를 온라인 백업하고 별도 복사본에서 연결과 커서를 유지한 채 이관한다', async (t) => {
  const { path, open, backups } = fixture(t);
  const original = open();
  populate(original);
  assert.ok(existsSync(path + '-wal'));
  const mainBefore = readFileSync(path);
  const walBefore = readFileSync(path + '-wal');
  const file = await backupLegacy(path);
  assert.ok(file);
  assert.equal(dirname(file), backups);
  assert.deepEqual(readFileSync(path), mainBefore);
  assert.deepEqual(readFileSync(path + '-wal'), walBefore);
  const saved = readFileSync(file);
  original.exec("UPDATE posts SET title='백업 이후 변경'");
  const second = await backupLegacy(path);
  assert.ok(second && file !== second);
  assert.deepEqual(readFileSync(file), saved);
  assert.equal(readdirSync(backups).length, 2);

  const restore = join(dirname(path), 'restored.sqlite');
  copyFileSync(file, restore, constants.COPYFILE_EXCL);
  const copy = open(restore);
  assert.equal(copy.prepare('PRAGMA user_version').get()?.user_version, 0);
  copy.exec('BEGIN IMMEDIATE');
  migrateWorkspace(copy);
  copy.exec('COMMIT');
  assert.equal(copy.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(), []);
  const record = copy
    .prepare(
      `SELECT p.title,r.seq,c.body,report.readAt,k.hash FROM posts p
    JOIN runs r ON r.postId=p.id JOIN comments c ON c.runId=r.id
    JOIN comments report ON c.parentId=report.id JOIN commands k ON k.commentId=c.id`,
    )
    .get();
  assert.deepEqual(
    { ...record },
    { title: '검색 조건', seq: 1, body: '답글', readAt: 't3', hash: 'hash' },
  );
  assert.equal(copy.prepare('SELECT MAX(id) AS cursor FROM events').get()?.cursor, 42);
  assert.equal(await backupLegacy(restore), null);
  assert.equal(original.prepare('PRAGMA user_version').get()?.user_version, 0);
  assert.equal(original.prepare('SELECT title FROM posts').get()?.title, '백업 이후 변경');
  assert.deepEqual(readFileSync(file), saved);
});

test('DB가 없으면 만들지 않고 미지원 버전·손상된 참조는 이관 전에 차단한다', async (t) => {
  const { path, open, backups } = fixture(t);
  assert.equal(await backupLegacy(path), null);
  assert.equal(existsSync(path), false);
  const db = open();
  populate(db);
  db.exec('PRAGMA user_version=99');
  await assert.rejects(backupLegacy(path), /저장 형식/);
  db.exec("PRAGMA user_version=0; PRAGMA foreign_keys=OFF; UPDATE commands SET postId='missing'");
  await assert.rejects(backupLegacy(path), /무결성/);
  assert.equal(existsSync(backups), false);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM comments').get()?.n, 2);
});

test('백업 폴더가 다른 위치를 가리키면 복사하거나 원본을 바꾸지 않는다', async (t) => {
  const { path, open, backups } = fixture(t);
  const db = open();
  populate(db);
  db.close();
  const before = readFileSync(path);
  const other = join(dirname(path), 'other');
  mkdirSync(other);
  symlinkSync(other, backups, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(backupLegacy(path), /링크/);
  assert.deepEqual(readdirSync(other), []);
  assert.deepEqual(readFileSync(path), before);
});

test('백업 도중 다른 연결이 내용을 바꾸면 오래된 복사본을 확정하지 않는다', async (t) => {
  const { path, open, backups } = fixture(t);
  const writer = open();
  populate(writer);
  const pending = backupLegacy(path);
  writer.exec("UPDATE posts SET title='새 업무'");
  await assert.rejects(pending, /백업 중 이전 업무가 변경/);
  assert.deepEqual(readdirSync(backups), []);
  assert.equal(writer.prepare('SELECT title FROM posts').get()?.title, '새 업무');
  assert.ok(await backupLegacy(path));
  assert.equal(readdirSync(backups).length, 1);
});
