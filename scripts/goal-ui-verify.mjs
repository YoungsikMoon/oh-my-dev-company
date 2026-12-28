// npm.cmd run qa -- scripts/goal-ui-verify.mjs [--release] [--inspect]
// Real native demo, fresh Chrome profile and private debugging pipe. No desktop data.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { productVersion } from '../packages/contracts/product.ts';
import { root, suffix, target } from './native-tools.mjs';

const qa = process.env.OMDC_QA_DIR;
assert(
  qa &&
    qa.startsWith(join(root, '.runtime/qa-')) &&
    realpathSync.native(process.cwd()) === join(qa, 'project'),
  'Use npm.cmd run qa -- scripts/goal-ui-verify.mjs',
);
const inspect = process.argv.includes('--inspect');
const build = process.argv.includes('--release') ? 'release' : 'debug';
const chrome = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((file) => existsSync(file));
assert(chrome, 'Chrome, Chromium or Edge required');
const env = { ...process.env };
delete env.OMDC_AGENT_TOKEN;
delete env.OMDC_AGENT_PORT;

function timeout(promise, context) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(context)), 15000);
    }),
  ]).finally(() => clearTimeout(timer));
}
async function stop(child, closed) {
  const timer = setTimeout(() => child.kill(), 6500);
  try {
    assert.equal((await closed)[0], 0, 'Expected graceful exit');
  } finally {
    clearTimeout(timer);
  }
}
async function demo(server) {
  const lines = createInterface({ input: server.stdout });
  const [url] = await timeout(once(lines, 'line'), 'Demo startup');
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/board$/);
  const { origin, port } = new URL(url);
  assert.notEqual(port, '3426');
  const response = await fetch(origin + '/api/v1/session', {
    headers: { origin, 'X-Office-Client': 'board' },
    signal: AbortSignal.timeout(10000),
  });
  const session = await response.json();
  assert(session.demo && session.synthetic && !session.liveDevelopment);
  assert.equal(session.version, productVersion, 'Rebuild the native server before testing');
  console.log(build, session.version);
  return url;
}

async function browserTest(url) {
  const browser = spawn(
    chrome,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-component-update',
      '--disable-extensions',
      '--disable-gpu',
      '--remote-debugging-pipe',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--user-data-dir=' + join(qa, 'chrome'),
      'about:blank',
    ],
    { env, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  const closed = once(browser, 'close');
  const pending = new Map(),
    errors = [];
  let counter = 0,
    buffer = '',
    sessionId;
  // Chrome frames CDP messages on the private pipe with NUL, independently of chunk boundaries.
  browser.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    const messages = (buffer + chunk).split('\0');
    buffer = messages.pop();
    for (const raw of messages) {
      const { id, method, params, result, error } = JSON.parse(raw);
      if (method === 'Runtime.exceptionThrown')
        errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
      const job = pending.get(id);
      if (job) {
        pending.delete(id);
        if (error) job.reject(new Error(error.message));
        else job.resolve(result);
      }
    }
  });
  function send(method, params = {}) {
    return timeout(
      new Promise((resolve, reject) => {
        const id = ++counter;
        pending.set(id, { resolve, reject });
        browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
      }),
      method,
    );
  }
  const snap = async (name) => {
    if (!inspect) return;
    const { data } = await send('Page.captureScreenshot');
    const file = join(qa, name + '.png');
    writeFileSync(file, Buffer.from(data, 'base64'));
    console.log(file);
  };
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
    await send('Runtime.enable');
    await send('Page.enable');
    await verify(url, send, snap);
    assert.deepEqual(errors, [], 'Uncaught browser exceptions');
    console.log('Goal UI passed');
  } catch (error) {
    console.error(error.message, errors);
    await snap('failure');
    throw error;
  } finally {
    if (inspect) await delay(25000);
    sessionId = undefined;
    try {
      await send('Browser.close');
    } finally {
      await stop(browser, closed);
    }
  }
}

async function verify(url, send, snap) {
  const evaluate = async (fn, ...args) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: '(' + fn + ')(...' + JSON.stringify(args) + ')',
      returnByValue: true,
      awaitPromise: true,
    });
    assert(!exceptionDetails, result.description);
    return result.value;
  };
  async function wait(fn, ...args) {
    const end = Date.now() + 18000;
    do {
      const value = await evaluate(fn, ...args);
      if (value) return value;
      await delay(100);
    } while (Date.now() < end);
    throw new Error('Timed out: ' + fn + ' ' + args);
  }
  const field = (s) =>
    wait((selector) => document.querySelector(selector)?.getBoundingClientRect().width, s);
  async function click(selector, label = '') {
    const position = await wait(
      (css, text) => {
        const el = [...document.querySelectorAll(css)].find(
          (node) =>
            !node.disabled &&
            node.innerText.trim().startsWith(text) &&
            node.getBoundingClientRect().width > 0,
        );
        if (!el) return;
        el.scrollIntoView({ block: 'nearest' });
        const { x, y, width, height } = el.getBoundingClientRect();
        const p = { x: x + width / 2, y: y + height / 2 };
        if (el.contains(document.elementFromPoint(p.x, p.y))) return p;
      },
      selector,
      label,
    );
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, ...position, button: 'left', clickCount: 1 });
  }
  async function key(key, code) {
    for (const type of ['keyDown', 'keyUp'])
      await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
  }
  async function fill(selector, text) {
    await evaluate((css) => {
      const el = document.querySelector(css);
      el.focus();
      el.select();
    }, selector);
    await send('Input.insertText', { text });
  }
  const size = async (width, height) => {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await delay(300);
    assert(
      await evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [
            ...document.querySelectorAll('[role=dialog],.goal-content,.goal-actions,.task-room'),
          ].every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
      'Horizontal overflow at ' + width,
    );
  };
  const post = () =>
    evaluate(
      async () =>
        await (
          await fetch('/api/v1/posts/b26', { headers: { 'X-Office-Client': 'board' } })
        ).json(),
    );
  async function mustBlockFollowup() {
    const { round, version, comments, runId } = await post();
    const reportId = comments.find((c) => c.kind === 'report' && c.runId === runId).id;
    const result = await evaluate(
      async (body) => {
        const response = await fetch('/api/v1/posts/b26/follow-ups', {
          method: 'POST',
          headers: {
            'X-Office-Client': 'board',
            'Content-Type': 'application/json',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify(body),
        });
        return { status: response.status, body: await response.json() };
      },
      {
        reportId,
        expectedRound: round,
        expectedVersion: version,
        instruction: '검색 조건 확인',
        mode: 'analysis',
      },
    );
    assert.equal(result.status, 409);
    assert.match(result.body.message, /목표.*한도/);
    assert.equal((await post()).round, round);
  }
  const goal = (label) => click('.goal-actions button', label);
  const open = async () => {
    await click('.goal-trigger[aria-haspopup="dialog"][aria-label^="업무 목표"]');
    await field('[role=dialog][aria-labelledby=task-goal-title]');
    await delay(300);
  };
  const closed = () => wait(() => !document.querySelector('[role=dialog]'));

  await size(1440, 900);
  await send('Page.navigate', { url });
  await field('.job-pick');
  await wait((version) => document.body.innerText.includes('v' + version), productVersion);
  await snap('inbox');
  const search = 'input[aria-label="업무 검색"]';
  await fill(search, '없어야 하는 업무');
  await wait(() => !document.querySelector('.job-line'));
  await fill(search, '주문');
  await field('.job-pick');
  await click('.folder-filter', '업무 완료');
  await wait(() => !document.querySelector('.job-line'));
  await click('.folder-filter', '검토 대기');
  await click('.job-pick');
  await click('.folder-filter', '대표 확인');
  await wait(() => document.querySelector('.job-preview')?.innerText.includes('최종 보고'));
  await click('.job-pick');
  await field('#task-tab-report[aria-selected=true]');
  assert(
    !(await evaluate(() =>
      [...document.querySelectorAll('.folder-filter')].some((el) =>
        el.innerText.includes('목표 추적'),
      ),
    )),
  );
  await field('.wr-recap');
  assert.equal(
    await evaluate(() =>
      [...document.querySelectorAll('.wr-recap')].some((recap) => {
        const next = recap.parentElement.nextSibling;
        return next?.nodeType === Node.TEXT_NODE && next.textContent.trim() === '0';
      }),
    ),
    false,
    'Demo reports must not render a numeric flag between review and the decision buttons',
  );
  await snap('report');

  await open();
  await snap('create');
  await size(390, 844);
  await snap('small-create');
  await key('Escape', 27);
  await closed();
  await wait(() => document.activeElement?.classList.contains('goal-trigger'));
  await open();
  const disabled = () =>
    evaluate(() => document.querySelector('.goal-actions button.primary').disabled);
  assert(
    await evaluate(() =>
      [...document.querySelectorAll('.goal-content :is(input,textarea,select)')].every(
        (el) => el.labels.length,
      ),
    ),
  );
  const objective = '주문 목록 검색 상태 유지';
  const criteria = '목록 복귀 시 검색어 유지\n검색 초기화 동작 확인';
  await fill('.goal-content input', objective);
  for (const [text, reason] of [
    ['중복\n중복', /같은/],
    ['가'.repeat(181), /180/],
    ['1\n2\n3\n4\n5\n6\n7', /6개/],
    [' ', /^$/],
  ]) {
    await fill('.goal-content textarea', text);
    assert(await disabled(), 'Invalid criterion enabled saving');
    assert.match(
      await evaluate(() => document.querySelector('.goal-content [role=alert]')?.innerText ?? ''),
      reason,
    );
    if (text.includes('중복')) await snap('invalid');
  }
  await fill('.goal-content textarea', criteria);
  await evaluate(() => document.querySelector('.goal-content select').focus());
  await key('ArrowUp', 38);
  assert.equal(await evaluate(() => document.querySelector('.goal-content select').value), '1');
  assert(!(await disabled()));
  await goal('목표 저장');
  await field('.goal-count');
  const initial = await post();
  assert.equal(initial.round, 1);
  assert.deepEqual(initial.goal.criteria, criteria.split('\n'));
  assert.equal(initial.goal.budget, 1);
  await size(390, 844);
  await snap('small-active');
  await goal('일시정지');
  await wait(() => document.querySelector('.goal-actions')?.innerText.includes('재개'));
  assert(
    !(await evaluate(() =>
      document.querySelector('.goal-actions').innerText.includes('다음 지시 준비'),
    )),
  );
  await key('Escape', 27);
  await closed();
  await send('Page.reload');
  await field('.goal-trigger[aria-label*="정지"]');
  await open();
  assert.equal((await post()).goal.state, 'paused');
  await mustBlockFollowup();
  await size(768, 750);
  await snap('paused');
  await goal('닫기');
  await closed();
  await size(1440, 900);
  await click('.folder-filter', '목표 추적');
  await wait(() =>
    document.querySelector('.folder-filter[aria-current=page]')?.innerText.includes('목표 추적'),
  );
  await click('.job-pick');
  await open();
  await size(768, 750);
  await goal('재개');
  await goal('다음 지시 준비');
  await closed();
  const draft = 'textarea[aria-label="작업 지시 내용"]';
  await field(draft);
  const instruction = await evaluate((css) => document.querySelector(css).value, draft);
  for (const text of [objective, ...criteria.split('\n')]) assert(instruction.includes(text));
  assert.equal((await post()).round, 1);
  await snap('draft');
  await evaluate((css) => document.querySelector(css).focus(), draft);
  await key('Enter', 13);
  await wait(() => document.querySelector('[role=dialog]')?.innerText.includes('이후 0회 남음'));
  await size(1440, 900);
  assert.equal(
    await evaluate(() => document.querySelector('textarea[aria-label="실행할 지시"]').value),
    instruction,
  );
  await snap('confirmation');
  await click('.om-follow-actions button', '취소');
  await closed();
  assert.equal((await post()).round, 1);
  assert.equal(await evaluate((css) => document.querySelector(css).value, draft), instruction);
  await evaluate((css) => document.querySelector(css).focus(), draft);
  await key('Enter', 13);
  await click('.om-follow-actions button.primary', '모의 실행 시작');
  await closed();
  await wait(() => document.querySelector('.goal-trigger')?.innerText.includes('목표 검토'));
  await open();
  await wait(() => document.querySelector('.goal-help')?.innerText.includes('한도에 도달'));
  assert.match(
    await evaluate(() => document.querySelector('.goal-count').innerText),
    /모의 실행.*QA 판정 없음/,
  );
  await snap('limit');
  const exhausted = await post();
  await mustBlockFollowup();
  assert.equal(exhausted.round, 2);
  assert(!exhausted.completedAt);
  assert(
    !(await evaluate(() =>
      document.querySelector('.goal-actions').innerText.includes('다음 지시 준비'),
    )),
  );
  await goal('추적 종료');
  await goal('취소');
  assert.equal((await post()).goal.id, initial.goal.id);
  await goal('추적 종료');
  await click('.goal-actions button.primary', '추적 종료');
  await closed();
  const ended = await post();
  assert(!ended.goal);
  assert.equal(ended.round, 2);
  assert(!ended.completedAt);
  await wait(() => !document.querySelector('.job-line'));
  await click('.folder-filter', '대표 확인');
  await wait(() => document.querySelector('.job-preview')?.innerText.includes('최종 보고'));
  await click('.job-pick');
  await field('#task-tab-report[aria-selected=true]');
  await wait(() => document.querySelector('.task-room')?.innerText.includes('2차 최종 보고'));
  await snap('final');
}

const server = spawn(join(target, build, 'oh-my-dev-company' + suffix), ['--demo'], {
  env,
  cwd: root,
  windowsHide: true,
  stdio: ['pipe', 'pipe', 'inherit'],
});
const closed = once(server, 'close');
try {
  await browserTest(await demo(server));
} finally {
  server.stdin.end();
  await stop(server, closed);
}
