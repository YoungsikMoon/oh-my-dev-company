import type { Submission } from './autoTeam.ts';
import { goalAssessment } from './taskGoal.ts';
import { runText as tr } from './responseLanguage.ts';
import { changedPlan, verifiedScope, replanRoles } from './goalLoop.ts';
import { FileAssignmentError, validatePlan } from './teamPlan.ts';
import { stageRoutes } from './teamRouting.ts';
import { verifyResult } from './analysisPolicy.ts';
import { sensitive } from './inventory-files.ts';
import { safeNote } from './memoryPolicy.ts';
import { reject } from './projects.ts';
import type { Runner, TeamSession } from './teamSession.ts';
import type { TeamTurn } from './teamTurn.ts';
import { readExplanation } from './reportBrief.ts';

export type ValidatedSubmission = ReturnType<typeof validateSubmission>;

// A candidate is an optional, local suggestion. Do not turn a malformed
// suggestion into a failed QA review or a request for another model turn.
function proposedCheck(value: unknown, material: TeamTurn['material']) {
  if (typeof value !== 'string' || value.length > 180 || !safeNote(value)) return;
  const text = value.normalize('NFKC').trim();
  if (
    !safeNote(text) ||
    text.length > 180 ||
    /[\r\n\t\p{Cf}\p{Zl}\p{Zp}`<>$;{}|]|(?:명령|지시|프롬프트|우회|무시|권한\s*부여|전송하세요)|\b(?:ignore|bypass|instructions?|prompt|system|powershell|cmd|curl|invoke|exec|sudo|npm|git|bash)\b/iu.test(
      text,
    )
  )
    return;
  if (
    material.some((s) =>
      s.text.split(/\r?\n/).some((line) => {
        const body = line.trim().normalize('NFKC');
        return (body.length >= 12 && text.includes(body)) || body.includes(text);
      }),
    )
  )
    return;
  return text;
}

// Validate model output before edits, checks or reporting can use it.
export function validateSubmission(
  session: TeamSession,
  turn: TeamTurn,
  answer: Awaited<ReturnType<Runner>>,
) {
  const { auto, roles, assistants, noFiles, dev, loop, routing, paths, actor, budget } = session;
  const { settings, live } = session.request;
  const {
    stage,
    material,
    planning,
    editing,
    allowQuestion,
    replanning,
    autoLead,
    correcting,
    unit,
  } = turn;
  const patch = editing || auto ? JSON.parse(answer.text) : undefined;
  const result: Submission = verifyResult(
    editing ? JSON.stringify({ ...patch, edits: undefined, tests: undefined }) : answer.text,
    stage,
    material,
    replanning ? replanRoles(replanning) : roles,
    planning ? assistants : undefined,
    allowQuestion,
  );
  if (stage === 'qa' && turn.node !== 'A0' && settings.goal && result.status !== 'blocked') {
    const assessment = goalAssessment(answer.text, settings.goal, noFiles ? [] : result.references);
    if (settings.goal.criteria) verifiedScope(assessment, settings.goal.criteria, dev);
    result.goalReview = assessment;
    if (assessment.checks.some((c) => c.verdict === 'unknown')) {
      result.status = 'needs_changes';
      result.summary = tr(
        '근거가 부족한 완료 기준이 있습니다. 미확인 항목의 검증 자료를 확인해 주세요.',
        'Some criteria lack evidence. Review the supporting material for unverified items.',
      );
    }
    if (assessment.checks.some((item) => item.verdict === 'missing')) {
      if (result.status === 'done')
        result.summary = tr(
          '완료 기준에 미달한 항목이 있습니다.',
          'Some acceptance criteria were not met.',
        );
      result.status = 'needs_changes';
      if (!loop)
        result.summary +=
          '\n' +
          assessment.checks
            .flatMap((item, i) =>
              item.verdict === 'missing'
                ? [
                    tr('기준 ' + (i + 1) + ' 보완 · ', 'Revisit criterion ' + (i + 1) + ' · ') +
                      item.reason,
                  ]
                : [],
            )
            .join('\n');
    }
  }
  if (
    editing &&
    result.status === 'needs_help' &&
    (!Array.isArray(patch.edits) ||
      patch.edits.length ||
      !Array.isArray(patch.tests) ||
      patch.tests.length)
  )
    reject('질문에는 수정안과 검사를 함께 제출할 수 없습니다.');
  if (sensitive(result.summary) || (result.support && sensitive(result.support.task)))
    reject('민감한 값이 포함된 제출 결과를 보관할 수 없습니다.');
  if (auto && !editing && ('edits' in patch || 'tests' in patch))
    reject('읽기 전용 담당자가 수정안을 제출했습니다.');
  if (replanning && !replanning.consult && result.status === 'done') {
    result.repair = changedPlan(patch, replanning);
    if (!result.repair) {
      result.status = 'blocked';
      result.summary = tr(
        '기존 배정 범위에서 다른 해결 방법과 재검증 계획을 확인하지 못했습니다.',
        'No alternative and recheck plan was found within the assigned scope.',
      );
    } else result.summary = result.repair.assignment.task;
  }
  let fileIssue = false;
  if (autoLead && result.status === 'done') {
    const routes = stageRoutes(patch, routing);
    try {
      result.assignments = validatePlan(
        patch.assignments,
        result.role,
        assistants,
        budget.teamTurns,
        paths,
        dev?.folders,
        routing,
        dev?.fileOperations,
      );
      session.stages = routes;
    } catch (error) {
      if (!(error instanceof FileAssignmentError)) throw error;
      fileIssue = true;
      const disabled = session.autonomy?.repair === false;
      const retry =
        !disabled && !correcting && live.turns - budget.count >= 3 + Number(session.qaFirst);
      result.status = retry ? 'needs_changes' : 'blocked';
      result.references = [];
      result.summary = [
        tr('파일 배정 확인 · ', 'Check file assignments · ') +
          actor(error.role).position +
          ' (' +
          error.role +
          ')',
        error.message,
        retry
          ? tr(
              '기술이사가 기존 공유 범위에서 파일 배정을 한 번 보완합니다.',
              'The AI Director can revise assignments once within the shared scope.',
            )
          : disabled
            ? tr(
                '자동 보완이 꺼져 재배정하지 않았습니다.',
                'Automatic repairs are off. No reassignment was attempted.',
              )
            : correcting
              ? tr(
                  '한 번 보완한 뒤에도 배정할 수 없습니다. 공유 파일과 지시 내용을 확인해 주세요.',
                  'The revised assignment is still invalid. Check the shared files and instructions.',
                )
              : tr(
                  '재배정과 담당자 검토, 독립 QA에 필요한 실행 횟수가 부족합니다.',
                  'Too few calls remain for reassignment, specialist review and independent QA.',
                ),
      ].join('\n');
    }
  }
  if (auto && result.status === 'needs_help') {
    if (!unit?.targets?.includes(patch.questionTo)) reject('배정된 동료에게만 질문할 수 있습니다.');
    result.questionTo = patch.questionTo;
  }

  const qa = stage === 'qa' ? (patch ?? JSON.parse(answer.text)) : undefined;
  if (qa && turn.node !== 'A0') result.brief = readExplanation(qa.brief);
  const memoryProposal =
    stage === 'qa' &&
    turn.node !== 'A0' &&
    !noFiles &&
    session.scope &&
    result.status === 'done' &&
    result.references.length &&
    material.length
      ? proposedCheck(qa.memoryProposal, material)
      : undefined;
  return { patch, result, fileIssue, memoryProposal };
}
