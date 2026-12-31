// npm.cmd run qa -- scripts/language-ui-verify.mjs [--release] [--screens]
// Each selection starts in its own native demo and Chromium profile.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { productVersion } from '../packages/contracts/product.ts';
import { officeZip } from '../tests/office-fixture.ts';
import { verifyNativeDemo } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

const captures = new Map();
for (const selected of ['en', 'ko']) {
  await verifyNativeDemo(
    async function languages({ url, send, field, click, wait, fill, size, evaluate, key }) {
      const en = selected === 'en';
      const opposite = en ? 'ko' : 'en';
      const screen = async (name, publish = true) => {
        await evaluate(async () => {
          await document.fonts.ready;
        });
        await delay(350);
        const overflow = await evaluate(() =>
          [
            ...document.querySelectorAll(
              'main.language-welcome,.languages,.global-scroll,.task-dialog [role=dialog],.global-heading,.mg-team,body',
            ),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 2)
            .map((x) => x.className + ' ' + x.scrollWidth + '/' + x.clientWidth),
        );
        assert.deepEqual(overflow, [], name);
        if (process.argv.includes('--trace'))
          console.log(name, await evaluate(() => document.body.innerText.slice(0, 1050)));
        if (en && ['office', 'flow', 'org'].includes(name)) {
          const englishText = await evaluate(() =>
            [
              ...document.querySelectorAll(
                '.rail-content,.task-room .om-message,.desk-tabs,.flow-stage,.mg-team,.mg-toolbar',
              ),
            ]
              .map((el) => el.innerText)
              .join('\n'),
          );
          assert.doesNotMatch(englishText, /[가-힣]|\b1 (times|people|items|runs)\b|\dturns/);
        }
        if (!process.argv.includes('--screens') || !publish) return;
        const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 94 });
        const suffix = name === 'first-run' ? '' : '-' + selected;
        captures.set(
          name + suffix + '-' + productVersion.replaceAll('.', '') + '.jpg',
          Buffer.from(data, 'base64'),
        );
      };
      const select = async (i, value) => {
        await evaluate(
          (i, value) => {
            const el = document.querySelectorAll('.languages select')[i];
            el.value = value;
            el.dispatchEvent(new Event('change', { bubbles: true }));
          },
          i,
          value,
        );
        await wait(
          (i, value) =>
            JSON.parse(localStorage.getItem('office.language.v1'))?.[i ? 'ai' : 'display'] ===
            value,
          i,
          value,
        );
      };
      const lang = (expected) =>
        wait(
          (v) =>
            document.documentElement.lang === v &&
            document.querySelector('.nav-start .primary')?.innerText.trim() ===
              (v === 'ko' ? '새 업무 지시' : 'New task'),
          expected,
        );
      const preferences = () =>
        evaluate(() => JSON.parse(localStorage.getItem('office.language.v1')));
      const settings = async () => {
        await click('.nav-bottom button[aria-haspopup=dialog]');
        await click('.global-menu button:first-child');
        await field('.languages select');
      };
      // Each test deliberately chooses a language other than the browser default.
      await send('Network.setUserAgentOverride', {
        userAgent: (await send('Browser.getVersion')).userAgent,
        acceptLanguage: en ? 'ko-KR,ko' : 'en-US,en',
      });
      await size(1200, 760, 1.25);
      await send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: 'light' }],
      });
      await send('Page.navigate', { url });
      await field('main.language-welcome button[lang=ko]');
      await field('main.language-welcome button[lang=en]');
      assert.equal(await preferences(), null);
      assert.equal(
        await evaluate(() => !!document.querySelector('.job-pick,.nav-start,.aw-welcome')),
        false,
      );
      await screen('first-run', en);
      if (!en) {
        await size(390, 700, 1.25);
        await screen('welcome-phone', false);
      }
      await click('main.language-welcome button[lang=' + selected + ']');
      await size(1440, 900, 1.25);
      await field('.job-pick');
      await lang(selected);
      assert.deepEqual(await preferences(), { display: selected, ai: 'display' });
      await wait(
        (title) =>
          [...document.querySelectorAll('.job-pick')].some((el) => el.innerText.includes(title)),
        en ? 'Keep order filters when returning to the list' : '주문 목록 검색 조건 유지',
      );
      await click('.job-pick');
      await field('.om-write textarea');
      assert.equal(
        await evaluate(() => document.querySelector('.app-version')?.textContent.trim()),
        'v' + productVersion,
      );
      await screen('office');
      await attachments({ en, evaluate, field, click, fill, screen });
      // Leave the files in the unsent draft. Reload to discard them before testing preferences.
      await send('Page.reload');
      await field('.om-write textarea');
      await wait(() => !document.querySelector('.om-write .om-thumb'));
      const draft = en
        ? 'Draft · {{name}} /src/example.ts'
        : '업무 예시 · {{name}} /src/example.ts';
      await fill('.om-write textarea', draft);
      await settings();
      await select(1, 'auto');
      await screen('language');
      await select(0, opposite);
      await lang(opposite);
      assert.equal(await evaluate(() => document.querySelector('.om-write textarea').value), draft);
      await size(820, 650, 1.5);
      await screen('language-small', false);
      await size(1440, 900, 1.25);
      await select(0, selected);
      await lang(selected);
      await key('Escape', 27);
      await wait(() => !document.querySelector('.global-menu'));
      await fill('.om-write textarea', '');
      await click('.site .desk-icon:last-child');
      await wait(() => document.documentElement.dataset.theme === 'dark');
      await click(en ? 'button[aria-label="Full screen"]' : 'button[aria-label="전체 화면 보기"]');
      await field('.focus-desk');
      await click('.desk-tabs [role=tab]:nth-child(2)');
      await field('.react-flow');
      await delay(850);
      await screen('flow');
      const opened = await evaluate((en) => {
        const nodes = [...document.querySelectorAll('.flow-canvas .flow-task')];
        const revision = nodes.find((el) =>
          el.innerText.includes(en ? 'Revision request' : '보완 요청'),
        );
        if (!revision) return nodes.map((el) => el.innerText);
        revision.click();
        return true;
      }, en);
      assert.equal(opened, true);
      await field('.flow-detail');
      await screen('flow-detail');
      await click('.flow-detail .fd-header button:last-child');
      await wait(() => !document.querySelector('.flow-detail'));
      await key('Escape', 27);
      await wait(() => !document.querySelector('.focus-desk'));
      await click('#task-tab-report');
      await field('.wr-scroll .report-brief');
      await screen('report');
      await click('.nav-start .primary');
      await field('.task-dialog textarea');
      await fill(
        '#plan-text',
        en
          ? 'Keep my search filters and page number when I return to the order list.'
          : '주문 목록으로 돌아오면 검색 조건과 페이지 번호를 유지해 주세요.',
      );
      await click('.plan-tools .primary');
      await field('.plan-tools .outline');
      await screen('new-task');
      await click('.plan-tools .outline');
      await field('.plan-review');
      await click('.plan-review details.plan-section > summary');
      await field('.plan-review details[open] textarea');
      await screen('task-draft');
      assert.equal(
        await evaluate(
          (label) => document.querySelector('.task-dialog').innerText.includes(label),
          en ? 'Review task' : '업무 지시 검토',
        ),
        true,
      );
      // Reopen without submitting the draft. The language selection and response preference survive.
      await send('Page.navigate', { url: 'about:blank' });
      await send('Page.navigate', { url: url + '?project=p-demo&panel=organization' });
      await field('.mg-team .mg-identity');
      await lang(selected);
      assert.deepEqual(await preferences(), { display: selected, ai: 'auto' });
      await size(1440, 960, 1.25);
      const names = await evaluate(() =>
        [...document.querySelectorAll('.mg-identity strong')].map((el) => el.innerText),
      );
      assert.equal(new Set(names).size, 10);
      assert(names.includes(en ? 'Jensen Huang' : '젠슨 황'));
      assert(names.includes(en ? 'Grace Hopper' : '그레이스 호퍼'));
      await screen('org');
      await send('Page.navigate', { url });
      await field('.job-pick');
      await externalReport({ en, url, send, evaluate, click, field, screen });
      await settings();
      await select(0, 'system');
      await lang(opposite);
      await select(1, 'en');
      await size(390, 800, 1.25);
      await screen('language-phone', false);
    },
    selected,
    { firstVisit: true },
  );
}

// Update public images only after both native demos and all checks succeed.
for (const [file, bytes] of captures) writeFileSync(join(root, 'docs/images', file), bytes);

async function attachments({ en, evaluate, field, click, fill, screen }) {
  const lines = en
    ? [
        'Morning shipment targets',
        'Count orders shipped by noon. Exclude cancellations.',
        'Targets by site',
        '• Site A   60 orders',
        '• Site B   80 orders',
        '• Site C   75 orders',
        'Support the site with the largest shortfall first.',
      ]
    : [
        '오전 출고 검수 기준',
        '정오까지 출고가 완료된 주문만 집계합니다. 취소한 주문은 제외합니다.',
        '센터별 목표 수량',
        '• A센터  60건',
        '• B센터  80건',
        '• C센터  75건',
        '목표에 미달한 센터는 부족한 건수가 많은 순서대로 지원합니다.',
      ];
  const doc = officeZip({
    'word/document.xml':
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      lines.map((line) => '<w:p><w:r><w:t>' + line + '</w:t></w:r></w:p>').join('') +
      '</w:body></w:document>',
  });
  await evaluate(
    async (en, doc) => {
      const canvas = document.createElement('canvas');
      canvas.width = 500;
      canvas.height = 340;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#f4f6ff';
      ctx.fillRect(0, 0, 500, 340);
      ctx.fillStyle = '#20254c';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(en ? 'Orders shipped by noon' : '오전 출고 완료', 32, 52);
      [58, 84, 65].forEach((count, i) => {
        const y = 84 + i * 82;
        ctx.fillStyle = '#20254c';
        ctx.fillText('ABC'[i], 32, y + 35);
        ctx.fillText(count + (en ? '' : '건'), 388, y + 35);
        ctx.fillStyle = ['#7b67e8', '#2377de', '#159980'][i];
        ctx.fillRect(78, y, count * 3.4, 46);
      });
      const files = new DataTransfer();
      files.items.add(
        new File(
          [await new Promise((resolve) => canvas.toBlob(resolve))],
          en ? 'Shipments.png' : '출고 현황.png',
          { type: 'image/png' },
        ),
      );
      files.items.add(
        new File(
          [Uint8Array.from(atob(doc), (c) => c.charCodeAt(0))],
          en ? 'Shipment targets.docx' : '출고 검수 기준.docx',
        ),
      );
      for (const name of ['dragover', 'drop'])
        document
          .querySelector('.om-write')
          .dispatchEvent(
            new DragEvent(name, { dataTransfer: files, bubbles: true, cancelable: true }),
          );
    },
    en,
    doc.toString('base64'),
  );
  await field('.om-write .om-file button[title]');
  await field('.om-write .om-thumb img');
  await fill(
    '.om-write textarea',
    en
      ? 'Compare the chart with the targets in the document. Which site needs help first?'
      : '이미지 속 출고 건수와 문서의 목표를 비교해 주세요. 어느 센터부터 지원하면 좋을까요?',
  );
  await screen('attachments');
  await click('.om-write .om-file button[title]');
  await field('.om-file-text');
  assert.equal(
    await evaluate(() => document.querySelector('.om-file-text').textContent),
    lines.join('\n'),
  );
  await screen('attachment-preview');
}

async function externalReport({ en, url, send, evaluate, click, field, screen }) {
  const id = await evaluate(async (en) => {
    const headers = { 'X-Office-Client': 'board', 'Content-Type': 'application/json' };
    const read = async (path) => (await fetch('/api/v1/' + path, { headers })).json();
    const sample = await read('runs/r1');
    const project = (await read('projects')).find((p) => p.id === 'p-demo');
    const response = await fetch('/api/v1/external-posts', {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        projectId: project.id,
        projectVersion: project.version,
        boardId: sample.settings.boardId,
        title: en ? 'Restore the last order search' : '주문 검색 결과와 스크롤 위치 복원',
        instruction: en
          ? 'Return to the same search results after viewing an order.'
          : '주문 상세 화면에서 목록으로 돌아올 때 검색 결과를 유지해 주세요.',
        report: en
          ? 'The list now restores the last search and scroll position. We checked the change in two tabs with 100 sample orders.'
          : '주문 상세 화면에서 돌아오면 검색 조건과 스크롤 위치가 복원됩니다. 예시 주문 100건을 두 탭에서 확인했습니다.',
        details: {
          summary: en
            ? 'You can open an order and return to the same row without repeating your search.'
            : '주문을 열었다가 돌아오면 다시 검색할 필요 없이 보던 행부터 이어서 볼 수 있습니다.',
          commits: [
            { id: 'a1b2c3d4', title: en ? 'Keep order filters' : '주문 목록의 검색 조건 유지' },
            { id: 'b2c3d4e5', title: en ? 'Restore the scroll position' : '이전 스크롤 위치 복원' },
          ],
          files: [
            { path: 'src/orders/list.ts', kind: 'modified', added: 12, removed: 3 },
            { path: 'test/orders/list.test.ts', kind: 'added', added: 8, removed: 0 },
          ],
          checks: [
            {
              name: en ? 'Restore filters on return' : '목록 복귀 시 검색 조건 유지',
              status: 'passed',
            },
            {
              name: en ? 'Keep searches separate across tabs' : '여러 탭의 검색 결과 분리',
              status: 'passed',
            },
          ],
          metrics: [
            {
              name: en ? 'Load 100 sample orders' : '가상 주문 100건 조회',
              before: '240 ms',
              after: '180 ms',
            },
          ],
          risks: [
            en
              ? 'Load time with real orders still needs verification.'
              : '실제 주문 데이터에서의 조회 속도는 추가 확인이 필요합니다.',
          ],
          original: 'unchanged',
        },
      }),
    });
    return (await response.json()).postId;
  }, en);
  assert(id);
  await send('Page.navigate', { url: url + '?post=' + encodeURIComponent(id) });
  await field('#task-tab-report');
  await click('#task-tab-report');
  await field('.wr-scroll .report-comparison');
  const report = await evaluate(() => document.querySelector('.wr-scroll').innerText);
  assert(report.includes('240 ms') && report.includes('180 ms') && !report.includes('a1b2c3d4'));
  if (en) assert.doesNotMatch(report, /[가-힣]/);
  await screen('external');
}
