import { t as tr } from './i18n.ts';
import { useEffect } from 'react';
import type { PostDetail, Run } from '../../../packages/contracts/index.ts';
import { api, refresh } from './api.ts';
import { parseOrder } from './projectOrder.ts';

const key = 'office.completedRuns';

// The old UI recorded explicit clicks by run ID. Never infer completion from
// the report itself, a previous round, or a different delivery revision.
export async function restoreCompletions(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  signal: AbortSignal,
  request = api,
) {
  const consumed = new Set<string>();
  let restored = 0;
  for (const id of parseOrder(storage.getItem(key))) {
    if (signal.aborted) break;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) continue;
    try {
      const run = await request<Run>('/runs/' + id + '?at=1', { signal });
      if (run.id !== id) continue;
      const path = '/posts/' + encodeURIComponent(run.postId);
      const post = await request<PostDetail>(path, { signal });
      if (post.id !== run.postId) continue;
      if (post.runId !== id || post.completedAt || post.completionRevision) {
        consumed.add(id);
        continue;
      }
      const report = post.comments.find((c) => c.runId === id && c.kind === 'report');
      if (
        !report ||
        post.completionRevision !== 0 ||
        post.status !== 'succeeded' ||
        post.approvalPending ||
        (post.githubState && post.githubState !== 'succeeded')
      )
        continue;
      await request(path + '/completion', {
        signal,
        key: crypto.randomUUID(),
        body: {
          runId: id,
          reportId: report.id,
          expectedVersion: post.version,
          expectedRevision: 0,
          completed: true,
        },
      });
      consumed.add(id);
      restored++;
    } catch {
      // A missing run may belong to the other (ZIP or source) data directory.
      // Leave the mark intact. A lost response is safe to reconcile by revision.
    }
  }
  if (consumed.size) {
    const keep = parseOrder(storage.getItem(key)).filter((id) => !consumed.has(id));
    storage.setItem(key, JSON.stringify(keep));
  }
  return restored;
}

export function useLegacyCompletion(enabled: boolean, notify: (message: string) => void) {
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function migrate() {
      try {
        const count = await restoreCompletions(window.localStorage, controller.signal);
        if (!controller.signal.aborted && count) {
          refresh();
          notify(tr('desk.restoredTasks', { count }));
        }
      } catch {
        // Storage may be unavailable. The server's completion state still works.
      }
    }
    void migrate();
    return () => controller.abort();
  }, [enabled, notify]);
}
