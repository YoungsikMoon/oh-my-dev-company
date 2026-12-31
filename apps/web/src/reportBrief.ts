import { t as tr } from './i18n.ts';
import type { Delivery, FlowEvent } from '../../../packages/contracts/index.ts';
import { reportOutline } from './chatFileLinks.ts';
import { isCurrent, matchesDelivery, matchesRound, type WorkScope } from './resultData.ts';

type Changes = {
  review?: Delivery;
  parsed?: { files: { path: string; movedFrom?: string }[]; added: number; removed: number } | null;
};

// Use the reviewed snapshot, or the last integration run in an older history.
// A passing headline cannot overwrite an independently recorded failure.
export function reportFacts(scope: WorkScope, delivery: Changes = {}) {
  const { run, report } = scope;
  const events = run.events.filter((e) => e.seq <= run.seq);
  const closed = events.findLast((e) => e.kind === 'round.closed' && e.report)?.report;
  const brief = closed && (!closed.id || closed.id === report?.id) ? closed.brief : undefined;
  const review =
    delivery.review && matchesDelivery(scope, delivery.review) ? delivery.review : undefined;
  const last = events.findLast(
    (e) => e.activity?.node === 'I' && e.activity.names.length,
  )?.activity;
  const checks = review?.checkStatuses?.length
    ? review.checks.map(
        (text, i) => ({ text, status: review.checkStatuses?.[i] ?? 'unverified' }) as const,
      )
    : brief?.checks.length
      ? brief.checks
      : (last?.names ?? []).map(
          (text, i) => ({ text, status: last?.checkStatuses?.[i] ?? 'unverified' }) as const,
        );
  return {
    brief,
    checks,
    failed:
      checks.some((c) => c.status === 'failed') ||
      !!brief?.checks.some((c) => c.status === 'failed'),
    partial: checks.some((c) => c.status === 'unverified'),
  };
}

// Only use prose for the description. The model cannot set the state of a
// check, change the file count or claim approval by writing it in the report.
function leadSentence(text: string) {
  const lines = text.split(/\r?\n/, 12);
  for (const raw of lines) {
    if (/^\s*(?:\x60{3}|~{3}|### (검증 범위|실행 기록))/.test(raw)) break;
    const line = raw
      .replace(/^(?:[-•] |\d+\. )/, '')
      .replaceAll('**', '')
      .trim();
    if (!line || /^([#\x60~[]|목표 · |담당 · |변경 파일 · )/.test(line)) continue;
    const sentence = line.split(/(?<=[.!?。])\s+/u, 1)[0];
    if (
      /[\\/<>|{}=\x60]|[\w.-]+\.\w{1,12}\b|\b[\da-f]{8,}\b|\d+턴|토큰|사용량|실행 기록/iu.test(
        sentence,
      )
    )
      continue;
    const chars = [...sentence];
    return chars.length > 105 ? chars.slice(0, 104).join('') + '…' : sentence;
  }
}

function lastReview(events: FlowEvent[]) {
  const starts = new Map(
    events.flatMap((e) => (e.attempt ? [[e.attempt.id, e.attempt] as const] : [])),
  );
  const event = events.findLast(
    (e) => e.kind === 'attempt.finished' && e.finish && starts.get(e.finish)?.role === 'qa',
  );
  if (!event?.finish) return;
  const node = starts.get(event.finish)!.node;
  return { status: event.changes?.[node], tree: event.verifiedTree };
}

export function briefReport(scope: WorkScope, delivery: Changes = {}) {
  const { run, post, report } = scope;
  if (!report || report.external || run.settings?.external || !matchesRound(scope)) return;
  const events = run.events.filter((e) => e.seq <= run.seq);
  const closed = events.findLast((e) => e.kind === 'round.closed' && e.report);
  if (
    !closed ||
    closed.status !== run.status ||
    !['succeeded', 'failed', 'cancelled'].includes(run.status)
  )
    return;
  const current = isCurrent(scope);
  const live = !!(report.actual ?? run.settings?.live);
  const dev = live && report.mode === 'development';
  const passed = run.status === 'succeeded';
  const qa = lastReview(events);
  const verified =
    passed && qa?.status === 'passed' && (!dev || (!!closed.tree && closed.tree === qa.tree));
  const github = dev && current ? post.githubState : undefined;
  const remoteIssue = github && ['failed', 'cancelled', 'unknown', 'incomplete'].includes(github);
  const approval = github === 'waiting';
  const remotePending = github && github !== 'succeeded' && !remoteIssue && !approval;
  const valid =
    dev && passed && delivery.review && matchesDelivery(scope, delivery.review)
      ? delivery.review
      : undefined;
  const applied = dev && !!(report.appliedAt || valid?.applied);
  const pending = dev && current && passed && !applied && post.approvalPending;
  const latest = post.addenda
    ?.filter((a) => a.runId === run.id && a.reportId === report.id)
    .sort((a, b) => b.version - a.version)[0];
  const goals = closed.report?.goalReview?.checks;
  const open = goals?.find((c) => c.verdict !== 'verified');

  let conclusion = dev
    ? applied
      ? tr('workflow.appliedToSource')
      : tr('workflow.isolatedReviewFinished')
    : tr('workflow.readOnlyReviewFinished');
  if (!passed)
    conclusion =
      run.status === 'cancelled' ? tr('workflow.runStopped') : tr('workflow.runIncomplete');
  else if (remoteIssue) conclusion = tr('workflow.checkRemoteResultsAfterLocalWork');
  else if (approval) conclusion = tr('workflow.githubPushNeedsOwnerApproval');
  else if (remotePending) conclusion = tr('workflow.remoteDeliveryAndChecksInProgress');
  else if (current && post.completedAt) conclusion = tr('workflow.ownerCompletedTheTask');
  if (!live)
    conclusion = passed ? tr('workflow.simulationFinished') : tr('workflow.simulationIncomplete');

  // Older reports start with the director's assignment. Show findings instead,
  // only when we can match that assignment against the recorded evidence.
  const members = run.settings?.members;
  const main =
    latest?.body ??
    reportOutline(report.body, run.title, members?.find((m) => m.role === 'qa')?.name, {
      lead: report.leadName || members?.find((m) => m.role === 'lead')?.name,
      plan: run.evidence.L2 || run.evidence.L,
      review: run.evidence.Q2 || run.evidence.Q,
    }).main;
  const demoIntro = '”에 대한 모의 실행입니다. ';
  const description = leadSentence(
    !live && !latest && main.startsWith('[합성 보고]') && main.includes(demoIntro)
      ? main.slice(main.lastIndexOf(demoIntro) + demoIntro.length)
      : !live && !latest && main.startsWith('[Simulated report] ') && main.includes('\n')
        ? main.slice(main.indexOf('\n') + 1)
        : main,
  );
  const changes = latest
    ? tr('workflow.addendumV') +
      latest.version +
      ' · ' +
      (description ?? tr('workflow.seeTheAddendumConfirmedByTheOwner'))
    : (description ?? tr('workflow.expandTheOriginalReportAndEvidence'));

  let checks = verified
    ? tr('workflow.independentQaPassed')
    : qa?.status === 'changes_requested'
      ? tr('workflow.independentQaRequestedChanges')
      : tr('workflow.independentQaUnknown');
  if (goals?.length)
    checks +=
      tr('workflow.goal4') +
      goals.filter((c) => c.verdict === 'verified').length +
      '/' +
      goals.length +
      tr('workflow.checked');
  if (github === 'succeeded') checks += tr('workflow.remoteChecksPassed');
  if (!live) checks = tr('workflow.noRealChecksWereRun');

  const diff = valid && delivery.parsed;
  const paths = closed.changedFiles;
  let files = !live
    ? tr('workflow.noChangesNotApplied')
    : !dev
      ? tr('workflow.readOnlyNoChanges')
      : tr('workflow.noConfirmedChanges');
  if (dev && passed) {
    const endpoints =
      diff && diff.files.flatMap((f) => (f.movedFrom ? [f.movedFrom, f.path] : [f.path]));
    const match =
      diff &&
      endpoints &&
      (!paths ||
        (paths.length === endpoints.length && endpoints.every((path) => paths.includes(path))));
    files = match
      ? diff.files.length +
        tr('workflow.added') +
        diff.added +
        tr('workflow.linesRemoved') +
        diff.removed +
        tr('chat.lines')
      : paths?.length
        ? paths.length + tr('workflow.lineCountUnknown')
        : tr('workflow.changeSizeUnknown');
  }

  let risk = !live
    ? tr('workflow.verifyRealResultsSeparately')
    : !dev
      ? tr('workflow.staticReviewCannotConfirmExecutionOrDelivery')
      : tr('workflow.behaviorOutsideRecordedChecksAndDeploymentRemainUnverified');
  if (open) risk = leadSentence(open.reason) ?? tr('workflow.someCriteriaAreUnmetOrUnverified');
  if (!passed) risk = tr('workflow.reviewIncompleteStepsAndTheReasonForStopping');
  if (remoteIssue)
    risk =
      github === 'unknown'
        ? tr('workflow.githubDeliveryIsUncertainAvoidDuplicatePushes')
        : tr('workflow.githubDeliveryOrCiIsIncomplete');
  else if (approval) risk = tr('workflow.remoteDeliveryAndChecksForPendingTargetsAre');
  else if (remotePending) risk = tr('workflow.remoteResultPending');
  if (latest) risk += tr('workflow.aiGeneratedAdditionsNeedSeparateVerification');
  let decision = tr('workflow.reviewTheReportThenCompleteOrRequestChanges');
  if (!current) decision = tr('workflow.pastReportDecideOnTheLatestRun');
  else if (remoteIssue)
    decision = tr('workflow.compareGithubHistoryWithActualChangesBeforeRetrying');
  else if (approval) decision = tr('workflow.reviewGithubDestinationsAndScopeBeforeApproving');
  else if (remotePending) decision = tr('workflow.waitForRemoteResults');
  else if (!passed || open) decision = tr('workflow.decideWhetherToReviseRemainingWork');
  else if (post.completedAt) decision = tr('workflow.noFurtherDecisions');
  else if (pending) decision = tr('workflow.decideWhetherToApplyChangesStartingANew');
  else if (dev && !applied) decision = tr('workflow.checkLocalChangesFirst');
  const facts = reportFacts(scope, delivery);
  if (live && facts.failed) {
    return {
      conclusion: tr('tasks.failedChecks'),
      changes: tr('workflow.expandTheOriginalReportAndEvidence'),
      checks: tr('delivery.failed'),
      files,
      risk: tr('workflow.reviewIncompleteStepsAndTheReasonForStopping'),
      decision: tr('workflow.decideWhetherToReviseRemainingWork'),
    };
  }
  return { conclusion, changes, checks, files, risk, decision };
}
