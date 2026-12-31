// npm.cmd run qa -- scripts/external-ui-verify.mjs
// The native demo and temporary Chrome profile are owned by the QA runner.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { verifyNativeDemo } from './goal-ui-verify.mjs';

export async function externalRecord(
  { url, send, field, click, evaluate, fill, wait, size, snap },
  variant = 'short',
) {
  await size(1440, 900);
  await send('Page.navigate', { url });
  await field('.job-pick');
  if (variant === 'evidence') {
    // The path is just a label, even when it looks like a source file.
    const task = await evaluate(async () => {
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
          title: '주문 목록 검색과 복구',
          instruction: '검색 결과로 빠르게 돌아갈 수 있게 해 주세요.',
          report:
            '조회 조건과 스크롤을 복원합니다.\n' + '가상 자료로 조회를 반복했습니다.\n'.repeat(120),
          details: {
            summary: '주문을 열었다가 돌아오면 마지막 검색 결과가 그대로 보입니다.',
            commits: [
              { id: 'c001db42', title: '목록의 검색 조건 유지' },
              { id: 'da563fb1', title: '이전 위치로 복귀' },
              { id: 'ca234ff1' },
            ],
            files: [
              {
                path: 'src/' + 'folder/'.repeat(28) + 'list.ts',
                kind: 'modified',
                added: 12,
                removed: 3,
              },
              { path: 'test/list.test.ts', kind: 'added', added: 8, removed: 0 },
            ],
            checks: [
              { name: '검색 조건 복원', status: 'passed' },
              { name: '여러 탭에서 조회', status: 'passed' },
            ],
            metrics: [{ name: '가상 주문 100건 조회', before: '240 ms', after: '180 ms' }],
            risks: ['실제 데이터에서의 조회 속도는 추가 확인이 필요합니다.'],
            original: 'unchanged',
          },
        }),
      });
      return response.json();
    });
    assert(task.postId);
    await send('Page.navigate', { url: url + '?post=' + encodeURIComponent(task.postId) });
    await wait(() =>
      document.querySelector('.task-room')?.innerText.includes('주문 목록 검색과 복구'),
    );
    await click('.task-room button', '최종 보고');
    await field('.wr-scroll .report-comparison');
    const visible = await evaluate(() => document.querySelector('.wr-scroll').innerText);
    for (const word of [
      '240 ms',
      '180 ms',
      '목록의 검색 조건 유지',
      '실제 데이터',
      '원본에 반영하지 않음',
    ])
      assert(visible.includes(word), word);
    assert(!visible.includes('c001db42'));
    await snap('evidence');
    await click('.wr-scroll summary', '제출된 파일');
    await click('.wr-scroll summary', '제출된 변경 기록');
    await wait(() => document.querySelector('.wr-scroll').innerText.includes('ca234ff1'));
    await size(420, 800);
    assert(
      await evaluate(() =>
        [...document.querySelectorAll('.wr-scroll .report-file-list')].every(
          (el) => el.scrollWidth <= el.clientWidth + 1 && !el.querySelector('.om-file-link'),
        ),
      ),
    );
    return;
  }
  await click('.nav-start button', '새 업무 지시');
  await field('#plan-text');
  await click('[role=dialog] button', '외부 작업 등록');
  const form = '[role=dialog][aria-labelledby=external-title]';
  await field(form);
  await size(390, 780);
  await size(1280, 850);
  const title = '외부에서 끝낸 검증';
  const result =
    variant === 'history'
      ? '주문 검색과 복구 동작을 점검했습니다.\n\n- a1b2c3d4 · b2c3d4e5 · c3d4e5f6 · d4e5f6a7 · e5f6a7b8 — 주문 필터, 검색, 복원, 모바일, 회귀 검사\n- 기준 aa11bb22 → 최종 cc33dd44\n\n일부 검사가 실패했습니다. 모바일 기기에서는 확인하지 못했습니다.'
      : variant === 'checks'
        ? '모든 검사를 통과했습니다.'
        : '가상 자료 100건을 확인했습니다. 원본 미반영.';
  for (const index of [0, 1, 2]) {
    await wait(
      (css, i) => {
        const select = document.querySelectorAll(css + ' select')[i];
        if (!select || select.disabled) return false;
        const first = [...select.options].find((o) => !o.disabled && o.value);
        if (!first) return false;
        select.value = first.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      },
      form,
      index,
    );
  }
  await fill(form + ' input', title);
  await fill(form + ' textarea[rows="3"]', '조회 결과를 검증해 주세요.');
  assert(await evaluate((css) => document.querySelector(css + ' button.primary').disabled, form));
  await fill(form + ' textarea[rows="6"]', result);
  if (variant === 'checks') {
    await click(form + ' .submitted-form summary');
    await fill(form + ' .submitted-form input', '모든 검사를 통과했습니다.');
    await fill(form + ' .submitted-form textarea', '작성 중인 글을 다시 열 수 있습니다.');
    await click(form + ' .submitted-form button', '검사 추가');
    await fill(form + ' .submitted-check input', '저장 중 연결 끊김');
    await evaluate(() => {
      const select = document.querySelector('.submitted-check select');
      select.value = 'failed';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await size(390, 780);
    await size(1280, 850);
  }
  await click(form + ' button.primary', '검토 대기로 등록');
  await wait(() => !document.querySelector('[role=dialog]'));
  const id = await wait(() => {
    const post = new URLSearchParams(location.search).get('post');
    return post && post !== 'b26' && post;
  });
  const check = async () => {
    await wait((text) => {
      const room = document.querySelector('.task-room')?.innerText;
      return room?.includes(text) && room.includes('검토 대기') && room.includes('외부 작업');
    }, title);
    const post = await evaluate(async (task) => {
      const res = await fetch('/api/v1/posts/' + encodeURIComponent(task), {
        headers: { 'X-Office-Client': 'board' },
      });
      return res.json();
    }, id);
    assert.equal(post.external, 1);
    assert(!post.completedAt);
    assert.deepEqual(post.assignees, []);
    assert.equal(post.comments.length, 1);
    assert.equal(post.comments[0].body, result);
    assert.equal(post.comments[0].external, 1);
    return post.runId;
  };
  const run = await check();
  await click('.task-room button', '최종 보고');
  await field('.wr-scroll .report-submitted');
  if (variant === 'history') {
    await wait(() => document.querySelector('.wr-scroll')?.innerText.includes('변경 기록 5건'));
    const visible = await evaluate(() => document.body.innerText);
    assert(!visible.includes('a1b2c3d4'));
    assert(visible.includes('일부 검사가 실패했습니다.'));
    await snap('history');
    await click('.wr-scroll .report-original > summary');
    await wait(() => document.querySelector('.wr-scroll')?.innerText.includes('a1b2c3d4'));
    await field('.wr-scroll .rd-commit-id button');
  } else if (variant === 'checks') {
    await wait(() => document.querySelector('.wr-scroll')?.innerText.includes('실패한 검사'));
    const visible = await evaluate(() => document.body.innerText);
    assert(visible.includes('저장 중 연결 끊김') && !visible.includes('모든 검사를 통과'));
    await click('button[aria-label="라이트 모드"]');
    await wait(() => document.documentElement.dataset.theme === 'light');
    await size(1440, 920);
    await snap('failure');
    await size(390, 780);
    await size(1280, 850);
    await evaluate(() =>
      localStorage.setItem('office.language.v1', JSON.stringify({ display: 'en', ai: 'display' })),
    );
    await send('Page.reload');
    await wait(() => document.body.innerText.includes('Some checks failed.'));
    await evaluate(() =>
      localStorage.setItem('office.language.v1', JSON.stringify({ display: 'ko', ai: 'display' })),
    );
  } else
    await wait((text) => document.querySelector('.task-room')?.innerText.includes(text), result);
  await send('Page.reload');
  assert.equal(await check(), run);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const variant of ['short', 'history', 'checks', 'evidence'])
    await verifyNativeDemo((controls) => externalRecord(controls, variant));
}
