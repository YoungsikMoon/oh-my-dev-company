// npm.cmd run qa -- scripts/inbox-ui-verify.mjs --node --screens
// Without --node, exercise the installed test build in its own native demo.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { browserTest, verifyNativeDemo } from './goal-ui-verify.mjs';
import { root } from './native-tools.mjs';

const node = process.argv.includes('--node');
async function summary({ url, send, field, wait, click, evaluate, size, snap }) {
  await size(1440, 920);
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  await send('Page.navigate', { url });
  await click('button[aria-label="대표실 현황"]');
  const review = '.owner-task[data-reason=review]';
  await field(review);
  assert(
    await evaluate(() =>
      document.querySelector('.owner-rule')?.innerText.includes('지연·원격 오류'),
    ),
  );
  if (node) {
    await field('.owner-task[data-reason=ciFailure]');
    await field('.owner-task[data-reason=stalled]');
    await field('.owner-task[data-reason=active]');
    await wait(() => document.querySelector('.owner-list').innerText.includes('개발 담당'));
    await snap('owner-013', true);
    await click('.owner-pager button', '다음');
    await wait(() => document.querySelector('.owner-pager span')?.innerText.startsWith('2 /'));
    await click('.owner-pager button', '이전');
    await field(review);
    await click('.owner-filters button', '진행 중');
    await wait(() => document.querySelectorAll('.owner-task[data-reason=active]').length === 1);
    await click('.owner-filters button', '판단 필요');
    await field(review);
    assert.equal(
      await evaluate(() => !!document.querySelector('.owner-task[data-reason=active]')),
      false,
    );
  }
  await click('.owner-filters button', '프로젝트');
  await field('.owner-project');
  await click('.owner-project', '주문 관리');
  await field(review);
  await send('Page.reload');
  await field(review);
  assert.equal(await evaluate(() => document.querySelector('.owner-head select').value), 'p-demo');
  await click('button[aria-label="라이트 모드"]');
  await wait(() => document.documentElement.dataset.theme === 'light');
  for (const width of [960, 390]) {
    await size(width, 800, width < 500 ? 1.5 : 1);
    assert.deepEqual(
      await evaluate(() =>
        [
          ...document.querySelectorAll(
            '.owner-desk,.owner-task,.owner-head,.owner-filters,.owner-list',
          ),
        ]
          .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.className),
      ),
      [],
    );
  }
  await click(review);
  await wait(
    () =>
      new URLSearchParams(location.search).get('tab') === 'report' &&
      !!document.querySelector('[role=tab][aria-selected=true]'),
  );
  assert.match(
    await evaluate(() => document.querySelector('[role=tab][aria-selected=true]').innerText),
    /최종 보고/,
  );
  await evaluate(() => history.back());
  await field(review);
  console.log('Owner summary, active scopes, mobile layout, direct report and history passed');
}

// The native demo contains one read-only report. Give the Node demo additional
// records to exercise paging, prioritization and long waits without any work.
function populate(path) {
  const db = new DatabaseSync(path);
  try {
    let n = 0;
    const now = new Date().toISOString(),
      old = new Date(Date.now() - 45 * 60000).toISOString();
    function add(projectId, title, state = 'queued', at = now, remote) {
      const id = 'demo-inbox-' + ++n;
      const mode = 'analysis';
      const board = db
        .prepare('SELECT id FROM boards WHERE projectId=? AND active=1 ORDER BY position LIMIT 1')
        .get(projectId);
      db.prepare(
        'INSERT INTO posts(id,projectId,boardId,title,instruction,mode,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)',
      ).run(id, projectId, board.id, title, title, mode, at, at);
      db.prepare(
        'INSERT INTO runs(id,postId,round,instruction,mode,status,createdAt,closedAt,settings) VALUES(?,?,1,?,?,?,?,?,?)',
      ).run(
        id,
        id,
        title,
        mode,
        state,
        at,
        state === 'succeeded' ? at : null,
        JSON.stringify({ members: [{ role: 'dev', name: '개발 담당', projectId }] }),
      );
      if (remote)
        db.prepare('INSERT INTO github_runs VALUES(?,?,?,1,?)').run(
          id,
          projectId,
          remote,
          JSON.stringify({ updatedAt: at, startedAt: at }),
        );
      if (state === 'running')
        db.prepare(
          "INSERT INTO events(postId,runId,seq,kind,createdAt,payload) VALUES(?,?,1,'attempt.started',?,?)",
        ).run(id, id, at, JSON.stringify({ attempt: { id: 'd', node: 'D', role: 'dev' } }));
    }
    add('p-demo', '정산 검증 중 실패한 테스트 확인', 'succeeded', now, 'failed');
    add('p-attendance', '휴가 일수 계산 방식 검토', 'running', old);
    add('p-tools', '문서 내보내기 변경 사항 검토', 'succeeded', now, 'waiting');
    add('p-demo', '배송 조회 화면에서 날짜 필터 유지', 'running');
    for (const title of [
      '근무 시간 대조',
      '휴일 예외 처리',
      '월별 출근율 계산',
      '외근 기록 확인',
      '지각 집계 방식 검토',
      '근무 일정 정렬',
      '추가 근무 기준 확인',
      '휴가 목록 날짜 필터',
    ])
      add('p-attendance', title);
  } finally {
    db.close();
  }
}
if (node) {
  const { createOffice } = await import('../apps/server/server.ts');
  const database = join(process.env.OMDC_QA_DIR, 'owner-demo.sqlite');
  const { app } = createOffice({
    database,
    demo: true,
    interval: 0,
    dist: join(root, 'dist'),
    runner: () => assert.fail('Demo must not execute work'),
  });
  try {
    populate(database);
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    assert.notEqual(new URL(address).port, '3426');
    await browserTest(address + '/board', summary);
  } finally {
    await app.close();
  }
  if (process.argv.includes('--screens')) await delay(30000);
} else await verifyNativeDemo(summary);
