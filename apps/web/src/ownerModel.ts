import type {
  OwnerProject,
  OwnerReason,
  OwnerTask,
  OwnerSection,
} from '../../../packages/contracts/owner.ts';
import type { TaskTab } from './inboxModel.ts';

export const ownerLabels: Record<OwnerSection, string> = {
  overview: '진행·확인',
  decisions: '판단 필요',
  progress: '진행 중',
  completed: '업무 완료',
  projects: '프로젝트',
};
// The overview excludes completed work and ordinary stopped runs. Never route
// a project that has only history to the empty queue.
export function ownerProjectTarget(row: OwnerProject) {
  const project = row.id;
  if (row.decisions || row.progress) return { owner: 'overview' as const, project };
  if (row.completed && row.total === row.completed) return { owner: 'completed' as const, project };
  return { project };
}

const decision = (
  tab: TaskTab,
  status: string,
  next: string,
  tone: 'warning' | 'danger' | 'success' | 'accent' = 'warning',
) => ({ tab, status, next, tone });
export const ownerActions: Record<OwnerReason, ReturnType<typeof decision>> = {
  reconcile: decision(
    'flow',
    '실행 결과 미확인',
    '마지막 기록을 대조하고 계속할지 결정하세요.',
    'danger',
  ),
  remoteUnknown: decision(
    'changes',
    '원격 반영 미확인',
    '다시 푸시하기 전에 원격 커밋을 대조하세요.',
    'danger',
  ),
  ciCancelled: decision('changes', 'GitHub·CI 중단', '중단 시점과 이미 반영된 커밋을 확인하세요.'),
  slowPush: decision(
    'changes',
    '반영 지연',
    '반영을 시작한 지 30분이 넘었습니다. 대상별 상태를 확인하세요.',
  ),
  ciFailure: decision(
    'changes',
    'GitHub·CI 실패',
    '실패한 단계와 검사를 확인하고 보완 여부를 결정하세요.',
    'danger',
  ),
  repairStopped: decision('flow', '자동 보완 중단', '미충족 기준과 남은 실행 한도를 확인하세요.'),
  stalled: decision('flow', '30분 이상 기록 없음', '실행이 계속되는지 마지막 활동을 확인하세요.'),
  slowCi: decision(
    'changes',
    'CI 확인 지연',
    '반영을 시작한 지 30분이 넘었습니다. 실행 상태를 확인하세요.',
  ),
  approve: decision(
    'changes',
    '원본 반영 대기',
    '변경 파일과 검증 결과를 읽고 반영 여부를 결정하세요.',
  ),
  push: decision('changes', 'GitHub 승인 대기', '원격 저장소·브랜치·커밋을 확인하세요.'),
  review: decision('report', '최종 보고 검토', '보고를 읽고 업무 완료 또는 보완을 결정하세요.'),
  queued: decision('flow', '실행 대기', '대기 순서와 시작 상태를 확인하세요.', 'accent'),
  active: decision('flow', '진행 중', '직원별 진행 상황과 남은 단계를 확인하세요.', 'accent'),
  pushing: decision('changes', '변경 반영 중', '커밋과 대상별 반영 상태를 확인하세요.', 'accent'),
  ci: decision('changes', 'CI 확인 중', '원격 검사의 진행 상황을 확인하세요.', 'accent'),
  complete: decision(
    'report',
    '업무 완료',
    '대표가 완료한 업무의 최종 보고를 확인하세요.',
    'success',
  ),
};
export function usageLabel(row: Pick<OwnerTask, 'actual' | 'calls' | 'tokens' | 'known'>) {
  if (!row.actual) return '모의 실행';
  if (row.tokens === null || !row.known) return '토큰 미확인';
  return (
    row.tokens.toLocaleString('ko-KR') + ' 토큰' + (row.known < row.calls ? ' · 일부 집계' : '')
  );
}
