// Run after npm run build with npm run qa -- scripts/workspace-ui-verify.mjs [--release].
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { verifyNativeDemo } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

const assets = join(root, 'dist/assets');
const scripts = readdirSync(assets).filter((file) => file.endsWith('.js'));
// The parser is a separate worker created on PDF selection. Bound its size
// by the locked, minified PDF.js worker and keep the UI chunk limit intact.
const workers = scripts.filter((file) => /^pdfReader-[\w-]+\.js$/.test(file));
assert.equal(workers.length, 1, 'Expected a single PDF worker');
const workerBytes = statSync(join(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs')).size;
for (const file of scripts) {
  const limit = file === workers[0] ? Math.min(workerBytes, 1_300_000) : 500_000;
  assert.ok(statSync(join(assets, file)).size <= limit, 'Large bundle: ' + file);
}
const { texts, packages } = JSON.parse(
  readFileSync(join(root, 'apps/web/src/thirdParty.json'), 'utf8'),
);

await verifyNativeDemo(async function workspace({
  url,
  send,
  field,
  click,
  size,
  wait,
  evaluate,
  fill,
  key,
}) {
  await size(1440, 940);
  await send('Page.navigate', { url: url + '?post=b26' });
  await field('.task-room');
  const modules = () =>
    evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((r) => new URL(r.name).pathname)
        .filter((r) => r.endsWith('.js')),
    );
  assert.ok(
    !(await modules()).some((path) =>
      /\/(WorkResults|NewTask|Management|ThirdPartyNotices|AiCatalog|notice-|readChatPdf-|pdfReader-)/.test(
        path,
      ),
    ),
    'Optional screens loaded on startup',
  );
  for (const label of ['결과물', '코드 변경', '최종 보고']) {
    await click('.desk-tabs [role=tab]', label);
    await field('.wr-scroll');
    await wait(
      (name) =>
        document.querySelector('.desk-tabs [aria-selected=true]')?.innerText.trim() === name,
      label,
    );
  }
  await click('.desk-tabs [role=tab]', '대화');

  // Exercise cold dialogs and ensure their draft survives opening another dialog.
  const close = async () => {
    await key('Escape', 27);
    await wait(() => !document.querySelector('[role=dialog]'));
  };
  const compose = async () => {
    await click('.nav-start button', '새 업무 지시');
    await field('#plan-text');
  };
  await compose();
  const draft = '주문 목록의 검색 조건을 확인해 주세요.';
  await fill('#plan-text', draft);
  await close();
  await click('.add-project');
  await field('#mg-path');
  await close();
  await compose();
  assert.equal(await evaluate(() => document.querySelector('#plan-text').value), draft);
  await close();

  await click('button[aria-label^="앱 정보 및 업데이트"]');
  await field('.app-about');
  await click('.about-tabs button', '오픈소스 고지');
  await field('.about-filter input');
  await wait(
    (n) =>
      document.querySelector('.about-filter [role=status]').innerText.trim() ===
      n + ' / ' + n + '개',
    packages.length,
  );
  const loadedTexts = async () => (await modules()).filter((path) => path.includes('/notice-'));
  assert.equal((await loadedTexts()).length, 0);
  const largest = texts.reduce((best, t, i) => (t.length > texts[best].length ? i : best), 0);
  for (const item of [
    packages.find((p) => p.texts.includes(largest)),
    packages.find((p) => p.texts.length > 1 && !p.texts.includes(largest)),
  ]) {
    await fill('.about-filter input', item.name + ' ' + item.version);
    await wait(
      (name) =>
        [...document.querySelectorAll('.about-package strong')].some(
          (el) => el.textContent === name,
        ),
      item.name,
    );
    await click('.about-package summary', item.name);
    await wait(
      (count) => document.querySelectorAll('.about-package[open] pre').length === count,
      item.texts.length,
    );
    const rendered = await evaluate(() =>
      [...document.querySelectorAll('.about-package[open] pre')].map((p) => p.textContent),
    );
    assert.equal(rendered.length, item.texts.length);
    for (const [i, text] of rendered.entries())
      assert.ok(text === texts[item.texts[i]], item.name + ' notice ' + i);
    await click('.about-package[open] summary');
  }
  assert.ok((await loadedTexts()).length > 0);
  for (const tab of ['스킬', 'MCP 서버', '플러그인']) {
    await click('.global-menu button', tab);
    await field('.global-scroll[aria-label="' + tab + '"] .catalog-search input');
    await fill('.catalog-search input', 'omdc-no-match');
    await wait(() => document.querySelector('.catalog-panel')?.innerText.includes('검색 결과 0개'));
  }
  await click('button[aria-label="전역 설정 닫기"]');
  await wait(() => !document.querySelector('[role=dialog]'));
  await size(390, 780, 1.5);
});
