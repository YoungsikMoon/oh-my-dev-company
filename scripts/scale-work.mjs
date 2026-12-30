// Workload after the deterministic query comparison. This uses OMDC's own
// Store for synthetic tasks, comments and cursor replay. Never call an AI.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, Worker, workerData, parentPort } from 'node:worker_threads';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const clients = 4,
  comments = 36;
function task(n) {
  return {
    projectId: 'p1',
    boardId: 'p1d0b0',
    mode: 'analysis',
    title: '검증 업무 ' + n,
    instruction: '검사 항목이 적절한지 확인해 주세요.',
  };
}
async function loadStore(work, file) {
  const qa = process.env.OMDC_QA_DIR;
  assert(qa && /^qa-[a-zA-Z0-9]{6}$/.test(basename(qa)) && dirname(qa) === join(root, '.runtime'));
  assert.equal(realpathSync.native(process.cwd()), join(qa, 'project'));
  assert(work === root || work === join(qa, '0.14.0'));
  assert.equal(realpathSync.native(work), work);
  assert.equal(realpathSync.native(file), file);
  assert.equal(file, join(qa, work === root ? 'current.sqlite' : '0.14.0.sqlite'));
  return (await import(pathToFileURL(join(work, 'apps/server/store.ts')).href)).Store;
}

if (!isMainThread) {
  const { work, file, index } = workerData;
  const Store = await loadStore(work, file);
  const store = new Store(file, false);
  try {
    parentPort.postMessage('ready');
    await once(parentPort, 'message');
    const shared = store.create('scale-shared', task('공통'));
    const own = store.create('scale-' + index, task(index));
    for (let i = 0; i < comments; i++) {
      const id = 'scale-note-' + i;
      const first = store.comment(id, shared.postId, '같은 댓글 ' + i);
      assert.deepEqual(store.comment(id, shared.postId, '같은 댓글 ' + i), first);
      store.comment(id + '-' + index, own.postId, '별도 댓글 ' + i);
      if (i % 4 === 0) assert.equal(store.detail(own.postId).comments.length, i + 1);
    }
    parentPort.postMessage({ shared, own });
  } finally {
    store.close();
  }
}

export async function exercise({ db, work, file, count }) {
  const Store = await loadStore(work, file);
  const size = () => {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return statSync(file).size;
  };
  const beforeBytes = size();
  const totals = () =>
    Object.fromEntries(
      ['projects', 'domains', 'boards', 'posts', 'runs', 'events', 'comments', 'commands'].map(
        (table) => [table, db.prepare('SELECT count(*) n FROM ' + table).get().n],
      ),
    );
  const before = totals();
  const startCpu = process.cpuUsage();
  const started = performance.now();
  const cursor = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='events'").get().seq;
  const workers = Array.from(
    { length: clients },
    (_, index) => new Worker(new URL(import.meta.url), { workerData: { index, work, file } }),
  );
  let tasks;
  try {
    const ready = await Promise.all(workers.map((w) => once(w, 'message')));
    assert(ready.every(([message]) => message === 'ready'));
    const results = await Promise.all(
      workers.map(async (w) => {
        const output = once(w, 'message'),
          exit = once(w, 'exit');
        w.postMessage('go');
        const [[message], [code]] = await Promise.all([output, exit]);
        assert.equal(code, 0);
        return message;
      }),
    );
    const common = results[0].shared;
    for (const result of results) assert.deepEqual(result.shared, common);
    tasks = [common, ...results.map((x) => x.own)];
    assert.equal(new Set(tasks.map((x) => x.postId)).size, clients + 1);
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }
  const concurrentMs = Math.round(performance.now() - started);
  const pending = totals();
  assert.equal(pending.posts, count + clients + 1);
  assert.equal(pending.comments - before.comments, (clients + 1) * comments);
  assert.equal(pending.commands - before.commands, (clients + 1) * (comments + 1));
  const openMs = [];
  let ticks = 0;
  for (let n = 0; n < 10; n++) {
    const t = performance.now();
    const store = new Store(file, false);
    openMs.push(Math.round((performance.now() - t) * 100) / 100);
    try {
      const again = store.create('scale-shared', task('공통'));
      assert.deepEqual(again, tasks[0]);
      assert.throws(() => store.create('scale-shared', task('다른 요청')), { statusCode: 409 });
      if (n < 8) {
        for (let step = 0; step < 5 && store.tick(); step++) ticks++;
      } else if (n === 8) {
        while (store.tick()) assert(++ticks < 1000, 'unbounded execution');
      } else {
        assert.equal(store.tick(), false);
        for (const { postId, runId } of tasks) {
          const run = store.run(runId);
          assert.equal(run.status, 'succeeded');
          assert.equal(run.events.length, run.seq);
          assert(run.events.every((e, i) => e.seq === i + 1));
          const { comments: replies } = store.detail(postId);
          assert.equal(replies.filter((c) => c.kind === 'report').length, 1);
          assert.equal(replies.filter((c) => c.kind === 'note').length, comments);
        }
        let pos = cursor;
        const last = store.cursor();
        while (pos < last) {
          const page = store.changes(pos);
          assert(page.length > 0);
          for (const event of page) assert.equal(event.id, ++pos);
        }
        assert.equal(pos, last);
      }
    } finally {
      store.close();
    }
  }
  const after = totals();
  assert.equal(after.posts, pending.posts);
  assert.equal(after.runs, pending.runs);
  assert.equal(after.commands, pending.commands);
  assert.equal(after.events - pending.events, ticks);
  assert.equal(after.comments - pending.comments, tasks.length);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  const elapsedMs = Math.round(performance.now() - started);
  const cpu = process.cpuUsage(startCpu);
  const cpuMs = Math.round((cpu.user + cpu.system) / 1000);
  const peakMiB = Math.round(process.resourceUsage().maxRSS / 1024);
  return {
    before,
    after,
    beforeBytes,
    afterBytes: size(),
    openMs,
    ticks,
    concurrentMs,
    clients,
    elapsedMs,
    cpuMs,
    peakMiB,
  };
}
