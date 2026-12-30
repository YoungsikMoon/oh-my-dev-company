// npm.cmd run qa -- scripts/team-usage-ui-verify.mjs [--node] [--screens]
// Only isolated demo data. Neither path makes a model request.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { browserTest, verifyNativeDemo } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

const node = process.argv.includes('--node');
async function teamUsage({ url, send, field, wait, click, evaluate, size, snap, fill }) {
  await size(1440, 930);
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  const target = new URL(url);
  target.search = '?project=p-demo&panel=ai';
  const open = async () => {
    await send('Page.navigate', { url: target.href });
    await click('.aw-pages button', '고급 설정');
    await field('.daily-team-limit input[type=checkbox]');
  };
  const amount = '.daily-team-limit input[type=number]';
  const expectMessage = (message) =>
    wait(
      (value) =>
        document.querySelector('.daily-team-limit [role=status]')?.innerText.includes(value),
      message,
    );
  await open();
  await expectMessage('무제한');
  await click('.daily-team-limit input[type=checkbox]');
  await field(amount);
  await fill(amount, '2');
  await field('.daily-team-limit input[aria-invalid=true]');
  await fill(amount, '20');
  await expectMessage(node ? '80% 이상' : '0 / 20회');
  await click('.ai-footer .primary', '프로젝트 AI 설정 저장');
  await wait(
    () =>
      !document.querySelector('.ai-footer .primary') &&
      !!document.querySelector('.daily-team-limit input[type=number]'),
  );
  await send('Page.reload');
  await click('.aw-pages button', '고급 설정');
  await field(amount);
  assert.equal(await evaluate((field) => document.querySelector(field).value, amount), '20');
  if (node) {
    await expectMessage('응답 미확인 1회 · 토큰 미확인 2회');
    await evaluate(() =>
      document.querySelector('.daily-team-limit').scrollIntoView({ block: 'center' }),
    );
    await snap('usage-014', true);
    await fill(amount, '19');
    await expectMessage('추가로 3회 가능');
    await fill(amount, '18');
    await expectMessage('독립 QA까지 최소 3회 필요');
    const warning = await evaluate(
      () => document.querySelector('.daily-team-limit [role=status]').innerText,
    );
    assert.match(warning, /잔여 2회 · 새 업무 시작 불가/);
    assert.doesNotMatch(warning, /추가로/);
    await fill(amount, '16');
    await expectMessage('한도 도달');
  }
  await size(390, 840);
  await field(amount);
  assert(
    await evaluate(() => {
      const el = document.querySelector('.daily-team-limit');
      return el.clientWidth >= 200 && el.scrollWidth <= el.clientWidth + 1;
    }),
  );
  console.log('Daily budget, input validation, persistence and mobile width passed');
}
if (node) {
  const { createOffice } = await import('../apps/server/server.ts');
  const database = join(process.env.OMDC_QA_DIR, 'usage-demo.sqlite');
  const { app } = createOffice({
    database,
    demo: true,
    interval: 0,
    dist: join(root, 'dist'),
    runner: () => assert.fail('No provider in demo'),
  });
  try {
    const db = new DatabaseSync(database);
    try {
      db.exec(
        "INSERT INTO project_team_usage(projectId,day,calls,replies,known,tokens) VALUES('p-demo',date('now','+9 hours'),16,15,14,2481)",
      );
    } finally {
      db.close();
    }
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    assert.notEqual(new URL(address).port, '3426');
    await browserTest(address + '/board', teamUsage);
  } finally {
    await app.close();
  }
  if (process.argv.includes('--screens')) await delay(30000);
} else await verifyNativeDemo(teamUsage);
