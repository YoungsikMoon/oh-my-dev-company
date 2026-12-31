import { checkStatus } from './checkStatus.ts';
import { runText as tr } from './responseLanguage.ts';
import type { Proposal, Submission } from './autoTeam.ts';
import { assignedLookups } from './mcpPolicy.ts';
import { readInbox } from './inbox.ts';
import { sensitive } from './inventory-files.ts';
import { consult } from './teamSkillTools.ts';
import { assertRepairBase, skillGitSummary } from './developmentGit.ts';
import { reject } from './projects.ts';
import type { TeamSession } from './teamSession.ts';
import { assignTurn, type TurnArgs } from './teamTurn.ts';
import { startAttempt, toolRunner, finishAttempt } from './teamEvents.ts';
import { buildTeamPrompt } from './teamPrompt.ts';
import { validateSubmission } from './teamSubmission.ts';

export async function executeTurn(
  session: TeamSession & { checkPlan?: () => void },
  ...input: TurnArgs
): Promise<Submission> {
  const turn = assignTurn(session, ...input);
  const { deps, auto, noFiles, paths, loop, dev, images, budget, report } = session;
  const { title, instruction, criteria, restrictions, live, settings } = session.request;
  const { check, publish, signal, data, root, runner } = session.runtime;
  const { leadReferences, toolResults, toolNotes } = session.tools;
  const {
    handoff,
    decision,
    node,
    correcting,
    tools,
    material,
    primary,
    stage,
    rework,
    replanning,
    member,
    autoLead,
    attach,
    unit,
  } = turn;
  const editing = dev && turn.editing;
  const checkPlan = unit?.checkPlan ?? replanning?.consult?.checkPlan ?? session.checkPlan;
  const attemptWork = async (): Promise<Submission> => {
    const attempt = startAttempt(session, turn, checkPlan);
    const { meta, onEvent, verifyInputs } = attempt;
    let answer;
    try {
      // A required handoff must arrive before the model can start its review.
      let received = handoff;
      if (decision.inbox) {
        check();
        const record = (state: string) =>
          publish({
            kind: 'tool.observed',
            activity: { node, state, names: ['office_inbox · 대표실 중개'] },
          });
        record('호출 중');
        try {
          if (auto && Buffer.byteLength(handoff) > 16 * 1024) {
            // Keep the single-use inbox protocol bounded, even with eight contributors.
            const parts = handoff.match(/[\s\S]{1,4096}/gu) ?? [];
            if (parts.length > 16) reject('직원 인계문 크기를 확인해 주세요.');
            const collected: string[] = [];
            for (const part of parts) {
              checkPlan?.();
              check();
              collected.push(await readInbox(part, signal));
            }
            received = collected.join('');
          } else received = await readInbox(handoff, signal);
        } catch {
          checkPlan?.();
          check();
          record('호출 실패');
          reject('직원 인계함 조회에 실패해 다음 직원에게 자료를 보내지 않았습니다.', 409);
        }
        check();
        record('호출 완료');
      }
      // Reuse only the lead's own authorized results. A plan correction
      // must not make another external lookup.
      const references = correcting ? [...leadReferences] : [];
      const recordTool = (name: string, state: string) =>
        publish({ kind: 'tool.observed', activity: { node, state, names: [name] } });
      if (tools) {
        for (const kind of ['search', 'review'] as const) {
          if (!(kind === 'search' ? tools.search : tools.review)) continue;
          const name = kind === 'search' ? '공개 웹 조사' : '추가 독립 검토';
          const input =
            kind === 'search'
              ? tools.search!
              : JSON.stringify({
                  title,
                  instruction,
                  criteria,
                  restrictions,
                  ...(!noFiles && { material }),
                });
          if (sensitive(input) || Buffer.byteLength(input) > 150 * 1024) {
            meta.skipped.push(name + ' · 자료 크기 또는 민감 정보 확인 필요');
            report.omitted = true;
            continue;
          }
          if (budget.extras >= budget.reserved || budget.count >= live.turns)
            reject('스킬 추가 호출 한도를 넘었습니다.', 409);
          recordTool(name, '호출 중');
          let response;
          try {
            response = await consult(
              kind,
              input,
              toolRunner(session, meta, kind, name),
              { model: meta.model, effort: meta.effort, signal },
              verifyInputs,
            );
          } catch (error) {
            if (error && typeof error === 'object' && 'unknown' in error && error.unknown)
              throw error;
            verifyInputs();
          }
          verifyInputs();
          if (response) {
            toolResults.push({ name, text: response.text });
            toolNotes.push(name + tr(' 완료', ' completed'));
            recordTool(name, '호출 완료');
          } else {
            recordTool(name, '호출 실패');
            meta.skipped.push(name + ' · 완료 근거나 결과를 확인하지 못했습니다.');
            toolNotes.push(name + tr(' 미완료', ' incomplete'));
            report.omitted = true;
          }
        }
        if (tools.git) {
          verifyInputs();
          const registered = data.project.sources.filter((path) => paths.includes(path));
          try {
            if (!root || !registered.length) reject('공유한 Git 추적 파일이 없습니다.');
            const text = skillGitSummary(root, registered);
            toolResults.push({ name: 'Git 변경 요약', text });
            toolNotes.push(
              tr(
                '지정한 소스의 Git 변경 요약 확인',
                'Reviewed the Git summary for the selected sources.',
              ),
            );
            recordTool('지정 파일 Git 변경 요약', '호출 완료');
          } catch {
            recordTool('지정 파일 Git 변경 요약', '호출 실패');
            meta.skipped.push('Git 변경 요약 · 지정 소스와 저장소 확인 필요');
            report.omitted = true;
          }
        }
      }
      if (primary || (!loop && node === 'D2') || (stage === 'qa' && !(loop && rework)))
        references.push(...toolResults);
      for (const entry of node === 'A0' ||
      correcting ||
      replanning ||
      unit?.consulted ||
      (loop && rework)
        ? []
        : assignedLookups(data, member.role)) {
        const name = entry.item.name + ' / ' + entry.tool.name;
        const record = (state: string) =>
          publish({ kind: 'tool.observed', activity: { node, state, names: [name] } });
        checkPlan?.();
        check();
        record('호출 중');
        try {
          const text = await deps.lookup(entry);
          report.mcpCalls++;
          check();
          references.push({ name, text });
        } catch {
          check();
          record('호출 실패');
          reject('MCP 조회에 실패했습니다. 서버 연결과 도구 변경 여부를 확인하세요.', 409);
        }
        record('호출 완료');
      }
      if (autoLead && !correcting) leadReferences.push(...references);

      // A lookup can outlive the plan. Do not debit a new provider call
      // when its result arrives after a sibling's failure.
      checkPlan?.();
      const { prompt, schema } = buildTeamPrompt(session, turn, attempt, received, references);
      if (settings.ciRepair || correcting || loop) verifyInputs();
      if (loop && dev && (replanning || stage === 'qa'))
        assertRepairBase(root, paths, dev.base, dev.branch);
      answer = await runner({
        ...(!attach && { teamText: true }),
        ...(attach && { images }),
        signal,
        prompt,
        schema,
        model: meta.model,
        effort: meta.effort,
        onEvent,
      });
      if (attach) {
        recordTool('첨부 장면 ' + images.length + '장 전달', '호출 완료');
        if (primary)
          toolNotes.push(
            tr('첨부 장면 ' + images.length + '장 전달', 'Images shared · ' + images.length),
          );
      }
    } finally {
      attempt.close();
    }
    check();
    if (loop) verifyInputs();
    if (loop && dev && stage === 'qa') assertRepairBase(root, paths, dev.base, dev.branch);

    const submission = validateSubmission(session, turn, answer);
    const { result, patch } = submission;
    if (dev && stage === 'qa' && result.status !== 'blocked') {
      const qaChecks = await dev.qaChecks(
        (patch ?? JSON.parse(answer.text)).independentChecks,
        node === 'A0',
      );
      check();
      if (qaChecks.length) {
        const failed = qaChecks.filter((c) => checkStatus(c) === 'failed');
        if (failed.length) {
          result.status = 'needs_changes';
          result.summary =
            tr('독립 검사에 실패했습니다. ', 'Independent checks failed. ') + failed.join(', ');
          delete result.goalReview;
          delete result.brief;
        }
        publish({
          kind: 'tool.observed',
          activity: {
            node,
            state: 'done',
            names: qaChecks,
            checkStatuses: qaChecks.map(checkStatus),
          },
        });
      }
    }
    if (editing && result.status === 'done' && unit && !rework) {
      const { parseCases } = await import('./developmentChecks.ts');
      const writers = unit.writers ?? 1;
      const tests = parseCases(patch.tests, 'developer');
      const edits: Proposal['edits'] = patch.edits;
      if (
        !Array.isArray(edits) ||
        !edits.length ||
        edits.length > Math.floor(16 / writers) ||
        tests.length > Math.floor(6 / writers) ||
        edits.some(
          (edit) =>
            !unit.assignment.files.includes(edit?.path) ||
            (!!edit?.to && !unit.assignment.files.includes(edit.to)),
        )
      )
        reject('담당 파일 또는 수정안·검사 배정 범위를 벗어났습니다.', 409);
      dev.propose(edits);
      result.proposal = { edits, tests };
    } else if (editing && result.status === 'done') {
      if (
        unit &&
        (!Array.isArray(patch.edits) ||
          patch.edits.some(
            (edit: Proposal['edits'][number]) =>
              !unit.assignment.files.includes(edit?.path) ||
              (!!edit?.to && !unit.assignment.files.includes(edit.to)),
          ))
      )
        reject('배정된 파일 안에서만 보완할 수 있습니다.', 409);
      publish({
        kind: 'tool.observed',
        activity: {
          node,
          state:
            data.project.localChecks || data.project.languageChecks || data.project.browserChecks
              ? dev.checkLabel
              : '격리 작업본 수정 및 변경 전후 검사',
          names: [],
        },
      });
      await dev.edit(patch.edits, patch.tests);
      check();
      const browser = dev.browserSummary;
      if (browser)
        publish({
          kind: 'tool.observed',
          activity: {
            node,
            state: '브라우저 QA',
            names: [browser],
            checkStatuses: [checkStatus(browser)],
          },
        });
      if (!dev.passed) result.status = 'needs_changes';
      else {
        publish({
          kind: 'tool.observed',
          activity: { node, state: '검사 통과 · 격리 작업본 커밋', names: [] },
        });
        dev.commitCandidate(title);
        check();
      }
    }

    return finishAttempt(session, turn, attempt, answer, submission);
  };
  return deps.withSlot ? deps.withSlot(attemptWork) : attemptWork();
}
