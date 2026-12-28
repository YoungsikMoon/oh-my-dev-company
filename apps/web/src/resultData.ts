import type {
  Comment,
  Delivery,
  PostDetail,
  Project,
  Run,
} from '../../../packages/contracts/index.ts';
import type { Execution } from './execution.ts';
import { projectFlow } from './graphLayout.ts';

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
  if (!matchesRound(scope)) return '선택한 업무와 회차가 일치하지 않습니다.';
  if (!(report?.actual ?? run.settings?.live))
    return '모의 실행에서는 실제 파일을 변경하거나 원본에 반영하지 않습니다.';
  if ((run.mode ?? report?.mode) !== 'development')
    return '읽기 전용 분석에서는 변경 파일과 반영할 커밋을 만들지 않습니다.';
  if (run.status === 'cancelled') return '중단된 회차의 작업본은 반영할 수 없습니다.';
  if (run.status === 'failed') return '완료되지 않은 개발 결과는 반영할 수 없습니다.';
  if (!report || run.status !== 'succeeded')
    return '개발과 검토를 마치고 최종 보고가 도착하면 변경을 확인할 수 있습니다.';
  if (!project?.folder || project.archived) return '연결된 프로젝트 폴더와 보관 상태를 확인하세요.';
  if (execution !== 'codex') return '실제 개발 결과는 Codex가 연결된 대표실에서 확인하세요.';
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

// A cumulative token update is a replacement, never an increment. A missing
// count stays unknown even when we know how many other attempts completed.
export function runUsage(run: Run) {
  const attempts = new Map<string, number | undefined>();
  const active = new Map<string, string>();
  let first: string | undefined;
  let closed: string | undefined;
  for (const event of run.events) {
    if (event.seq > run.seq) continue;
    if (event.attempt) {
      first ??= event.createdAt;
      attempts.set(event.attempt.id, undefined);
      active.set(event.attempt.node, event.attempt.id);
    }
    if (event.kind === 'round.closed') closed = event.createdAt;
    const sample = event.execution ?? event.activity;
    const id = sample && active.get(sample.node);
    const tokens = sample?.tokens;
    if (
      id &&
      (!event.finish || event.finish === id) &&
      tokens !== undefined &&
      Number.isSafeInteger(tokens) &&
      tokens >= 0
    ) {
      attempts.set(id, tokens);
    }
    if (event.finish) {
      for (const [node, key] of active) if (key === event.finish) active.delete(node);
    }
  }
  // Wall time excludes queue time and does not double-count parallel staff.
  const elapsed = first && closed ? Date.parse(closed) - Date.parse(first) : NaN;
  const known = [...attempts.values()].filter((value) => value !== undefined);
  return {
    elapsed: elapsed >= 0 ? elapsed : undefined,
    attempts: attempts.size,
    known: known.length,
    tokens: known.length ? known.reduce((sum, value) => sum + value, 0) : undefined,
  };
}

export function resultData(run: Run) {
  const view = projectFlow(run, run.seq);
  const events = run.events.filter((e) => e.seq <= run.seq);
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
  const checks =
    events.findLast((e) => e.goalStep?.checks?.length)?.goalStep?.checks ??
    (view.nodes.some((n) => n.id === 'I' && n.role === 'system')
      ? events.findLast((e) => e.activity?.node === 'I' && e.activity.names.length)?.activity?.names
      : undefined);
  return {
    people: [...people.values()],
    documents,
    issues: view.nodes.filter(
      (task) =>
        task.id !== 'F' && task.id !== 'S' && ['changes_requested', 'failed'].includes(task.state),
    ),
    checks,
    usage: runUsage(run),
    report: view.report,
  };
}

export type ResultData = ReturnType<typeof resultData>;
