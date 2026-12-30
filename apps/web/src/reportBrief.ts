import type { Delivery, FlowEvent } from '../../../packages/contracts/index.ts';
import { reportOutline } from './chatFileLinks.ts';
import { isCurrent, matchesDelivery, matchesRound, type WorkScope } from './resultData.ts';

type Changes = {
  review?: Delivery;
  parsed?: { files: { path: string }[]; added: number; removed: number } | null;
};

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
  if (!report || !matchesRound(scope)) return;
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
  const remoteIssue = github && ['failed', 'cancelled', 'unknown'].includes(github);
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
      ? '원본에 변경을 반영했습니다.'
      : '격리 작업본의 검토가 끝났습니다.'
    : '읽기 전용 검토가 끝났습니다.';
  if (!passed)
    conclusion =
      run.status === 'cancelled' ? '이번 회차를 중단했습니다.' : '이번 회차를 완료하지 못했습니다.';
  else if (remoteIssue) conclusion = '로컬 작업 이후 원격 결과를 확인해야 합니다.';
  else if (approval) conclusion = 'GitHub 반영에 대표 승인이 필요합니다.';
  else if (remotePending) conclusion = '원격 반영과 검사가 진행 중입니다.';
  else if (current && post.completedAt) conclusion = '대표가 업무를 완료했습니다.';
  if (!live) conclusion = passed ? '모의 실행을 마쳤습니다.' : '모의 실행을 완료하지 못했습니다.';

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
      : main,
  );
  const changes = latest
    ? '보완 v' + latest.version + ' · ' + (description ?? '대표가 확인한 보완 내용을 참고하세요.')
    : (description ?? '본문과 근거를 펼쳐 확인하세요.');

  let checks = verified
    ? '독립 QA 통과'
    : qa?.status === 'changes_requested'
      ? '독립 QA 보완 요청'
      : '독립 QA 결과 미확인';
  if (goals?.length)
    checks +=
      ' · 목표 ' +
      goals.filter((c) => c.verdict === 'verified').length +
      '/' +
      goals.length +
      '개 확인';
  if (github === 'succeeded') checks += ' · 원격 검사 성공';
  if (!live) checks = '실제 검사는 실행하지 않았습니다.';

  const diff = valid && delivery.parsed;
  const paths = closed.changedFiles;
  let files = !live
    ? '변경 없음 · 원본 미반영'
    : !dev
      ? '읽기 전용 · 변경 없음'
      : '확정된 변경 내역 없음';
  if (dev && passed) {
    const match =
      diff &&
      (!paths ||
        (paths.length === diff.files.length && diff.files.every((f) => paths.includes(f.path))));
    files = match
      ? diff.files.length + '개 · 추가 ' + diff.added + '줄 · 삭제 ' + diff.removed + '줄'
      : paths?.length
        ? paths.length + '개 · 줄 수 미확인'
        : '변경 규모 미확인';
  }

  let risk = !live
    ? '실제 결과는 별도 확인이 필요합니다.'
    : !dev
      ? '정적 검토만으로는 실행 결과와 실제 반영 여부를 확인할 수 없습니다.'
      : '기록된 검사 범위 밖의 동작과 배포 여부는 미확인입니다.';
  if (open) risk = leadSentence(open.reason) ?? '미확인 또는 미달인 목표 기준이 있습니다.';
  if (!passed) risk = '완료하지 못한 단계와 종료 사유를 확인하세요.';
  if (remoteIssue)
    risk =
      github === 'unknown'
        ? 'GitHub 반영 여부가 불명확합니다. 중복 실행에 주의하세요.'
        : 'GitHub 반영 또는 CI가 완료되지 않았습니다.';
  else if (approval) risk = '승인 대기 중인 대상의 원격 반영과 검사는 아직 확인되지 않았습니다.';
  else if (remotePending) risk = '원격 결과가 아직 확정되지 않았습니다.';
  if (latest) risk += ' 보완 내용은 AI 분석이며 별도 검증이 필요합니다.';
  let decision = '보고를 검토한 뒤 업무 완료 또는 보완을 선택하세요.';
  if (!current) decision = '이전 보고입니다. 최신 회차에서 판단하세요.';
  else if (remoteIssue) decision = '재시도 전에 GitHub 기록과 실제 반영 상태를 대조하세요.';
  else if (approval) decision = 'GitHub 대상과 승인 범위를 검토하고 반영 여부를 결정하세요.';
  else if (remotePending) decision = '원격 결과를 기다리세요.';
  else if (!passed || open) decision = '남은 작업의 보완 여부를 결정하세요.';
  else if (post.completedAt) decision = '추가로 결정할 사항이 없습니다.';
  else if (pending)
    decision = '원본 반영 여부를 결정하세요. 새 회차를 시작하면 이 변경은 승인할 수 없습니다.';
  else if (dev && !applied) decision = '원본 반영 상태를 먼저 확인하세요.';
  return { conclusion, changes, checks, files, risk, decision };
}
