import test from 'node:test';
import assert from 'node:assert/strict';
import type { PostDetail } from '../packages/contracts/index.ts';
import type { DirectorResponse } from '../packages/contracts/director.ts';
import { directorOutcome, directorRequest, localSaveChoice } from '../apps/web/src/chatIntent.ts';

const post = {
  id: 'post',
  runId: 'run',
  version: 4,
  comments: [
    { kind: 'report', id: 'report', body: '공개 보고', runId: 'run' },
    { kind: 'reply', id: 'previous', body: '최근 대화', runId: 'run' },
  ],
} as PostDetail;
const request = directorRequest(post, 10, 'chat', '그럼 그렇게 해주세요', 'previous');
const result: DirectorResponse = {
  kind: 'follow',
  postId: 'post',
  mode: 'development',
  workflow: 'bug',
  text: '결제 화면에 누락된 안내를 추가하세요.',
};
test('입력은 현재 업무의 버전과 답글 대상만 전달하며 대화 내용은 서버가 조회한다', () => {
  assert.deepEqual(request, {
    purpose: 'chat',
    text: '그럼 그렇게 해주세요',
    version: 10,
    expectedVersion: 4,
    parentId: 'previous',
    runId: 'run',
    lastCommentId: 'previous',
  });
});
test('질문과 메모는 대화로 저장하고 작업 제안은 회차와 최근 글이 그대로일 때만 확인 창으로 보낸다', () => {
  assert.equal(directorOutcome(post, request, result), 'review');
  assert.equal(directorOutcome(post, request, { ...result, kind: 'revise' }), 'review');
  assert.equal(
    directorOutcome(post, request, { ...result, kind: 'answer', commentId: 'q', answerId: 'a' }),
    'saved',
  );
  assert.equal(
    directorOutcome(post, request, { ...result, kind: 'comment', text: '', commentId: 'q' }),
    'saved',
  );
  assert.equal(directorOutcome({ ...post, version: 5 }, request, result), 'stale');
  assert.equal(directorOutcome({ ...post, comments: [] }, request, result), 'stale');
  assert.equal(directorOutcome(post, request, { ...result, postId: 'other' }), 'invalid');
});
test('초안 생성은 실행으로 연결되지 않으며 진행 중의 작업 제안도 검토용 초안으로만 연다', () => {
  const draft = { ...request, purpose: 'draft' } as const;
  assert.equal(directorOutcome(post, draft, result), 'invalid');
  assert.equal(directorOutcome(post, draft, { ...result, kind: 'draft' }), 'draft');
  assert.equal(directorOutcome(post, request, { ...result, kind: 'draft' }), 'invalid');
  assert.equal(
    directorOutcome({ ...post, comments: post.comments.slice(1) }, request, result),
    'draft',
  );
});

test('기술이사 응답을 받은 뒤에는 로컬 저장으로 이전 전송이 취소된다고 안내하지 않는다', () => {
  for (const reply of [true, false]) {
    const kind = reply ? '답글' : '댓글';
    const before = localSaveChoice(reply, false);
    const after = localSaveChoice(reply, true);
    assert.equal(before.label, kind + '로만 남기기');
    assert.match(before.hint, /AI에 보내지 않고/);
    assert.equal(after.label, '새 작업 없이 ' + kind + '로 저장');
    assert.match(after.hint, /이미 OpenAI에 전송/);
    assert.doesNotMatch(after.hint, /AI에 보내지 않고/);
  }
});
