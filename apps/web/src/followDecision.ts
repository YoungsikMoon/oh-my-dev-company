import type { FollowInput, PostDetail } from '../../../packages/contracts/index.ts';
import { canFollow } from './chatTimeline.ts';

// A choice is valid only for the exact next round the user saw. Compare the
// wire payload so a new source preview, exclusions or AI policy also invalidate it.
export function followDecision(
  post: PostDetail,
  request: FollowInput,
  projectVersion: number | undefined,
  previous?: string | null,
) {
  const report = post.comments.find((entry) => entry.id === request.reportId);
  if (
    !report ||
    !canFollow(post, report, request.expectedVersion) ||
    post.round !== request.expectedRound
  )
    return 'stale';
  const pending =
    post.status === 'succeeded' &&
    !!report.actual &&
    report.mode === 'development' &&
    !report.appliedAt &&
    post.approvalPending !== false;
  // A report applied elsewhere while the dialog was open must not turn a
  // pending decision into an automatic send.
  if (!pending) return previous === undefined ? 'send' : 'stale';
  const key = JSON.stringify([
    post.projectId,
    projectVersion,
    post.boardId,
    post.id,
    post.runId,
    request,
  ]);
  if (previous === undefined) return { confirm: key };
  return previous === key ? 'send' : 'stale';
}
