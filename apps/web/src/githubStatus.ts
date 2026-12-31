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

// A matching remote commit and passing checks are separate observations.
// Count only the journal's final target verdicts, never job names or prose.
export function githubStatus(run: Pick<GitHubRun, 'results' | 'status' | 'stages'>) {
  const total = run.results.length;
  const passed = run.results.filter((r) => r.status === 'succeeded').length;
  const verdict =
    run.status === 'unknown'
      ? tr('workflow.githubDeliveryIsUncertainAvoidDuplicatePushes')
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
  return total ? verdict + ' · ' + tr('delivery.remoteChecksCount', { passed, total }) : verdict;
}
