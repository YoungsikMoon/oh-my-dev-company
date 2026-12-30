import test from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import { forgetTask } from '../apps/web/src/taskDeletion.ts';
import type { PostDetail } from '../packages/contracts/index.ts';
import type { DirectorMessage, DirectorResponse } from '../packages/contracts/director.ts';
import {
  activeMessage,
  commentIndex,
  directorOutcome,
  directorRequest,
  durableRequest,
  localSaveChoice,
  proposalFor,
  sameConversation,
} from '../apps/web/src/chatIntent.ts';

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

test('기본 채팅은 원문과 지정한 답글만 보내며 선택한 로컬 댓글과 재시도는 식별자로만 요청한다', () => {
  const base = {
    purpose: 'chat',
    version: 7,
    projectVersion: 6,
    expectedVersion: 4,
    runId: 'run',
    lastCommentId: 'previous',
    durable: true,
  };
  assert.deepEqual(durableRequest(post, 7, 6, { type: 'message', text: '수고했어요' }), {
    ...base,
    text: '수고했어요',
  });
  assert.deepEqual(
    durableRequest(post, 7, 6, {
      type: 'message',
      text: '이미지 확인',
      parentId: 'previous',
      images: ['image1'],
    }),
    { ...base, text: '이미지 확인', parentId: 'previous', images: ['image1'], shareImages: true },
  );
  assert.deepEqual(
    durableRequest(post, 7, 6, {
      type: 'share',
      text: '이 결과로 무엇을 알 수 있나요?',
      commentId: 'note-1',
    }),
    { ...base, text: '이 결과로 무엇을 알 수 있나요?', shareCommentId: 'note-1' },
  );
  const files = [{ name: '자료.md', text: '파일 본문' }];
  assert.deepEqual(
    durableRequest(post, 7, 6, { type: 'message', text: '검토', files, images: [] }),
    { ...base, text: '검토', files, shareFiles: true },
  );
  assert.deepEqual(
    durableRequest(post, 7, 6, {
      type: 'message',
      text: '검토',
      files,
      images: ['sample'],
      parentId: 'previous',
    }),
    {
      ...base,
      text: '검토',
      files,
      shareFiles: true,
      images: ['sample'],
      shareImages: true,
      parentId: 'previous',
    },
  );
  assert.deepEqual(
    durableRequest(post, 7, 6, {
      type: 'retry',
      commentId: 'failed',
      shareFiles: true,
      shareImages: true,
    }),
    { ...base, text: '', retryCommentId: 'failed', shareFiles: true, shareImages: true },
  );
  for (const shareImages of [true, false]) {
    assert.deepEqual(
      durableRequest(post, 7, 6, { type: 'retry', commentId: 'failed', shareImages }),
      { ...base, text: '', retryCommentId: 'failed', ...(shareImages && { shareImages: true }) },
    );
  }
});

test('응답 생성 중인 메시지만 추적하고 저장된 기술이사 제안은 최신 대화에서만 실행 후보로 사용한다', () => {
  const message: DirectorMessage = {
    requestKey: 'req-1234',
    runId: 'run',
    commentId: 'previous',
    answerId: 'answer',
    kind: 'revise',
    mode: 'development',
    workflow: 'bug',
    sharedCommentId: null,
    state: 'completed',
    preview: '',
    error: '',
    updatedAt: '2026-12-28T03:03:00Z',
  };
  const answer = {
    ...post.comments[1],
    director: true as const,
    id: 'answer',
    body: '화면을 수정해 주세요.',
  };
  const saved = { ...post, comments: [...post.comments, answer] };
  for (const state of ['reading', 'writing', 'cancelled', 'failed', 'completed'] as const) {
    const current = { ...message, state };
    assert.equal(
      activeMessage({ ...post, directorMessages: [current] }),
      state === 'reading' || state === 'writing' ? current : undefined,
    );
    if (state !== 'completed') assert.equal(proposalFor(saved, current), undefined);
  }
  const proposal = proposalFor(saved, message);
  assert.ok(proposal);
  const index = commentIndex(saved);
  assert.deepEqual(proposalFor(saved, message, index), proposal);
  assert.equal(proposalFor(post, message, index), undefined);
  assert.equal(proposalFor({ ...saved, runId: 'new' }, message, index), undefined);
  assert.equal(proposalFor(saved, { ...message, runId: 'new' }, index), undefined);
  assert.equal(proposal.intent, 'revise');
  assert.equal(proposal.text, answer.body);
  assert.equal(sameConversation(saved, proposal.snapshot), true);
  assert.equal(sameConversation({ ...saved, runId: 'later' }, proposal.snapshot), false);
  assert.equal(
    sameConversation(
      { ...saved, comments: [...saved.comments, post.comments[1]] },
      proposal.snapshot,
    ),
    false,
  );
  assert.equal(proposalFor(saved, { ...message, answerId: 'previous' }), undefined);
  assert.equal(proposalFor(saved, { ...message, kind: 'supplement' }), undefined);
  assert.equal(proposalFor(saved, { ...message, kind: 'separate' }), undefined);
  assert.equal(proposalFor(saved, { ...message, kind: 'draft' })?.intent, 'follow');
  assert.equal(proposalFor(saved, { ...message, kind: 'opinion' }), undefined);
  const review = proposalFor(saved, { ...message, kind: 'review' });
  assert.equal(review?.mode, 'analysis');
  assert.equal(review?.workflow, 'analysis');
  assert.equal(proposalFor(saved, { ...message, kind: 'resume' })?.intent, 'follow');
  assert.equal(
    proposalFor({ ...saved, runId: 'another' }, { ...message, kind: 'resume' }),
    undefined,
  );
  assert.equal(
    proposalFor({ ...saved, comments: [answer] }, { ...message, kind: 'review' }),
    undefined,
  );
});

test('업무 삭제 시 이 창에서 결과를 기다리는 해당 대화만 정리한다', () => {
  const client = new QueryClient();
  client.setQueryData(['director-dispatch', post.id], { key: 'pending' });
  client.setQueryData(['director-dispatch', 'other'], { key: 'unrelated' });
  forgetTask(client, post.id);
  assert.equal(client.getQueryData(['director-dispatch', post.id]), undefined);
  assert.deepEqual(client.getQueryData(['director-dispatch', 'other']), { key: 'unrelated' });
  client.clear();
});
