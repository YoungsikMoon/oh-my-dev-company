// npm.cmd run qa -- scripts/browser-ui-verify.mjs [--screens]
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { browserTest } from './goal-ui-verify.mjs';

export async function verifyBrowserUI(origin) {
  const target = new URL(origin);
  assert.equal(target.hostname, '127.0.0.1');
  assert.notEqual(target.port, '3426');
  await browserTest(origin + '/board', async ({ send, url, size, click, wait, evaluate, snap }) => {
    await size(1480, 950);
    await send('Page.navigate', { url });
    await click('#task-tab-artifacts');
    const button = '.bq-review button';
    await click(button, '변경 전후 화면 보기');
    const loaded = () =>
      [...document.querySelectorAll('.bq-review img')].filter((i) => i.naturalWidth > 0).length >=
      2;
    await wait(loaded);
    await click(button, '최초 검사');
    await wait(() => document.querySelector('.bq-review')?.innerText.includes('표시 내용 불일치'));
    await click(button, '최근 검사');
    await click(button, '모바일 · 다크');
    await wait(loaded);
    await evaluate(() => document.querySelector('.bq-review').scrollIntoView({ block: 'center' }));
    if (process.env.OMDC_BROWSER_SHOT === '1') {
      process.argv.push('--screen');
      try {
        await snap('browser-011', true);
      } finally {
        process.argv.pop();
      }
      await delay(12000);
    }
    await size(1060, 780);
    assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await click(button, '화면 접기');
    await wait(() => !document.querySelector('.bq-review img'));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = fileURLToPath(new URL('../tests/live.test.ts', import.meta.url));
  const result = spawnSync(
    process.execPath,
    ['--test', '--test-name-pattern=브라우저 QA 통합', file],
    {
      stdio: 'inherit',
      windowsHide: true,
      env: {
        ...process.env,
        OMDC_BROWSER_UI: '1',
        OMDC_BROWSER_SHOT: process.argv.includes('--screens') ? '1' : '0',
      },
    },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
