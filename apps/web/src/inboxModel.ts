import { postStatuses, type Post, type PostStatus } from '../../../packages/contracts/index.ts';

export function time(s: string) {
  const d = new Date(s);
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
  const text = preview
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\[Codex (?:읽기 전용|격리 개발) · 검토 완료\]\s*/, '')
    .replace(/(^| )#{1,6} /g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\d+차 최종 보고(?: 보완안)?(?:\s+[—·-]\s+|\s+|$)/, '');
  const demo = '[합성 보고] 「' + title + '」';
  if (text.startsWith(demo)) {
    return (
      '모의 실행 · ' +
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
  all: '전체 업무',
  unread: '새 보고',
  running: '진행 중',
  done: '종료된 회차',
  stopped: '중단·실패',
  queued: '진행 대기',
  waiting: '답변 대기',
  review: '검토 중',
  rework: '보완 필요',
  approval: '승인 대기',
  pendingReview: '검토 대기',
  attention: '대표 확인',
  goals: '목표 추적',
  succeeded: '업무 완료',
  cancelled: '중단',
  failed: '실패',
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
    return { tab: 'flow', label: '중단된 실행의 마지막 기록을 확인하세요.' };
  if (p.githubState === 'unknown')
    return { tab: 'changes', label: '재시도 전에 원격 반영 결과를 대조하세요.' };
  if (p.githubState === 'waiting')
    return { tab: 'changes', label: '원격 저장소와 반영할 커밋을 검토하세요.' };
  if (p.approvalPending)
    return { tab: 'changes', label: '변경 파일과 검증 결과를 확인하고 반영 여부를 결정하세요.' };
  if (reviewState(p) === 'pendingReview')
    return { tab: 'report', label: '최종 보고를 읽고 완료 또는 보완을 결정하세요.' };
}

export function stateLabel(
  p: Reviewable & Pick<Post, 'reviewing' | 'waitingForAnswer' | 'reworking'>,
) {
  const review = reviewState(p);
  if (review) return labels[review];
  if (p.githubState) {
    switch (p.githubState) {
      case 'applying':
        return '원본 반영 중';
      case 'pushing':
        return 'GitHub 반영 중';
      case 'checking':
        return 'CI 확인 중';
      case 'unknown':
        return '원격 결과 확인 필요';
      case 'waiting':
        return 'GitHub 승인 대기';
      case 'failed':
        return 'GitHub·CI 실패';
      case 'cancelled':
        return 'GitHub·CI 중단';
      case 'succeeded':
        break;
      default:
        return 'GitHub 상태 확인 중';
    }
  }
  switch (p.status) {
    case 'cancelled':
      return labels.cancelled;
    case 'failed':
      return labels.failed;
    case 'reconciling':
      return '결과 확인 필요';
    case 'cancelling':
      return '중단 확인 중';
    case 'finalizing':
      return '보고 작성';
    case 'queued':
      return labels.queued;
    case 'succeeded':
      return labels.approval;
    default:
      if (p.waitingForAnswer) return labels.waiting;
      if (p.reviewing) return labels.review;
      if (p.reworking) return '보완 중';
      return p.status === 'running' ? labels.running : '상태 확인 중';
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
