// npm.cmd run qa -- scripts/ux15-verify.mjs [--screens] [--inspect]
// --baseline reproduces the two known 0.14.0 failures on that build only.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createOffice } from '../apps/server/server.ts';
import { productVersion } from '../packages/contracts/product.ts';
import { browserTest } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

const baseline = process.argv.includes('--baseline');
if (baseline) assert.equal(productVersion, '0.14.0');
const label = baseline ? 'before' : 'after';

async function navigation({ url, send, field, wait, click, key, evaluate, size, snap }) {
  await size(1440, 920);
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  await send('Page.navigate', { url: url + '?owner=projects' });
  await field('.owner-project');
  assert.equal(
    await evaluate(() => document.querySelector('.app-version')?.textContent?.trim()),
    'v' + productVersion,
    '화면 빌드와 소스 버전이 다릅니다. npm.cmd run build 후 다시 확인하세요.',
  );
  await snap('projects-' + label, true);
  await click('.owner-project', '주문 관리');
  await field(baseline ? '.owner-empty' : '.owner-task[data-reason=complete]');
  const target = await evaluate(() => new URLSearchParams(location.search).get('owner'));
  assert.equal(target, baseline ? 'overview' : 'completed');
  await snap('owner-' + label, true);
  await send('Page.navigate', { url: url + '?post=b26&tab=flow' });
  await field('.flow-canvas .flow-task');
  await click('button[aria-label="전체 화면 보기"]');
  await field('.focus-desk');
  await click('.flow-play button[title="이전 활동"]');
  await wait(() => {
    const slider = document.querySelector('#flow-seek');
    return slider && +slider.value < +slider.max;
  });
  await click('button[title="전체 맞춤"]');
  await snap('replay-' + label, true);
  if (!baseline) {
    await field('.flow-history');
    await field('.flow-heading .flow-context');
    assert(
      await evaluate(() => {
        const cards = [...document.querySelectorAll('.flow-task[aria-pressed]')];
        return (
          !document.querySelector('.flow-task .flow-route') &&
          cards.every((card) =>
            card.getAttribute('aria-label').includes(card.querySelector('strong').textContent),
          ) &&
          cards.some((card) => {
            const title = card.querySelector('strong');
            return title.offsetHeight > parseFloat(getComputedStyle(title).lineHeight) + 1;
          }) &&
          cards.every((card) => card.scrollHeight <= card.clientHeight + 1)
        );
      }),
      '공통 채널은 한 번 표시하고 긴 작업명은 카드 안에서 두 줄로 읽을 수 있어야 합니다.',
    );
    await click('.flow-zoom');
    await wait(() => document.querySelector('.flow-zoom')?.textContent === '100%');
    await click('button[title="전체 맞춤"]');
    assert.match(
      await evaluate(() => document.querySelector('#flow-seek').getAttribute('aria-valuetext')),
      /개 중 \d+번째/,
    );
  }
  await click('.flow-current');
  await wait(
    () =>
      document.querySelector('.flow-current')?.disabled && !document.querySelector('.flow-history'),
  );
  const node = '.flow-canvas .flow-task[aria-pressed]';
  await field(node);
  await evaluate((s) => document.querySelector(s).focus(), node);
  await wait((s) => document.activeElement?.matches(s), node);
  await send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
    text: '\r',
  });
  await send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
  });
  await field('.flow-detail');
  await wait(() => document.activeElement?.matches('.fd-tabs [aria-selected=true]'));
  await key('Escape', 27);
  await wait(() => !document.querySelector('.flow-detail'));
  assert.equal(await evaluate(() => !!document.querySelector('.focus-desk')), !baseline);
  if (baseline) {
    console.log('Reproduced empty project and double Escape dismissal on 0.14.0');
    return;
  }
  await wait(() => document.activeElement?.matches('.flow-task'));
  await key('Escape', 27);
  await wait(() => !document.querySelector('.focus-desk'));
  await click('button[aria-label="라이트 모드"]');
  await wait(() => document.documentElement.dataset.theme === 'light');
  await size(390, 860);
  await click('.flow-play button[title="이전 활동"]');
  await field('.flow-history');
  assert(
    await evaluate(() => {
      const header = document.querySelector('.flow-heading');
      return header.scrollWidth <= header.clientWidth + 1;
    }),
  );
  await click('.flow-toggle');
  await field('.flow-list strong');
  assert(
    await evaluate(() =>
      [...document.querySelectorAll('.flow-list button')].every((button) => {
        const title = button.querySelector('strong');
        return (
          title.clientWidth > button.clientWidth * 0.85 &&
          button.scrollWidth <= button.clientWidth + 1
        );
      }),
    ),
    '좁은 창의 순서 보기에서는 작업명이 한 줄 너비를 모두 사용해야 합니다.',
  );
  await send('Page.navigate', { url: url + '?owner=projects' });
  await field('.owner-project');
  await click('.owner-project', '주문 관리');
  await field('.owner-task[data-reason=complete]');
  await click('.owner-filters button', '진행·확인');
  await click('.owner-empty button', '완료한 업무');
  await click('.owner-task[data-reason=complete]');
  await field('#task-tab-report[aria-selected=true]');
  console.log(
    'Completed-only project, report navigation, replay, scoped Escape and focus restoration passed',
  );
}

// The launcher owns the demo database and removes it with the isolated browser.
const database = join(process.cwd(), 'ux.sqlite');
const { app } = createOffice({
  database,
  demo: true,
  interval: 0,
  dist: join(root, 'dist'),
  runner: () => assert.fail('Demo must not execute work'),
});
try {
  const db = new DatabaseSync(database);
  try {
    const row = db
      .prepare("SELECT id FROM runs WHERE postId='b26' ORDER BY round DESC LIMIT 1")
      .get();
    assert(row?.id);
    db.prepare('INSERT INTO task_completion VALUES(?,?,1)').run(row.id, new Date().toISOString());
  } finally {
    db.close();
  }
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  assert.notEqual(new URL(address).port, '3426');
  await browserTest(address + '/board', navigation);
} finally {
  await app.close();
}
