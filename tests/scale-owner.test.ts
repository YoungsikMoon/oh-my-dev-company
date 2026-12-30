import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { ownerPage } from '../apps/server/owner.ts';
import { schema } from '../apps/server/schema.ts';

test('대표실의 직원·사용량 조회는 요청 페이지 밖의 실행 본문을 읽지 않는다', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(schema);
    db.exec(
      "INSERT INTO projects VALUES('a','가상 프로젝트 1'),('b','가상 프로젝트 2'),('z','보관함')",
    );
    migrateWorkspace(db);
    db.exec("UPDATE projects SET archived=1 WHERE id='z'");
    const stamp = '2026-01-01T00:00:00Z';
    for (const [index, id] of ['a1', 'b1', 'a2', 'b2', 'a3', 'z1'].entries()) {
      db.prepare(
        `INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
        SELECT ?,projectId,id,'업무','설명','analysis',?,? FROM boards WHERE projectId=? AND position=0`,
      ).run(id, stamp, stamp, id[0]);
      db.prepare(
        `INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings)
        VALUES(?,?,1,'설명','analysis','succeeded',?,?,'{"live":{},"members":[]}')`,
      ).run(id, id, stamp, stamp);
      db.prepare("INSERT INTO comments VALUES(?,?,?,NULL,'report','보고',?,NULL)").run(
        id,
        id,
        id,
        stamp,
      );
      const evt = db.prepare(
        'INSERT INTO events(postId,runId,seq,kind,createdAt,payload) VALUES(?,?,?,?,?,?)',
      );
      evt.run(
        id,
        id,
        1,
        'attempt.started',
        stamp,
        JSON.stringify({ attempt: { node: 'Q', id: 'QA', role: 'qa' } }),
      );
      evt.run(
        id,
        id,
        2,
        'context.sent',
        stamp,
        JSON.stringify({ execution: { node: 'Q', tokens: index + 10 } }),
      );
      evt.run(
        id,
        id,
        3,
        'attempt.finished',
        stamp,
        JSON.stringify({ finish: 'QA', changes: { Q: 'passed' } }),
      );
    }
    // Count actual payload access, without fixed timing thresholds or planner text.
    const touched = new Set<string>();
    db.function('probe', (id, body) => {
      touched.add(String(id));
      return body;
    });
    db.exec(
      'CREATE TEMP VIEW events AS SELECT runId,seq,kind,createdAt,probe(runId,payload) payload FROM main.events',
    );
    const page = ownerPage(db, { projectId: 'a', limit: 1, offset: 1 });
    assert.equal(page.total, 3);
    assert.equal(page.items[0].id, 'a2');
    assert.equal(page.items[0].tokens, 12);
    assert.equal(page.items[0].qaPassed, 1);
    assert.deepEqual([...touched], ['a2']);
    touched.clear();
    const summary = ownerPage(db, { limit: 2, offset: 1 });
    assert.equal(summary.total, 5);
    assert.deepEqual(
      summary.items.map((item) => item.id),
      ['b2', 'a2'],
    );
    assert.deepEqual(touched, new Set(['b2', 'a2']));
    touched.clear();
    assert.equal(ownerPage(db, { section: 'projects' }).projects.length, 2);
    assert.equal(touched.size, 0);
    assert.throws(() => ownerPage(db, { projectId: 'z' }), { statusCode: 404 });
  } finally {
    db.close();
  }
});
