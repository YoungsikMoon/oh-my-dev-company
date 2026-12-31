import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { schema } from '../apps/server/schema.ts';
import { migrateWorkspace } from '../apps/server/migration.ts';
import { list } from '../apps/server/storeQueries.ts';
import { projects } from '../apps/server/projects.ts';

test('동일 시각의 페이지 경계·대표 승인 순위와 참여 채널 범위를 하나의 목록과 동일하게 유지한다', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(schema);
    db.exec("INSERT INTO projects VALUES('p','가상 프로젝트')");
    migrateWorkspace(db);
    const [first, second] = projects(db)[0].boards;
    const ids = ['첫째', '둘째', '"세,째"', '넷째', '다섯'];
    for (const [index, id] of ids.entries()) {
      db.prepare(
        `INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt)
        VALUES(?,'p',?,'검토','지시 내용','analysis',?,'동일 시각')`,
      ).run(id, first.id, String(index));
      db.prepare(
        `INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt)
        VALUES(?,?,1,'지시 내용','analysis','succeeded','1','2')`,
      ).run(id, id);
      db.prepare("INSERT INTO comments VALUES(?,?,?,NULL,'report','검색용 보고','2',NULL)").run(
        id,
        id,
        id,
      );
      if (index % 2 === 0) db.prepare('INSERT INTO task_routes VALUES(?,?)').run(id, second.id);
    }
    db.prepare("INSERT INTO github_runs VALUES(?,'p','unknown',1,'{}')").run(ids[0]);
    db.prepare("INSERT INTO github_runs VALUES(?,'p','waiting',1,'{}')").run(ids[1]);
    const attention = list(db, { status: 'attention' });
    assert.equal(attention.total, 5);
    assert.deepEqual(
      attention.items.slice(0, 2).map((item) => item.id),
      ids.slice(0, 2),
    );
    const expected = ids.slice(2).sort().reverse();
    assert.deepEqual(
      attention.items.slice(2).map((item) => item.id),
      expected,
    );
    for (let i = 0; i <= ids.length; i++) {
      const page = list(db, { status: 'attention', limit: 1, offset: i });
      assert.deepEqual(page, { ...attention, items: attention.items.slice(i, i + 1) });
    }
    assert(!('page' in attention.statusCounts));
    const routed = list(db, {
      projectId: 'p',
      boardId: second.id,
      q: '검색용',
      sort: 'created',
      offset: 1,
    });
    assert.equal(routed.total, 3);
    assert.deepEqual(
      routed.items.map((item) => item.id),
      [ids[2], ids[0]],
    );
    assert.equal(projects(db)[0].unreadReports, 5);
    assert.equal(projects(db)[0].boards[1].unreadReports, 3);
    db.prepare("UPDATE github_runs SET state='incomplete' WHERE runId=?").run(ids[0]);
    const recheck = list(db, { status: 'attention' });
    assert.equal(recheck.items[0].githubState, 'incomplete');
    assert.equal(recheck.statusCounts.failed, 0);
    assert.equal(recheck.statusCounts.running, 1); // Only the pending approval.
    assert.equal(recheck.statusCounts.pendingReview, 3);
    assert.equal(projects(db)[0].boards[1].running, 0);
    const unread = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT postId FROM comments
       WHERE kind='report' AND readAt IS NULL GROUP BY postId`,
      )
      .all();
    assert(unread.some((row) => String(row.detail).includes('unread_reports')));
  } finally {
    db.close();
  }
});
