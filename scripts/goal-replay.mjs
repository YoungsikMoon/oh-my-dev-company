// Run exclusively via npm.cmd run qa -- scripts/verify-self.mjs --rehearse --screen.
// Rust --demo always creates a fresh database. Use the same web build against
// the repository's demo HTTP server, reading a snapshot of the closed rehearsal.
import assert from 'node:assert/strict';
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { createOffice } from '../apps/server/server.ts';
import { browserTest } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

export async function verifyReplay(database, postId, qa) {
  assert.deepEqual(process.argv.slice(2), ['--rehearse', '--screen']);
  assert.equal(qa, process.env.OMDC_QA_DIR);
  assert.equal(dirname(qa), join(root, '.runtime'));
  assert.match(basename(qa), /^qa-[a-zA-Z0-9]{6}$/);
  assert.equal(realpathSync.native(process.cwd()), join(qa, 'project'));
  assert.equal(database, join(qa, 'verify.sqlite'));
  assert.equal(realpathSync.native(database), database);
  assert(lstatSync(database).isFile() && lstatSync(database).nlink === 1);
  const snapshot = join(qa, 'replay.sqlite');
  assert(!lstatSync(snapshot, { throwIfNoEntry: false }));
  const source = new DatabaseSync(database, { readOnly: true });
  try {
    assert.deepEqual(
      source
        .prepare('SELECT id FROM posts')
        .all()
        .map((row) => row.id),
      [postId],
    );
    assert.equal(
      source
        .prepare('SELECT count(*) AS n FROM runs WHERE postId=? AND status=?')
        .get(postId, 'succeeded').n,
      1,
    );
    await backup(source, snapshot);
  } finally {
    source.close();
  }
  const { app, store } = createOffice({
    database: snapshot,
    demo: true,
    seed: false,
    interval: 0,
    dist: join(root, 'dist'),
    inventoryHome: qa,
    runner: async () => assert.fail('Replay must not dispatch any work'),
  });
  app.addHook('onRequest', async (req, reply) => {
    if (req.method !== 'GET') return reply.code(405).send({ message: '조회 전용' });
  });
  try {
    const task = store.detail(postId);
    assert.equal(task.goal.autoUsed, 1);
    assert.deepEqual(
      task.goal.attempts.map((s) => s.outcome),
      ['missing', 'repair', 'verified'],
    );
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    assert.match(address, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.notEqual(new URL(address).port, '3426');
    const url = address + '/board?post=' + encodeURIComponent(postId) + '&tab=report';
    await browserTest(url, async ({ send, wait, evaluate, click, field, size, snap }) => {
      await size(1620, 900);
      await send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: 'dark' }],
      });
      await send('Page.navigate', { url });
      await field('.report-brief');
      await click('.report-records > summary');
      await field('.goal-report .goal-checks .verified');
      await click('.usage-report details > summary');
      await field('.usage-report details > ol > li');
      await wait(() => document.querySelector('.usage-report')?.innerText.includes('입력 중 캐시'));
      await wait(() => document.querySelector('.usage-report')?.innerText.includes('기억 전달'));
      await wait(() => document.querySelector('.usage-report')?.innerText.includes('14,976 토큰'));
      await click('button[aria-label="전체 화면 보기"]');
      await size(1120, 688, 1.5);
      await evaluate(() =>
        document.querySelector('.usage-report').scrollIntoView({ block: 'start' }),
      );
      await snap('usage-090', true);
      await size(1620, 900);
      await click('button[aria-label="전체 화면 닫기"]');
      await click('.usage-report details > summary');
      await click('.goal-report .goal-history > summary');
      const history = await evaluate(() =>
        [...document.querySelectorAll('.goal-report .goal-history > ol > li > strong')].map(
          (el) => el.innerText,
        ),
      );
      assert.equal(history.length, 3);
      for (const [i, text] of ['미달', '자동 보완', '달성'].entries())
        assert(history[i].includes(text));
      await click('.goal-report .goal-history > ol > li:first-child details > summary');
      await field('.goal-report .goal-history .goal-checks .missing');
      await click('button[aria-label="전체 화면 보기"]');
      await click('#task-tab-flow');
      const node = (id) => '.react-flow__node[data-id="' + id + '"] .flow-task';
      for (const id of ['P2', 'D2', 'Q2']) await field(node(id));
      await click('.flow-fold', '보완 단계 접기');
      await wait(() => !document.querySelector('.react-flow__node[data-id="P2"]'));
      await field('.flow-task[aria-expanded=false]');
      await click('.flow-fold', '보완 단계 펼치기');
      await field(node('D2'));
      await click('.flow-controls [title="전체 맞춤"]');
      await delay(450);
      await click(node('Q2'));
      await field('.flow-detail .goal-checks .verified');
      await field('.flow-detail .usage-node');
      await wait(() => document.querySelector('.usage-node')?.innerText.includes('인계'));
      await wait(() => document.querySelector('.flow-detail')?.innerText.includes('자동 보완 1회'));
      await send('Page.reload');
      await wait(() => performance.getEntriesByType('navigation')[0]?.type === 'reload');
      await field('.flow-detail .goal-checks .verified');
      await field('.flow-detail .usage-node');
      await wait(() => document.querySelector('.usage-node')?.innerText.includes('인계'));
      await field(node('P2'));
      await field(node('D2'));
      await field(node('Q2') + '[aria-pressed=true]');
      await size(1820, 1080);
      if (await evaluate(() => !!document.querySelector('button[aria-label="전체 화면 보기"]')))
        await click('button[aria-label="전체 화면 보기"]');
      await field('button[aria-label="전체 화면 닫기"]');
      await wait(() => {
        const area = document.querySelector('.flow-canvas').getBoundingClientRect();
        return ['P2', 'D2', 'Q2'].every((id) => {
          const card = document
            .querySelector('.react-flow__node[data-id="' + id + '"] .flow-task')
            .getBoundingClientRect();
          return card.left >= area.left && card.right <= area.right;
        });
      });
      await snap('goal-replay', true);
      console.log(
        'Synthetic Codex · saved QA history, P2 → D2 → Q2, fold/expand, detail and reload passed',
      );
    });
    assert.equal(store.detail(postId).version, task.version);
  } finally {
    await app.close();
  }
  if (process.env.OMDC_REVIEW_SCREEN === '1') await delay(60000);
}
