import type { PostDetail } from '../../../packages/contracts/index.ts';
import type { DirectorRequest, DirectorResponse } from '../../../packages/contracts/director.ts';

// A local save never starts a task or recalls an earlier director request.
export function localSaveChoice(reply: boolean, afterDirector: boolean) {
  const kind = reply ? '답글' : '댓글';
  return afterDirector
    ? {
        label: '새 작업 없이 ' + kind + '로 저장',
        hint:
          '이전 요청은 이미 OpenAI에 전송됐습니다. ' +
          kind +
          '로 저장하면 추가 전송 없이 대화 입력창의 원문을 남깁니다.',
      }
    : {
        label: kind + '로만 남기기',
        hint: '이번에는 AI에 보내지 않고 이 PC에 저장합니다.',
      };
}

export function directorRequest(
  post: PostDetail,
  version: number,
  purpose: DirectorRequest['purpose'],
  text: string,
  parentId?: string,
): DirectorRequest {
  return {
    purpose,
    text,
    version,
    expectedVersion: post.version,
    runId: post.runId,
    lastCommentId: post.comments.at(-1)?.id ?? null,
    ...(parentId && { parentId }),
  };
}

export type ConversationSnapshot = Pick<
  DirectorRequest,
  'runId' | 'expectedVersion' | 'lastCommentId'
>;
export function sameConversation(post: PostDetail, snapshot: ConversationSnapshot) {
  return (
    post.runId === snapshot.runId &&
    post.version === snapshot.expectedVersion &&
    (post.comments.at(-1)?.id ?? null) === snapshot.lastCommentId
  );
}

// Keep model output local until an explicit user action starts a reviewed next round.
export function directorOutcome(
  post: PostDetail,
  request: DirectorRequest,
  result: DirectorResponse,
) {
  if (result.postId !== post.id) return 'invalid';
  if (result.kind === 'comment' || result.kind === 'answer' || result.kind === 'clarify') {
    return request.purpose === 'chat' &&
      result.commentId &&
      (result.kind === 'comment' || result.answerId)
      ? 'saved'
      : 'invalid';
  }
  if (!sameConversation(post, request)) return 'stale';
  if (!result.text.trim() || result.text.length > 2600) return 'invalid';
  if (request.purpose === 'draft') return result.kind === 'draft' ? 'draft' : 'invalid';
  if (result.kind !== 'follow' && result.kind !== 'revise') return 'invalid';
  return post.comments.some((c) => c.runId === post.runId && c.kind === 'report')
    ? 'review'
    : 'draft';
}
