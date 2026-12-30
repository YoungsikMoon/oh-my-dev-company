// npm.cmd run qa -- scripts/first-run-verify.mjs [--screens] [--inspect]
// Built React app and a private, empty demo. No desktop workspace or providers.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { productVersion } from '../packages/contracts/product.ts';
import { schema } from '../apps/server/schema.ts';
import { createOffice } from '../apps/server/server.ts';
import { browserTest } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

// browserTest's module asserts that cwd is the QA launcher's own empty project.
assert.deepEqual(readdirSync(process.cwd()), []);
const database = join(process.cwd(), 'start.sqlite');
const db = new DatabaseSync(database);
try {
  // Initialize without the example projects that the Store adds on first use.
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
  runner: () => assert.fail('연습에서 AI 호출 금지'),
});
const allowed = new Set(['/api/v1/session', '/api/v1/events', '/api/v1/projects', '/api/v1/posts']);
const denied = [];
const seen = new Set();
const sessions = [];
app.addHook('onRequest', async (request, reply) => {
  const path = request.url.split('?')[0];
  if (
    request.method !== 'GET' ||
    !(
      allowed.has(path) ||
      path === '/board' ||
      /^\/assets\/[\w.-]+\.(js|css|woff2|svg)$/.test(path)
    )
  ) {
    denied.push(request.method + ' ' + path);
    return reply.code(403).send({ message: '허용되지 않은 검증 요청입니다.' });
  }
  if (path === '/api/v1/session') {
    sessions.push(request.headers['x-omdc-language-probe'] === '1' ? 'probe' : 'session');
  }
  if (allowed.has(path)) seen.add(path);
});
function empty() {
  assert.deepEqual(store.projects(), []);
  const check = new DatabaseSync(database, { readOnly: true });
  try {
    for (const table of ['projects', 'posts', 'runs', 'comments', 'owner_drafts'])
      assert.equal(check.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n, 0, table);
  } finally {
    check.close();
  }
}

async function firstRun({ url, send, size, wait, field, key, fill, evaluate, snap }) {
  const enter = async () => {
    const button = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
    await send('Input.dispatchKeyEvent', { ...button, type: 'keyDown', text: '\r' });
    await send('Input.dispatchKeyEvent', { ...button, type: 'keyUp' });
  };
  async function tabTo(selector, label) {
    for (let i = 0; i < 50; i++) {
      if (
        await evaluate(
          (css, text) => {
            const el = document.activeElement;
            return el?.matches(css) && el.innerText.trim() === text;
          },
          selector,
          label,
        )
      )
        return;
      await key('Tab', 9);
    }
    assert.fail('Tab으로 이동할 수 없음 · ' + label);
  }
  await send('Network.setBlockedURLs', { urls: ['https://*', 'http://127.0.0.1:3426/*'] });
  for (const width of [1440, 390]) {
    await size(width, 850);
    await send('Page.navigate', { url });
    if (width === 1440) {
      await field('main.language-welcome button[lang=en]');
      assert.equal(await evaluate(() => !!document.querySelector('.aw-welcome,.nav-start')), false);
      assert.equal(await evaluate(() => localStorage.getItem('office.language.v1')), null);
      assert.deepEqual(sessions, ['probe']);
      assert.deepEqual([...seen], ['/api/v1/session']);
      const endpoint = new URL('/api/v1/session', url).href;
      assert.deepEqual((await send('Network.getCookies', { urls: [endpoint] })).cookies, []);
      empty();
      await tabTo('main.language-welcome button[lang=ko]', '한국어');
      await enter();
    }
    await field('.aw-welcome');
    assert.deepEqual(
      sessions,
      width === 1440 ? ['probe', 'session'] : ['probe', 'session', 'session'],
    );
    assert.equal(await evaluate(() => !!document.querySelector('.language-welcome')), false);
    assert.equal(
      await evaluate(() => JSON.parse(localStorage.getItem('office.language.v1')).display),
      'ko',
    );
    if (width === 1440)
      await wait(() =>
        document.querySelector('.nav-start .primary')?.innerText.includes('프로젝트 추가'),
      );
    if (width === 1440)
      assert.equal(
        await evaluate(() => document.querySelector('.app-version')?.textContent?.trim()),
        'v' + productVersion,
        '화면 빌드와 소스 버전이 다릅니다. npm.cmd run build 후 다시 확인하세요.',
      );
    assert.match(
      await evaluate(() => document.querySelector('.aw-welcome h1').innerText),
      /첫 업무/,
    );
    await tabTo('.aw-welcome summary', '예시 프로젝트로 전체 흐름 보기');
    await enter();
    await field('.aw-welcome details[open] code');
    const commands = await evaluate(() =>
      [...document.querySelectorAll('.aw-welcome details[open] code')].map((el) => [
        el.parentElement.querySelector('strong')?.innerText,
        el.innerText,
      ]),
    );
    assert.deepEqual(commands, [
      ['Windows ZIP', '.\\omdc.exe --demo'],
      ['직접 빌드했다면', 'npm.cmd run demo'],
    ]);
    assert.deepEqual(
      await evaluate(() =>
        [...document.querySelectorAll('.aw-welcome,.aw-grid,.aw-box,.aw-welcome details')]
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.className),
      ),
      [],
    );
    await snap('first-run-' + width, true);
    await enter();
    await tabTo('.aw-welcome button', '업무 지시 연습');
    await enter();
    await field('.task-dialog #plan-text');
    await wait(() => document.activeElement?.id === 'plan-text');
    assert.match(
      await evaluate(() => document.activeElement.value),
      /^취소한 주문이 매출에 포함되는 이유/,
    );
    const note = '연습 ' + width + ' · 취소한 주문을 매출에서 제외하는 기준을 확인해 주세요.';
    await fill('#plan-text', note);
    await tabTo('.plan-tools button', '초안 만들기');
    await enter();
    await field('.plan-review');
    await size(width, 850);
    assert.deepEqual(
      await evaluate(() => [
        document.querySelector('.plan-review input[required]').value,
        document.querySelector('.plan-review textarea[required]').value,
      ]),
      [note, note],
    );
    assert.match(
      await evaluate(() => document.querySelector('.plan-review').innerText),
      /업무 등록 및 외부 전송 없음/,
    );
    await snap('first-draft-' + width, true);
    await tabTo('.plan-review .actions button.primary', '연습 마치기');
    if (width === 390) await key('Escape', 27);
    else await enter();
    await wait(() => !document.querySelector('.task-dialog'));
    await wait(() => document.activeElement?.innerText?.trim() === '업무 지시 연습');
    assert(
      await evaluate(
        (draft) =>
          [localStorage, sessionStorage].every(
            (storage) => !Object.values(storage).some((value) => value.includes(draft)),
          ),
        note,
      ),
      '연습 글이 브라우저에 저장됐습니다.',
    );
    assert.deepEqual(
      await evaluate(() =>
        performance
          .getEntriesByType('resource')
          .filter(({ name }) => /^https?:/i.test(name) && new URL(name).origin !== location.origin)
          .map(({ name }) => new URL(name).origin),
      ),
      [],
    );
    assert.deepEqual(denied, []);
    empty();
    console.log(width, '키보드로 설치 안내 확인 · 연습 초안 검토 · 종료 후 초점 복귀');
  }
}

try {
  empty();
  const cursor = store.cursor();
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  assert.notEqual(new URL(address).port, '3426');
  await browserTest(address + '/board', firstRun, { firstVisit: true });
  assert.deepEqual(denied, []);
  assert.deepEqual(seen, allowed);
  assert.equal(store.cursor(), cursor);
  empty();
  console.log('허용된 조회 요청만 사용 · 프로젝트, 업무, 실행, 댓글, 저장 초안 0건');
} finally {
  await app.close();
}
