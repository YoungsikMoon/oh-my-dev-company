import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { schema } from '../apps/server/schema.ts';
import { migrateWorkspace, roster } from '../apps/server/migration.ts';

test('기존 업무·이벤트·명령을 한 번만 이관하고 실패 시 원래 형식으로 되돌린다', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  db.exec(`INSERT INTO projects VALUES('p','관리'),('q','분석');
 INSERT INTO posts(id,projectId,title,instruction,mode,createdAt,updatedAt) VALUES('b','p','제목','지시','analysis','1','2');
 INSERT INTO runs(id,postId,round,instruction,mode,status,seq,createdAt,closedAt) VALUES('r','b',1,'지시','analysis','succeeded',1,'1','2');
 INSERT INTO comments VALUES('c','b','r',NULL,'report','원문','2',NULL);
 INSERT INTO commands VALUES('key','hash','b','r','c');
 INSERT INTO events VALUES(27,'b','r',1,'round.closed','2','{}','{}');`);
  db.exec('BEGIN IMMEDIATE;CREATE TABLE old_events(x TEXT)');
  assert.throws(() => migrateWorkspace(db), /old_events/);
  db.exec('ROLLBACK');
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 0);
  assert.equal(db.prepare('SELECT * FROM events').get()?.id, 27);
  for (let i = 0; i < 2; i++) {
    db.exec('BEGIN IMMEDIATE');
    migrateWorkspace(db);
    if (i === 0) {
      db.exec(
        "UPDATE members SET profile=json_set(profile,'$.name','우리 팀장') WHERE role='lead' AND projectId='p'",
      );
    }
    db.exec('COMMIT');
  }
  assert.equal(roster(db, 'p').find((m) => m.role === 'lead')?.name, '우리 팀장');
  assert.equal(roster(db, 'q').find((m) => m.role === 'lead')?.name, '한이든');
  assert.equal(new Set(roster(db, 'q').map((m) => m.name[0])).size, 10);
  assert.equal(
    db.prepare("SELECT json_extract(settings,'$.members[0].name') name FROM runs").get()?.name,
    '한이든',
  );
  assert.equal(db.prepare('SELECT count(*) n FROM boards').get()?.n, 12);
  assert.equal(roster(db, 'p').length, 10);
  assert.notEqual(roster(db, 'p')[0].id, roster(db, 'q')[0].id);
  assert.equal(
    db.prepare('SELECT name FROM posts JOIN boards ON boards.id=posts.boardId').get()?.name,
    '일반 업무',
  );
  assert.equal(
    db.prepare("SELECT json_extract(settings,'$.workflow') AS flow FROM runs").get()?.flow,
    'analysis',
  );
  assert.equal(db.prepare('SELECT body FROM comments').get()?.body, '원문');
  assert.equal(db.prepare('SELECT id FROM events').get()?.id, 27);
  assert.equal(db.prepare('SELECT hash FROM commands').get()?.hash, 'hash');
  assert.throws(
    () => db.exec("UPDATE posts SET boardId=(SELECT id FROM boards WHERE projectId='q' LIMIT 1)"),
    /fixed scope/,
  );
  assert.throws(() => db.exec('UPDATE runs SET settings=NULL'), /fixed snapshot/);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});
