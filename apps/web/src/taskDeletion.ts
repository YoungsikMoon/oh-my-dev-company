import type { QueryClient } from '@tanstack/react-query';
import type { ListResult, PostDetail } from '../../../packages/contracts/index.ts';
import { isClosed } from './chatTimeline.ts';

export type TaskDeleted = {
  deleted: true;
  postId: string;
  projectId: string;
  removedWorkspaces: number;
};

export function deletionRequest(post: PostDetail) {
  return {
    expectedVersion: post.version,
    expectedRound: post.round,
    confirmNumber: post.number,
    expectedLastCommentId: post.comments.at(-1)?.id ?? null,
  };
}

export function matchesDeletion(target: PostDetail, current?: PostDetail) {
  return (
    !!current &&
    isClosed(current.status) &&
    current.id === target.id &&
    current.number === target.number &&
    current.status === target.status &&
    current.version === target.version &&
    current.round === target.round &&
    current.runId === target.runId &&
    current.approvalPending === target.approvalPending &&
    current.comments.at(-1)?.id === target.comments.at(-1)?.id
  );
}

// A live notice may arrive before the HTTP response. Both must be safe to handle.
export function forgetTask(client: QueryClient, id: string) {
  const runs = new Set<string>();
  for (const [, post] of client.getQueriesData<PostDetail>({ queryKey: ['post', id] })) {
    if (!post) continue;
    runs.add(post.runId);
    for (const comment of post.comments) runs.add(comment.runId);
  }
  // In a second window the list can be the only place that knows the run ID.
  for (const [, list] of client.getQueriesData<ListResult>({ queryKey: ['list'] })) {
    const row = list?.items.find((item) => item.id === id);
    if (row) runs.add(row.runId);
  }
  client.removeQueries({
    predicate: ({ queryKey: [kind, key], state: { data } }) => {
      if (
        kind === 'post' ||
        kind === 'chat-images' ||
        kind === 'chat-files' ||
        kind === 'director-dispatch'
      )
        return key === id;
      if (kind !== 'run' && kind !== 'delivery' && kind !== 'github-run') return false;
      if (data && typeof data === 'object' && 'postId' in data && data.postId === id)
        runs.add(String(key));
      return runs.has(String(key));
    },
  });
  // Keep the first-item preview from selecting a deleted task while counts reload.
  void client.cancelQueries({ queryKey: ['list'] });
  client.setQueriesData<ListResult>({ queryKey: ['list'] }, (list) => {
    if (!list?.items.some((item) => item.id === id)) return list;
    return { ...list, items: list.items.filter((item) => item.id !== id), total: list.total - 1 };
  });
  void client.invalidateQueries({ queryKey: ['list'] });
  void client.invalidateQueries({ queryKey: ['projects'] });
  return runs;
}
