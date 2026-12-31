import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  defaultBrowserScenario,
  validateBrowserScenario,
  runBrowserScenario,
} from '../apps/server/browserScenario.ts';
import { isBrowserIssue } from '../apps/server/browserIssues.ts';

const header =
  '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>QA</title>';
const page = (body: string) => ({
  path: 'index.html',
  text: header + '<body>' + body + '</body></html>',
});
const scenario = { version: 1, start: 'index.html', steps: [] };
const run = (sources: { path: string; text: string }[], steps: unknown[] = []) =>
  runBrowserScenario({
    sources,
    scenario: { ...scenario, steps },
    signal: new AbortController().signal,
    check() {},
  });
test('자동 QA는 선택한 단일 루트 HTML과 정해진 동작만 허용한다', () => {
  assert.deepEqual(defaultBrowserScenario([page('<h1>QA</h1>')]), scenario);
  assert.throws(() => defaultBrowserScenario([{ path: 'other/index.html', text: 'markup' }]));
  assert.throws(() => defaultBrowserScenario([page('A'), { path: 'more.html', text: 'markup' }]));
  for (const bad of [
    { start: 'https://example.invalid/' },
    { start: '../outside.html' },
    { start: '_omdc_capture.html' },
    { eval: 'doSomething()' },
    { steps: [{ op: 'script', code: 'doSomething()' }] },
    { steps: [{ op: 'fill', id: 'name', value: 'real@example.invalid' }] },
    { steps: [{ op: 'click', id: 'a[b]' }] },
    { steps: [{ op: 'api', id: 's', path: '/api/items', field: '__proto__' }] },
    { steps: [{ op: 'visit', file: 'app.js' }] },
    { steps: [{ op: 'reload', file: '../index.html' }] },
    { steps: [{ op: 'text', id: 's', value: 'A', mode: 'changed' }] },
    { steps: [{ op: 'text', id: 's', value: 'A', mode: 'unchanged' }] },
    { steps: [{ op: 'text', id: 's', value: 'A', mode: 'ignore' }] },
    { steps: [{ op: 'request', path: '/api/items', status: 200 }] },
    {
      steps: [
        { op: 'click', id: 's' },
        { op: 'request', path: '/other', status: 503 },
      ],
    },
    {
      steps: [
        { op: 'click', id: 's' },
        { op: 'request', path: '/api/items', status: 301 },
      ],
    },
    { steps: [{ op: 'select', id: 'sort', index: 400 }] },
    { steps: Array(25).fill({ op: 'click', id: 's' }) },
  ])
    assert.throws(() => validateBrowserScenario({ ...scenario, ...bad }));
  assert.equal(isBrowserIssue('1단계 · 콘솔 오류'), true);
  assert.equal(isBrowserIssue('1단계 · 원문 예외'), false);
});
test('잘못된 시나리오·취소의 원문은 캡처나 유효한 증거로 채택하지 않는다', async () => {
  await assert.rejects(run([page('A')], [{ op: 'eval', value: 'script' }]), /브라우저/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    runBrowserScenario({ sources: [page('A')], scenario, signal: controller.signal, check() {} }),
    /abort/i,
  );
});

const live =
  process.platform === 'win32' && process.env.OMDC_BROWSER_QA === '1'
    ? false
    : 'OMDC_BROWSER_QA=1로 격리된 Windows 브라우저 검사 실행';
const submit = { op: 'click', id: 'send' };
const done = { op: 'text', id: 'out', value: '신청 완료' };
const ready = { op: 'text', id: 'out', value: '준비' };
const button = (text: string) => [
  page(
    '<button id="send">신청</button><p id="out">준비</p><p id="info">안내</p><script src="app.js"></script>',
  ),
  {
    path: 'app.js',
    text: "const out=document.getElementById('out'), send=document.getElementById('send');" + text,
  },
];
test(
  '클릭 전부터 성공하거나 아무 동작도 없는 버튼은 기존 두 단계 조건을 충족하지 않는다',
  { skip: live },
  async () => {
    const frames = await run(
      button("if(matchMedia('(prefers-color-scheme: dark)').matches) out.textContent='신청 완료';"),
      [submit, done],
    );
    for (const frame of frames) {
      assert.equal(frame.ok, false);
      assert.equal(
        frame.issue,
        frame.mode.endsWith('dark') ? '2단계 · 동작 전부터 결과 표시' : '2단계 · 표시 내용 불일치',
      );
    }
  },
);

test(
  '동작 전 상태와 변경 결과, 정적 안내, 새 문서로 새로고침한 뒤 유지된 결과를 구분한다',
  { skip: live },
  async () => {
    const frames = await run(
      button(
        "if(sessionStorage.saved){out.textContent=sessionStorage.saved;document.getElementById('info').textContent='유지'} send.onclick=()=>{sessionStorage.saved=out.textContent='신청 완료'};",
      ),
      [
        ready,
        submit,
        { ...done, mode: 'changed' },
        { op: 'text', id: 'info', value: '안내', mode: 'static' },
        { op: 'reload', file: 'index.html' },
        done,
        { op: 'text', id: 'info', value: '유지' },
      ],
    );
    for (const frame of frames) assert.ok(frame.ok, frame.mode + ' ' + frame.issue);
  },
);

test(
  '이전 상호작용의 합성 API 응답을 다음 클릭의 근거로 사용할 수 없다',
  { skip: live },
  async () => {
    const frames = await run(
      button(
        "let first=true;send.onclick=async()=>{if(first){first=false;await fetch('/api/items')}else out.textContent='Alpha'};",
      ),
      [
        submit,
        { op: 'request', path: '/api/items', status: 200 },
        submit,
        { op: 'api', id: 'out', path: '/api/items', field: 'items.0.name' },
      ],
    );
    for (const frame of frames) assert.equal(frame.issue, '4단계 · API 응답과 표시 불일치');
  },
);

test(
  '503 응답을 무시한 성공 표시는 실패하고 오류를 처리해 기존 상태를 유지하면 통과한다',
  { skip: live },
  async () => {
    const frames = await run(
      button(
        "send.onclick=async()=>{const response=await fetch('/api/login',{method:'POST'}); if(response.ok||matchMedia('(prefers-color-scheme: dark)').matches) out.textContent='신청 완료'; else document.getElementById('info').textContent='오류'};",
      ),
      [
        submit,
        { op: 'request', path: '/api/login', status: 503 },
        { ...ready, mode: 'unchanged' },
        { op: 'text', id: 'info', value: '오류' },
      ],
    );
    for (const frame of frames) {
      if (frame.mode.endsWith('dark')) assert.equal(frame.issue, '3단계 · 동작 전후 상태 불일치');
      else assert.ok(frame.ok, frame.mode + ' ' + frame.issue);
    }
  },
);

const login = page(
  '<label>아이디<input id="user"></label><label>비밀번호<input id="pass" type="password"></label><button id="login">로그인</button><div id="who"></div><a id="link" href="list.html">목록</a><script src="app.js"></script>',
);
const list = {
  ...page(
    '<input aria-label="검색" id="search"><button id="go">검색</button><select id="sort" aria-label="정렬"><option>오름차순</option><option>내림차순</option></select><button id="only">활성</button><button id="more">다음</button><div id="out"></div><script src="app.js"></script>',
  ),
  path: 'list.html',
};
const script = {
  path: 'app.js',
  text:
    "const by=id=>document.getElementById(id); if(by('login')){by('login').onclick=async()=>{if(by('user').value&&by('pass').value){const res=await fetch('/api/login',{method:'POST'});by('who').textContent=(await res.json()).user.name;}}}else{" +
    "let rows=[];by('go').onclick=async()=>{rows=(await (await fetch('/api/items')).json()).items;by('out').textContent=rows.find(x=>x.name===by('search').value).name;};" +
    "by('sort').onchange=()=>{rows.reverse();by('out').textContent=rows[0].name};by('only').onclick=()=>{rows=rows.filter(x=>x.active);by('out').textContent=rows.length};by('more').onclick=()=>by('out').textContent=rows[1].name;}",
};
const actions = [
  { op: 'fill', id: 'user', value: 'qa-user' },
  { op: 'fill', id: 'pass', value: 'qa-pass' },
  { op: 'tab', id: 'login' },
  { op: 'enter', id: 'login' },
  { op: 'api', id: 'who', path: '/api/login', field: 'user.name' },
  { op: 'click', id: 'link' },
  { op: 'page', file: 'list.html' },
  { op: 'fill', id: 'search', value: 'Beta' },
  { op: 'click', id: 'go' },
  { op: 'api', id: 'out', path: '/api/items', field: 'items.1.name' },
  { op: 'select', id: 'sort', index: 1 },
  { op: 'text', id: 'out', value: 'Gamma' },
  { op: 'click', id: 'only' },
  { op: 'text', id: 'out', value: '2' },
  { op: 'click', id: 'more' },
  { op: 'text', id: 'out', value: 'Alpha' },
];

test(
  '실제 브라우저에서 합성 로그인·키보드·검색·정렬·필터·페이지를 네 화면에서 확인한다',
  { skip: live },
  async () => {
    const result = await run([login, list, script], actions);
    assert.equal(new Set(result.map((f) => f.mode)).size, 4);
    for (const frame of result) {
      assert.ok(frame.ok, frame.mode + ' ' + frame.issue);
      assert.equal(frame.steps, actions.length);
      const jpeg = Buffer.from(frame.image, 'base64');
      assert.equal(jpeg[0], 255);
      assert.equal(jpeg[1], 216);
      assert.ok(jpeg.length <= 90 * 1024);
      assert.equal(frame.visual, createHash('sha256').update(jpeg).digest('hex'));
    }
  },
);

test(
  '실제 브라우저가 API를 읽지 않은 가짜 성공, 가로 넘침과 누락된 레이블을 발견한다',
  { skip: live },
  async () => {
    const fake = await run(
      [page('<div id="out">Alpha</div>')],
      [{ op: 'api', id: 'out', path: '/api/items', field: 'items.0.name' }],
    );
    assert.ok(
      fake.every((f) => !f.ok && f.issue?.includes('API') && f.image),
      fake.map((f) => f.issue).join('/'),
    );
    const overflow = await run([
      page(
        '<style>@media(max-width:600px){main{width:800px}}@media(min-width:601px){button{display:block}}@media(max-width:600px){button{display:none}}</style><main>검사<button></button></main>',
      ),
    ]);
    for (const frame of overflow) {
      assert.ok(!frame.ok && frame.image, frame.mode + ' ' + frame.issue);
      assert.match(frame.issue ?? '', frame.mode.startsWith('mobile') ? /가로/ : /접근성/);
    }
  },
);
test(
  '콘솔·네트워크 오류와 사이트의 예외 원문은 결과에 보존하지 않는다',
  { skip: live },
  async () => {
    const result = await run([
      page('<main>검사</main><script src="check.js"></script>'),
      {
        path: 'check.js',
        text: "if(matchMedia('(prefers-color-scheme: dark)').matches){console.error('qa-private-message')}else{fetch('/missing.json')}",
      },
    ]);
    for (const frame of result) {
      assert.ok(!frame.ok, frame.mode);
      assert.match(frame.issue ?? '', frame.mode.endsWith('dark') ? /콘솔/ : /요청|네트워크/);
      assert.ok(!JSON.stringify(frame).includes('qa-private-message'));
    }
  },
);
