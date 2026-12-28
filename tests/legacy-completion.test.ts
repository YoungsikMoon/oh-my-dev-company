import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Store } from '../apps/server/store.ts';
import { restoreCompletions } from '../apps/web/src/legacyCompletion.ts';

test('이전 DB와 이 기기의 명시적 완료 표시만 복원하고, 취소한 결정을 다시 적용하지 않는다', async (t) => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'review-upgrade-'));
  const path = join(dir.path, 'office.sqlite');
  new Store(path).close();
  const old = new DatabaseSync(path);
  old.exec(
    'DROP TRIGGER reset_completion_on_delivery; DROP TRIGGER reset_completion_on_redelivery; DROP TABLE task_completion',
  );
  assert.equal(old.prepare('PRAGMA user_version').get()?.user_version, 4);
  old.close();

  const store = new Store(path, false);
  t.after(() => {
    store.close();
    dir.remove();
  });
  const before = store.detail('b26');
  assert.equal(before.completedAt, null);
  const id = before.runId;
  let local = JSON.stringify([id, id, 'unavailable']);
  const storage = {
    getItem: () => local,
    setItem: (_key: string, value: string) => {
      local = value;
    },
  };
  let submissions = 0;
  const restore = () =>
    restoreCompletions(
      storage,
      new AbortController().signal,
      async <T>(url: string, opts?: { body?: Record<string, unknown>; key?: string }) => {
        if (url === '/runs/' + id + '?at=1') return store.run(id, 1) as T;
        if (url === '/posts/b26') return store.detail('b26') as T;
        if (url !== '/posts/b26/completion') throw new Error('unavailable');
        submissions++;
        return store.completion(
          opts!.key!,
          'b26',
          opts!.body as Parameters<Store['completion']>[2],
        ) as T;
      },
    );
  assert.equal(await restore(), 1);
  assert.deepEqual(JSON.parse(local), ['unavailable']);
  const saved = store.detail('b26');
  assert.ok(saved.completedAt);
  assert.equal(saved.comments.length, before.comments.length);
  store.completion('undo-migrated', 'b26', {
    runId: id,
    reportId: saved.comments.find((c) => c.kind === 'report')!.id,
    expectedVersion: saved.version,
    expectedRevision: 1,
    completed: false,
  });
  local = JSON.stringify([id]);
  assert.equal(await restore(), 0);
  assert.equal(submissions, 1);
  assert.equal(store.detail('b26').completedAt, null);
  assert.equal(store.list({ status: 'pendingReview' }).total, 1);
});
