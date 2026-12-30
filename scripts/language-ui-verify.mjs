// npm.cmd run qa -- scripts/language-ui-verify.mjs [--release] [--screens]
// Each selection starts in its own native demo and Chromium profile.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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
        captures.set(name + suffix + '-110.jpg', Buffer.from(data, 'base64'));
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
      await screen('office');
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
      await click('.desk-tabs [role=tab]:nth-child(2)');
      await field('.react-flow');
      await delay(850);
      await screen('flow');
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
