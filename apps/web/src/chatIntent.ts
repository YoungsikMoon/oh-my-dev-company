import { t as tr } from './i18n.ts';
import { type ChatAttachments, sharedAttachments } from './chatAttachments.ts';
import type { PostDetail } from '../../../packages/contracts/index.ts';
import type {
  DirectorMessage,
  DirectorRequest,
  DirectorResponse,
} from '../../../packages/contracts/director.ts';

// A local save never starts a task or recalls an earlier director request.
export function localSaveChoice(reply: boolean, afterDirector: boolean) {
  const kind = reply ? tr('chat.reply') : tr('chat.comment');
  return afterDirector
    ? {
        label: reply ? tr('chat.saveReplyAfterDirector') : tr('chat.saveCommentAfterDirector'),
        hint: tr('chat.saveAfterDirectorHint', { kind }),
      }
    : {
        label: reply ? tr('chat.localReplyOnly') : tr('chat.localCommentOnly'),
        hint: tr('chat.storeLocallyThisTimeWithoutSharingWithAi'),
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

export type ChatInput =
  | ({ type: 'message'; text: string; parentId?: string } & ChatAttachments)
  | { type: 'share'; commentId: string; text: string }
  | { type: 'retry'; commentId: string; shareImages: boolean; shareFiles?: boolean };

// A retry and a one-time disclosure are references, never a copy of the
// conversation, the original message or attachments from another draft.
export function durableRequest(
  post: PostDetail,
  version: number,
  projectVersion: number | undefined,
  input: ChatInput,
): DirectorRequest {
  const base: DirectorRequest = {
    ...directorRequest(
      post,
      version,
      'chat',
      input.type === 'retry' ? '' : input.text,
      input.type === 'message' ? input.parentId : undefined,
    ),
    projectVersion,
    durable: true,
  };
  if (input.type === 'share') return { ...base, shareCommentId: input.commentId };
  if (input.type === 'retry')
    return {
      ...base,
      retryCommentId: input.commentId,
      ...(input.shareImages && { shareImages: true }),
      ...(input.shareFiles && { shareFiles: true }),
    };
  return { ...base, ...sharedAttachments(input) };
}

export function activeMessage(post: PostDetail) {
  return post.directorMessages?.find((m) => m.state === 'reading' || m.state === 'writing');
}

// Build once per thread snapshot. Checking every proposal by scanning all
// messages again makes each keystroke quadratic on long conversations.
export function commentIndex(post: PostDetail) {
  return {
    source: post.comments,
    byId: new Map(post.comments.map((c) => [c.id, c])),
    runId: post.runId,
    report: post.comments.find((c) => c.kind === 'report' && c.runId === post.runId),
    firstActual: post.comments.find((c) => c.round === 1)?.actual,
  };
}

export function proposalFor(
  post: PostDetail,
  message: DirectorMessage,
  index = commentIndex(post),
) {
  if (index.source !== post.comments || index.runId !== post.runId) return;
  const continuing = message.kind === 'resume' || message.kind === 'review';
  const report = continuing && index.report;
  if (
    message.state !== 'completed' ||
    !message.answerId ||
    !message.workflow ||
    !message.mode ||
    (continuing
      ? !report || message.runId !== post.runId
      : message.kind !== 'follow' && message.kind !== 'revise' && message.kind !== 'draft')
  )
    return;
  const answer = index.byId.get(message.answerId);
  if (!answer?.director || answer.runId !== message.runId) return;
  return {
    text: answer.body,
    mode:
      message.kind === 'review' ||
      (message.kind === 'resume' && report && report.mode !== 'development')
        ? ('analysis' as const)
        : message.mode,
    workflow: message.kind === 'review' ? ('analysis' as const) : message.workflow,
    intent: message.kind === 'revise' ? ('revise' as const) : ('follow' as const),
    snapshot: { runId: message.runId, expectedVersion: post.version, lastCommentId: answer.id },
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
