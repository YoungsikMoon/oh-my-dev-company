// npm.cmd run qa -- scripts/long-chat-verify.mjs
// Same observable work on each run. Timings are diagnostic, not a pass threshold.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createOffice } from '../apps/server/server.ts';
import { browserTest } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

const { app, store } = createOffice({
  database: ':memory:',
  demo: true,
  seed: false,
  interval: 0,
  dist: join(root, 'dist'),
  inventoryHome: process.cwd(),
  runner: () => assert.fail('No model expected'),
});
try {
  const { postId } = store.create(randomUUID(), {
    projectId: 'p-tools',
    mode: 'analysis',
    title: '업무 이력',
    instruction: '진행 상황을 검토해 주세요.',
  });
  while (store.tick()) {
    /* complete the example */
  }
  let last;
  for (let i = 1; i <= 1000; i++) {
    last = store.comment(
      randomUUID(),
      postId,
      'Update ' +
        i +
        ' - confirm the result from the previous step and continue with the next action.',
    );
  }
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  await browserTest(
    address + '/board',
    async function longConversation({ url, send, click, field, evaluate, wait }) {
      await send('Page.navigate', { url: url + '?post=' + postId });
      await field('.om-write textarea');
      await wait(() => document.querySelector('.om-scroll')?.innerText.includes('Update 1000 -'));
      await wait(() => {
        const box = document.querySelector('.om-scroll');
        return box.scrollHeight - box.scrollTop - box.clientHeight <= 28;
      });
      assert(
        await evaluate(() => document.querySelector('.om-scroll').innerText.includes('Update 1 -')),
      );
      await evaluate(() => {
        const editor = document.querySelector('.om-write textarea');
        editor.focus();
        window.framesAfterInput = [];
        editor.addEventListener('input', () => {
          const t = performance.now();
          requestAnimationFrame(() =>
            requestAnimationFrame(() => window.framesAfterInput.push(performance.now() - t)),
          );
        });
      });
      for (let n = 0; n < 9; n++) {
        await send('Input.insertText', { text: 'abc' });
        await wait((n) => window.framesAfterInput.length > n, n);
      }
      const values = await evaluate(() => window.framesAfterInput);
      console.log('1000 comments, input to second animation frame, ms', JSON.stringify(values));
      const reply = '[data-row="c-' + last.commentId + '"] .om-buttons button';
      assert.match(await evaluate((css) => document.querySelector(css)?.innerText, reply), /답글$/);
      await click(reply);
      await wait(() =>
        document.querySelector('.om-target span')?.innerText.startsWith('Update 1000 -'),
      );
      await click('.om-target button');
      await wait(() => document.querySelector('.om-write textarea')?.value === 'abc'.repeat(9));
    },
  );
  assert.equal(store.detail(postId).comments.at(-1).id, last.commentId);
} finally {
  await app.close();
}
