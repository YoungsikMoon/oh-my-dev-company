import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../apps/server/store.ts';

test('v0.8 업무를 그대로 두고 지식 테이블만 추가하며 두 번 열어도 데이터와 참조를 보존한다', () => {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'upgrade-'));
  const file = join(tmp.path, 'work.sqlite');
  const store = new Store(file, false);
  const projectId = 'p-demo';
  const boardId = store.projects().find((p) => p.id === projectId)!.boards[0].id;
  const { postId } = store.create('demo', {
    projectId,
    boardId,
    title: '검증',
    instruction: '확인',
    mode: 'analysis',
  });
  let n = 0;
  while (store.tick()) assert(++n < 200);
  const before = store.detail(postId);
  store.close();
  const db = new DatabaseSync(file);
  try {
    db.exec(
      'DROP TRIGGER discard_previous_proposal; DROP TRIGGER discard_failed_proposal; DROP TABLE memory_receipts; DROP TRIGGER memory_proposal_root_reset; DROP TABLE memory_proposals; DROP TABLE memory_changes; DROP TRIGGER knowledge_root_reset; DROP TABLE project_memory; DROP TABLE project_knowledge; DROP TABLE knowledge_requests',
    );
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 4);
    for (const step of [1, 2]) {
      const next = new Store(file, false);
      try {
        assert.deepEqual(next.detail(postId), before);
        if (step === 1)
          db.prepare('INSERT INTO project_knowledge(projectId,revision) VALUES(?,1)').run(
            projectId,
          );
        assert.equal(
          db.prepare('SELECT revision FROM project_knowledge WHERE projectId=?').get(projectId)
            ?.revision,
          1,
        );
        for (const table of ['memory_proposals', 'memory_changes', 'memory_receipts'])
          assert.equal(db.prepare('SELECT count(*) n FROM ' + table).get()?.n, 0);
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      } finally {
        next.close();
      }
    }
  } finally {
    db.close();
    tmp.remove();
  }
});
