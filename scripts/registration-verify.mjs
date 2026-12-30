// npm.cmd run qa -- scripts/registration-verify.mjs [--inspect] [--screens]
// Use the QA launcher's blank project and a private SQLite database.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { schema } from '../apps/server/schema.ts';
import { createOffice } from '../apps/server/server.ts';
import { browserTest } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

assert.deepEqual(readdirSync(process.cwd()), []);
const database = join(process.env.OMDC_QA_DIR, 'registration.sqlite');
const db = new DatabaseSync(database);
try {
  db.exec(schema);
} finally {
  db.close();
}
const { app, store } = createOffice({
  database,
  demo: true,
  seed: false,
  interval: 0,
  dist: join(root, 'dist'),
  inventoryHome: process.cwd(),
  runner: () => assert.fail('등록 중 AI 실행 금지'),
});

async function register({ url, send, click, field, fill, evaluate, wait, size, key, snap }) {
  // Simulate only desktop availability. Never open a real owner workspace or
  // let the test navigate outside the disposable server.
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__omdcCanOpenSample = true;
      window.launches = [];
      window.open = (...args) => window.launches.push(args);
      const request = window.fetch;
      window.fetch = async (...args) => {
        const response = await request(...args);
        if (!response.url.endsWith('/api/v1/session')) return response;
        return Response.json({...await response.json(),demo:false,liveDevelopment:true,updates:false});
      };`,
  });
  await send('Page.navigate', { url });
  await field('.aw-sample button');
  await click('.aw-sample button');
  await evaluate(() => document.querySelector('.aw-sample button').click());
  assert.deepEqual(await evaluate(() => window.launches), [
    ['/board?example=demo&language=ko', '_blank', 'noopener,noreferrer'],
  ]);
  await wait(() => !document.querySelector('.aw-sample button').disabled);
  assert.deepEqual(store.projects(), []);
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await send('Page.navigate', { url });
  await wait(() => !window.__omdcCanOpenSample && document.querySelector('.aw-welcome') !== null);
  assert.equal(await evaluate(() => document.querySelector('.aw-sample button') === null), true);
  for (const width of [1440, 390]) {
    await size(width, width === 1440 ? 900 : 780);
    await click('.aw-welcome button', '프로젝트 등록');
    await field('#mg-path');
    const count = await evaluate(
      () =>
        [
          ...document.querySelectorAll(
            '.mg-form input,.mg-form textarea,.mg-form button,.mg-form select,.mg-form summary',
          ),
        ].filter((el) => el.offsetWidth > 0 && el.checkVisibility()).length,
    );
    assert.equal(count, 5);
    assert.equal(
      await evaluate(() => document.querySelector('.mg-registration-summary span').innerText),
      '일반 업무',
    );
    await snap('registration-' + width, true);
    await click('.mg-registration-options summary');
    await click('.mg-bundles button', '제품 개발');
    await wait(() => document.querySelector('.mg-preset-count').innerText.includes('6개 선택'));
    await size(width, width === 1440 ? 900 : 780);
    await click('.mg-bundles button', '간편 시작');
    await click('.mg-registration-options summary');
    console.log(width, 'visible controls', count, 'presets OK');
    if (width === 1440) {
      await key('Escape', 27);
      await wait(() => !document.querySelector('#mg-path'));
    }
  }
  await fill('#mg-path', process.cwd());
  await click('.mg-path button', '경로 확인');
  await field('.mg-folder');
  await wait(
    () => document.querySelector('input[placeholder="프로젝트 이름"]').value === 'project',
  );
  await click('.mg-footer button.primary', '프로젝트 등록');
  await wait(() => !document.querySelector('#mg-path'));
}

try {
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  assert.notEqual(new URL(address).port, '3426');
  await browserTest(address + '/board', register);
  const projects = store.projects();
  assert.equal(projects.length, 1);
  assert.equal(projects[0].name, 'project');
  assert.equal(projects[0].boards.length, 1);
  assert.equal(projects[0].boards[0].domainId, projects[0].domains[0].id);
  assert.deepEqual(readdirSync(process.cwd()), []);
  console.log('등록 후 기본 도메인과 채널 확인 · 프로젝트 파일 변경 없음');
} finally {
  await app.close();
}
