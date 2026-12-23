import assert from 'node:assert/strict';
import test from 'node:test';
import type { Comment, FollowInput, PostDetail } from '../packages/contracts/index.ts';
import { revisionPrefix } from '../apps/web/src/chatTimeline.ts';
import { followDecision } from '../apps/web/src/followDecision.ts';

const report: Comment = {
  id: 'report',
  postId: 'task',
  runId: 'run',
  round: 2,
  kind: 'report',
  parentId: null,
  mode: 'development',
  actual: 1,
  body: '검토 완료',
  read: true,
  createdAt: new Date(0).toISOString(),
};
const post = {
  id: 'task',
  projectId: 'project',
  boardId: 'board',
  runId: 'run',
  round: 2,
  status: 'succeeded',
  version: 7,
  comments: [report],
  approvalPending: true,
} as PostDetail;
const request: FollowInput = {
  reportId: 'report',
  expectedVersion: 7,
  expectedRound: 2,
  instruction: '결과를 정리해 주세요.',
  workflow: 'general',
  mode: 'analysis',
  live: { auto: true, turns: 4, version: 1, sourceStamp: 'preview', excluded: [2] },
};
function ask(input = request) {
  const choice = followDecision(post, input, 3);
  assert.equal(typeof choice, 'object');
  assert.ok(typeof choice === 'object');
  return choice.confirm;
}

test('미반영 개발 결과는 추가 지시와 보완 요청 모두 별도 확인을 받아야 한다', () => {
  for (const instruction of [request.instruction, revisionPrefix + request.instruction]) {
    const input = { ...request, instruction };
    const key = ask(input);
    assert.equal(followDecision(post, input, 3, key), 'send');
    // Cancelling or reviewing does not approve future attempts to send.
    assert.deepEqual(followDecision(post, input, 3), { confirm: key });
    assert.equal(input.instruction, instruction);
  }
});

test('이전 선택은 업무, 회차, 상태, 초안이나 전송 범위가 달라지면 더 이상 사용할 수 없다', () => {
  const key = ask();
  const other = { ...post, id: 'task2', comments: [{ ...report, postId: 'task2' }] };
  for (const next of [
    other,
    { ...post, projectId: 'different' },
    { ...post, boardId: 'other' },
    { ...post, runId: 'next', comments: [{ ...report, runId: 'next' }] },
    { ...post, comments: [] },
    { ...post, round: 3 },
    { ...post, version: 8 },
    { ...post, status: 'running' },
    { ...post, status: 'failed' },
    { ...post, approvalPending: false },
    { ...post, comments: [{ ...report, appliedAt: new Date(0).toISOString() }] },
  ])
    assert.equal(followDecision(next, request, 3, key), 'stale');
  for (const change of [
    { instruction: revisionPrefix + request.instruction },
    { instruction: '새 내용' },
    { mode: 'development' as const },
    { workflow: 'idea' as const },
    { reportId: 'other' },
    { expectedRound: 1 },
    { live: { ...request.live!, excluded: [1] } },
    { live: { ...request.live!, sourceStamp: 'new' } },
    { live: { ...request.live!, version: 2 } },
    { live: undefined },
  ])
    assert.equal(followDecision(post, { ...request, ...change }, 3, key), 'stale');
  assert.equal(followDecision(post, request, 4, key), 'stale');
  assert.equal(followDecision(post, request, 3, null), 'stale');
  assert.equal(followDecision({ ...post, status: 'running' }, request, 3), 'stale');
});

test('모의 실행, 분석, 중단, 실패, 이미 반영된 회차에서는 새 확인 없이 추가 지시를 전송한다', () => {
  for (const next of [
    { ...post, comments: [{ ...report, actual: 0 }] },
    { ...post, comments: [{ ...report, mode: 'analysis' as const }] },
    { ...post, comments: [{ ...report, appliedAt: new Date(0).toISOString() }] },
    { ...post, status: 'failed' },
    { ...post, status: 'cancelled' },
    { ...post, approvalPending: false },
  ])
    assert.equal(followDecision(next, request, 3), 'send');
});
