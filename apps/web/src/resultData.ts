import { t as tr } from './i18n.ts';
import type {
  Comment,
  Delivery,
  PostDetail,
  Project,
  Run,
} from '../../../packages/contracts/index.ts';
import type { Execution } from './execution.ts';
import { projectFlow } from './graphLayout.ts';
import { executionMetrics } from './runMetrics.ts';

export type WorkScope = {
  post: PostDetail;
  project?: Project;
  report?: Comment;
  run: Run;
  execution: Execution;
};

export function matchesRound({ run, post, project, report }: WorkScope) {
  const reportId = run.events.find((event) => event.seq <= run.seq && event.report)?.report?.id;
  return (
    run.postId === post.id &&
    run.projectId === post.projectId &&
    (!project || project.id === post.projectId) &&
    (!report ||
      (report.kind === 'report' &&
        (!reportId || report.id === reportId) &&
        report.postId === post.id &&
        report.runId === run.id &&
        report.round === run.round &&
        (!run.mode || run.mode === report.mode)))
  );
}

export function deliveryReason(scope: WorkScope) {
  const { run, report, execution, project } = scope;
  if (!matchesRound(scope)) return tr('delivery.selectedTaskAndRunDontMatch');
  if (report?.external || run.settings?.external) return tr('tasks.externalNotRun');
  if (!(report?.actual ?? run.settings?.live))
    return tr('delivery.simulationsNeverChangeFilesOrApplyChanges');
  if ((run.mode ?? report?.mode) !== 'development')
    return tr('delivery.readOnlyAnalysisProducesNoChangesOrCommits');
  if (run.status === 'cancelled') return tr('delivery.cannotApplyChangesFromAStoppedRun');
  if (run.status === 'failed') return tr('delivery.incompleteDevelopmentResultsCannotBeApplied');
  if (!report || run.status !== 'succeeded')
    return tr('delivery.changesAppearAfterDevelopmentReviewAndTheFinal');
  if (!project?.folder || project.archived)
    return tr('delivery.checkTheLinkedProjectFolderAndArchiveStatus');
  if (execution !== 'codex') return tr('delivery.openTheCodexConnectedDashboardToSeeActual');
  return '';
}

export function matchesDelivery({ run, report, post }: WorkScope, delivery: Delivery) {
  const closing = run.events.find((e) => e.seq <= run.seq && e.report);
  const commit = closing?.report?.commit ?? closing?.commit;
  return (
    delivery.projectId === post.projectId &&
    delivery.postId === post.id &&
    delivery.runId === run.id &&
    delivery.reportId === report?.id &&
    (!closing?.report?.id || closing.report.id === report?.id) &&
    (!commit || commit === delivery.commit) &&
    (!closing?.tree || closing.tree === delivery.tree)
  );
}

export function isCurrent(scope: WorkScope) {
  const { post, run, report } = scope;
  return (
    !!report &&
    matchesRound(scope) &&
    run.id === post.runId &&
    run.round === post.round &&
    run.status === post.status &&
    ['succeeded', 'failed', 'cancelled'].includes(run.status)
  );
}

export function canApprove(scope: WorkScope, review: Delivery | undefined) {
  return (
    !!review &&
    isCurrent(scope) &&
    !['applying', 'pushing', 'checking', 'unknown'].includes(scope.post.githubState ?? '') &&
    scope.post.approvalPending &&
    !scope.report?.appliedAt &&
    !deliveryReason(scope) &&
    matchesDelivery(scope, review) &&
    review.applied === false &&
    /^[a-f0-9]{64}$/.test(review.approvalScope) &&
    !!review.diff.trim() &&
    !!review.branch &&
    [review.base, review.commit, review.tree].every((hash) => /^[a-f0-9]{40}$/.test(hash))
  );
}

export function canComplete(scope: WorkScope, review: Delivery | undefined) {
  if (!isCurrent(scope) || scope.run.status !== 'succeeded') return false;
  if (scope.post.githubState && scope.post.githubState !== 'succeeded') return false;
  if (scope.report?.actual && scope.report.mode === 'development') {
    if (scope.report.appliedAt && !scope.post.approvalPending) return true;
    return !!review && !deliveryReason(scope) && matchesDelivery(scope, review) && review.applied;
  }
  return true;
}

export function runUsage(run: Run) {
  return executionMetrics(run.events.filter((event) => event.seq <= run.seq)).usage;
}

export function resultData(run: Run) {
  const view = projectFlow(run, run.seq);
  const events = run.events.filter((e) => e.seq <= run.seq);
  const metrics = executionMetrics(events);
  const started = new Set(events.flatMap((e) => (e.attempt ? [e.attempt.node] : [])));
  const people = new Map<string, { name: string; role: string; position: string }>();
  const documents = [];
  const seen = new Set<string>();
  for (const task of view.nodes) {
    if (task.id === 'F' || task.id === 'S') continue;
    const { member, role } = task;
    if (started.has(task.id) && member)
      people.set(member.id, { name: member.name, role, position: member.position });
    for (const id of task.evidence) {
      if (seen.has(id) || !Object.hasOwn(run.evidence, id)) continue;
      const text = run.evidence[id];
      if (!text?.trim()) continue;
      seen.add(id);
      documents.push({ id, task, text });
    }
  }
  // An initial failed integration check can be superseded by a later repair.
  // Leave the earlier evidence on its node, but summarize only the latest checks.
  const goalChecks = events.findLast((e) => e.goalStep?.checks?.length)?.goalStep?.checks;
  const inspection =
    !goalChecks && view.nodes.some((n) => n.id === 'I' && n.role === 'system')
      ? events.findLast((e) => e.activity?.node === 'I' && e.activity.names.length)?.activity
      : undefined;
  const checks = goalChecks ?? inspection?.names;
  return {
    people: [...people.values()],
    documents,
    issues: view.nodes.filter(
      (task) =>
        task.id !== 'F' && task.id !== 'S' && ['changes_requested', 'failed'].includes(task.state),
    ),
    checks,
    checkStatuses: inspection?.checkStatuses,
    usage: metrics.usage,
    metrics: {
      ...metrics,
      rows: metrics.rows.map((row) => {
        const task = view.nodes.find((item) => item.id === row.node);
        return { ...row, name: task?.member?.name, title: task?.title ?? tr('delivery.taskStep') };
      }),
    },
    report: view.report,
  };
}

export type ResultData = ReturnType<typeof resultData>;
