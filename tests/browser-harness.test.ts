import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { withBrowser, type BrowserSession } from '../apps/server/browserHarness.ts';

const skip =
  process.platform !== 'win32' ||
  ![
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].some((path) => existsSync(path));
const profileDirs = () =>
  readdirSync(tmpdir()).filter((s) => s.startsWith('omdc-browser-' + process.pid + '-'));
const page = (script: string) =>
  new Map([
    [
      '/index.html',
      {
        type: 'text/html',
        body: '<!doctype html><meta charset=utf-8><link rel="stylesheet" href="/main.css"><h1>대기</h1><script src="/app.js"></script>',
      },
    ],
    ['/main.css', { type: 'text/css', body: 'h1{color:rgb(18,45,99)}' }],
    ['/app.js', { type: 'text/javascript', body: script }],
    ['/unused.js', { type: 'text/javascript', body: 'void 0' }],
    ['/other.html', { type: 'text/html', body: '<h1>다음</h1>' }],
    ['/api/items', { type: 'application/json', body: JSON.stringify(['합성']) }],
    ['/api/login', { type: 'application/json', body: JSON.stringify({ ok: true }) }],
  ]);
async function open({ origin, send }: BrowserSession) {
  await send('Page.navigate', { url: origin + '/index.html' });
  for (let i = 0; i < 60; i++) {
    const {
      frameTree: { frame },
    } = await send('Page.getFrameTree');
    if (frame.url !== origin + '/index.html') {
      await delay(25);
      continue;
    }
    const { executionContextId } = await send('Page.createIsolatedWorld', {
      frameId: frame.id,
      worldName: 'omdc-check',
    });
    const state = await send('Runtime.callFunctionOn', {
      executionContextId,
      functionDeclaration: "function(){return document.querySelector('h1')?.textContent}",
      returnByValue: true,
    });
    if (state.result.value === '완료') return;
    await delay(50);
  }
  assert.fail('합성 화면을 열지 못했습니다.');
}

test('정적 검증 서버는 범위 밖 경로·실행 파일·예상과 다른 MIME을 거부한다', async () => {
  for (const path of [
    '/../config.js',
    '/app.js?x',
    '/service.exe',
    '/api/other',
    '//other.example',
  ]) {
    const assets = page('');
    assets.set(path, { type: 'text/javascript', body: '' });
    await assert.rejects(
      withBrowser(new AbortController().signal, assets, async () => assert.fail()),
      /자료/,
    );
  }
  const assets = page('');
  assets.set('/app.js', { type: 'text/html', body: '' });
  await assert.rejects(
    withBrowser(new AbortController().signal, assets, async () => assert.fail()),
    /자료/,
  );
});

test(
  '실제 브라우저는 허용된 HTML·CSS·JS와 합성 API만 읽고 서버·프로필을 회수한다',
  { skip },
  async () => {
    const before = profileDirs();
    const origin = await withBrowser(
      new AbortController().signal,
      page(
        "(async()=>{await fetch('/unused.js');const login=await (await fetch('/api/login',{method:'POST',body:'synthetic'})).json();const data=await (await fetch('/api/items')).json();const title=document.querySelector('h1');if(login.ok&&data[0]==='합성'&&getComputedStyle(title).color==='rgb(18, 45, 99)'&&!localStorage.length)title.textContent='완료';})()",
      ),
      async (session) => {
        const { origin, send } = session;
        assert.notEqual(origin, 'http://127.0.0.1:3426');
        assert.notEqual((await fetch(origin + '/app.js')).status, 200);
        await open(session);
        assert.deepEqual(session.responses, ['/api/login', '/api/items']);
        assert.deepEqual([...session.assets].sort(), ['app.js', 'index.html', 'main.css']);
        assert.deepEqual(session.issues, []);
        await assert.rejects(send('Page.navigate', { url: 'file:///invalid' }));
        await assert.rejects(send('Browser.getBrowserCommandLine'));
        await assert.rejects(send('Runtime.evaluate', { expression: '1' }));
        await assert.rejects(send('Page.reload', { loaderId: 'id', scriptToEvaluateOnLoad: '1' }));
        await assert.rejects(send('Page.captureScreenshot', { format: 'jpeg' }));
        await send('Page.navigate', { url: origin + '/other.html' });
        assert.deepEqual(session.responses, []);
        assert(!session.assets.includes('unused.js'));
        return origin;
      },
    );
    await assert.rejects(fetch(origin + '/index.html'));
    assert.deepEqual(profileDirs(), before);
  },
);
test(
  '권한 없는 loopback 요청·웹소켓·탭 이동·작업자는 브라우저 밖으로 나가지 않는다',
  { skip },
  async () => {
    let hits = 0;
    const deny = createServer((_req, res) => res.end());
    deny.on('connection', (socket) => {
      hits++;
      socket.destroy();
    });
    deny.listen(0, '127.0.0.1');
    await once(deny, 'listening');
    try {
      const addr = deny.address();
      assert(addr && typeof addr !== 'string');
      const other = '127.0.0.1:' + addr.port;
      const js = [
        "fetch('http://" + other + "/other').catch(()=>{});",
        "new Image().src='http://" + other + "/image';",
        "try{new WebSocket('ws://" + other + "/ws')}catch{}",
        "try{new Worker('http://" + other + "/worker')}catch{}",
        "try{open('http://" + other + "/popup')}catch{}",
        "const form = document.createElement('form');form.action='http://" +
          other +
          "/form';document.body.append(form);form.submit();",
        "console.error('SHOULD_NOT_APPEAR');",
        "document.querySelector('h1').textContent='완료';",
        "setTimeout(()=>location.href='http://" + other + "/nav',200);",
      ].join('');
      await withBrowser(new AbortController().signal, page(js), async (session) => {
        await open(session);
        await delay(600);
        assert(session.issues.includes('허용되지 않은 요청'));
        assert(session.issues.includes('콘솔 오류'));
        assert(!session.issues.join(' ').includes('SHOULD_NOT_APPEAR'));
      });
      assert.equal(hits, 0);
    } finally {
      deny.closeAllConnections();
      deny.close();
    }
  },
);
test('브라우저 작업을 취소하면 실행 중인 세션과 프로필이 남지 않는다', { skip }, async () => {
  const before = profileDirs(),
    controller = new AbortController();
  let origin = '';
  await assert.rejects(
    withBrowser(controller.signal, page(''), async (session) => {
      origin = session.origin;
      controller.abort();
      await session.send('Page.enable');
    }),
  );
  assert(origin);
  await assert.rejects(fetch(origin));
  assert.deepEqual(profileDirs(), before);
});
