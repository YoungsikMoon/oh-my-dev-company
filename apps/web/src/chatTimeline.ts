import { t as tr } from './i18n.ts';
import { activityLabel } from './activityLabel.ts';
import type { Comment, PostDetail, Run } from '../../../packages/contracts/index.ts';
import { projectFlow, type TaskView } from './graphLayout.ts';

export type Progress = {
  task: TaskView;
  to?: TaskView;
  delivery?: 'question' | 'answer' | 'advice' | 'handoff';
  state?: string;
  seq: number;
};
export type ChatItem = {
  key: string;
  createdAt: string;
  body: string;
  round: number;
  runId: string;
  kind: Comment['kind'] | 'progress' | 'applied';
  comment?: Comment;
  progress?: Progress;
};

export function matchesRun(post: PostDetail, run: Run) {
  if (run.postId !== post.id || run.projectId !== post.projectId) return false;
  if (run.id === post.runId) return run.round === post.round;
  return post.comments.some(
    (c) =>
      c.kind === 'report' && c.runId === run.id && c.round === run.round && c.round < post.round,
  );
}

// Only surface documented team messages and submitted results. Activity, tool calls,
// model settings and raw evidence stay in the graph. Each item keeps the graph ID.
function milestones(run: Run): ChatItem[] {
  const result: ChatItem[] = [];
  const { nodes } = projectFlow(run, run.seq);
  const tasks = new Map(nodes.map((t) => [t.id, t]));
  const attempts = new Map<string, string>();
  const events = run.events.filter((e) => e.seq <= run.seq);
  const senders = new Set(
    events.flatMap((e) =>
      e.message && ['question', 'answer'].includes(e.message.kind) ? [e.message.from] : [],
    ),
  );
  for (const e of events) {
    if (e.attempt) attempts.set(e.attempt.id, e.attempt.node);
    const add = (body: string, progress: Progress) => {
      if (body.trim())
        result.push({
          key: run.id + ':' + e.seq + ':' + progress.task.id,
          kind: 'progress',
          runId: run.id,
          round: run.round,
          createdAt: e.createdAt,
          body,
          progress,
        });
    };
    const m = e.message;
    if (
      m &&
      (m.kind === 'question' ||
        m.kind === 'answer' ||
        m.kind === 'advice' ||
        (m.kind === 'handoff' && !run.settings?.live))
    ) {
      const from = tasks.get(m.from);
      const to = tasks.get(m.to);
      if (from && to && from.role !== 'owner' && from.role !== 'system') {
        // Live transfers append references and original assignments after the summary.
        add(run.settings?.live ? m.text.split('\n', 1)[0] : m.text, {
          task: from,
          to,
          delivery: m.kind,
          seq: e.seq,
        });
      }
    }
    if (e.kind === 'integration.finished' && e.activity) {
      const task = tasks.get(e.activity.node);
      if (task?.role === 'system')
        add(activityLabel(e.activity.state), { task, state: e.changes?.[task.id], seq: e.seq });
    }
    if (e.kind !== 'attempt.finished' || !e.finish) continue;
    const node = attempts.get(e.finish);
    const task = node && tasks.get(node);
    if (!task || task.role === 'owner' || task.role === 'system' || senders.has(task.id)) continue;
    const id = e.evidence?.[0];
    const text = id && Object.hasOwn(run.evidence, id) ? run.evidence[id] : undefined;
    if (!text) continue;
    add(text.split('\n', 1)[0], { task, state: e.changes?.[task.id], seq: e.seq });
  }
  return result;
}

export function timeline(post: PostDetail, runs: Run[]) {
  const first = post.comments.find((c) => c.round === 1)?.runId ?? post.runId;
  const entries: ChatItem[] = [
    {
      key: 'original',
      kind: 'instruction',
      runId: first,
      round: 1,
      createdAt: post.createdAt,
      body: post.instruction,
    },
  ];
  // Simulated events may share a timestamp. Keep run order and place each
  // instruction before that run's records, then its final report and approvals.
  const byRun = new Map(runs.filter((r) => matchesRun(post, r)).map((r) => [r.id, r]));
  const append = (id: string) => {
    const run = byRun.get(id);
    if (!run) return;
    entries.push(...milestones(run));
    byRun.delete(id);
  };
  append(first);
  for (const c of post.comments) {
    const item = {
      key: 'c-' + c.id,
      kind: c.kind,
      runId: c.runId,
      round: c.round,
      body: c.body,
      createdAt: c.createdAt,
      comment: c,
    };
    entries.push(item);
    if (c.kind === 'instruction') append(c.runId);
    if (c.kind === 'report' && c.actual && c.mode === 'development' && c.appliedAt)
      entries.push({
        ...item,
        key: 'apply-' + c.id,
        kind: 'applied',
        createdAt: c.appliedAt,
        body: tr('chat.approvedAndAppliedLocally'),
      });
  }
  append(post.runId);
  return entries.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function isClosed(s: string) {
  return ['succeeded', 'cancelled', 'failed'].includes(s);
}

// Scroll events from a bottom jump can arrive after the editor or an attachment
// has grown, before ResizeObserver sees it. Only follow if the reader didn't
// move up. Explicit link navigation is handled separately.
export function atChatEnd(
  box: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>,
  saved?: { bottom: boolean; top: number },
) {
  return (
    box.scrollHeight - box.scrollTop - box.clientHeight <= 28 ||
    (!!saved?.bottom && box.scrollTop >= saved.top)
  );
}

export function canFollow(post: PostDetail, report: Comment, version: number) {
  return (
    report.kind === 'report' &&
    report.postId === post.id &&
    report.runId === post.runId &&
    report.round === post.round &&
    version === post.version &&
    isClosed(post.status) &&
    post.comments.some((c) => c.kind === 'report' && c.runId === post.runId && c.id === report.id)
  );
}

export const revisionPrefix = '[보완 요청]\n';

// The prefix is part of the stored instruction format. Only interpret it in
// that field. A comment containing the same words belongs to its author.
export function commentPreview(comment: Pick<Comment, 'kind' | 'body'>) {
  if (comment.kind !== 'instruction' || !comment.body.startsWith(revisionPrefix))
    return comment.body;
  return '[' + tr('chat.revisionRequest') + ']\n' + comment.body.slice(revisionPrefix.length);
}

export function answerText(item: ChatItem, draft: string) {
  if (item.progress?.delivery !== 'question') return draft;
  const excerpt = item.body.split('\n', 1)[0];
  const quote =
    '> ' +
    tr('chat.runQuestion', { round: item.round }) +
    excerpt.slice(0, 120) +
    (excerpt.length > 120 ? '…' : '') +
    '\n\n';
  return draft.startsWith(quote) ? draft : quote + draft;
}

export function sendWithEnter(e: {
  key: string;
  shiftKey: boolean;
  repeat: boolean;
  isComposing: boolean;
  keyCode: number;
}) {
  return e.key === 'Enter' && !e.shiftKey && !e.repeat && !e.isComposing && e.keyCode !== 229;
}
