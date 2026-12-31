import { t as tr } from './i18n.ts';
import type { GitHubRun } from './GitHubRun';

// Never synthesize a link. The desktop route still checks the recorded URL
// and run ID before opening it.
export function recordedCommitUrl(
  { target, commitUrl }: { target: { repo: string }; commitUrl?: string },
  commit?: string,
) {
  if (
    !commit ||
    !/^[0-9a-f]{40}$/i.test(commit) ||
    !/^[a-z0-9_-]+\/(?!\.{1,2}$)[a-z0-9_.-]+$/i.test(target.repo) ||
    commitUrl !== 'https://github.com/' + target.repo + '/commit/' + commit
  )
    return;
  return commitUrl;
}

export function githubIssue(issue?: string) {
  switch (issue) {
    case 'prFailed':
      return tr('delivery.prFailed');
    case 'prReview':
      return tr('delivery.prReview');
    case 'prApproval':
      return tr('delivery.prApproval');
    case 'prMissing':
      return tr('delivery.prMissing');
    case 'prClosed':
      return tr('delivery.prClosed');
    case 'remoteChanged':
      return tr('delivery.remoteChanged');
    case 'unavailable':
      return tr('delivery.ciUnknown');
    case 'permission':
      return tr('delivery.ciAccess');
    case 'rateLimit':
      return tr('delivery.ciRateLimit');
    case 'timeout':
      return tr('delivery.ciTimeout');
    case 'requiredChecks':
      return tr('delivery.ciRequiredChecks');
    case 'ciStopped':
      return tr('delivery.ciStopped');
    case 'test':
      return tr('delivery.ciTest');
    case 'build':
      return tr('delivery.ciBuild');
    case 'infrastructure':
      return tr('delivery.ciInfra');
    case 'approval':
      return tr('delivery.ciReviewNext');
    case 'pushUnknown':
      return tr('workflow.githubDeliveryIsUncertainAvoidDuplicatePushes');
    case 'notPushed':
      return tr('delivery.ciNotPushed');
  }
}

// A matching remote commit and passing checks are separate observations.
// Count only the journal's final target verdicts, never job names or prose.
export function githubStatus(run: Pick<GitHubRun, 'results' | 'status' | 'stages'>) {
  const total = run.results.length;
  const passed = run.results.filter((r) => r.status === 'succeeded').length;
  const verdict =
    run.status === 'unknown'
      ? tr('workflow.githubDeliveryIsUncertainAvoidDuplicatePushes')
      : run.status === 'incomplete' || run.results.some((r) => r.status === 'incomplete')
        ? tr('delivery.remoteIncomplete')
        : run.status === 'cancelled'
          ? tr('delivery.remoteStopped')
          : run.status === 'failed' || run.results.some((r) => r.status === 'failed')
            ? tr('delivery.remoteFailed')
            : run.status === 'succeeded' && total && passed === total
              ? tr('delivery.remotePassed')
              : run.status === 'waiting'
                ? tr('workflow.githubPushNeedsOwnerApproval')
                : run.status === 'running' && run.stages.at(-1)?.kind === 'ci'
                  ? tr('workflow.checkingRemote')
                  : run.status === 'running'
                    ? tr('workflow.remoteDeliveryAndChecksInProgress')
                    : tr('workflow.remoteResultPending');
  const partial = passed > 0 && passed < total && !['running', 'waiting'].includes(run.status);
  return total
    ? (partial ? tr('delivery.partialSuccess') + ' · ' : '') +
        verdict +
        ' · ' +
        tr('delivery.remoteChecksCount', { passed, total })
    : verdict;
}
