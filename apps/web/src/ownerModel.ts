import { t as tr, locale } from './i18n.ts';
import type {
  OwnerProject,
  OwnerReason,
  OwnerTask,
  OwnerSection,
} from '../../../packages/contracts/owner.ts';
import type { TaskTab } from './inboxModel.ts';

export const ownerLabels: Record<OwnerSection, string> = {
  get overview() {
    return tr('desk.activePending');
  },
  get decisions() {
    return tr('desk.needsADecision');
  },
  get progress() {
    return tr('projects.inProgress2');
  },
  get completed() {
    return tr('chat.completed');
  },
  get projects() {
    return tr('projects.project');
  },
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
  get reconcile() {
    return decision(
      'flow',
      tr('desk.runResultUnknown'),
      tr('desk.checkTheLastRecordBeforeContinuing'),
      'danger',
    );
  },
  get remoteUnknown() {
    return decision(
      'changes',
      tr('desk.remoteStatusUnknown'),
      tr('desk.compareRemoteCommitsBeforePushingAgain'),
      'danger',
    );
  },
  get ciCancelled() {
    return decision(
      'changes',
      tr('desk.githubOrCiStopped'),
      tr('desk.checkWhereDeliveryStoppedAndWhichCommitsWere'),
    );
  },
  get slowPush() {
    return decision(
      'changes',
      tr('desk.deliveryDelayed'),
      tr('desk.deliveryStartedOver30MinutesAgoCheckEach'),
    );
  },
  get ciFailure() {
    return decision(
      'changes',
      tr('desk.githubOrCiFailed'),
      tr('desk.reviewFailedStepsAndChecksBeforeRequestingRevisions'),
      'danger',
    );
  },
  get repairStopped() {
    return decision(
      'flow',
      tr('desk.automaticRevisionStopped'),
      tr('desk.checkUnmetCriteriaAndRemainingRuns'),
    );
  },
  get stalled() {
    return decision(
      'flow',
      tr('desk.noActivityFor30Min'),
      tr('desk.checkTheLatestEventToSeeIfWork'),
    );
  },
  get slowCi() {
    return decision(
      'changes',
      tr('desk.ciDelayed'),
      tr('desk.deliveryStartedOver30MinutesAgoCheckRun'),
    );
  },
  get approve() {
    return decision(
      'changes',
      tr('desk.localApprovalPending'),
      tr('desk.checkChangedFilesAndVerificationResultsBeforeApproving'),
    );
  },
  get push() {
    return decision(
      'changes',
      tr('desk.awaitingGithubApproval'),
      tr('desk.checkTheRepositoryBranchAndCommit'),
    );
  },
  get review() {
    return decision(
      'report',
      tr('desk.reviewFinalReport'),
      tr('desk.reviewTheReportThenCompleteOrRequestChanges2'),
    );
  },
  get queued() {
    return decision(
      'flow',
      tr('workflow.queued'),
      tr('desk.checkTheQueueAndStartStatus'),
      'accent',
    );
  },
  get active() {
    return decision(
      'flow',
      tr('projects.inProgress2'),
      tr('desk.reviewTeamProgressAndRemainingSteps'),
      'accent',
    );
  },
  get pushing() {
    return decision(
      'changes',
      tr('desk.applyingChanges'),
      tr('desk.checkTheCommitAndEachDestination'),
      'accent',
    );
  },
  get ci() {
    return decision(
      'changes',
      tr('desk.checkingCi'),
      tr('desk.checkRemoteChecksInProgress'),
      'accent',
    );
  },
  get complete() {
    return decision(
      'report',
      tr('chat.completed'),
      tr('desk.viewTheFinalReportForTheCompletedTask'),
      'success',
    );
  },
};
export function usageLabel(
  row: Pick<OwnerTask, 'external' | 'actual' | 'calls' | 'tokens' | 'known'>,
) {
  if (row.external) return tr('tasks.externalWork');
  if (!row.actual) return tr('workflow.simulation');
  if (row.tokens === null || !row.known) return tr('desk.tokensUnknown');
  return (
    row.tokens.toLocaleString(locale()) +
    tr('workflow.tokens') +
    (row.known < row.calls ? tr('desk.partial') : '')
  );
}
