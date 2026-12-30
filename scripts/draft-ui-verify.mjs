// npm.cmd run qa -- scripts/draft-ui-verify.mjs [--release] [--screens]
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyNativeDemo } from './goal-ui-verify.mjs';

await verifyNativeDemo(async function ownerDrafts({
  url,
  send,
  snap,
  wait,
  field,
  evaluate,
  click,
  key,
  fill,
  size,
}) {
  const message = '.om-input textarea[aria-label="대화 내용"]';
  const reply = '.om-input textarea[aria-label="답글 내용"]';
  const manual = '.plan-review > label textarea[maxlength="3000"]';
  const notice = (area, phase) => field(area + ' .owner-draft[data-phase="' + phase + '"]');
  const displayed = (selector, text) =>
    wait((s, t) => document.querySelector(s)?.value === t, selector, text);
  const view = async () => {
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: url + '?post=b26' });
    await field(message);
  };
  const post = () =>
    evaluate(
      async () =>
        await (
          await fetch('/api/v1/posts/b26', {
            headers: { 'X-Office-Client': 'board' },
          })
        ).json(),
    );
  await size(1440, 930);
  await view();
  const before = await post();
  const slot = { kind: 'comment', postId: before.id };
  const storage = (scope = slot, patch = {}) =>
    evaluate(
      async (projectId, scope, patch) => {
        const result = await fetch(
          '/api/v1/projects/' + encodeURIComponent(projectId) + '/drafts',
          {
            method: 'POST',
            headers: {
              'X-Office-Client': 'board',
              'Content-Type': 'application/json',
              'Idempotency-Key': crypto.randomUUID(),
            },
            body: JSON.stringify({ op: 'read', scope, ...patch }),
          },
        );
        if (!result.ok) throw Error('Draft request failed ' + result.status);
        return result.json();
      },
      before.projectId,
      scope,
      patch,
    );

  const original = '취소 건이 빠진 이유를 알려 주세요.';
  const other = '다른 창에서 고친 내용입니다.';
  const local = '입력 중이던 글입니다.';
  await fill(message, original);
  await notice('.om-compose', 'saved');
  await view();
  await notice('.om-compose', 'restored');
  await displayed(message, original);
  assert.equal((await post()).comments.length, before.comments.length);
  assert(
    await evaluate(
      (t) => ![sessionStorage, localStorage].some((store) => JSON.stringify(store).includes(t)),
      original,
    ),
  );

  const revision = (await storage()).revision;
  await storage(slot, { op: 'save', revision, text: other });
  await fill(message, local);
  await notice('.om-compose', 'choice');
  await displayed(message, local);
  await key('Enter', 13);
  assert.equal((await storage()).text, other);
  await click('.om-compose .owner-draft button', '저장본 불러오기');
  await displayed(message, other);
  await click('.om-buttons button', '답글');
  await field(reply);
  await displayed(reply, '');
  const response = '이 검증을 다음 주문에서도 적용할 수 있을까요?';
  await fill(reply, response);
  await notice('.om-compose', 'saved');
  await view();
  await displayed(message, other);
  await click('.om-compose .owner-draft summary', '작성 중인 답글');
  await click('.om-compose .owner-draft nav button');
  await displayed(reply, response);
  assert.equal((await post()).comments.length, before.comments.length);
  await click('button.om-send[aria-label="답글 등록"]');
  await displayed(message, other);
  const posted = await post();
  assert.equal(posted.comments.length, before.comments.length + 1);
  assert(posted.comments.some((c) => c.body === response && c.parentId));
  assert.deepEqual((await storage()).replyIds ?? [], []);

  const conflict = await storage();
  await storage(slot, {
    op: 'prepare',
    revision: conflict.revision,
    text: other,
    requestKey: crypto.randomUUID(),
  });
  await view();
  await notice('.om-compose', 'choice');
  await displayed(message, '');
  assert(await evaluate(() => document.querySelector('button.om-send').disabled));
  assert.equal((await post()).comments.length, posted.comments.length);
  await click('.om-compose .owner-draft button', '저장본 불러오기');
  await displayed(message, other);
  await fill(message, 'token=synthetic-only');
  await notice('.om-compose', 'refused');
  assert.equal((await storage()).text, other);
  await fill(message, original);
  await notice('.om-compose', 'saved');

  const compose = async () => {
    await click('.nav-start button', '새 업무 지시');
    await field('#plan-text');
  };
  await compose();
  const task = '주문 상세에서 목록으로 돌아올 때 검색 조건이 초기화되는 원인을 확인해 주세요.';
  const revised = task + '\n수정 전후의 예상 동작도 정리해 주세요.';
  await fill('#plan-text', task);
  await notice('.plan-body', 'saved');
  await view();
  await compose();
  await displayed('#plan-text', task);
  await notice('.plan-body', 'restored');
  await click('.plan-tools button', '직접 작성');
  await field(manual);
  await fill(manual, revised);
  await notice('.plan-review', 'saved');
  await view();
  await compose();
  await displayed('#plan-text', revised);
  await notice('.plan-body', 'restored');
  assert.equal((await post()).round, before.round);
  await snap('draft-013', true);
  await size(390, 844);
  await size(1440, 930);
  await click('.plan-tools button', '직접 작성');
  await field(manual);
  await fill('.plan-review > label input[maxlength="90"]', '주문 목록 상태 확인');
  await click('.plan-review .actions button.primary', '모의 실행 시작');
  await wait(() => !document.querySelector('[role=dialog]'));
  await wait(() => {
    const id = new URLSearchParams(location.search).get('post');
    return id && id !== 'b26';
  });
  await view();
  await compose();
  await displayed('#plan-text', '');
  assert.equal((await storage({ kind: 'task' })).text, undefined);
  assert.equal((await storage()).text, original);

  // Changing the planning destination must not silently replace the
  // initial per-project form retained in React for the next dialog.
  await fill('#plan-text', task);
  await notice('.plan-body', 'saved');
  await click('.plan-place');
  await field('.plan-select select');
  const board = await evaluate(() => {
    const select = document.querySelectorAll('.plan-select select')[1];
    const item = [...select.options].find((o) => o.value.startsWith('b'));
    select.value = item.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return item.value.slice(1);
  });
  await displayed('#plan-text', '');
  await fill('#plan-text', revised);
  await notice('.plan-body', 'saved');
  const domainId = await evaluate(
    async (projectId, boardId) => {
      const projects = await (
        await fetch('/api/v1/projects', {
          headers: { 'X-Office-Client': 'board' },
        })
      ).json();
      return projects.find((p) => p.id === projectId).boards.find((b) => b.id === boardId).domainId;
    },
    before.projectId,
    board,
  );
  assert.equal((await storage({ kind: 'task', boardId: board, domainId })).text, revised);
  await key('Escape', 27);
  await wait(() => !document.querySelector('[role=dialog]'));
  await compose();
  await displayed('#plan-text', task);
  assert.equal((await storage({ kind: 'task' })).text, task);
});
if (process.argv.includes('--screens')) await delay(60000);
