import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readInbox } from '../apps/server/inbox.ts';
import {
  defaults,
  fitColumns,
  labels,
  parseLayout,
  reviewState,
  decisionTarget,
  taskPreview,
  stateLabel,
  visibleStatuses,
  withPinned,
} from '../apps/web/src/inboxModel.ts';

test('목록에서 반복된 제목과 보고 서식을 걷어내되 파일명, 번호, 수치는 유지한다', () => {
  assert.equal(
    taskPreview('정산 확인', '## 4차 최종 보고 보완안 — 정산 확인\n### **차액** 92원'),
    '차액 92원',
  );
  assert.equal(taskPreview('검토', '[Codex 읽기 전용 · 검토 완료] 검토'), '');
  assert.equal(
    taskPreview('검토', '[합성 보고] 「검토」 1차 분석 요청 “결제 확인”'),
    '모의 실행 · “결제 확인”',
  );
  assert.equal(
    taskPreview('검토', '검토한 `src/foo.ts` #24 · C# 10'),
    '검토한 src/foo.ts #24 · C# 10',
  );
  assert.equal(taskPreview('설계', '[추가 검증] **설계** 진행 중'), '[추가 검증] 설계 진행 중');
});

test('저장된 열 너비와 접힘 상태를 복원하고 손상된 설정만 기본값으로 되돌린다', () => {
  for (const data of [null, '', '{', 'null', '[]']) {
    assert.deepEqual(parseLayout(data), defaults);
  }
  const saved = { rail: 216, inbox: 475, railHidden: true, inboxHidden: true };
  assert.deepEqual(parseLayout(JSON.stringify(saved)), saved);
  assert.deepEqual(
    parseLayout('{"rail":"301","inbox":375.6,"railHidden":"true","inboxHidden":true}'),
    {
      ...defaults,
      inbox: 376,
      inboxHidden: true,
    },
  );
  assert.deepEqual(parseLayout('{"rail":199,"inbox":700}'), { ...defaults, rail: 200, inbox: 520 });
  assert.deepEqual(parseLayout('{"rail":500,"inbox":0}'), { ...defaults, rail: 360, inbox: 288 });
});

test('화면이 좁아져도 상세 너비를 확보하고 다시 펼치면 저장한 너비를 사용한다', () => {
  const layout = { ...defaults, rail: 360, inbox: 520 };
  assert.deepEqual(fitColumns(defaults, 1440, true, true), { rail: 240, inbox: 340 });
  assert.deepEqual(fitColumns(layout, 1060, true, true), { rail: 294, inbox: 288 });
  assert.deepEqual(fitColumns(layout, 800, false, true), { rail: 0, inbox: 322 });
  assert.deepEqual(fitColumns(layout, 1060, true, false), { rail: 360, inbox: 0 });
  assert.deepEqual(fitColumns(layout, 390, false, false), { rail: 0, inbox: 0 });
  assert.deepEqual(fitColumns(layout, 1440, true, true), { rail: 360, inbox: 520 });
});

test('현재 페이지의 고정 업무만 앞에 모으고 각 그룹의 서버 정렬과 원본 목록을 유지한다', () => {
  const items = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  const ordered = withPinned(items, ['d', 'other-page', 'b', 'd']);
  assert.deepEqual(
    ordered.map((row) => row.id),
    ['b', 'd', 'a', 'c', 'e'],
  );
  assert.equal(ordered[0], items[1]);
  assert.deepEqual(
    items.map((row) => row.id),
    ['a', 'b', 'c', 'd', 'e'],
  );
  assert.deepEqual(withPinned(items, []), items);
  assert.deepEqual(withPinned([], ['other-page']), []);
});

test('실제 회차 상태와 대기 사유를 구분하고 종료 후 이전 진행 표시를 남기지 않는다', () => {
  const running = {
    status: 'running',
    reviewing: false,
    waitingForAnswer: false,
    reworking: false,
    approvalPending: false,
  };
  assert.equal(stateLabel(running), labels.running);
  assert.equal(stateLabel({ ...running, waitingForAnswer: true }), labels.waiting);
  assert.equal(stateLabel({ ...running, reviewing: true }), labels.review);
  assert.equal(stateLabel({ ...running, reworking: true }), '보완 중');
  const closed = { ...running, status: 'succeeded', reviewing: true };
  assert.equal(stateLabel(closed), labels.pendingReview);
  assert.equal(stateLabel({ ...closed, approvalPending: true }), labels.approval);
  assert.equal(stateLabel({ ...closed, status: 'cancelled' }), labels.cancelled);
  assert.equal(stateLabel({ ...closed, status: 'failed' }), labels.failed);
  assert.equal(stateLabel({ ...running, status: 'unknown' }), '상태 확인 중');
});

test('최종 보고나 GitHub 검증이 끝나도 대표가 직접 완료하기 전까지 검토 대기다', () => {
  assert.ok(visibleStatuses.includes('pendingReview'));
  assert.ok(visibleStatuses.every((s: string) => s !== 'done'));
  const report = {
    status: 'succeeded',
    reviewing: false,
    waitingForAnswer: false,
    reworking: false,
    approvalPending: false,
  };
  assert.equal(decisionTarget(report)?.tab, 'report');
  assert.equal(decisionTarget({ ...report, approvalPending: true })?.tab, 'changes');
  assert.equal(decisionTarget({ ...report, githubState: 'unknown' })?.tab, 'changes');
  assert.equal(decisionTarget({ ...report, status: 'reconciling' })?.tab, 'flow');
  const accepted = { ...report, completedAt: '2026-12-28T01:00:00Z' };
  assert.equal(decisionTarget(accepted), undefined);
  for (const githubState of [undefined, 'succeeded']) {
    assert.equal(stateLabel({ ...report, githubState }), '검토 대기');
    assert.equal(stateLabel({ ...accepted, githubState }), '업무 완료');
    assert.equal(stateLabel({ ...accepted, githubState, completedAt: null }), '검토 대기');
  }
  for (const githubState of [
    'waiting',
    'applying',
    'pushing',
    'checking',
    'failed',
    'unknown',
    'cancelled',
  ]) {
    assert.equal(reviewState({ ...accepted, githubState }), undefined);
    assert.notEqual(stateLabel({ ...accepted, githubState }), '업무 완료');
  }
  assert.equal(stateLabel({ ...accepted, approvalPending: true }), '승인 대기');
  assert.equal(stateLabel({ ...accepted, status: 'failed' }), '실패');
  assert.equal(stateLabel({ ...accepted, status: 'running' }), '진행 중');
});

test('동시 시도는 각각 별도 프로세스에서 자신의 고정된 인계문 한 건만 받는다', async () => {
  const messages = ['', '분석 → 검토\n{"method":"tools/call"}\r\n끝', '가'.repeat(5400)];
  const signal = new AbortController().signal;
  assert.deepEqual(await Promise.all(messages.map((text) => readInbox(text, signal))), messages);
});

test('실제 stdio에서 초기화 순서, 요청 ID, 이름과 인자를 검사하며 한 번만 전달한다', () => {
  const script = fileURLToPath(new URL('../apps/server/inbox-server.ts', import.meta.url));
  const text = '이 시도의 확인 대상';
  const request = (method: string, id?: number, params: object = {}) =>
    JSON.stringify({ jsonrpc: '2.0', method, id, params });
  const init = (id: number, handoff: string) =>
    request('initialize', id, {
      protocolVersion: '2025-06-18',
      clientInfo: { name: 'test', version: '1' },
      capabilities: {},
      initializationOptions: { handoff },
    });
  const call = (id: number, name = 'office_inbox', args: object = {}) =>
    request('tools/call', id, { name, arguments: args });
  const input =
    [
      '{',
      call(1),
      init(2, text),
      request('tools/list', 3),
      request('notifications/initialized'),
      request('tools/list', 4),
      init(5, '교체 시도'),
      call(6, 'other_tool'),
      call(7, 'office_inbox', { path: 'foreign' }),
      call(7),
      call(8),
      call(8),
      call(9),
    ].join('\n') + '\n';
  const child = spawnSync(
    process.execPath,
    ['--permission', '--allow-fs-read=' + script, '--experimental-strip-types', script],
    { input, encoding: 'utf8', env: {}, timeout: 5000, windowsHide: true, shell: false },
  );
  assert.equal(child.status, 0);
  const replies = child.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    replies.map((r) => r.id),
    [null, 1, 2, 3, 4, 5, 6, 7, 7, 8, 8, 9],
  );
  assert.deepEqual(
    replies.map((r) => r.error?.code ?? null),
    [-32700, -32601, null, -32601, null, -32601, -32602, -32602, -32600, null, -32600, -32601],
  );
  assert.equal(replies[2].result.protocolVersion, '2025-06-18');
  assert.equal(replies[4].result.tools[0].name, 'office_inbox');
  assert.deepEqual(replies[9].result, { content: [{ type: 'text', text }], isError: false });
  assert.equal(child.stdout.split(text).length, 2);
  assert.doesNotMatch(child.stdout, /교체 시도|foreign|other_tool/);
});

test('입력 크기는 UTF-8 바이트로 제한하고 시작 전 및 실행 중 취소를 처리한다', async () => {
  const control = new AbortController();
  await assert.rejects(readInbox('가'.repeat(5500), control.signal), /16 KiB/);
  const running = readInbox('전달 금지', control.signal);
  control.abort();
  await assert.rejects(running, /중단/);
  await assert.rejects(readInbox('전달 금지', control.signal), /중단/);
});
