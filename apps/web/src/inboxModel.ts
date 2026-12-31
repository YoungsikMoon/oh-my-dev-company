import { t as tr, locale } from './i18n.ts';
import { readableText } from './readableText.ts';
import { postStatuses, type Post, type PostStatus } from '../../../packages/contracts/index.ts';

export function time(s: string) {
  const d = new Date(s);
  if (locale() === 'en-US')
    return d.toLocaleString(locale(), {
      ...(d.toDateString() !== new Date().toDateString()
        ? ({ month: 'short', day: 'numeric' } as const)
        : {}),
      hour: 'numeric',
      minute: '2-digit',
    });
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    (d.toDateString() === new Date().toDateString()
      ? ''
      : two(d.getMonth() + 1) + '.' + two(d.getDate()) + ' ') +
    two(d.getHours()) +
    ':' +
    two(d.getMinutes())
  );
}

// Compact list text only. Preserve the full message, paths and identifiers in the task.
export function taskPreview(title: string, preview: string) {
  const text = readableText(preview)
    .text.replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^\[Codex (?:(?:읽기 전용|격리 개발) · 검토 완료|(?:read-only|isolated development) · Reviewed)\]\s*/,
      '',
    )
    .replace(/(^| )#{1,6} /g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\d+차 최종 보고(?: 보완안)?(?:\s+[—·-]\s+|\s+|$)/, '');
  const demo = text.startsWith('[Simulated report] ')
    ? '[Simulated report] ' + title + ' · '
    : '[합성 보고] 「' + title + '」';
  if (text.startsWith(demo)) {
    return (
      tr('desk.simulation2') +
      text
        .slice(demo.length)
        .trim()
        .replace(/^\d+차 \S+ 요청 /, '')
    );
  }
  if (text === title) return '';
  if (!text.startsWith(title + ' ')) return text;
  return text.slice(title.length).replace(/^\s*(?:[—·-]\s+)?/, '');
}

// "done" is the legacy server query for any closed run, including failures.
export const visibleStatuses = postStatuses.filter((status) => status !== 'done');

export const labels: Record<PostStatus, string> = {
  get all() {
    return tr('desk.allTasks');
  },
  get unread() {
    return tr('desk.newReports');
  },
  get running() {
    return tr('projects.inProgress2');
  },
  get done() {
    return tr('desk.closedRuns');
  },
  get stopped() {
    return tr('desk.stoppedOrFailed');
  },
  get queued() {
    return tr('desk.queued');
  },
  get waiting() {
    return tr('workflow.awaitingReply');
  },
  get review() {
    return tr('desk.underReview');
  },
  get rework() {
    return tr('desk.changesRequested');
  },
  get approval() {
    return tr('chat.awaitingApproval');
  },
  get pendingReview() {
    return tr('desk.awaitingReview');
  },
  get attention() {
    return tr('desk.needsAttention');
  },
  get goals() {
    return tr('desk.goals');
  },
  get succeeded() {
    return tr('chat.completed');
  },
  get cancelled() {
    return tr('chat.stop');
  },
  get failed() {
    return tr('delivery.failed');
  },
};
export const tabs = ['chat', 'flow', 'artifacts', 'changes', 'report'] as const;
export type TaskTab = (typeof tabs)[number];

type Reviewable = Pick<Post, 'status' | 'approvalPending' | 'githubState' | 'completedAt'>;

export function reviewState(p: Reviewable) {
  if (p.status !== 'succeeded' || p.approvalPending) return;
  if (p.githubState && p.githubState !== 'succeeded') return;
  return p.completedAt ? 'succeeded' : 'pendingReview';
}

export function decisionTarget(p: Reviewable): { tab: TaskTab; label: string } | undefined {
  if (p.status === 'reconciling')
    return { tab: 'flow', label: tr('desk.checkTheLastRecordOfTheInterruptedRun') };
  if (p.githubState === 'incomplete') return { tab: 'changes', label: tr('delivery.checkAgain') };
  if (p.githubState === 'unknown')
    return { tab: 'changes', label: tr('desk.checkRemoteStatusBeforeRetrying') };
  if (p.githubState === 'waiting')
    return { tab: 'changes', label: tr('desk.reviewTheRemoteAndTargetCommit') };
  if (p.approvalPending)
    return { tab: 'changes', label: tr('desk.reviewFilesAndChecksBeforeApplyingChanges') };
  if (reviewState(p) === 'pendingReview')
    return { tab: 'report', label: tr('desk.reviewTheReportThenCompleteOrRequestChanges') };
}

export function stateLabel(
  p: Reviewable & Pick<Post, 'reviewing' | 'waitingForAnswer' | 'reworking'>,
) {
  const review = reviewState(p);
  if (review) return labels[review];
  if (p.githubState) {
    switch (p.githubState) {
      case 'applying':
        return tr('desk.applyingLocally');
      case 'pushing':
        return tr('desk.pushingToGithub');
      case 'checking':
        return tr('desk.checkingCi');
      case 'incomplete':
        return tr('delivery.remoteIncomplete');
      case 'unknown':
        return tr('desk.checkRemoteResult');
      case 'waiting':
        return tr('desk.awaitingGithubApproval');
      case 'failed':
        return tr('desk.githubOrCiFailed');
      case 'cancelled':
        return tr('desk.githubOrCiStopped');
      case 'succeeded':
        break;
      default:
        return tr('desk.checkingGithub');
    }
  }
  switch (p.status) {
    case 'cancelled':
      return labels.cancelled;
    case 'failed':
      return labels.failed;
    case 'reconciling':
      return tr('workflow.resultsNeedReview');
    case 'cancelling':
      return tr('workflow.confirmingStop');
    case 'finalizing':
      return tr('desk.writingReport');
    case 'queued':
      return labels.queued;
    case 'succeeded':
      return labels.approval;
    default:
      if (p.waitingForAnswer) return labels.waiting;
      if (p.reviewing) return labels.review;
      if (p.reworking) return tr('desk.revising');
      return p.status === 'running' ? labels.running : tr('desk.checkingStatus');
  }
}

export const defaults = { rail: 240, inbox: 340, railHidden: false, inboxHidden: false };
export type Layout = typeof defaults;
export function parseLayout(data: string | null): Layout {
  try {
    const parsed = JSON.parse(data || 'null');
    if (parsed)
      return {
        rail: Number.isFinite(parsed.rail)
          ? Math.max(200, Math.min(360, Math.round(parsed.rail)))
          : defaults.rail,
        inbox: Number.isFinite(parsed.inbox)
          ? Math.max(288, Math.min(520, Math.round(parsed.inbox)))
          : defaults.inbox,
        railHidden: parsed.railHidden === true,
        inboxHidden: parsed.inboxHidden === true,
      };
  } catch {}
  return { ...defaults };
}

// The outer sheet uses 8 px of the frame and 2 px of border. Preserve the detail's readable width.
export function fitColumns(
  layout: Layout,
  viewport: number,
  railVisible: boolean,
  listVisible: boolean,
) {
  const maximum = Math.max(0, viewport - 10 - 468);
  const rail = railVisible ? Math.min(layout.rail, maximum - (listVisible ? 288 : 0)) : 0;
  const inbox = listVisible ? Math.min(layout.inbox, maximum - rail) : 0;
  return { rail: Math.max(0, rail), inbox: Math.max(0, inbox) };
}

export function withPinned<T extends { id: string }>(items: T[], pins: string[]) {
  const pinned = new Set(pins);
  return [
    ...items.filter((item) => pinned.has(item.id)),
    ...items.filter((item) => !pinned.has(item.id)),
  ];
}
