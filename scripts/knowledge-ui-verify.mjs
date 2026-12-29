// npm.cmd run qa -- scripts/knowledge-ui-verify.mjs [--release|--node] [--inspect]
// A fresh demo server and browser profile only. Never send demo notes to a model.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { browserTest, verifyNativeDemo } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

async function knowledge({ url, send, wait, evaluate, click, field, size, snap, fill }) {
  const message = '주문 목록으로 돌아오면 검색 조건과 페이지 번호를 복원합니다.';
  const form = '[role=dialog] form.mg-form';
  const close = () => wait(() => !document.querySelector('[role=dialog]'));
  const submit = async (label) => {
    await click('.mg-footer button.primary', label);
    await wait(
      () =>
        !document.querySelector('[role=dialog]') ||
        document.querySelector('[role=dialog] [role=alert]'),
    );
    const error = await evaluate(
      () => document.querySelector('[role=dialog] [role=alert]')?.textContent,
    );
    assert(!error, error);
    await close();
  };
  const pick = async (scope) => {
    await evaluate((prefix) => {
      const select = document.querySelector('.mg-form select');
      const option = [...select.options].find((o) => o.value.startsWith(prefix));
      if (!option) throw new Error('Missing scope ' + prefix);
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, scope);
  };
  const shared = () =>
    evaluate(() =>
      [...document.querySelectorAll('.know-access input')].map((check) => check.checked),
    );
  async function inspect(width, height, scale, name) {
    await size(width, height, scale);
    await delay(200);
    const overflow = await evaluate(() =>
      [
        ...document.querySelectorAll(
          '.know,.know-columns,.know-head,.know-list,.mg-form,.mg-fields,.know-meta,.know-controls,.know-access,[role=tabpanel],.mg-settings-tabs',
        ),
      ]
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
    );
    assert.deepEqual(
      overflow,
      [],
      'Overflow at ' + width + ' scale ' + scale + ' ' + JSON.stringify(overflow),
    );
    await snap(name, true);
  }
  await size(1440, 900);
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  await send('Page.navigate', { url: url + '?project=p-demo&panel=settings' });
  await click('#knowledge-tab');
  await field('.know-head .primary');
  await click('.know-head .primary', '기억 추가');
  await field(form);
  assert.deepEqual(await shared(), [false, false]);
  await fill('.mg-form textarea', message);
  await submit('기억 저장');
  await wait((s) => document.querySelector('.know-list')?.innerText.includes(s), message);
  await send('Page.reload');
  await wait(() => performance.getEntriesByType('navigation')[0]?.type === 'reload');
  await field('.know-list .know-controls');
  assert(await evaluate(() => document.querySelector('.know-list').innerText.includes('이 PC만')));
  await inspect(1440, 900, 1, 'knowledge-desktop');
  await click('.know-controls button', '수정');
  await field(form);
  await click('.know-access label:first-of-type input');
  await pick('domain:');
  await wait(() => document.querySelectorAll('.know-access input').length === 1);
  assert.deepEqual(await shared(), [false]);
  await inspect(768, 800, 1.25, 'knowledge-tablet');
  await inspect(390, 780, 1.5, 'knowledge-mobile-edit');
  await submit('기억 저장');
  await click('.know-controls button', '수정');
  await field(form);
  assert(
    await evaluate(() => document.querySelector('.mg-form select').value.startsWith('domain:')),
  );
  await pick('project');
  await wait(() => document.querySelectorAll('.know-access input').length === 2);
  assert.deepEqual(await shared(), [false, false]);
  await click('.mg-footer button', '취소');
  await close();
  await fill('.know-columns input[type=search]', '일치하지 않는 검색어');
  await field('.know-empty');
  await fill('.know-columns input[type=search]', '복원');
  await field('.know-list .know-controls');
  await inspect(390, 780, 1.5, 'knowledge-phone');
  await size(1440, 900);
  await click('button[aria-label="라이트 모드"]');
  await wait(() => document.documentElement.dataset.theme === 'light');
  await click('.know-history .know-meta button', '기억 남기기');
  await field(form);
  assert.deepEqual(await shared(), [false]);
  assert.equal(await evaluate(() => document.querySelector('.mg-form textarea').value), '');
  assert.equal(await evaluate(() => document.querySelector('.know-access input').disabled), true);
  assert(
    await evaluate(() =>
      document.querySelector('.know-access').innerText.includes('검증을 마친 실제 업무'),
    ),
  );
  await click('.mg-footer button', '취소');
  await close();
  await inspect(1440, 900, 1, 'knowledge-light');
  await click('.know-controls button', '삭제');
  await click('.mg-footer button', '취소');
  await close();
  await click('.know-controls button', '삭제');
  await submit('기억 삭제');
  await wait(() => !document.querySelector('.know-columns input[type=search]'));
  await send('Page.reload');
  await field('.know-empty');
  assert.equal(await evaluate(() => !!document.querySelector('.know-list .know-controls')), false);
  console.log('Private memory, scope change, filters, deletion and reload passed');
}

// This server owns a second, synthetic project so discovery can run with the demo off.
// Restrict writes to this project's knowledge endpoints. Never call a live provider.
async function verifyFileIndex(createOffice, qa) {
  const cwd = join(qa, 'project');
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', ...args], {
      cwd,
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
      },
    });
  git('init', '-q', '--template=', '--initial-branch=fixture');
  mkdirSync(join(cwd, 'src'));
  const module = join(cwd, 'src', 'rules.ts');
  writeFileSync(module, 'export const calculateTotals=()=>3;');
  writeFileSync(
    join(cwd, 'src', 'main.ts'),
    "import { calculateTotals } from './rules';\nexport const run=()=>calculateTotals();",
  );
  writeFileSync(join(cwd, 'outside.ts'), 'export const outside=17;');
  git('add', '--', 'src/main.ts', 'src/rules.ts', 'outside.ts');
  git('commit', '-qm', 'fixture');
  const { app, store } = createOffice({
    database: join(qa, 'knowledge-index.sqlite'),
    seed: false,
    interval: 0,
    dist: join(root, 'dist'),
    inventoryHome: qa,
    runner: async () => assert.fail('No live execution during file discovery'),
  });
  try {
    const { projectId } = store.configure(randomUUID(), 'create', undefined, {
      name: '주문 검증',
      path: cwd,
      description: '',
      icon: 'folder',
      color: '#4f46e5',
      presets: ['general'],
    });
    const ai = store.ai(projectId);
    await store.changeAi({}, projectId, randomUUID(), 'save', {
      version: ai.version,
      members: {},
      project: { ...ai.project, enabled: true, discoveryFolders: ['src'] },
    });
    app.addHook('onRequest', async (req, reply) => {
      if (
        req.url.includes('/ai/') ||
        (req.method !== 'GET' && !req.url.endsWith('/projects/' + projectId + '/knowledge'))
      )
        return reply.code(405).send({ message: '지식 관리 전용' });
    });
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    assert.notEqual(new URL(address).port, '3426');
    await browserTest(
      address + '/board?project=' + projectId + '&panel=knowledge',
      async function fileIndex({ send, url, field, click, fill, evaluate, wait, size, snap }) {
        await size(1440, 900);
        await send('Page.navigate', { url });
        const refresh = '.know-files button.outline';
        await click(refresh, '구조 분석');
        await click('.know-more > summary');
        await field('.know-file summary');
        const index = await evaluate(() => document.querySelector('.know-more').innerText);
        assert(
          index.includes('src/main.ts') &&
            index.includes('src/rules.ts') &&
            !index.includes('outside.ts'),
        );
        await fill('.know-more input', '진입점');
        await wait(() => document.querySelectorAll('.know-file').length === 1);
        assert(
          await evaluate(() =>
            document.querySelector('.know-file summary').innerText.includes('src/main.ts'),
          ),
        );
        await fill('.know-more input', 'calculateTotals');
        await wait(() => document.querySelectorAll('.know-file').length === 1);
        await click('.know-file summary', 'src/rules.ts');
        await wait(() =>
          document.querySelector('.know-file').innerText.includes('calculateTotals'),
        );
        assert(
          await evaluate(() =>
            document.querySelector('.know-file').innerText.includes('src/main.ts'),
          ),
        );
        await snap('knowledge-index');
        writeFileSync(module, 'export const calculateTotalPrice=()=>5;');
        await send('Page.reload');
        await field('.know-files .know-stale');
        assert.equal(await evaluate(() => !!document.querySelector('.know-more')), false);
        await click(refresh, '다시 분석');
        await click('.know-more > summary');
        await fill('.know-more input', 'calculateTotalPrice');
        await wait(() => document.querySelectorAll('.know-file').length === 1);
        await click('.know-reset');
        await click('.mg-footer button.primary', '초기화');
        await wait(
          () => !document.querySelector('[role=dialog]') && !document.querySelector('.know-more'),
        );
        assert.equal(store.knowledge(projectId, randomUUID(), { op: 'read' }).files.length, 0);
        assert.equal(git('diff', '--name-only').toString().trim(), 'src/rules.ts');
      },
    );
  } finally {
    await app.close();
  }
}

if (process.argv.includes('--node')) {
  const { createOffice } = await import('../apps/server/server.ts');
  const qa = process.env.OMDC_QA_DIR;
  const { app } = createOffice({
    database: join(qa, 'knowledge-demo.sqlite'),
    demo: true,
    interval: 0,
    dist: join(root, 'dist'),
    inventoryHome: qa,
    runner: async () => assert.fail('Demo must not call Codex'),
  });
  try {
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    assert.notEqual(new URL(address).port, '3426');
    await browserTest(address + '/board', knowledge);
  } finally {
    await app.close();
  }
  await verifyFileIndex(createOffice, qa);
} else await verifyNativeDemo(knowledge);
